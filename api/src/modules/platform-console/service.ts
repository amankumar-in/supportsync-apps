// The service as a promise: planned maintenance, how fast and how often it answers against targets, who is on call, and restore drills.
// Precedents: Atlassian Statuspage (scheduled maintenance), Google's SRE workbook (targets measured from real requests), PagerDuty (escalation until somebody answers).
import { publicBaseUrl } from '../scheduling/access.js';
import { button, mailIn } from '../messaging/mail.js';
import { query } from '../../db/client.js';
import { across, inAgency } from '../../db/scope.js';
import { count } from '../../lib/words.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';
import { switchedOff } from './switches.js';

registerDdl(
  `create table if not exists pc_maintenance (id uuid primary key default gen_random_uuid(), title text not null, text text, starts_at timestamptz not null, ends_at timestamptz not null, closed boolean not null default false, state text not null default 'planned', ended_at timestamptz, made_by_name text not null, made_at timestamptz not null)`,
  `create table if not exists pc_latency (hour timestamptz not null, kind text not null, upto integer not null, n integer not null)`, `create index if not exists pc_latency_hour_idx on pc_latency (hour, kind)`,
  `create table if not exists pc_minute (minute timestamptz primary key)`,
  `create table if not exists pc_drill (id uuid primary key default gen_random_uuid(), kind text not null, started_at timestamptz not null, ready_at timestamptz not null, restored_to timestamptz not null, wanted_at timestamptz not null, target_hours numeric not null, target_minutes numeric not null, met boolean not null, notes text, owner_id text, corrected_at timestamptz, correction text, made_by_name text not null, made_at timestamptz not null)`,
);

// ---------- Targets ----------
/** The figures of the research. None binds before somebody confirms it, and only an agreement with an agency makes one a promise. */
export const TARGETS = {
  read_p95_ms: { label: 'Reading, 95 of 100 requests', unit: 'ms', standard: 500 }, read_p99_ms: { label: 'Reading, 99 of 100 requests', unit: 'ms', standard: 1500 },
  available_percent: { label: 'Available in a month', unit: '%', standard: 99.5 }, triage_minutes: { label: 'Critical alert answered', unit: 'minutes', standard: 60 },
  restore_hours: { label: 'Running again after a disaster', unit: 'hours', standard: 8 }, loss_minutes: { label: 'Data lost in a disaster, at most', unit: 'minutes', standard: 15 },
} as const;
export type TargetKey = keyof typeof TARGETS; type Kept = Partial<Record<TargetKey, { value: number; confirmed_by: string | null; confirmed_at: string | null }>>;
const kept = async (key: string): Promise<unknown> => (await query<{ value: unknown }>(`select value from pc_pack_setting where key = $1`, [key]))[0]?.value;
const keep = (key: string, value: unknown) => query(`insert into pc_pack_setting (key, value, updated_at) values ($1,$2,$3) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`, [key, JSON.stringify(value), now()]);
export async function targets(): Promise<Record<TargetKey, { value: number; confirmed_by: string | null; confirmed_at: string | null }>> { const own = ((await kept('service_targets')) ?? {}) as Kept; return Object.fromEntries((Object.keys(TARGETS) as TargetKey[]).map((k) => [k, own[k] ?? { value: TARGETS[k].standard, confirmed_by: null, confirmed_at: null }])) as Record<TargetKey, { value: number; confirmed_by: string | null; confirmed_at: string | null }>; }
export async function saveTarget(o: Operator, key: TargetKey, value: number, confirmed: boolean): Promise<void> {
  if (!(value > 0) || (key === 'available_percent' && value > 100)) throw badRequest('Enter a figure above zero.'); const before = await targets(); const after = { ...before, [key]: { value, confirmed_by: confirmed ? o.user.name : null, confirmed_at: confirmed ? now().toISOString() : null } };
  await keep('service_targets', after); await consoleAudit(o, { action: 'service.target', area: 'operations', summary: `Set the target "${TARGETS[key].label}" to ${value} ${TARGETS[key].unit}${confirmed ? ', confirmed' : ', not confirmed'}.`, before: before[key], after: after[key] });
}

// ---------- How fast ----------
/** Upper ends of the steps in which times are counted. The last one stands for everything longer. */
const STEPS = [25, 50, 100, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10_000, 1_000_000]; let counted = new Map<string, number>();
const READING = /\/(query|aggregate|lookup|ids)$/; const FILES = /export|download|\/file|\/pdf|\/blob|\/print|calendar\/feeds|\/live$/;
/** Counts one answered request. Files and sign-in are left out: their time says nothing about reading a page. */
export function countTime(method: string, route: string, status: number, ms: number): void {
  if (!route.startsWith('/api/') || route.startsWith('/api/auth') || FILES.test(route) || status >= 500) return; const kind = method === 'GET' || READING.test(route) ? 'read' : 'write'; const step = STEPS.find((s) => ms <= s) ?? STEPS.at(-1)!; const k = `${kind}|${step}`; counted.set(k, (counted.get(k) ?? 0) + 1);
}
export async function flushTimes(): Promise<void> { const list = [...counted]; counted = new Map(); const hour = new Date(Math.floor(now().getTime() / 3_600_000) * 3_600_000); for (const [k, n] of list) { const [kind, upto] = k.split('|'); await query(`insert into pc_latency (hour, kind, upto, n) values ($1,$2,$3,$4)`, [hour, kind, Number(upto), n]); } }
/** The time within which this share of requests was answered: the upper end of its step, so the figure is never better than what happened. */
export function percentile(steps: Array<{ upto: number; n: number }>, share: number): number | null { const rows = [...steps].sort((a, b) => a.upto - b.upto); const all = rows.reduce((s, r) => s + r.n, 0); if (!all) return null; let sum = 0; for (const r of rows) { sum += r.n; if (sum >= all * share) return r.upto; } return rows.at(-1)!.upto; }

// ---------- How often it answers ----------
/** One line for each minute in which a server was at work and reached the database. */
export const markMinute = () => query(`insert into pc_minute (minute) values (date_trunc('minute', $1::timestamptz)) on conflict do nothing`, [now()]);
/** The share of the last 30 days in which the service answered. Announced maintenance counts neither way. A window shorter than 30 days starts with the first minute ever measured. */
export async function availability(days = 30): Promise<{ percent: number | null; minutes_down: number; since: Date | null }> {
  const to = new Date(Math.floor(now().getTime() / 60_000) * 60_000 - 60_000); const [first] = await query<{ at: Date | null }>(`select min(minute) as at from pc_minute`); if (!first?.at) return { percent: null, minutes_down: 0, since: null };
  const from = new Date(Math.max(new Date(first.at).getTime(), to.getTime() - days * 86_400_000)); if (from >= to) return { percent: null, minutes_down: 0, since: from };
  const [r] = await query<{ all: number; up: number }>(`with m as (select g as minute from generate_series($1::timestamptz, $2::timestamptz, interval '1 minute') g where not exists (select 1 from pc_maintenance x where x.state <> 'cancelled' and g >= x.starts_at and g < coalesce(x.ended_at, x.ends_at))) select count(*)::int as all, count(p.minute)::int as up from m left join pc_minute p on p.minute = m.minute`, [from, to]);
  return { percent: r!.all ? Math.floor((r!.up / r!.all) * 100_000) / 1000 : null, minutes_down: r!.all - r!.up, since: from };
}

// ---------- Maintenance ----------
export interface Window { id: string; title: string; text: string | null; starts_at: Date; ends_at: Date; closed: boolean; state: 'planned' | 'done' | 'cancelled'; ended_at: Date | null }
/** How long before its start everybody signed in sees it. */
const AHEAD_HOURS = 72; let held: { at: number; notice: Notice } | null = null;
export interface Notice { maintenance: Array<Pick<Window, 'id' | 'title' | 'text' | 'starts_at' | 'ends_at' | 'closed'> & { now: boolean }>; incidents: Array<{ id: string; title: string; agencies: string[] | null; severity: number }> }
/** What every page asks: read from the database at most twice a minute on each server. */
export async function serviceNotice(): Promise<Notice> {
  if (held && Date.now() - held.at < 30_000) return held.notice; const at = now();
  const notice = await across('controls', async () => {
    const rows = await query<Window>(`select * from pc_maintenance where state = 'planned' and starts_at < $1 and ends_at > $2 order by starts_at`, [new Date(at.getTime() + AHEAD_HOURS * 3_600_000), at]);
    const open = await query<{ id: string; title: string; everyone: boolean; agencies: string[]; severity: number }>(`select id, title, everyone, agencies, severity from pc_incident where state <> 'resolved' and severity <= 2 order by severity, started_at`);
    return { maintenance: rows.map((r) => ({ id: r.id, title: r.title, text: r.text, starts_at: r.starts_at, ends_at: r.ends_at, closed: r.closed, now: new Date(r.starts_at) <= at })), incidents: open.map((i) => ({ id: i.id, title: i.title, agencies: i.everyone ? null : i.agencies, severity: i.severity })) };
  });
  held = { at: Date.now(), notice }; return notice;
}
export const forgetNotice = () => { held = null; };
/** The same for one agency: an incident of others is not named. */
export async function noticeFor(agencyId: string | null) { const n = await serviceNotice(); const off = await switchedOff('read_only', agencyId); return { read_only: off !== null, maintenance: n.maintenance, incidents: n.incidents.filter((i) => i.agencies === null || (agencyId !== null && i.agencies.includes(agencyId))).map(({ id, title, severity }) => ({ id, title, severity })) }; }
/** While a window that closes the app is running nobody works in it, so that nothing is lost. The answer says when it ends. */
export async function closedNow(): Promise<{ ends_at: Date; title: string } | null> { const n = await serviceNotice(); const at = now(); return n.maintenance.find((m) => m.closed && new Date(m.starts_at) <= at && new Date(m.ends_at) > at) ?? null; }

export const listWindows = () => query<Window>(`select * from pc_maintenance order by starts_at desc limit 200`);
/** The incident contacts of every agency hear of planned maintenance by email, because they plan the work around it. */
async function tellEveryone(subject: string, body: (zone: string) => string): Promise<number> { const { tellContacts } = await import('../compliance/outages.js'); let n = 0; for (const a of await query<{ id: string; timezone: string }>(`select id, timezone from agency where status <> 'closed' and settings->'platform'->>'company' is distinct from 'true'`)) n += await inAgency(a.id, () => tellContacts(a.id, subject, body(a.timezone))); return n; }
const moment = (at: Date, zone: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(at);
export async function planWindow(o: Operator, i: { id?: string | null; title: string; text?: string | null; starts_at: string; ends_at: string; closed: boolean }): Promise<string> {
  const from = new Date(i.starts_at); const to = new Date(i.ends_at); if (to <= from) throw badRequest('The end must be after the start.'); if (to <= now()) throw badRequest('This maintenance has already ended.'); if (to.getTime() - from.getTime() > 24 * 3_600_000) throw badRequest('Plan at most 24 hours.');
  const v = [i.title.trim(), i.text?.trim() || null, from, to, i.closed]; let id = i.id ?? null;
  if (id) { const [x] = await query(`update pc_maintenance set title = $2, text = $3, starts_at = $4, ends_at = $5, closed = $6 where id = $1 and state = 'planned' returning id`, [id, ...v]); if (!x) throw notFound('Maintenance'); }
  else id = (await query<{ id: string }>(`insert into pc_maintenance (title, text, starts_at, ends_at, closed, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [...v, o.user.name, now()]))[0]!.id;
  forgetNotice(); const told = await tellEveryone(`SupportSync: planned maintenance`, (zone) => `${i.title.trim()}\n\nFrom ${moment(from, zone)} to ${moment(to, zone)}.\n${i.closed ? 'The app will be closed during this time.' : 'Some pages may be slow during this time.'}${i.text?.trim() ? `\n\n${i.text.trim()}` : ''}`);
  await consoleAudit(o, { action: 'maintenance.plan', area: 'operations', target: id, summary: `Planned the maintenance "${i.title.trim()}"${i.closed ? ', during which the app is closed' : ''}. ${told} incident contacts emailed.` }); return id;
}
export async function endWindow(o: Operator, id: string, how: 'done' | 'cancelled'): Promise<void> { const at = now(); const [x] = await query<Window>(`update pc_maintenance set state = $2, ended_at = $3 where id = $1 and state = 'planned' returning *`, [id, how, at]); if (!x) throw notFound('Maintenance'); if (how === 'done' && new Date(x.starts_at) > at) await query(`update pc_maintenance set state = 'cancelled' where id = $1`, [id]); forgetNotice(); await consoleAudit(o, { action: `maintenance.${how}`, area: 'operations', target: id, summary: `${how === 'done' ? 'Ended' : 'Cancelled'} the maintenance "${x.title}".` }); }
/** A window whose time is over has ended, whether or not somebody said so. */
export const endOldWindows = () => query(`update pc_maintenance set state = 'done', ended_at = ends_at where state = 'planned' and ends_at < $1`, [now()]);

// ---------- On call ----------
export interface OnCall { people: Array<{ user_id: string; phone: string | null }>; again_minutes: number }
export async function onCall(): Promise<OnCall> { return { people: [], again_minutes: 15, ...((await kept('on_call')) as Partial<OnCall> | undefined) }; }
export async function saveOnCall(o: Operator, i: OnCall): Promise<void> {
  const { normalizePhone } = await import('../../platform/engine.js'); const people = i.people.map((p) => ({ user_id: p.user_id, phone: p.phone?.trim() ? normalizePhone(p.phone) : null }));
  if (people.some((p, n) => i.people[n]!.phone?.trim() && !/^\+1\d{10}$/.test(p.phone ?? ''))) throw badRequest('Enter a US mobile number with its area code.'); const known = new Set((await query<{ user_id: string }>(`select user_id from platform_admin`)).map((r) => r.user_id)); if (people.some((p) => !known.has(p.user_id))) throw badRequest('Choose an Operator.');
  await keep('on_call', { people, again_minutes: i.again_minutes }); await consoleAudit(o, { action: 'service.on_call', area: 'operations', summary: `Set ${count(people.length, 'person', 'people')} on call.` });
}
/** A critical alert that nobody took goes to the next person on call, then around again, by text and email, day and night. */
export async function callOut(): Promise<number> {
  const plan = await onCall(); if (!plan.people.length) return 0; const at = now(); let told = 0; const [company] = await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`); if (!company) return 0;
  for (const a of await query<{ id: string; title: string; calls: number }>(`select id, title, calls from pc_alert where state = 'open' and severity = 1 and (called_at is null or called_at < $1)`, [new Date(at.getTime() - plan.again_minutes * 60_000)])) {
    const [mine] = await query(`update pc_alert set calls = calls + 1, called_at = $2 where id = $1 and calls = $3 returning id`, [a.id, at, a.calls]); if (!mine) continue; const who = plan.people[a.calls % plan.people.length]!; const [u] = await query<{ email: string }>(`select email from "user" where id = $1`, [who.user_id]); const { queueOutbox } = await import('../scheduling/tables.js');
    if (who.phone) await queueOutbox({ agencyId: company.id, channel: 'sms', to: who.phone, kind: 'operator_alert', meta: { staff: true }, at, body: `SupportSync, critical: ${a.title}. Acknowledge it in the console.` });
    if (u) await queueOutbox({ agencyId: company.id, channel: 'email', to: u.email, kind: 'operator_alert', meta: { staff: true }, at, subject: `Critical alert: ${a.title}`, body: mailIn('en', a.title, 'You are on call. Please acknowledge this critical alert.', button('Acknowledge alert', `${publicBaseUrl()}/console/health`), `If nobody acknowledges it within ${plan.again_minutes} minutes, we’ll contact the next person on call.`) }); told++;
  }
  return told;
}

// ---------- Restore drills ----------
export interface DrillInput { kind: 'database' | 'files' | 'full'; started_at: string; ready_at: string; wanted_at: string; restored_to: string; notes?: string | null; owner_id?: string | null }
export async function recordDrill(o: Operator, i: DrillInput): Promise<{ id: string; met: boolean; hours: number; lost_minutes: number }> {
  const [start, ready, wanted, got] = [i.started_at, i.ready_at, i.wanted_at, i.restored_to].map((x) => new Date(x)) as [Date, Date, Date, Date]; if (ready <= start) throw badRequest('The restored copy was ready after the start.'); if (ready > now()) throw badRequest('Record the drill when it is finished.'); if (got > wanted) throw badRequest('The restored data cannot be newer than the moment you wanted to restore.');
  const t = await targets(); const hours = (ready.getTime() - start.getTime()) / 3_600_000; const lost = (wanted.getTime() - got.getTime()) / 60_000; const met = hours <= t.restore_hours.value && lost <= t.loss_minutes.value; if (!met && !i.owner_id) throw badRequest('The drill missed a target. Choose who corrects it.');
  const [r] = await query<{ id: string }>(`insert into pc_drill (kind, started_at, ready_at, wanted_at, restored_to, target_hours, target_minutes, met, notes, owner_id, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`, [i.kind, start, ready, wanted, got, t.restore_hours.value, t.loss_minutes.value, met, i.notes?.trim() || null, met ? null : i.owner_id, o.user.name, now()]);
  await consoleAudit(o, { action: 'drill.record', area: 'operations', target: r!.id, summary: `Recorded a restore drill: ready after ${hours.toFixed(1)} hours, ${Math.round(lost)} minutes of data lost, ${met ? 'within the targets' : 'a target missed'}.` }); return { id: r!.id, met, hours, lost_minutes: lost };
}
export async function correctDrill(o: Operator, id: string, text: string): Promise<void> { const [x] = await query(`update pc_drill set corrected_at = $2, correction = $3 where id = $1 and not met and corrected_at is null returning id`, [id, now(), text.trim()]); if (!x) throw notFound('Open correction'); await consoleAudit(o, { action: 'drill.correct', area: 'operations', target: id, summary: 'Finished the correction after a restore drill.' }); }
export const listDrills = () => query(`select d.*, u.name as owner, extract(epoch from (ready_at - started_at))::float / 3600 as hours, extract(epoch from (wanted_at - restored_to))::float / 60 as lost_minutes from pc_drill d left join "user" u on u.id = d.owner_id order by d.started_at desc limit 100`);
/** What the alerts ask: a missed target that nobody corrected, and a quarter without a drill once a real agency works here. */
export async function drillProblems(): Promise<Array<{ key: string; title: string; assignee: string | null }>> {
  const out = (await query<{ id: string; owner_id: string | null }>(`select id, owner_id from pc_drill where not met and corrected_at is null`)).map((d) => ({ key: `drill:${d.id}`, title: 'A restore drill missed its target', assignee: d.owner_id }));
  const [r] = await query<{ real: boolean; last: Date | null }>(`select exists (select 1 from agency where settings #>> '{platform,kind}' = 'production' and status <> 'closed') as real, (select max(started_at) from pc_drill) as last`); if (r!.real && (!r!.last || new Date(r!.last).getTime() < now().getTime() - 92 * 86_400_000)) out.push({ key: 'drill_due', title: r!.last ? 'The last restore drill is more than a quarter old' : 'No restore drill is on record', assignee: null }); return out;
}

// ---------- The page ----------
export async function serviceLevels() {
  const day = new Date(now().getTime() - 86_400_000); const rows = await query<{ kind: string; upto: number; n: number }>(`select kind, upto, sum(n)::int as n from pc_latency where hour > $1 group by 1, 2`, [day]); const of = (kind: string) => rows.filter((r) => r.kind === kind); const reads = of('read'); const [triage] = await query<{ worst: number | null; n: number }>(`select max(extract(epoch from (coalesce(acked_at, closed_at) - first_at)) / 60)::float as worst, count(*)::int as n from pc_alert where severity = 1 and first_at > $1 and coalesce(acked_at, closed_at) is not null`, [new Date(now().getTime() - 30 * 86_400_000)]); const [drill] = await query<{ hours: number; lost: number }>(`select extract(epoch from (ready_at - started_at))::float / 3600 as hours, extract(epoch from (wanted_at - restored_to))::float / 60 as lost from pc_drill order by started_at desc limit 1`); const up = await availability(); const t = await targets();
  const got: Record<TargetKey, number | null> = { read_p95_ms: percentile(reads, 0.95), read_p99_ms: percentile(reads, 0.99), available_percent: up.percent, triage_minutes: triage!.n ? Math.ceil(triage!.worst!) : null, restore_hours: drill ? Math.round(drill.hours * 10) / 10 : null, loss_minutes: drill ? Math.round(drill.lost) : null }; const over: Record<TargetKey, string> = { read_p95_ms: 'Last 24 hours', read_p99_ms: 'Last 24 hours', available_percent: 'Last 30 days', triage_minutes: 'Longest in 30 days', restore_hours: 'Last restore drill', loss_minutes: 'Last restore drill' };
  return { levels: (Object.keys(TARGETS) as TargetKey[]).map((key) => ({ key, label: TARGETS[key].label, unit: TARGETS[key].unit, ...t[key], measured: got[key], period: over[key], met: got[key] === null ? null : key === 'available_percent' ? got[key]! >= t[key].value : got[key]! <= t[key].value })), writes: { p95: percentile(of('write'), 0.95), p99: percentile(of('write'), 0.99) }, minutes_down: up.minutes_down, on_call: await onCall() };
}
/** Once a day: old figures go. */
export const forgetOldTimes = async () => { await query(`delete from pc_latency where hour < $1`, [new Date(now().getTime() - 90 * 86_400_000)]); await query(`delete from pc_minute where minute < $1`, [new Date(now().getTime() - 400 * 86_400_000)]); };
