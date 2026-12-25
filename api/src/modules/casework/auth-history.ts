// What an authorization looked like before each change, and every unit counted against it (ELIG-162, ELIG-197).
// Units are a ledger: a line is added when a charge starts to count and a reversing line when it stops. Nothing is edited or removed.
import { withWords } from '../../platform/audit-words.js';
import { CHANGED, CLOSED, readableChanges } from '../../platform/change-gate.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, resolveObject } from '../../platform/engine.js';
import { hiddenFields } from '../../platform/fields.js';

registerDdl(
  `create table if not exists auth_unit_ledger (
     id uuid primary key default gen_random_uuid(),
     agency_id uuid not null references agency(id) on delete cascade,
     authorization_id uuid not null,
     line_id uuid not null,
     line_number text,
     service_date date,
     units numeric not null,
     reason text not null,
     reverses_id uuid,
     at timestamptz not null,
     by_user text,
     by_name text
   )`,
  `create index if not exists auth_unit_ledger_line on auth_unit_ledger (agency_id, line_id)`,
  `create index if not exists auth_unit_ledger_auth on auth_unit_ledger (agency_id, authorization_id, at)`,
);

interface Line { number: string; on: string | null; units: number; status: string; counted: boolean; authorization_id: string | null; voided: boolean; gone: boolean }

/** Brings the ledger in step with one charge. Safe to run twice: it writes only the difference. */
export async function syncUnitEntries(ctx: Ctx, lineId: string): Promise<void> {
  const [line] = await query<Line>(`select number, to_char(service_date, 'YYYY-MM-DD') as "on", coalesce(units, 0)::float as units, status, coalesce(auth_counted, false) as counted, authorization_id, voided_at is not null as voided, deleted_at is not null as gone from o_service_line where id = $1 and agency_id = $2`, [lineId, ctx.agency.id]);
  const held = await query<{ authorization_id: string; net: number; last: string | null }>(
    `select authorization_id, sum(units)::float as net, (array_agg(id order by at desc) filter (where units > 0))[1] as last from auth_unit_ledger where agency_id = $1 and line_id = $2 group by authorization_id`, [ctx.agency.id, lineId]);
  const counts = line && line.counted && !line.gone && line.status !== 'non_billable' ? line.authorization_id : null;
  const system = ctx.user.id.startsWith('system');
  const add = (authorization: string, units: number, reason: string, reverses: string | null) => query(
    `insert into auth_unit_ledger (agency_id, authorization_id, line_id, line_number, service_date, units, reason, reverses_id, at, by_user, by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.agency.id, authorization, lineId, line?.number ?? null, line?.on ?? null, units, reason, reverses, now(), system ? null : ctx.user.id, system ? null : ctx.user.name]);
  for (const h of held) {
    const want = counts === h.authorization_id ? line!.units : 0;
    if (h.net === 0 || h.net === want) continue;
    const why = !line || line.gone ? 'Charge removed' : line.voided ? 'Charge voided' : line.status === 'non_billable' ? 'Charge made non-billable' : want ? 'Units changed' : line.authorization_id && line.authorization_id !== h.authorization_id ? 'Moved to another authorization' : 'No longer counted';
    await add(h.authorization_id, -h.net, why, h.last);
  }
  if (counts && line!.units !== 0 && held.find((h) => h.authorization_id === counts)?.net !== line!.units) await add(counts, line!.units, 'Counted', null);
}

const KEPT: Array<[string, string]> = [['status', 'Status'], ['type', 'Type'], ['plan_reference', 'Plan reference'], ['service_code', 'Procedure code'], ['modifiers', 'Modifiers'], ['start_date', 'Start date'], ['end_date', 'End date'], ['units_authorized', 'Units approved'], ['units_used_prior', 'Prior units used'], ['max_per_day', 'Maximum units per day'], ['max_per_week', 'Maximum units per week'], ['max_per_month', 'Maximum units per month'], ['amount_authorized', 'Amount approved']];
/** Fields that say what the service is: shown to those who bill. */
const WITH_CHARGES = new Set(['service_code', 'modifiers']);

export interface AuthVersion { number: number; at: string; by: string | null; changed: string[]; values: Record<string, unknown>; units_counted: number }
export interface UnitEntry { id: string; at: string; charge: string | null; line_id: string; on: string | null; units: number; reason: string; by: string | null }

export async function authHistory(ctx: Ctx, authId: string): Promise<{ versions: AuthVersion[]; units: UnitEntry[] }> {
  const a = await getRecord(ctx, 'authorization', authId, { audit: false });
  const charges = ctx.can('service_line.view');
  const log = await query<{ at: Date; by: string | null; action: string; changes: Record<string, { from?: unknown; to?: unknown }> | null }>(`select at, user_name as by, action, changes from audit_log where agency_id = $1 and object = 'authorization' and record_id = $2 and action in ('create', 'update') order by at desc, id desc`, [ctx.agency.id, authId]);
  // A field that is closed to this person's role is no part of a version: its changes are left out of the trail for them, so today's value would stand in every earlier version.
  const hidden = hiddenFields(ctx, await resolveObject(ctx.agency.id, 'authorization')); const fields = KEPT.filter(([k]) => (charges || !WITH_CHARGES.has(k)) && !hidden.includes(k));
  const entries = charges ? await query<{ id: string; at: Date; charge: string | null; line_id: string; on: string | null; units: number; reason: string; by: string | null }>(`select id, at, line_number as charge, line_id, to_char(service_date, 'YYYY-MM-DD') as "on", units::float as units, reason, by_name as by from auth_unit_ledger where agency_id = $1 and authorization_id = $2 order by at, units`, [ctx.agency.id, authId]) : [];
  const values: Record<string, unknown> = Object.fromEntries(fields.map(([k]) => [k, a[k] ?? null]));
  const back: Array<Omit<AuthVersion, 'number' | 'units_counted'>> = [];
  for (const l of await readableChanges(ctx, await withWords(ctx.agency.id, log), () => ({ object: 'authorization', id: authId }))) {
    const changed = fields.filter(([k]) => l.changes && k in l.changes);
    if (l.action !== 'create' && !changed.length) continue;
    back.push({ at: l.at.toISOString(), by: l.by, changed: l.action === 'create' ? [] : changed.map(([, label]) => label), values: { ...values } });
    for (const [k] of changed) { const was = l.changes![k]!.from ?? null; values[k] = was === CHANGED ? CLOSED : was; }
  }
  const versions = back.reverse().map((v, i, all) => {
    const until = all[i + 1]?.at;
    return { number: i + 1, ...v, units_counted: entries.filter((e) => !until || e.at.toISOString() < until).reduce((sum, e) => sum + e.units, 0) };
  });
  return { versions: versions.reverse(), units: entries.map((e) => ({ ...e, at: e.at.toISOString() })).reverse() };
}

defineAction({ name: 'get_authorization_history', title: 'See the versions and unit history of an authorization', effect: 'read', permission: ['authorization.view'], description: 'What the authorization said before each change, with who and when, and every unit counted against it or taken back.', input: z.object({ authorization_id: z.uuid('Authorization is required.').describe('The authorization.') }), run: (ctx, i) => authHistory(ctx, i.authorization_id) });
