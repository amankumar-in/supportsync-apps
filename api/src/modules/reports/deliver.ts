// Scheduled delivery. Every recipient gets a copy that is made with their own role, caseload and hidden fields, so a schedule never shows anybody more than they
// could open themselves. Precedent: Salesforce report subscriptions ("run report as recipient") and Looker schedules.
import { button, mailIn } from '../messaging/mail.js';
import { mayExport } from '../../platform/record-rights.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { isCompanyAgency, moduleOn, staffPath } from '../platform-console/holdings.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { formatValue, type ExportFormat } from './export.js';
import { describeSchedule, nextRun, type ScheduleSpec } from './schedule.js';
import { MISCOUNTS } from './library-views.js';
import { exportDashboard, exportReport, runSaved, type ExportedFile } from './service.js';
import { ctxForUser, fullName, getDashboard, getReport, notify, queueEmail, type DashboardRow, type ReportRow } from './store.js';
import type { DashboardFilters } from './types.js';
import { keepSealed } from '../../platform/kept-files.js';
import { every, once, type Job } from '../../lib/jobs.js';

export interface Recipients { users?: string[]; roles?: string[] }
interface AlertState { /** From before every recipient had a figure of their own. */ met?: boolean; value?: number | null; people?: Record<string, boolean> }
export interface Dropped { id: string; name: string; why: string }
export interface ScheduleRow {
  id: string; agency_id: string; name: string; target_kind: 'report' | 'dashboard'; target_id: string; spec: ScheduleSpec; timezone: string; format: ExportFormat;
  recipients: Recipients; deliver_in_app: boolean; deliver_email: boolean; only_if_rows: boolean;
  alert: { measure: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number; repeat?: boolean } | null; alert_state: AlertState | null; dropped: Dropped[];
  filters: DashboardFilters | null; paused: boolean; next_run_at: string | null; last_run_at: string | null; last_status: string | null; owner_id: string;
}
type Target = { kind: 'report'; row: ReportRow } | { kind: 'dashboard'; row: DashboardRow };
type CopyStatus = 'sent' | 'skipped' | 'no_access' | 'failed';
interface Copy { status: CopyStatus; message: string | null; via: string[]; file?: ExportedFile; filePath?: string; met?: boolean }

const meets = (value: number, op: string, limit: number) => (op === 'gt' ? value > limit : op === 'gte' ? value >= limit : op === 'lt' ? value < limit : value <= limit);
const OP_TEXT: Record<string, string> = { gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' };

export const openTarget = async (ctx: Ctx, kind: 'report' | 'dashboard', id: string): Promise<Target> => (kind === 'dashboard' ? { kind, row: await getDashboard(ctx, id) } : { kind, row: await getReport(ctx, id) });

const nameOf = (target: Target): string => (target.kind === 'report' ? fullName(target.row) : target.row.name);

/** Who a schedule goes to today: the people named, and everybody who is active in the roles named. Without either it goes to its owner. */
export async function recipientsOf(agencyId: string, to: Recipients, ownerId: string): Promise<Array<{ id: string; name: string; email: string; active: boolean }>> {
  const users = to.users ?? []; const roles = to.roles ?? [];
  return query(
    `select m.user_id as id, u.name, u.email, m.status = 'active' as active from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
      where m.agency_id = $1 and (m.user_id = any($2::text[]) or (m.status = 'active' and (r.key = any($3::text[]) or exists (select 1 from staff_role s join role x on x.id = s.role_id where s.agency_id = m.agency_id and s.user_id = m.user_id and x.key = any($3::text[]) and (s.starts_on is null or s.starts_on <= agency_day($1, now())) and (s.ends_on is null or s.ends_on >= agency_day($1, now())))))) order by u.name`,
    [agencyId, users.length || roles.length ? users : [ownerId], roles],
  );
}

/** Why a person would get nothing: said while the schedule is set up, and to its owner when it starts later. Null when they can open it.
 *  Which records a report may read depends on the role alone, so with many people it is tried once for each role (`tried`). */
export async function whyNot(person: Ctx | null, kind: 'report' | 'dashboard', id: string, tried: Set<string> = new Set()): Promise<string | null> {
  if (!person) return 'No longer active';
  if (!person.can('reports.view')) return 'Role cannot open reports';
  try {
    const target = await openTarget(person, kind, id);
    if (target.kind === 'report' && target.row.kind === 'report' && !tried.has(person.role.id)) { await runSaved(person, target.row, { details: false }); tried.add(person.role.id); }
    return null;
  } catch (error) {
    if (!(error instanceof HttpError) || error.statusCode >= 500) throw error;
    return error.statusCode === 404 ? `The ${kind} is not shared with this person` : error.statusCode === 403 ? 'Role cannot open these records' : error.message;
  }
}

/** Makes one person's copy. Nothing here uses the owner's access. */
async function copyFor(person: Ctx, schedule: ScheduleRow, runId: string): Promise<Copy> {
  const target = await openTarget(person, schedule.target_kind, schedule.target_id); const title = nameOf(target); const none = { via: [] }; let alertLine: string | null = null;
  if (target.kind === 'report' && target.row.kind === 'report') {
    // Run without the file too: a role that may not download still learns that the report is there, and one that may not read the records is refused here.
    const check = await runSaved(person, target.row, { dashboard: schedule.filters, details: false }); if (check.missing) return { status: 'failed', message: check.missing.message, ...none };
    if (schedule.only_if_rows && !(check.recordCount ?? 0)) return { status: 'skipped', message: 'No records', ...none };
    if (schedule.alert) {
      const index = check.measures.findIndex((m) => m.id === schedule.alert!.measure); const measure = check.measures[Math.max(index, 0)]; const value = index >= 0 ? check.rows.find((r) => r.total)?.cells.total?.v[index] : null;
      const said = (n: number) => formatValue(n, measure?.format, measure?.decimals); const met = typeof value === 'number' && meets(value, schedule.alert.op, Number(schedule.alert.value));
      if (!met) return { status: 'skipped', message: `No alert: ${measure?.label ?? 'the measure'} is ${typeof value === 'number' ? said(value) : 'not available'}`, met, ...none };
      if (schedule.alert_state?.people?.[person.user.id] && !schedule.alert.repeat) return { status: 'skipped', message: 'Alert already sent. The measure hasn’t crossed back over the threshold since.', met, ...none };
      alertLine = `${measure?.label ?? 'The measure'} ${OP_TEXT[schedule.alert.op]} ${said(Number(schedule.alert.value))}: it is now ${said(value as number)}.`;
    }
  }
  let file: ExportedFile | undefined; let filePath: string | undefined;
  if (person.can('data.export') && (target.kind === 'dashboard' || target.row.kind === 'pack' || mayExport(person, target.row.definition.object))) {
    file = target.kind === 'dashboard' ? await exportDashboard(person, target.row, schedule.filters) : await exportReport(person, target.row, target.row.kind === 'pack' ? 'pdf' : schedule.format, { dashboard: schedule.filters, scheduled: true });
    // The file is kept on disk, outside the database, under the agency's own folder.
    const dir = path.resolve(env.UPLOAD_DIR, 'reports', schedule.agency_id);
    filePath = path.join(dir, `${runId}-${person.membership.id}.${file.format}`); await keepSealed(schedule.agency_id, filePath, file.buffer);
  }
  const via: string[] = []; const link = `/reports/runs/${runId}`;
  if (schedule.deliver_in_app) { await notify(schedule.agency_id, person.user.id, alertLine ? `Alert: ${title}` : `${title} is ready`, alertLine ?? `${describeSchedule(schedule.spec)}.`, link, alertLine ? 'alert' : 'report'); via.push('app'); }
  if (schedule.deliver_email) {
    // The email names neither the report nor a figure: staff type report names, and a name could hold a person's. It carries the link only.
    await queueEmail({ agencyId: schedule.agency_id, to: person.user.email, subject: alertLine ? 'A report alert was triggered' : 'A scheduled report is ready', body: mailIn('en', alertLine ? 'A report alert was triggered' : 'Your report is ready', alertLine ? 'A number you watch in SupportSync crossed the limit you set.' : 'A report that is scheduled for you in SupportSync is ready.', ...(target.kind !== 'dashboard' && MISCOUNTS[target.row.library_key ?? ''] ? [`${MISCOUNTS[target.row.library_key!]!.words} ${publicBaseUrl()}${MISCOUNTS[target.row.library_key!]!.to}`] : []), button('Open report', `${publicBaseUrl()}${staffPath(isCompanyAgency(person.agency), link)}`)), relatedId: runId, createdBy: schedule.owner_id, meta: { run_id: runId, schedule_id: schedule.id } });
    via.push('email');
  }
  return { status: 'sent', message: alertLine, via, file, filePath, met: schedule.alert ? true : undefined };
}

/** A schedule that stops working is told to its owner, or to the people who manage roles when the owner has left. Once, not at every run. */
async function tellFailure(schedule: ScheduleRow, owner: Ctx | null, message: string): Promise<void> {
  if (schedule.last_status === 'failed') return;
  const to = owner ? [owner.user.id] : (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'setup.roles' = any(held_permissions(m.agency_id, m.user_id))`, [schedule.agency_id])).map((r) => r.user_id);
  for (const id of to) await notify(schedule.agency_id, id, `Scheduled report not delivered: ${schedule.name}`, message, '/reports/schedules?tab=runs');
}

/** Runs one schedule now: a copy for every recipient, then the run history. Never throws: a failure becomes a failed run. */
export async function executeSchedule(schedule: ScheduleRow, trigger: { userId: string | null; userName: string } = { userId: null, userName: 'Schedule' }): Promise<{ runId: string; status: string; message: string | null }> {
  const started = now();
  const runs = await query<{ id: string }>(`insert into report_run (agency_id, schedule_id, target_kind, target_id, status, started_at, triggered_by, triggered_by_name) values ($1,$2,$3,$4,'running',$5,$6,$7) returning id`,
    [schedule.agency_id, schedule.id, schedule.target_kind, schedule.target_id, started, trigger.userId, trigger.userName]);
  const runId = runs[0]!.id; let targetName: string | null = null;
  const finish = async (status: string, message: string | null, delivered: Array<{ to: string; how: string }> = []) => {
    await query(`update report_run set status = $2, message = $3, finished_at = $4, delivered = $5, target_name = $6 where id = $1`, [runId, status, message, now(), JSON.stringify(delivered), targetName]);
    await query(`update report_schedule set last_run_at = $2, last_status = $3 where id = $1`, [schedule.id, started, status]);
    return { runId, status, message };
  };
  let owner: Ctx | null = null;
  try {
    owner = await ctxForUser(schedule.agency_id, schedule.owner_id);
    const stop = async (message: string) => { await tellFailure(schedule, owner, message); return finish('failed', message); };
    if (!owner) return await stop('The person who set up this schedule is no longer active in the agency. Someone else needs to take it over.');
    if (!owner.can('reports.view') || !owner.can('data.export')) return await stop('The owner’s role can no longer schedule reports.');
    try { targetName = nameOf(await openTarget(owner, schedule.target_kind, schedule.target_id)); } catch (error) { return await stop((error as Error).message); }

    const people = await recipientsOf(schedule.agency_id, schedule.recipients, schedule.owner_id); const met = { ...(schedule.alert_state?.people ?? {}) };
    const delivered: Array<{ to: string; how: string }> = []; const tally: Record<CopyStatus, number> = { sent: 0, skipped: 0, no_access: 0, failed: 0 }; const dropped: Dropped[] = []; let firstProblem: string | null = null; const tried = new Set<string>();
    for (const person of people) {
      let copy: Copy;
      try {
        const access = person.active ? await ctxForUser(schedule.agency_id, person.id) : null; const why = await whyNot(access, schedule.target_kind, schedule.target_id, tried);
        copy = why ? { status: 'no_access', message: why, via: [] } : await copyFor(access!, schedule, runId);
      } catch (error) { copy = { status: 'failed', message: (error as Error).message.slice(0, 500), via: [] }; }
      tally[copy.status] += 1;
      if (copy.status === 'no_access') dropped.push({ id: person.id, name: person.name, why: copy.message! });
      if (copy.status === 'failed') firstProblem ??= copy.message;
      if (copy.met !== undefined) met[person.id] = copy.met;
      delivered.push(...copy.via.map((how) => ({ to: person.name, how: how === 'app' ? 'in the app' : 'by email' })));
      await query(`insert into report_run_copy (agency_id, run_id, user_id, user_name, status, message, via, row_count, file_name, file_path, file_format, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [schedule.agency_id, runId, person.id, person.name, copy.status, copy.message, copy.via, copy.file?.rowCount ?? null, copy.file?.fileName ?? null, copy.filePath ?? null, copy.file?.format ?? null, now()]);
    }
    await query(`update report_schedule set dropped = $2, alert_state = $3 where id = $1`, [schedule.id, JSON.stringify(dropped), schedule.alert ? JSON.stringify({ people: met }) : null]);
    const before = new Set((schedule.dropped ?? []).map((d) => d.id)); const fresh = dropped.filter((d) => !before.has(d.id));
    if (fresh.length) await notify(schedule.agency_id, owner.user.id, `${count(fresh.length, 'recipient')} no longer ${fresh.length === 1 ? 'gets' : 'get'} ${targetName}`, fresh.slice(0, 10).map((d) => `${d.name}: ${d.why}`).join('. '), '/reports/schedules');
    const without = [tally.skipped ? `${tally.skipped} skipped` : null, tally.no_access ? `${tally.no_access} without access` : null, tally.failed ? `${tally.failed} failed` : null].filter(Boolean).join(', ') || null;
    if (tally.sent) return await finish('sent', without, delivered);
    if (tally.skipped) return await finish('skipped', without, delivered);
    return await stop(firstProblem ?? 'None of the recipients can open this report.');
  } catch (error) {
    return finish('failed', (error as Error).message.slice(0, 500));
  }
}

let timer: Job | null = null;
let running = false;

/** Runs every schedule that is due. One at a time; a schedule is moved to its next time before it runs so it can never run twice. */
export async function runDueSchedules(): Promise<number> {
  if (running) return 0;
  running = true;
  let done = 0;
  try {
    for (let i = 0; i < 50; i += 1) {
      const due = await query<ScheduleRow>(`select * from report_schedule where deleted_at is null and paused = false and next_run_at is not null and next_run_at <= $1 and ${moduleOn('agency_id', 'reports')} order by next_run_at limit 1`, [now()]);
      const schedule = due[0];
      if (!schedule) break;
      const next = nextRun(schedule.spec, now(), schedule.timezone);
      const claimed = await query(`update report_schedule set next_run_at = $2 where id = $1 and next_run_at <= $3 returning id`, [schedule.id, next, now()]);
      if (!claimed.length) continue;
      await inAgency(schedule.agency_id, () => executeSchedule(schedule));
      done += 1;
    }
  } finally {
    running = false;
  }
  return done;
}

export function startReportJobs(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): void {
  if (timer) return;
  const tick = () => runDueSchedules().then((n) => { if (n) log.info({ runs: n }, 'Scheduled reports delivered'); }).catch((error: Error) => log.error({ error: error.message }, 'Scheduled reports failed'));
  timer = every(tick, 60_000);
  once(tick, 20_000);
}
export function stopReportJobs(): void { if (timer) timer.stop(); timer = null; }
