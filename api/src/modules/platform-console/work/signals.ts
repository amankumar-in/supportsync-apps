// Which agencies need a call, worked out every night: six named signs (signal-rules.ts), each with since when, how strong, and what usually helps. An Operator calls, puts it off or
// gives it to somebody, with a note. Precedents: Vitally's indicators and Linear's snooze; a sign goes by itself when its cause is gone.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { onOneServer } from '../../../db/locks.js';
import { across, operatorWork } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { every, type Job } from '../../../lib/jobs.js';
import { usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { FIND, RULES, shipped, SIGNALS, type Found, type Limits, type SignalKey } from './signal-rules.js';
import { noPerson } from './plain-text.js';
import { addWaiting, mayAny } from './waiting.js';

registerDdl(
  // One row from the night a sign appears until the night it is gone, so the past of an agency is the list of its rows.
  `create table if not exists pc_agency_signal (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, key text not null, since date not null, n integer not null, strong boolean not null, said text not null, opened_on date not null, seen_on date not null, closed_on date, strong_on date,
     snoozed_until date, assignee_id text, assignee_name text, called_at timestamptz, called_by_name text)`,
  `create unique index if not exists pc_agency_signal_open on pc_agency_signal (agency_id, key) where closed_on is null`, `create index if not exists pc_agency_signal_past on pc_agency_signal (agency_id, opened_on)`,
  `create table if not exists pc_agency_signal_note (id uuid primary key default gen_random_uuid(), signal_id uuid not null references pc_agency_signal(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, what text not null, note text, by_name text not null, at timestamptz not null)`,
  `create index if not exists pc_agency_signal_note_idx on pc_agency_signal_note (signal_id, at)`,
  `create table if not exists pc_signal_rule (key text primary key, limits jsonb not null, is_on boolean not null, updated_by_name text not null, updated_at timestamptz not null)`,
  `create table if not exists pc_signal_run (ran_on date primary key, at timestamptz not null, agencies integer not null, failed text[] not null default '{}')`,
);

const WEEKS = 12; /** After a call a sign stays quiet this long. If it is still there then, it comes back. */ const QUIET_DAYS = 7; const ACTS = 'tenants.manage|operations.manage'; const TODAY = () => dayIn(DEFAULT_ZONE);
/** Real agencies that are open. Practice agencies and SupportSync's own workspace have nobody to call. */
const REAL = `a.status <> 'closed' and a.settings->'platform'->>'kind' = 'production' and coalesce(a.settings->'platform'->>'company', '') <> 'true'`;

export interface SignalRule { key: SignalKey; title: string; helps: string; on: boolean; own: boolean; limits: Array<{ key: string; label: string; unit: string; min: number; max: number; shipped: number; value: number }>; by: string | null; at: Date | null }
export async function signalRules(): Promise<SignalRule[]> {
  const rows = new Map((await query<{ key: string; limits: Limits; is_on: boolean; updated_by_name: string; updated_at: Date }>(`select key, limits, is_on, updated_by_name, updated_at from pc_signal_rule`)).map((r) => [r.key, r]));
  return SIGNALS.map((key) => { const r = rows.get(key); const limits = RULES[key].limits.map((x) => ({ ...x, value: r?.limits[x.key] ?? x.shipped })); return { key, title: RULES[key].title, helps: RULES[key].helps, on: r?.is_on ?? true, own: limits.some((x) => x.value !== x.shipped) || r?.is_on === false, limits, by: r?.updated_by_name ?? null, at: r?.updated_at ?? null }; });
}

/** Works the signs out again. A sign that cannot be worked out keeps what it said before and is named, because an empty list would look like good news. */
export async function evaluateSignals(only?: SignalKey): Promise<{ agencies: number; failed: SignalKey[] }> {
  return operatorWork('figures', async () => {
    const today = TODAY(); const ids = (await query<{ id: string }>(`select a.id from agency a where ${REAL}`)).map((r) => r.id); const failed: SignalKey[] = [];
    for (const rule of await signalRules()) {
      if (only && rule.key !== only) continue; let found: Found[] = [];
      if (rule.on && ids.length) { try { found = await FIND[rule.key](ids, Object.fromEntries(rule.limits.map((x) => [x.key, x.value]))); } catch (e) { logFailure(`Working out the sign ${rule.key}`)(e); failed.push(rule.key); continue; } }
      for (const f of found) await query(`insert into pc_agency_signal (agency_id, key, since, n, strong, said, opened_on, seen_on, strong_on) values ($1,$2,$3,$4,$5,$6,$7,$7,case when $5 then $7::date end)
        on conflict (agency_id, key) where closed_on is null do update set since = excluded.since, n = excluded.n, strong = excluded.strong, said = excluded.said, seen_on = excluded.seen_on, strong_on = case when not excluded.strong then null else coalesce(pc_agency_signal.strong_on, excluded.strong_on) end`, [f.agencyId, rule.key, f.since, f.n, f.strong, f.said, today]);
      await query(`update pc_agency_signal set closed_on = $2 where key = $1 and closed_on is null and not (agency_id = any($3::uuid[]))`, [rule.key, today, found.map((f) => f.agencyId)]);
    }
    if (!only) await query(`insert into pc_signal_run (ran_on, at, agencies, failed) values ($1,$2,$3,$4) on conflict (ran_on) do update set at = excluded.at, agencies = excluded.agencies, failed = excluded.failed`, [today, now(), ids.length, failed]);
    return { agencies: ids.length, failed };
  });
}

// ---------- What is shown ----------
interface Row { id: string; agency_id: string; agency: string; key: SignalKey; since: string; n: number; strong: boolean; said: string; opened_on: string; closed_on: string | null; strong_on: string | null; snoozed_until: string | null; assignee_id: string | null; assignee_name: string | null; called_at: Date | null; called_by_name: string | null }
export interface SignalView { id: string; key: SignalKey; title: string; said: string; helps: string; since: string; strong: boolean; openedOn: string; closedOn: string | null; quietUntil: string | null; assignee: { id: string; name: string } | null; called: { at: Date; by: string } | null; notes: Array<{ what: string; note: string | null; by: string; at: Date }> }
const SELECT = `select s.id, s.agency_id, a.name as agency, s.key, s.since::text as since, s.n, s.strong, s.said, s.opened_on::text as opened_on, s.closed_on::text as closed_on, s.strong_on::text as strong_on, s.snoozed_until::text as snoozed_until, s.assignee_id, s.assignee_name, s.called_at, s.called_by_name from pc_agency_signal s join agency a on a.id = s.agency_id`;
const quiet = (r: Pick<Row, 'snoozed_until'>, today: string) => Boolean(r.snoozed_until && r.snoozed_until > today);
async function shown(rows: Row[]): Promise<Array<SignalView & { agencyId: string }>> {
  const today = TODAY(); const notes = await query<{ signal_id: string; what: string; note: string | null; by_name: string; at: Date }>(`select signal_id, what, note, by_name, at from pc_agency_signal_note where signal_id = any($1::uuid[]) order by at desc`, [rows.map((r) => r.id)]);
  return rows.map((r) => ({ id: r.id, agencyId: r.agency_id, key: r.key, title: RULES[r.key].title, said: r.said, helps: RULES[r.key].helps, since: r.since, strong: r.strong, openedOn: r.opened_on, closedOn: r.closed_on, quietUntil: quiet(r, today) ? r.snoozed_until : null, assignee: r.assignee_id ? { id: r.assignee_id, name: r.assignee_name ?? '' } : null, called: r.called_at ? { at: r.called_at, by: r.called_by_name ?? '' } : null, notes: notes.filter((n) => n.signal_id === r.id).map((n) => ({ what: n.what, note: n.note, by: n.by_name, at: n.at })) }));
}
/** The signs of one agency: those that are there now, the strong ones first. For its page. */
export async function signalsOf(agencyId: string): Promise<SignalView[]> { return (await shown(await query<Row>(`${SELECT} where s.agency_id = $1 and s.closed_on is null order by s.strong desc, s.since`, [agencyId]))).map(({ agencyId: _, ...s }) => s); }

export type Week = { on: string; level: 'strong' | 'some' | 'none' | 'unknown'; signs: number };
/** Twelve weeks, the oldest first. A week in which nothing was worked out is unknown, not good. */
function weeksOf(rows: Row[], runs: string[], today: string): Week[] {
  return Array.from({ length: WEEKS }, (_, i) => {
    const last = addDays(today, -7 * (WEEKS - 1 - i)); const on = addDays(last, -6); if (!runs.some((d) => d >= on && d <= last)) return { on, level: 'unknown' as const, signs: 0 };
    const here = rows.filter((r) => r.opened_on <= last && (!r.closed_on || r.closed_on > on)); return { on, level: here.some((r) => r.strong_on && r.strong_on <= last) ? 'strong' as const : here.length ? 'some' as const : 'none' as const, signs: here.length };
  });
}
export async function signalPage(o: Operator) {
  const today = TODAY(); const from = addDays(today, -7 * WEEKS); const agencies = await query<{ id: string; name: string; created: Date }>(`select a.id, a.name, a.created_at as created from agency a where ${REAL} and ($1::uuid is null or a.id = $1) order by a.name`, [o.scopeAgencyId]);
  const rows = await query<Row>(`${SELECT} where s.agency_id = any($1::uuid[]) and (s.closed_on is null or s.closed_on > $2) order by s.strong desc, s.since`, [agencies.map((a) => a.id), from]); const runs = (await query<{ on: string; at: Date; failed: string[] }>(`select ran_on::text as on, at, failed from pc_signal_run where ran_on > $1 order by ran_on desc`, [from])); const open = await shown(rows.filter((r) => !r.closed_on));
  const list = agencies.map((a) => { const born = dayIn(DEFAULT_ZONE, new Date(a.created)); return { id: a.id, name: a.name, signals: open.filter((s) => s.agencyId === a.id).map(({ agencyId: _, ...s }) => s), weeks: weeksOf(rows.filter((r) => r.agency_id === a.id), runs.map((r) => r.on).filter((d) => d >= born), today) }; });
  const loud = (a: (typeof list)[number]) => a.signals.filter((s) => !s.quietUntil); const rank = (a: (typeof list)[number]) => loud(a).filter((s) => s.strong).length * 100 + loud(a).length * 10 + a.signals.length;
  return { agencies: list.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name)), rules: await signalRules(), checked: runs[0] ? { at: runs[0].at, failed: runs[0].failed.map((k) => RULES[k as SignalKey]?.title ?? k) } : null, mayAct: mayAny(o, ACTS), mayRule: o.can('operations.manage') && !o.scopeAgencyId };
}

// ---------- What an Operator does ----------
async function openSignal(o: Operator, id: string): Promise<Row> { if (!mayAny(o, ACTS)) throw forbidden('Your Operator account does not have the permission to look after agencies.'); const [r] = await query<Row>(`${SELECT} where s.id = $1`, [id]); if (!r) throw notFound('Signal'); assertAgencyScope(o, r.agency_id); if (r.closed_on) throw conflict('This sign is gone already.'); return r; }
const log = (r: Row, o: Operator, what: string, note: string | null) => query(`insert into pc_agency_signal_note (signal_id, agency_id, what, note, by_name, at) values ($1,$2,$3,$4,$5,$6)`, [r.id, r.agency_id, what, note, o.user.name, now()]);
/** Kept in the console only: a note about a call is SupportSync's own, not a change at the agency. */
const record = (r: Row, o: Operator, act: string, words: string) => consoleAudit(o, { action: `signal.${act}`, area: 'signals', agencyId: r.agency_id, target: r.id, summary: `${words}: ${RULES[r.key].title} (${r.agency}).` });
export async function called(o: Operator, id: string, note: string): Promise<void> {
  const r = await openSignal(o, id); noPerson('note', note); const until = addDays(TODAY(), QUIET_DAYS);
  await query(`update pc_agency_signal set called_at = $2, called_by_name = $3, snoozed_until = greatest(coalesce(snoozed_until, $4::date), $4::date) where id = $1`, [id, now(), o.user.name, until]); await log(r, o, 'Called', note); await record(r, o, 'called', 'Called about');
}
export async function snooze(o: Operator, id: string, until: string, note: string): Promise<void> {
  const r = await openSignal(o, id); noPerson('note', note); const today = TODAY(); if (until <= today) throw fieldError('until', 'Choose a day after today.'); if (until > addDays(today, 90)) throw fieldError('until', 'Choose a day in the next 90 days.');
  await query(`update pc_agency_signal set snoozed_until = $2 where id = $1`, [id, until]); await log(r, o, `Snoozed until ${usDay(until)}`, note); await record(r, o, 'snooze', `Snoozed until ${usDay(until)}`);
}
export async function assign(o: Operator, id: string, to: string | null, note: string | null): Promise<void> {
  const r = await openSignal(o, id); noPerson('note', note); let name: string | null = null;
  if (to) { const [p] = await query<{ name: string; scope: string | null }>(`select u.name, x.scope_agency_id as scope from platform_admin p join "user" u on u.id = p.user_id left join pc_operator x on x.user_id = p.user_id where p.user_id = $1`, [to]); if (!p) throw fieldError('to', 'Choose an Operator.'); if (p.scope && p.scope !== r.agency_id) throw fieldError('to', `${p.name} does not work with this agency.`); name = p.name; }
  await query(`update pc_agency_signal set assignee_id = $2, assignee_name = $3 where id = $1`, [id, to, name]); await log(r, o, name ? `Assigned to ${name}` : 'Assigned to nobody', note); await record(r, o, 'assign', name ? `Assigned to ${name}` : 'Assigned to nobody');
}
export async function saveRule(o: Operator, key: SignalKey, input: { on: boolean; limits: Limits }): Promise<void> {
  const defs = RULES[key].limits; const limits: Limits = {};
  for (const d of defs) { const v = input.limits[d.key]; if (v === undefined || !Number.isInteger(v) || v < d.min || v > d.max) throw fieldError(`limits.${d.key}`, `${d.label}: enter a number from ${d.min} to ${d.max}.`); limits[d.key] = v; }
  const first = defs.find((d) => d.key === 'count') ?? defs.find((d) => d.key === 'days')!; if (limits.strong! <= limits[first.key]!) throw fieldError('limits.strong', `Strong has to be more than ${limits[first.key]}.`);
  const before = (await signalRules()).find((r) => r.key === key)!;
  await query(`insert into pc_signal_rule (key, limits, is_on, updated_by_name, updated_at) values ($1,$2,$3,$4,$5) on conflict (key) do update set limits = excluded.limits, is_on = excluded.is_on, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`, [key, JSON.stringify(limits), input.on, o.user.name, now()]);
  await consoleAudit(o, { action: 'signal.rule', area: 'signals', target: key, summary: `Changed when agencies show the sign: ${RULES[key].title}.`, before: { on: before.on, limits: Object.fromEntries(before.limits.map((x) => [x.key, x.value])) }, after: { on: input.on, limits } }); await evaluateSignals(key);
}

// Yours, and strong ones that nobody has taken. What was called about or put off stays quiet until its day.
addWaiting('signals', { label: 'Agency signals', needs: ACTS, read: async (o) => {
  const today = TODAY(); const rows = await query<Row>(`${SELECT} where s.closed_on is null and ${REAL} and ($1::uuid is null or s.agency_id = $1) and (s.snoozed_until is null or s.snoozed_until <= $2) and (s.assignee_id is not null or s.strong) order by s.since`, [o.scopeAgencyId, today]);
  return rows.map((r) => ({ key: `signal:${r.id}`, group: 'now' as const, title: `${RULES[r.key].title}: ${r.agency}`, why: r.said, to: `/console/signals?agency=${r.agency_id}`, agencyId: r.agency_id, agency: r.agency, since: r.since, owner: r.assignee_name, ownerId: r.assignee_id, tone: r.strong ? 'bad' as const : 'warn' as const }));
} });

let timer: Job | null = null;
/** Once a day, by the first server that asks. Whoever comes later sees that the day is done. */
export async function nightlySignals(): Promise<void> { await onOneServer('agency signals', () => across('jobs', async () => { if (!(await query(`select 1 from pc_signal_run where ran_on = $1`, [TODAY()])).length) await evaluateSignals(); })); }

type P = { Params: { signal: string } };
export async function signalRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return; timer = every(() => { nightlySignals().catch(logFailure('Agency signals')); }, 30 * 60_000); });
  const note = z.string().trim().min(3, 'Note is required.').max(1000); const idOf = (request: FastifyRequest<P>) => z.uuid().parse(request.params.signal); const root = '/api/console/signals';
  app.get(root, async (request) => signalPage(await requireOperator(request)));
  app.get<{ Params: { id: string } }>('/api/console/agencies/:id/signals', async (request) => { const o = await requireOperator(request); const id = z.uuid().parse(request.params.id); assertAgencyScope(o, id); return { signals: await signalsOf(id) }; });
  app.post<P>(`${root}/:signal/called`, async (request) => { const o = await requireOperator(request); await called(o, idOf(request), z.object({ note }).parse(request.body).note); return { ok: true }; });
  app.post<P>(`${root}/:signal/snooze`, async (request) => { const o = await requireOperator(request); const b = z.object({ until: z.iso.date('Day is required.'), note }).parse(request.body); await snooze(o, idOf(request), b.until, b.note); return { ok: true }; });
  app.post<P>(`${root}/:signal/assign`, async (request) => { const o = await requireOperator(request); const b = z.object({ to: z.string().max(200).nullable(), note: z.string().trim().max(1000).nullish() }).parse(request.body); await assign(o, idOf(request), b.to, b.note || null); return { ok: true }; });
  app.put<{ Params: { key: string } }>(`${root}/rules/:key`, async (request) => { const o = await requireOperator(request, 'operations.manage'); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); const key = z.enum(SIGNALS as [SignalKey, ...SignalKey[]]).parse(request.params.key); await saveRule(o, key, z.object({ on: z.boolean(), limits: z.record(z.string(), z.number()) }).parse(request.body)); return { ok: true }; });
}
