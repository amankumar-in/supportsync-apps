// The agency's page of integrations: each connection with its state, the last time it worked, failures and what waits; a check on demand; and one word to the
// administrators when a connection stops working. Precedent: Workato's connection page and Datadog's monitors (one message per cause).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { testConnection } from '../exchange/sftp.js';
import { testRegistry } from '../immunizations/registry.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { holding } from '../platform-console/holdings.js';
import { approvalProblem, listProcessors } from '../platform-console/processors.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { speechHealth } from '../visits/speech.js';
import { connectors, GROUPS, stateOf, type Connector, type Group, type State } from './catalog.js';
import { failing, isRare, LINKS, linksByRef, links, recent, TOO_MANY, type Exchange, type LinkRow } from './links.js';

registerDdl(`create table if not exists integration_check (agency_id uuid not null references agency(id) on delete cascade, key text not null, at timestamptz not null, ok boolean not null, message text not null, by_name text not null, primary key (agency_id, key))`);
registerNotificationEvent({ key: 'integration.trouble', group: 'Administration', label: 'A connection to another system stops working', defaults: { email: 'instant' } });

export type Shown = State | 'trouble';
interface Checked { at: Date; ok: boolean; message: string; by: string | null }
export interface Integration {
  key: string; name: string; group: Group; group_name: string; agreement: string; does: string; shares: string; state: Shown; note: string; provider: string | null; needs: string[]; facts: Array<[string, string]>; by: Connector['by'];
  setup: { label: string; to: string } | null; good: Date | null; simulated: Date | null; failed: number; waiting: number; logs: boolean; testable: boolean; checked: Checked | null;
}
type Use = Pick<LinkRow, 'good' | 'simulated' | 'last_failed' | 'failed' | 'worked' | 'waiting'>; const NONE: Use = { good: null, simulated: null, last_failed: null, failed: 0, worked: 0, waiting: 0 };

/** What is on record about the agreement with whoever stands behind a connection (PLAT-229); empty where there is none to sign. */
async function agreementOf(agency: Ctx['agency'], c: Connector): Promise<string> {
  if (c.signed) return c.signed; if (!c.service) return '';
  const on = (await listProcessors()).filter((p) => p.service === c.service && p.approved_at && !approvalProblem(p, dayIn(DEFAULT_ZONE)));
  if (on.length) return `Approved: ${on.map((p) => p.name).join(', ')}`;
  return isFictionalOnly(agency) ? 'None on record. Not needed for made-up records.' : 'None on record. No member information goes to this service without it.';
}

async function view(ctx: Ctx, c: Connector, use: Use, saved: Map<string, Checked>): Promise<Integration> {
  const s = await stateOf(ctx, c); const checked = await checkedOf(ctx, c, saved); let state: Shown = s.state; let note = s.note;
  // A check made after the last failure settles it either way; without one, the exchanges decide.
  const badCheck = Boolean(checked && !checked.ok && (c.test === 'speech' || !isFictionalOnly(ctx.agency)) && (!use.good || checked.at > use.good)); const badUse = failing(use, isRare(c.link ?? '')) && !(checked?.ok && use.last_failed && checked.at > use.last_failed);
  if (['connected', 'test'].includes(s.state) && (badCheck || badUse)) { state = 'trouble'; note = badCheck ? `The last check failed: ${checked!.message}` : use.failed >= TOO_MANY ? `${use.failed} of ${count(use.failed + use.worked, 'exchange')} failed in the last 24 hours.` : 'The last try failed.'; }
  return { key: c.key, agreement: await agreementOf(ctx.agency, c), name: c.name, group: c.group, group_name: GROUPS[c.group], does: c.does, shares: c.shares, state, note, provider: s.provider ?? null, needs: s.needs ?? [], facts: s.facts ?? [], by: c.by, setup: c.setup && ctx.can(c.setup.permission) ? { label: c.setup.label, to: c.setup.to } : null, good: use.good, simulated: use.simulated, failed: use.failed, waiting: use.waiting, logs: Boolean(c.link), testable: Boolean(c.test) && ['connected', 'test', 'missing'].includes(s.state), checked };
}
/** A trading partner connection keeps its last check on its own record, where its page shows it too. */
async function checkedOf(ctx: Ctx, c: Connector, saved: Map<string, Checked>): Promise<Checked | null> {
  if (c.test !== 'partner') return saved.get(c.key) ?? null;
  const [r] = await query<{ at: Date | null; ok: boolean | null; message: string | null }>(`select last_tested_at as at, last_test_ok as ok, last_test_message as message from o_exchange_connection where id = $1 and agency_id = $2`, [c.ref, ctx.agency.id]); return r?.at ? { at: r.at, ok: Boolean(r.ok), message: r.message ?? '', by: null } : null;
}
const saved = async (agencyId: string) => new Map((await query<Checked & { key: string }>(`select key, at, ok, message, by_name as by from integration_check where agency_id = $1`, [agencyId])).map((r) => [r.key, { at: r.at, ok: r.ok, message: r.message, by: r.by }]));
const held = async (ctx: Ctx) => (await connectors(ctx)).filter((c) => holding(ctx.agency, c.module) !== 'absent');

export async function integrations(ctx: Ctx): Promise<Integration[]> {
  const list = await held(ctx); const all = new Map((await links(ctx.agency.id)).map((l) => [l.key, l])); const checks = await saved(ctx.agency.id);
  const refs = new Map(await Promise.all([...new Set(list.filter((c) => c.ref).map((c) => c.link!))].map(async (k) => [k, await linksByRef(ctx.agency.id, k)] as const)));
  return Promise.all(list.map((c) => view(ctx, c, (c.ref ? refs.get(c.link!)?.get(c.ref) : all.get(c.link ?? '')) ?? NONE, checks)));
}
async function find(ctx: Ctx, key: string): Promise<Connector> { const c = (await held(ctx)).find((x) => x.key === key); if (!c) throw notFound('Integration'); return c; }
export async function integration(ctx: Ctx, key: string, onlyFailed = false): Promise<Integration & { exchanges: Exchange[] }> {
  const c = await find(ctx, key); const use = c.ref ? (await linksByRef(ctx.agency.id, c.link!)).get(c.ref) : (await links(ctx.agency.id)).find((l) => l.key === c.link);
  return { ...(await view(ctx, c, use ?? NONE, await saved(ctx.agency.id))), exchanges: c.link ? await recent(ctx.agency.id, c.link, c.ref ?? null, onlyFailed) : [] };
}
/** Asks the other side whether it answers. Nothing about a member is sent. */
export async function check(ctx: Ctx, key: string): Promise<{ ok: boolean; message: string }> {
  const c = await find(ctx, key); if (!c.test) throw badRequest('This connection has no check. Its last exchanges show whether it works.');
  if (c.test !== 'speech' && isFictionalOnly(ctx.agency)) return { ok: true, message: 'Simulated. This agency holds fictional records only, so the other system was not contacted.' };
  if (c.test === 'partner') { const r = await testConnection(ctx, c.ref!); return { ok: r.ok, message: r.message }; }
  let out: { ok: boolean; message: string };
  if (c.test === 'speech') { const h = await speechHealth(); out = !h.configured ? { ok: false, message: 'The speech service is not set up on this server.' } : { ok: h.ok, message: h.ok ? 'The speech service responded.' : h.error ?? 'The speech service didn’t respond.' }; } else out = await testRegistry(ctx);
  await query(`insert into integration_check (agency_id, key, at, ok, message, by_name) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, key) do update set at = excluded.at, ok = excluded.ok, message = excluded.message, by_name = excluded.by_name`, [ctx.agency.id, key, now(), out.ok, out.message.slice(0, 300), ctx.user.name]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'integration.check', summary: `Checked the connection ${c.name}: ${out.ok ? 'it works' : 'failed'}`, ip: ctx.ip }); return out;
}
/** Tells the people who manage connections. The caller sees to it that one cause is told once (an alert that opens). */
export async function tellAdministrators(agencyId: string, link: string): Promise<void> {
  const name = LINKS.find((l) => l.key === link)?.name ?? 'A connection'; const people = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and (held_permissions(m.agency_id, m.user_id) && array['setup.integrations', '*']::text[])`, [agencyId]);
  await notifyMany(agencyId, people.map((p) => p.user_id), { event: 'integration.trouble', kind: 'integration', title: `${name}: the connection is not working`, body: 'Open Integrations to see what failed.', link: '/admin/integrations' });
}

const key = z.string().min(2).max(60).describe('Key of the integration, from the list of integrations.');
defineAction({ name: 'list_integrations', title: 'List integrations', effect: 'read', permission: ['setup.integrations'], description: 'Every service and system the agency is connected to or can be: state, provider, what is still needed, last exchange, failures in the last 24 hours and what waits.', input: z.object({}), run: async (ctx) => ({ integrations: await integrations(ctx) }) });
defineAction({ name: 'get_integration', title: 'Show integration', effect: 'read', permission: ['setup.integrations'], description: 'One integration with its last exchanges and why any of them failed. No member is named.', input: z.object({ key, only_failed: z.boolean().optional().describe('Only the exchanges that failed.') }), run: (ctx, i) => integration(ctx, i.key, i.only_failed) });
defineAction({ name: 'check_integration', title: 'Check connection', effect: 'change', permission: ['setup.integrations'], description: 'Asks the other system whether it answers, without sending anything about a member, and keeps the result. Only for trading partner connections, the immunization registry and speech-to-text.', input: z.object({ key }), run: (ctx, i) => check(ctx, i.key) });
