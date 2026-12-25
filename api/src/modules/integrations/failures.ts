// The one list of sends that failed for good, each with a named owner (PLAT-226): texts and emails, webhooks, files over a connection, plan files, registry reports, prescriptions, documents,
// and what waited for a paused service. The list reads each module's own record; only the owner and the closing are kept here. One that works on a later try leaves the list by itself.
// Precedents: the error queue of Workato and Epic's interface error work queue. No member is named.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, notFound } from '../../lib/errors.js';
import { every } from '../../lib/jobs.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { registerDdl } from '../../platform/ddl.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { clean } from './links.js';

registerDdl(
  `create table if not exists send_problem (agency_id uuid not null references agency(id) on delete cascade, source text not null, ref text not null, owner_id text not null, found_at timestamptz not null, settled_at timestamptz, settled_by_name text, note text, primary key (agency_id, source, ref))`,
  `create index if not exists send_problem_open on send_problem (agency_id) where settled_at is null`,
);
registerSetupItem({ kind: 'integration', label: 'Integrations', permission: 'setup.integrations' });
registerNotificationEvent({ key: 'integration.failed', group: 'Administration', label: 'A send that failed is mine to handle', defaults: { email: 'daily' } });
const DAYS = 30;
interface Failing { source: string; ref: string; at: Date; what: string; why: string | null; person: string | null; link: string | null }
/** $1 the agency, $2 since when. `person` is who sent it, or who owns it in its own module. `told` marks a module that tells that person itself. */
const SOURCES: Array<{ key: string; name: string; told?: true; sql: string }> = [
  { key: 'message', name: 'Message', told: true, sql: `select x.id::text as ref, coalesce(x.sent_at, x.created_at) as at, case x.channel when 'sms' then 'Text' else 'Email' end || case when x.member_id is null then ' to staff or an outside contact' else ' to a member' end as what, x.error as why, coalesce(x.created_by, x.user_id) as person, case when x.meta->>'thread_id' is not null then '/inbox?c=' || (x.meta->>'thread_id') end as link from outbox_message x where x.agency_id = $1 and x.status = 'failed' and x.channel in ('sms', 'email') and x.created_at > $2` },
  { key: 'webhook', name: 'Webhook', sql: `select x.id::text as ref, x.started_at as at, 'Webhook of ' || coalesce(a.name, 'a deleted automation') as what, (select s->>'detail' from jsonb_array_elements(x.steps) s where s->>'type' = 'webhook' and s->>'status' = 'failed' limit 1) as why, null::text as person, '/setup/automation?tab=history' as link from auto_run x left join auto_rule a on a.id = x.rule_id where x.agency_id = $1 and not x.dry_run and x.started_at > $2 and exists (select 1 from jsonb_array_elements(x.steps) s where s->>'type' = 'webhook' and s->>'status' = 'failed') and not exists (select 1 from auto_run n where n.rerun_of = x.id and n.status <> 'failed')` },
  { key: 'connection', name: 'Partner connection', sql: `select x.id::text as ref, x.at, upper(x.transaction) || ' to ' || coalesce(p.name, 'a payer') as what, x.message as why, null::text as person, '/exchange/connections/' || x.connection_id as link from edi_transfer x left join o_payer p on p.id = x.payer_id where x.agency_id = $1 and x.direction = 'out' and not x.ok and x.at > $2 and not exists (select 1 from edi_transfer n where n.agency_id = x.agency_id and n.sha256 = x.sha256 and n.ok and n.at > x.at)` },
  { key: 'plan_file', name: 'Plan file', told: true, sql: `select x.id::text as ref, x.recorded_at as at, 'Plan file ' || coalesce(f.number, '') || ' to ' || coalesce(p.name, 'a plan') as what, x.problem as why, x.owner_id as person, '/exchange/files/' || x.file_id as link from exchange_send x join o_exchange_file f on f.id = x.file_id left join o_payer p on p.id = x.payer_id where x.agency_id = $1 and x.state in ('failed', 'unsure', 'lost') and x.recorded_at > $2` },
  { key: 'registry', name: 'Immunization registry', sql: `select x.immunization_id::text as ref, x.changed_at as at, 'Vaccine report to the registry' as what, x.messages->0->>'message' as why, null::text as person, '/clinical/immunization-registry' as link from immunization_report x where x.agency_id = $1 and x.state = 'rejected' and x.changed_at > $2` },
  { key: 'prescription', name: 'Prescription', told: true, sql: `select x.id::text as ref, x.updated_at as at, 'Prescription ' || coalesce(x.number, '') as what, x.transmission_error as why, x.prescriber_id as person, '/o/prescription/' || x.id as link from o_prescription x where x.agency_id = $1 and x.status = 'error' and x.deleted_at is null and x.updated_at > $2` },
  { key: 'document', name: 'Document', sql: `select x.id::text as ref, x.sent_at as at, 'Document send ' || coalesce(x.number, '') as what, x.outcome_reason as why, x.sent_by as person, '/documents?doc=' || x.document_id as link from o_document_send x where x.agency_id = $1 and x.status = 'failed' and x.deleted_at is null and x.sent_at > $2 and not exists (select 1 from o_document_send n where n.retry_of_id = x.id and n.deleted_at is null)` },
  { key: 'waiting', name: 'Waited for a paused service', told: true, sql: `select x.id::text as ref, coalesce(x.done_at, x.asked_at) as at, x.what, x.error as why, nullif(x.user_id, '') as person, null::text as link from held_send x where x.agency_id = $1 and x.state in ('failed', 'expired') and x.asked_at > $2` },
];
async function failing(agencyId: string): Promise<Failing[]> {
  const since = new Date(now().getTime() - DAYS * 86_400_000); const all = await Promise.all(SOURCES.map(async (s) => (await query<Omit<Failing, 'source'>>(`select * from (${s.sql}) e order by at desc limit 500`, [agencyId, since])).map((r) => ({ source: s.key, ...r })))); return all.flat();
}
/** Who takes what nobody sent by hand: the person chosen for it, else the first administrator of the connections. */
export async function defaultOwner(agencyId: string): Promise<string | null> {
  const [r] = await query<{ user_id: string }>(`select m.user_id from membership m join agency a on a.id = m.agency_id where m.agency_id = $1 and m.status = 'active' and held_permissions(m.agency_id, m.user_id) && array['setup.integrations', '*']::text[] order by (a.settings->'integrations'->>'failure_owner' = m.user_id) desc nulls last, m.created_at limit 1`, [agencyId]); return r?.user_id ?? null;
}
/** Gives every new failure an owner and tells them, and closes what worked in the meantime. */
export async function sortFailures(agencyId: string): Promise<number> {
  const list = await failing(agencyId); const known = new Map((await query<{ source: string; ref: string; settled_at: Date | null }>(`select source, ref, settled_at from send_problem where agency_id = $1`, [agencyId])).map((r) => [`${r.source}:${r.ref}`, r])); const still = new Set(list.map((f) => `${f.source}:${f.ref}`)); let made = 0;
  for (const k of known.values()) if (!k.settled_at && !still.has(`${k.source}:${k.ref}`)) await query(`update send_problem set settled_at = $4, note = 'Worked later, or no longer needed.' where agency_id = $1 and source = $2 and ref = $3 and settled_at is null`, [agencyId, k.source, k.ref, now()]);
  const fresh = list.filter((f) => !known.has(`${f.source}:${f.ref}`)); if (!fresh.length) return 0;
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [agencyId])).map((r) => r.user_id)); const fallback = await defaultOwner(agencyId); const tell = new Map<string, number>();
  for (const f of fresh) {
    const own = f.person && active.has(f.person) && (await query(`select 1 where held_permissions($1, $2) && array['setup.integrations', '*']::text[]`, [agencyId, f.person])).length ? f.person : null; const owner = own ?? fallback; if (!owner) continue;
    const [row] = await query(`insert into send_problem (agency_id, source, ref, owner_id, found_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [agencyId, f.source, f.ref, owner, now()]); if (!row) continue; made++;
    if (!(own && SOURCES.find((s) => s.key === f.source)!.told)) tell.set(owner, (tell.get(owner) ?? 0) + 1);
  }
  for (const [user, n] of tell) await notifyMany(agencyId, [user], { event: 'integration.failed', kind: 'integration', title: n === 1 ? 'A send failed' : `${n} sends failed`, body: 'You own it. Send it again or by another way, then mark it handled.', link: '/admin/integrations?tab=failed' });
  return made;
}
let started = false;
export function startFailureSorting(log: { error: (o: object, m: string) => void }): void {
  if (started) return; started = true; every(() => (async () => { for (const a of await query<{ id: string }>(`select id from agency where status = 'active'`)) await inAgency(a.id, () => sortFailures(a.id)); })().catch((e: Error) => log.error({ error: e.message }, 'Sorting failed sends failed')), 5 * 60_000);
}

const mayAll = (ctx: Ctx) => ctx.can('setup.integrations');
defineAction({
  name: 'list_failed_sends', title: 'List failed sends', effect: 'read', permission: [], description: 'Sends that failed for good in the last 30 days, with the reason and the owner. Your own; everybody’s for people who manage integrations.', input: z.object({}),
  run: async (ctx) => {
    await sortFailures(ctx.agency.id); const own = new Map((await query<{ source: string; ref: string; owner_id: string; owner: string }>(`select p.source, p.ref, p.owner_id, u.name as owner from send_problem p join "user" u on u.id = p.owner_id where p.agency_id = $1 and p.settled_at is null`, [ctx.agency.id])).map((r) => [`${r.source}:${r.ref}`, r]));
    const items = (await failing(ctx.agency.id)).flatMap((f) => { const o = own.get(`${f.source}:${f.ref}`); return o && (mayAll(ctx) || o.owner_id === ctx.user.id) ? [{ source: f.source, ref: f.ref, kind: SOURCES.find((s) => s.key === f.source)!.name, what: f.what, why: clean(f.why), at: f.at, link: f.link, owner_id: o.owner_id, owner: o.owner }] : []; }).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return { items, default_owner: await defaultOwner(ctx.agency.id), can_manage: mayAll(ctx) };
  },
});
const which = { source: z.string().max(40).describe('From list_failed_sends.'), ref: z.string().max(80).describe('From list_failed_sends.') };
const openOne = async (ctx: Ctx, i: { source: string; ref: string }) => { const [r] = await query<{ owner_id: string; settled_at: Date | null }>(`select owner_id, settled_at from send_problem where agency_id = $1 and source = $2 and ref = $3`, [ctx.agency.id, i.source, i.ref]); if (!r || (!mayAll(ctx) && r.owner_id !== ctx.user.id)) throw notFound('Failed send'); if (r.settled_at) throw conflict('This was handled already.'); };
const assertActive = async (ctx: Ctx, userId: string) => { const [u] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, userId]); if (!u) throw fieldError('user_id', 'Choose a current staff member.'); return u.name; };
defineAction({
  name: 'assign_failed_send', title: 'Assign a failed send', effect: 'change', permission: [], description: 'Gives a failed send to another person, who is told.', input: z.object({ ...which, user_id: z.string().min(1, 'Owner is required.').max(80).describe('The new owner.') }),
  run: async (ctx, i) => {
    await openOne(ctx, i); const name = await assertActive(ctx, i.user_id); await query(`update send_problem set owner_id = $4 where agency_id = $1 and source = $2 and ref = $3`, [ctx.agency.id, i.source, i.ref, i.user_id]);
    if (i.user_id !== ctx.user.id) await notifyMany(ctx.agency.id, [i.user_id], { event: 'integration.failed', kind: 'integration', title: 'A failed send was assigned to you', body: 'Send it again or by another way, then mark it handled.', link: mayAll(ctx) ? '/admin/integrations?tab=failed' : null }); return { owner: name };
  },
});
defineAction({
  name: 'settle_failed_send', title: 'Mark a failed send handled', effect: 'change', permission: [], description: 'Closes a failed send, with a note of what was done: sent another way, or no longer needed.', input: z.object({ ...which, note: z.string().trim().min(3, 'Note is required.').max(300).describe('What was done.') }),
  run: async (ctx, i) => {
    await openOne(ctx, i); await query(`update send_problem set settled_at = $4, settled_by_name = $5, note = $6 where agency_id = $1 and source = $2 and ref = $3`, [ctx.agency.id, i.source, i.ref, now(), ctx.user.name, i.note]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'integration.handled', summary: `Marked a failed send handled (${SOURCES.find((s) => s.key === i.source)?.name.toLowerCase() ?? i.source})`, reason: i.note, ip: ctx.ip }); return { ok: true };
  },
});
defineAction({
  name: 'set_failure_owner', title: 'Choose who handles failed sends', effect: 'change', permission: ['setup.integrations'], description: 'Chooses the person who gets every failed send that nobody sent by hand, such as webhooks and files.', input: z.object({ user_id: z.string().min(1, 'Owner is required.').max(80).describe('The person. They need the permission to manage integrations.') }),
  run: async (ctx, i) => {
    const name = await assertActive(ctx, i.user_id); if (!(await query(`select 1 where held_permissions($1, $2) && array['setup.integrations', '*']::text[]`, [ctx.agency.id, i.user_id])).length) throw fieldError('user_id', `${name} cannot open Integrations. Choose somebody who manages integrations.`);
    await query(`update agency set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('integrations', coalesce(settings->'integrations', '{}'::jsonb) || jsonb_build_object('failure_owner', $2::text)) where id = $1`, [ctx.agency.id, i.user_id]); await recordSetupChange(ctx, { kind: 'integration', item: 'failure_owner', label: 'Owner of failed sends', before: null, after: { owner: name } }); return { owner: name };
  },
});
