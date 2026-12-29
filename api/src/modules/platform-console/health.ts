// How the product is doing: the server, its queues, each agency's connections, the audit chains, storage and errors. It holds counts, codes and times and
// never a name, a message or a record's content. Each rule below that finds something opens one alert, which closes by itself when the cause is gone.
// Precedents: Datadog monitors (one open alert per cause, recovery), PagerDuty (acknowledge, assign, incident).
import { publicBaseUrl } from '../scheduling/access.js';
import { button, mailIn } from '../messaging/mail.js';
import { agesOfKeys } from '../../platform/keys.js';
import { randomBytes } from 'node:crypto';
import { listsToCompare } from './processors.js';
import { checkAuditChain, linkNewEntries } from '../../platform/audit-chain.js';
import { checkAiLog } from '../ai/log.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { query, queryAs } from '../../db/client.js';
import { inAgency, operatorWork } from '../../db/scope.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { env } from '../../env.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { failing, isRare, links, TOO_MANY } from '../integrations/links.js';
import { noteRelease, releasesWithoutNote } from './operations.js';
import { consoleAudit, verifyConsoleAudit, type Operator } from './access.js';
import { callOut, countTime, drillProblems, endOldWindows, flushTimes, forgetOldTimes, markMinute } from './service.js';
import { every, type Job } from '../../lib/jobs.js';
import { AWAY_WORDS, type AwayWhy } from '../assistant/away.js';

registerDdl(
  `create table if not exists pc_backup (id bigserial primary key, kind text not null, ok boolean not null, detail text, at timestamptz not null)`,
  `create table if not exists pc_traffic (hour timestamptz not null, route text not null, agency_id uuid, n integer not null, failed integer not null, slow integer not null, ms bigint not null, worst integer not null)`, `create index if not exists pc_traffic_hour_idx on pc_traffic (hour, route)`,
  `create table if not exists pc_server_error (id bigserial primary key, at timestamptz not null, route text not null, agency_id uuid, kind text not null, code text, place text, reference text)`, `alter table pc_server_error add column if not exists reference text`, `create index if not exists pc_server_error_reference on pc_server_error (reference)`, `create index if not exists pc_server_error_at_idx on pc_server_error (at desc)`,
  `create table if not exists pc_beat (process text primary key, started_at timestamptz not null, seen_at timestamptz not null, release text, memory_mb integer, lag_ms integer)`,
  `create table if not exists pc_check (name text not null, agency_id uuid, ok boolean not null, n integer, detail text, at timestamptz not null)`, `create unique index if not exists pc_check_idx on pc_check (name, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid))`,
  `create table if not exists pc_alert (id uuid primary key default gen_random_uuid(), key text not null, agency_id uuid references agency(id) on delete cascade, severity integer not null, title text not null, n integer, state text not null default 'open', first_at timestamptz not null, last_at timestamptz not null, acked_by_name text, acked_at timestamptz, assignee_id text, incident_id uuid, closed_at timestamptz, closed_by_name text)`,
  `alter table pc_alert add column if not exists calls integer not null default 0`, `alter table pc_alert add column if not exists called_at timestamptz`,
  `create unique index if not exists pc_alert_open_idx on pc_alert (key, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) where state <> 'closed'`,
);
export const SLOW_MS = 2000; const minutes = (n: number) => new Date(now().getTime() - n * 60_000); const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- What passes through the server ----------

type Bucket = { route: string; agency: string | null; n: number; failed: number; slow: number; ms: number; worst: number }; let buckets = new Map<string, Bucket>(); const starts = new WeakMap<FastifyRequest, number>(); const started = new Date(); const process_ = `${process.pid}-${started.getTime()}`;
/** The address pattern, never the address: an address can carry a record's ID or a search. */
const patternOf = (r: FastifyRequest) => (r.routeOptions?.url ? `${r.method} ${r.routeOptions.url}` : `${r.method} unknown`); const agencyIn = (r: FastifyRequest) => { const v = r.headers['x-agency-id']; return typeof v === 'string' && uuid.test(v) ? v : null; };
export function watchTraffic(app: FastifyInstance): void {
  app.addHook('onRequest', async (r) => { starts.set(r, Date.now()); });
  app.addHook('onResponse', async (r, reply) => { const route = patternOf(r); const agency = agencyIn(r); const ms = Date.now() - (starts.get(r) ?? Date.now()); const k = `${route}|${agency ?? ''}`; const b = buckets.get(k) ?? { route, agency, n: 0, failed: 0, slow: 0, ms: 0, worst: 0 }; b.n++; if (reply.statusCode >= 500) b.failed++; if (ms > SLOW_MS) b.slow++; b.ms += ms; b.worst = Math.max(b.worst, ms); buckets.set(k, b); countTime(r.method, r.routeOptions?.url ?? '', reply.statusCode, ms); });
}
/** The kind of a failure and the place in our code. Its message is left out: it can quote what a person typed. */
/** Short enough to read out on the phone, without letters that look like digits. */
export const newReference = (): string => { const set = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; const s = [...randomBytes(8)].map((b) => set[b % set.length]).join(''); return `${s.slice(0, 4)}-${s.slice(4)}`; };
export async function noteServerError(r: FastifyRequest, error: unknown, reference: string): Promise<void> { const e = error as Error & { code?: unknown }; const place = /\(?((?:src|dist)\/[^\s:)]+:\d+)/.exec(String(e?.stack ?? '').replace(process.cwd() + '/', ''))?.[1] ?? null; await queryAs('controls', `insert into pc_server_error (at, route, agency_id, kind, code, place, reference) values ($1,$2,(select id from agency where id = $3::uuid),$4,$5,$6,$7)`, [now(), patternOf(r), agencyIn(r), String(e?.name ?? 'Error').slice(0, 60), typeof e?.code === 'string' ? e.code.slice(0, 40) : null, place?.slice(0, 200) ?? null, reference]); }
export async function flushTraffic(): Promise<void> { const list = [...buckets.values()]; buckets = new Map(); const at = now(); const hour = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000); for (const b of list) await query(`insert into pc_traffic (hour, route, agency_id, n, failed, slow, ms, worst) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [hour, b.route, b.agency, b.n, b.failed, b.slow, Math.round(b.ms), b.worst]); }

// ---------- Queues and connections ----------

/** Waiting work that a background job should have taken by now. Late work means that the job does not run. */
const QUEUES: Array<{ key: string; name: string; late: number; sql: string }> = [
  { key: 'crisis', name: 'Messages to check for danger', late: 5, sql: `select agency_id, count(*)::int as n, count(*) filter (where created_at < $1)::int as late, min(created_at) as oldest from crisis_check where created_at <= $2 group by 1` },
  { key: 'messages', name: 'Texts and emails to send', late: 15, sql: `select agency_id, count(*)::int as n, count(*) filter (where coalesce(next_attempt_at, scheduled_at, created_at) < $1)::int as late, min(coalesce(next_attempt_at, scheduled_at, created_at)) as oldest from outbox_message where status = 'queued' and coalesce(next_attempt_at, scheduled_at, created_at) <= $2 group by 1` },
  { key: 'reports', name: 'Scheduled reports', late: 30, sql: `select agency_id, count(*)::int as n, count(*) filter (where next_run_at < $1)::int as late, min(next_run_at) as oldest from report_schedule where deleted_at is null and paused = false and next_run_at <= $2 group by 1` },
  { key: 'exports', name: 'Data exports', late: 60, sql: `select agency_id, count(*)::int as n, count(*) filter (where coalesce(started_at, decided_at, requested_at) < $1)::int as late, min(coalesce(started_at, decided_at, requested_at)) as oldest from data_export where state in ('queued', 'running') and requested_at <= $2 group by 1` },
  { key: 'imports', name: 'Imports', late: 60, sql: `select agency_id, count(*)::int as n, count(*) filter (where lease_until < $1)::int as late, min(started_at) as oldest from import_batch where status in ('running', 'undoing', 'checking') and created_at <= $2 group by 1` },
  { key: 'webhooks', name: 'Events for webhooks', late: 15, sql: `select d.agency_id, count(*)::int as n, count(*) filter (where d.next_at < $1)::int as late, min(d.next_at) as oldest from api_delivery d join api_webhook w on w.id = d.webhook_id where d.state = 'waiting' and w.state = 'on' and d.next_at <= $2 group by 1` },
  { key: 'api_loads', name: 'Load jobs of the API', late: 60, sql: `select agency_id, count(*)::int as n, count(*) filter (where created_at < $1)::int as late, min(created_at) as oldest from api_job where state in ('queued', 'running') and created_at <= $2 group by 1` },
  { key: 'migrations', name: 'Migrations', late: 60, sql: `select agency_id, count(*)::int as n, count(*) filter (where coalesce(lease_until, started_at) < $1)::int as late, min(started_at) as oldest from mig_run where status in ('running', 'undoing') and started_at <= $2 group by 1` },
];
interface QueueRow { key: string; name: string; agency_id: string; n: number; late: number; oldest: Date | null }
export async function queues(...input: Parameters<typeof readQueues>) { return operatorWork('figures', () => readQueues(...input)); }
async function readQueues(): Promise<QueueRow[]> { const out: QueueRow[] = []; for (const q of QUEUES) for (const r of await query<Omit<QueueRow, 'key' | 'name'>>(q.sql, [minutes(q.late), now()])) out.push({ key: q.key, name: q.name, ...r }); return out; }

// ---------- Checks that run once a day ----------

const check = (name: string, agencyId: string | null, ok: boolean, n: number | null, detail: string | null) => query(`insert into pc_check (name, agency_id, ok, n, detail, at) values ($1,$2,$3,$4,$5,$6) on conflict (name, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set ok = excluded.ok, n = excluded.n, detail = excluded.detail, at = excluded.at`, [name, agencyId, ok, n, detail, now()]);
/** A break in an agency's audit trail opens a critical incident at that agency, once for each place where the chain breaks (COMP-028). */
export async function brokenTrail(agencyId: string, c: { kind: 'missing' | 'changed' | 'order' | 'cut' | null; broken_at: string | number | null; entries: number }): Promise<void> {
  const { openDetectedIncident } = await import('../compliance/privacy.js');
  await inAgency(agencyId, () => openDetectedIncident(agencyId, { rule: 'audit_chain', rule_name: 'Audit trail check', severity: '1', category: 'other', same: `${c.kind}:${c.broken_at ?? 'end'}`,
    what_happened: 'The nightly check found that entries of the audit trail were changed or are missing. The check compares every entry with the one before it.', facts: [{ name: 'Check', value: { missing: 'An entry is missing', changed: 'An entry was changed', order: 'The order was changed', cut: 'Entries at the end are missing' }[c.kind ?? 'changed'] }, { name: 'First entry that does not match', value: String(c.broken_at ?? 'the end of the trail') }, { name: 'Entries checked', value: c.entries }] }));
}
/** The same for the log of the AI: its entries no longer give the sum that the audit trail holds. */
async function brokenAiLog(agencyId: string, l: { entries: number; broken: string | null }): Promise<void> {
  const { openDetectedIncident } = await import('../compliance/privacy.js');
  await inAgency(agencyId, () => openDetectedIncident(agencyId, { rule: 'ai_log', rule_name: 'AI activity log check', severity: '1', category: 'other', same: `${l.broken}`,
    what_happened: 'The nightly check found that entries of the AI activity log were changed or are missing. The check compares them with the sum kept in the audit trail.', facts: [{ name: 'Check', value: l.broken === 'missing' ? 'An entry is missing' : 'An entry was changed' }, { name: 'Entries checked', value: l.entries }] }));
}
/** The chains of the console, of go-live and of signatures are recomputed. One changed entry anywhere is the most serious alert there is. */
export async function dailyChecks(...input: Parameters<typeof runDailyChecks>) { return operatorWork('figures', () => runDailyChecks(...input)); }
async function runDailyChecks(): Promise<void> {
  const own = await verifyConsoleAudit(); await check('audit_chain', null, own.intact, own.entries, own.intact ? null : `Entry ${own.brokenAt}`); const { verifyAgencyChain } = await import('../documents/chain.js'); const { goLiveChains } = await import('./readiness/golive.js');
  for (const a of await query<{ id: string }>(`select id from agency`)) await inAgency(a.id, async () => { const c = await verifyAgencyChain(query, a.id); await check('signature_chain', a.id, c.ok, null, null); const g = await goLiveChains(a.id); await check('golive_chain', a.id, g.every((x) => x.intact), g.length, null); });
  const { verifyFiles } = await import('../planforms/library/watch.js'); const { retestForms } = await import('../planforms/library/work.js');
  const stored = await verifyFiles(); const tested = await retestForms(); const bad = [...stored.wrong, ...tested.wrong];
  await check('plan_forms', null, !bad.length, tested.checked, bad.length ? bad.slice(0, 10).join(', ') : null);
  const { reconcileExport } = await import('../export/agency-export.js');
  for (const a of await query<{ id: string }>(`select id from agency where status <> 'closed'`)) await inAgency(a.id, async () => { const wrong = await reconcileExport(a.id); await check('export_reconcile', a.id, !wrong.length, wrong.length, wrong.length ? wrong.join(', ') : null); });
  for (const a of await query<{ id: string }>(`select id from agency`)) { const log = await checkAiLog(a.id); await check('ai_log', a.id, log.intact, log.entries, log.broken); if (!log.intact) await brokenAiLog(a.id, log); const c = await checkAuditChain(a.id); await check('agency_audit_chain', a.id, c.intact, c.entries, c.intact ? null : `${c.kind} at entry ${c.broken_at ?? 'the end'}`); if (!c.intact) await brokenTrail(a.id, c); }
  const big = await query<{ t: string; bytes: string; rows: string }>(`select c.relname as t, pg_total_relation_size(c.oid) as bytes, greatest(c.reltuples, 0)::bigint as rows from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 2 desc limit 40`); await check('table_sizes', null, true, big.length, JSON.stringify(big.map((b) => [b.t, Number(b.bytes), Number(b.rows)]))); await query(`delete from pc_traffic where hour < $1`, [minutes(90 * 24 * 60)]); await query(`delete from pc_server_error where at < $1`, [minutes(30 * 24 * 60)]);
}

/** Writes a small file and reads it back, as every upload does. */
export async function checkFiles(): Promise<void> {
  const text = now().toISOString(); let why: string | null = null;
  try { const { mkdir, readFile, writeFile } = await import('node:fs/promises'); const path = await import('node:path'); await mkdir(env.UPLOAD_DIR, { recursive: true }); const f = path.join(env.UPLOAD_DIR, `.health-${process.pid}`); await writeFile(f, text); if (await readFile(f, 'utf8') !== text) why = 'different'; } catch (e) { why = String((e as { code?: string }).code ?? 'failed'); }
  await check('files', null, !why, null, why);
}
/** Whether the virus check still answers. While it does not, no file can be added anywhere, so it opens an alert. */
export async function checkVirusScanner(): Promise<void> {
  const { virusScanner } = await import('../documents/storage.js'); const s = virusScanner();
  if (!s.connected || !s.answers) { await query(`delete from pc_check where name = 'virus_check'`); return; } await check('virus_check', null, await s.answers(), null, null);
}

/** What the public status page may say about one part. An alert about one agency's own connection is not the service's: it counts when it is about the whole platform or two agencies.
 *  "working" needs a measurement of its own in the time given; without one the page says that it was not checked. */
export type Measured = 'working' | 'trouble' | 'unknown';
const PART_ALERTS: Record<string, RegExp> = { app: /^(server_errors|browser_errors|queue:(reports|exports|imports|migrations))$/, member_website: /^server_errors$/, messages: /^(queue:messages|link:(email|sms))$/, connections: /^link:(eligibility|claims|plan_files|partners)$/, files: /^check:files$/, assistant: /^(link:assistant|check:ai_service)$/ };
export async function measured(...input: Parameters<typeof runMeasured>) { return operatorWork('figures', () => runMeasured(...input)); }
async function runMeasured(): Promise<Record<string, Measured>> {
  const open = await query<{ key: string; all: boolean; n: number }>(`select key, bool_or(agency_id is null) as all, count(distinct agency_id)::int as n from pc_alert where state <> 'closed' group by key`);
  const [t] = await query<{ alive: boolean; files: boolean; messages: boolean; connections: boolean; assistant: boolean }>(`select exists (select 1 from pc_beat where seen_at > $1) as alive, exists (select 1 from pc_check where name = 'files' and ok and at > $2) as files,
    exists (select 1 from outbox_message where status in ('sent', 'delivered') and sent_at > $3 and coalesce(provider_id, '') not like 'SIM-%') as messages, exists (select 1 from o_claim_submission where deleted_at is null and transport not in ('simulator', 'manual') and status in ('transmitted', 'received', 'accepted') and sent_at > $3) as connections,
    exists (select 1 from assistant_run where status = 'done' and ended_at > $3) as assistant`, [minutes(5), minutes(15), minutes(24 * 60)]);
  const seen: Record<string, boolean> = { app: t!.alive, member_website: t!.alive, files: t!.files, messages: t!.messages, connections: t!.connections, assistant: t!.assistant };
  return Object.fromEntries(Object.entries(PART_ALERTS).map(([part, keys]) => [part, open.some((a) => keys.test(a.key) && (a.all || a.n >= 2)) ? 'trouble' : seen[part] ? 'working' : 'unknown']));
}

// ---------- Alerts ----------

interface Found { key: string; agency: string | null; severity: 1 | 2 | 3; title: string; n: number; assignee?: string | null }
async function findings(): Promise<Found[]> {
  const out: Found[] = []; for (const q of await queues()) if (q.late) out.push({ key: `queue:${q.key}`, agency: q.agency_id, severity: 2, title: `${q.name} are waiting too long`, n: q.late }); for (const l of await links()) { if (failing(l, isRare(l.key))) out.push({ key: `link:${l.key}`, agency: l.agency_id, severity: 2, title: `${l.name}: ${l.failed >= TOO_MANY ? 'failures in the last day' : 'the last try failed'}`, n: Math.max(1, l.failed) }); }
  for (const c of await query<{ name: string; agency_id: string | null; n: number | null; detail: string | null }>(`select name, agency_id, n, detail from pc_check where not ok`)) out.push({ key: `check:${c.name}`, agency: c.agency_id, severity: 1, title: { ai_service: AWAY_WORDS[c.detail as AwayWhy] ?? AWAY_WORDS.down, audit_chain: 'The console audit trail failed its integrity check', ai_log: 'The AI activity log of an agency failed its integrity check', agency_audit_chain: 'The audit log of an agency failed its integrity check', signature_chain: 'Signature events failed their integrity check', golive_chain: 'Go-live records failed their integrity check', files: 'Files can’t be saved and reopened', virus_check: 'The virus check does not answer, so no file can be added', plan_forms: 'A plan form in use failed its tests', export_reconcile: 'An export doesn’t match its records' }[c.name] ?? (c.name.startsWith('start:') ? `At the start of the server: ${c.detail}` : c.name), n: c.n ?? 1 });
  const [e] = await query<{ n: number }>(`select count(*)::int as n from pc_server_error where at > $1`, [minutes(15)]); if (e!.n >= 5) out.push({ key: 'server_errors', agency: null, severity: 1, title: 'Server errors in the last 15 minutes', n: e!.n }); const [c] = await query<{ n: number }>(`select count(*)::int as n from client_error where at > $1`, [minutes(60)]); if (c!.n >= 10) out.push({ key: 'browser_errors', agency: null, severity: 2, title: 'Screens that failed in the last hour', n: c!.n });
  const seen = await lastOutside(); if (seen && !seen.ok) out.push({ key: 'outside_down', agency: null, severity: 1, title: 'The outside monitor cannot reach SupportSync', n: 1 }); else if (seen && seen.at < minutes(60)) out.push({ key: 'outside_silent', agency: null, severity: 2, title: 'The outside monitor has not reported for an hour', n: 1 });
  for (const b of await lastBackups()) if (!b.ok || (b.kind === 'backup' && b.at < minutes(36 * 60))) out.push({ key: `backup:${b.kind}`, agency: null, severity: 1, title: b.kind === 'backup' ? (b.ok ? 'No backup in the last 36 hours' : 'The last backup failed') : 'The last restore test failed', n: 1 });
  for (const d of await query<{ agency_id: string; kind: string; waits: boolean }>(`select agency_id, kind, not is_on as waits from agency_domain where (is_on and not healthy) or ready_at is null`)) out.push({ key: `domain:${d.kind}:${d.waits ? 'setup' : 'records'}`, agency: d.agency_id, severity: d.waits ? 3 : 2, title: `${d.kind === 'email' ? 'An agency’s email domain' : 'An agency’s website address'} ${d.waits ? 'needs to be set up' : 'has wrong DNS records'}`, n: 1 });
  const [old] = await query<{ at: Date | null }>(`select max(at) as at from pc_check where name = 'audit_chain'`); const silent = await releasesWithoutNote(24); if (silent.length) out.push({ key: 'release_note', agency: null, severity: 3, title: 'A release has no release note', n: silent.length }); if (old?.at && old.at < minutes(36 * 60)) out.push({ key: 'daily_checks', agency: null, severity: 2, title: 'The daily checks did not run', n: 1 }); for (const l of await listsToCompare()) out.push({ key: 'service_list', agency: l.agency, severity: 3, title: l.title, n: 1 }); out.push(...(await (await import('./barriers.js')).barrierFindings())); out.push(...(await (await import('./upkeep.js')).upkeepFindings())); for (const d of await drillProblems()) out.push({ key: d.key, agency: null, severity: 2, title: d.title, n: 1, assignee: d.assignee }); return out;
}
/** One open alert for one cause. It is told once, and closes when the cause is gone. */
export async function evaluateAlerts(...input: Parameters<typeof runEvaluateAlerts>) { return operatorWork('figures', () => runEvaluateAlerts(...input)); }
async function runEvaluateAlerts(): Promise<{ opened: number; closed: number }> {
  const found = await findings(); let opened = 0; const at = now(); for (const f of found) { const made = await query<{ fresh: boolean }>(`insert into pc_alert (key, agency_id, severity, title, n, first_at, last_at, assignee_id) values ($1,$2,$3,$4,$5,$6,$6,$7) on conflict (key, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) where state <> 'closed' do update set n = excluded.n, last_at = excluded.last_at returning (xmax = 0) as fresh`, [f.key, f.agency, f.severity, f.title, f.n, at, f.assignee ?? null]); if (made[0]!.fresh) { opened++; if (f.severity === 1) await tellOperators(f.title); if (f.agency && f.key.startsWith('link:')) await tellAgency(f.agency, f.key.slice(5)); } }
  const open = await query<{ id: string; key: string; agency_id: string | null }>(`select id, key, agency_id from pc_alert where state <> 'closed'`); let closed = 0; for (const a of open) if (!found.some((f) => f.key === a.key && f.agency === a.agency_id)) { await query(`update pc_alert set state = 'closed', closed_at = $2 where id = $1`, [a.id, at]); closed++; } return { opened, closed };
}
/** The agency's own administrators hear about their connection once, when the alert opens. */
async function tellAgency(agencyId: string, key: string): Promise<void> { const { tellAdministrators } = await import('../integrations/service.js'); await tellAdministrators(agencyId, key); }
async function tellOperators(title: string): Promise<void> { const [company] = await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`); if (!company) return; const { queueOutbox } = await import('../scheduling/tables.js'); for (const p of await query<{ email: string }>(`select u.email from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where a.role = 'admin' or 'operations.manage' = any(coalesce(o.keys, '{}'))`)) await queueOutbox({ agencyId: company.id, channel: 'email', to: p.email, kind: 'operator_alert', meta: { staff: true }, at: now(), subject: `SupportSync alert: ${title}`, body: mailIn('en', title, 'This alert was just opened in System health.', button('Open System health', `${publicBaseUrl()}/console/health`)) }); }
export async function workAlert(o: Operator, id: string, input: { do: 'acknowledge' | 'assign' | 'close'; assignee_id?: string | null }): Promise<void> {
  const [a] = await query<{ title: string; state: string }>(`select title, state from pc_alert where id = $1`, [id]); if (!a) throw notFound('Alert'); if (a.state === 'closed') throw badRequest('This alert is closed.'); if (input.do === 'assign' && !(await query(`select 1 from platform_admin where user_id = $1`, [input.assignee_id ?? ''])).length) throw badRequest('Choose an Operator.');
  if (input.do === 'acknowledge') await query(`update pc_alert set state = 'acknowledged', acked_by_name = $2, acked_at = $3 where id = $1`, [id, o.user.name, now()]); else if (input.do === 'assign') await query(`update pc_alert set assignee_id = $2 where id = $1`, [id, input.assignee_id]); else await query(`update pc_alert set state = 'closed', closed_at = $2, closed_by_name = $3 where id = $1`, [id, now(), o.user.name]); await consoleAudit(o, { action: `alert.${input.do}`, area: 'operations', target: id, summary: `Alert "${a.title}": ${{ acknowledge: 'acknowledged', assign: 'assigned', close: 'closed' }[input.do]}.` });
}

/** What the backup job on the server says about itself: a backup made, or a restore of one tried (CONS-241). */
export async function reportBackup(input: { kind: 'backup' | 'restore_test'; ok: boolean; detail?: string | null }): Promise<void> {
  await query(`insert into pc_backup (kind, ok, detail, at) values ($1,$2,$3,$4)`, [input.kind, input.ok, input.detail ?? null, now()]);
}
/** What a monitor outside our own network sees (PLAT-205): it asks the public address every few minutes and tells us here. Our own measurements cannot say
 *  that nobody can reach us. Without one the console says "Not connected". */
export async function reportOutside(input: { up: boolean; detail?: string | null }): Promise<void> {
  await query(`insert into pc_backup (kind, ok, detail, at) values ('outside', $1, $2, $3)`, [input.up, input.detail ?? null, now()]); await query(`delete from pc_backup where kind = 'outside' and at < $1`, [minutes(30 * 24 * 60)]);
}
const lastBackups = () => query<{ kind: string; ok: boolean; detail: string | null; at: Date }>(`select distinct on (kind) kind, ok, detail, at from pc_backup where kind <> 'outside' order by kind, at desc`);
const lastOutside = async () => (await query<{ ok: boolean; detail: string | null; at: Date }>(`select ok, detail, at from pc_backup where kind = 'outside' order by at desc limit 1`))[0] ?? null;

// ---------- The page ----------

export async function overview() {
  const day = minutes(24 * 60); const [t] = await query<{ n: number; failed: number; slow: number; ms: number; worst: number }>(`select coalesce(sum(n), 0)::int as n, coalesce(sum(failed), 0)::int as failed, coalesce(sum(slow), 0)::int as slow, coalesce(sum(ms), 0)::float / greatest(sum(n), 1) as ms, coalesce(max(worst), 0)::int as worst from pc_traffic where hour > $1`, [day]); const [db] = await query<{ bytes: string; connections: number; max: number }>(`select pg_database_size(current_database()) as bytes, (select count(*)::int from pg_stat_activity where datname = current_database()) as connections, current_setting('max_connections')::int as max`);
  return {
    // Where data is kept, as the person who runs the server has set it (CONS-267). Not set is said as not confirmed.
    backups: await lastBackups(), outside: await lastOutside(),
    keys: await agesOfKeys(),
    locations: { servers: process.env.SERVER_LOCATION?.trim() || null, backups: process.env.BACKUP_LOCATION?.trim() || null },
    alerts: await query(`select x.*, a.name as agency, u.name as assignee, i.number as incident from pc_alert x left join agency a on a.id = x.agency_id left join "user" u on u.id = x.assignee_id left join pc_incident i on i.id = x.incident_id where x.state <> 'closed' or x.closed_at > $1 order by x.state = 'closed', x.severity, x.first_at desc limit 200`, [day]), servers: await query(`select * from pc_beat where seen_at > $1 order by started_at desc`, [day]), traffic: t, hours: await query(`select hour, sum(n)::int as n, sum(failed)::int as failed from pc_traffic where hour > $1 group by 1 order by 1`, [day]), database: { bytes: Number(db!.bytes), connections: db!.connections, max: db!.max },
    slowest: await query(`select route, sum(n)::int as n, sum(failed)::int as failed, round(sum(ms)::numeric / greatest(sum(n), 1))::int as average, max(worst)::int as worst from pc_traffic where hour > $1 group by 1 having sum(n) >= 3 or sum(failed) > 0 order by sum(failed) desc, 4 desc limit 25`, [day]), errors: await query(`select route, kind, code, place, count(*)::int as n, max(at) as last, (array_agg(reference order by at desc) filter (where reference is not null))[1:20] as numbers from pc_server_error where at > $1 group by 1, 2, 3, 4 order by last desc limit 50`, [minutes(7 * 24 * 60)]), screens: await query(`select path, kind, count(*)::int as n, max(at) as last, max(release) as release, (array_agg(reference order by at desc) filter (where reference is not null))[1:20] as numbers from client_error where at > $1 group by 1, 2 order by n desc limit 50`, [minutes(7 * 24 * 60)]),
    queues: await Promise.all((await queues()).map(async (q) => ({ ...q, agency: (await query<{ name: string }>(`select name from agency where id = $1`, [q.agency_id]))[0]?.name ?? '' }))), checks: await query(`select c.name, c.agency_id, a.name as agency, c.ok, c.n, c.at from pc_check c left join agency a on a.id = c.agency_id where c.name <> 'table_sizes' order by c.ok, c.name, a.name`), tables: JSON.parse((await query<{ detail: string }>(`select detail from pc_check where name = 'table_sizes'`))[0]?.detail ?? '[]') as Array<[string, number, number]>,
  };
}
/** Connections, storage and record counts of the agencies. Counts by kind of record only. */
export async function agencyHealth(...input: Parameters<typeof runAgencyHealth>) { return operatorWork('figures', () => runAgencyHealth(...input)); }
async function runAgencyHealth(agencyId: string | null) {
  const { allObjects } = await import('../../platform/registry.js'); const { tableOf } = await import('../../platform/ddl.js'); const names = new Map((await query<{ id: string; name: string }>(`select id, name from agency where ($1::uuid is null or id = $1) and settings->'platform'->>'company' is distinct from 'true' order by name`, [agencyId])).map((a) => [a.id, a.name])); const conn = await links(agencyId); const files = new Map((await query<{ agency_id: string; bytes: string; n: number }>(`select agency_id, sum(size) as bytes, count(*)::int as n from doc_blob where $1::uuid is null or agency_id = $1 group by 1`, [agencyId])).map((r) => [r.agency_id, r]));
  const rows = agencyId ? (await Promise.all(allObjects().map(async (o) => ({ label: o.plural, n: (await query<{ n: number }>(`select count(*)::int as n from ${tableOf(o)} where agency_id = $1 and deleted_at is null`, [agencyId]))[0]!.n })))).filter((r) => r.n).sort((a, b) => b.n - a.n) : [];
  return { agencies: [...names].map(([id, name]) => ({ id, name, bytes: Number(files.get(id)?.bytes ?? 0), files: files.get(id)?.n ?? 0, links: conn.filter((c) => c.agency_id === id) })), records: rows };
}
export async function beat(): Promise<void> { const at = Date.now(); await new Promise((r) => setTimeout(r, 0)); const lag = Date.now() - at; const release = (process.env.SOURCE_COMMIT ?? process.env.COOLIFY_COMMIT ?? '').slice(0, 9) || null; await noteRelease(release); await query(`insert into pc_beat (process, started_at, seen_at, release, memory_mb, lag_ms) values ($1,$2,$3,$4,$5,$6) on conflict (process) do update set seen_at = excluded.seen_at, memory_mb = excluded.memory_mb, lag_ms = excluded.lag_ms`, [process_, started, now(), release, Math.round(process.memoryUsage().rss / 1048576), lag]); }
let timer: Job | null = null; let last = '';
/** The daily checks are heavy. They wait until the server has been up for a while, and a server that starts again does not repeat those of today. */
const QUIET_SECONDS = 10 * 60;
async function checkedToday(today: string): Promise<boolean> { const [c] = await query<{ at: Date | null }>(`select max(at) as at from pc_check where name = 'audit_chain'`); return Boolean(c?.at && dayIn(DEFAULT_ZONE, c.at) === today); }
/** Every minute: traffic is written down and the server says it is there. Every five: alerts. Once a day: the checks. */
export function startHealthJobs(log: { error: (o: object, m: string) => void }): void { if (timer) return; let n = 0; const tick = async () => { try { await flushTraffic(); await flushTimes(); await beat(); await markMinute(); await endOldWindows(); await callOut(); await linkNewEntries(); const today = dayIn(DEFAULT_ZONE); if (last !== today && process.uptime() >= QUIET_SECONDS) { if (!(await checkedToday(today))) { await dailyChecks(); await forgetOldTimes(); await (await import('./readiness/assign.js')).remindOwners(); } last = today; } if (n++ % 5 === 0) { await checkFiles(); await checkVirusScanner(); await evaluateAlerts(); } } catch (e) { log.error({ error: (e as Error).message }, 'Health check failed'); } }; timer = every(tick, 60_000); }
