// Collects plan files from the plan's folder by itself, where the agency turned it on: on the days a file is expected, daily or hourly. A file is
// known by its name in the plan's setup, checked like an uploaded one and waits for a named person. Nothing in the folder is changed or deleted.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError, needs } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { addDays } from '../../lib/agency-date.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { jobMayRun } from '../platform-console/holdings.js';
import { reachesOutside } from '../platform-console/outside.js';
import { switchedOff } from '../platform-console/switches.js';
import { systemCtx } from '../workflow/store.js';
import { expectedDates } from './calendar.js';
import { isInboundKind, receiveInbound } from './inbound.js';
import { recognizeName, type Profile } from './packaging.js';
import { planFilePeople } from './people.js';
import { profileForPayer, toProfile } from './profiles.js';
import { checkTask } from './queue.js';
import { todayIn } from './settings.js';
import { pullFiles, pullKey, release } from './sftp.js';

export interface Collected { files: Array<{ id: string; number: string; fileName: string; status: string; duplicate: boolean }>; left: string[]; problems: string[] }
/** Takes in every file whose name the plan's setup knows. Other names are reported and stay where they are. */
export async function collectPlanFiles(ctx: Ctx, connection: RecordRow, options: { kind?: string | null; nameContains?: string | null } = {}): Promise<Collected> {
  const setup = await profileForPayer(ctx, String(connection.payer_id)); if (!setup) throw needs('This plan has no file setup yet. Add it first, so that its files are recognized by their names.', { to: '/exchange/setup', label: 'Open plan file setup' }); const profile = toProfile(setup);
  const kindOf = (name: string) => { const known = recognizeName(profile, name)?.kind; return known && isInboundKind(known) ? known : null; };
  const left: string[] = []; const out: Collected = { files: [], left, problems: [] };
  // Staff who name the kind themselves take the files their words fit; by itself only known names are read.
  const chosen = options.kind && isInboundKind(options.kind) ? options.kind : null;
  for (const f of await pullFiles(ctx, connection, { nameContains: options.nameContains, left, accept: (name) => (chosen ? (kindOf(name) ?? chosen) === chosen : kindOf(name) !== null) })) try {
    const { file, duplicate } = await receiveInbound(ctx, { kind: chosen ?? kindOf(f.name)!, payerId: String(connection.payer_id), fileName: f.name, data: f.data, source: 'sftp', remotePath: f.remotePath });
    out.files.push({ id: file.id, number: String(file.number), fileName: f.name, status: String(file.status), duplicate });
  } catch (e) {
    // A file that could not be taken in is free for the next run, and the others still come in.
    await release(ctx.agency.id, pullKey(connection.id, f.remotePath)); if (!(e instanceof HttpError)) throw e; out.problems.push(`${f.name}: ${e.message}`);
  }
  return out;
}

const HOURS: Record<string, number> = { hour: 1, day: 24, expected: 6 };
/** A file is looked for from its day until two weeks after, or until it came. */
export async function expectedNow(agencyId: string, payerId: string, profile: Profile, holidays: readonly string[], today: string): Promise<boolean> {
  for (const kind of ['MIF', 'CS_AUTH'] as const) for (const c of profile.files[kind]?.enabled === false ? [] : profile.files[kind]?.cadences ?? []) {
    if (c.every === 'as_agreed') return true; // no day is agreed, so every day may be the day
    const last = expectedDates(c, addDays(today, -14), today, holidays).at(-1); if (!last) continue;
    const [came] = await query(`select 1 from o_exchange_file where agency_id = $1 and payer_id = $2 and kind = $3 and direction = 'inbound' and deleted_at is null and status not in ('blocked', 'cancelled') and agency_day(agency_id, created_at) >= $4::date limit 1`, [agencyId, payerId, kind, addDays(last.windowStart ?? last.due, -3)]); if (!came) return true;
  }
  return false;
}

export async function collectDuePlanFiles(): Promise<{ collected: number; failed: number }> {
  const out = { collected: 0, failed: 0 }; const at = now();
  for (const r of await query<{ id: string; agency_id: string; payer_id: string; collect_plan_files: string; last: Date | null }>(
    `select id, agency_id, payer_id, collect_plan_files, last_plan_pull_at as last from o_exchange_connection where deleted_at is null and coalesce(status, 'active') = 'active' and collect_plan_files in ('expected', 'day', 'hour') and route = 'sftp' and coalesce(inbound_folder, '') <> '' and coalesce(host_fingerprint, '') <> '' and last_test_ok`)) {
    if (r.last && at.getTime() - new Date(r.last).getTime() < HOURS[r.collect_plan_files]! * 3_600_000 - 5 * 60_000) continue;
    const ctx = await systemCtx(r.agency_id); if (!jobMayRun(ctx.agency, 'exchange') || !(await reachesOutside(r.agency_id, 'plan_files')) || await switchedOff('plan_files', r.agency_id) || await switchedOff('read_only', r.agency_id)) continue;
    const setup = await profileForPayer(ctx, r.payer_id); if (r.collect_plan_files === 'expected' && setup && !(await expectedNow(r.agency_id, r.payer_id, toProfile(setup), (setup.holidays as string[] | null) ?? [], todayIn(ctx.agency.timezone)))) continue;
    const connection = await getRecord(ctx, 'exchange_connection', r.id, { system: true }); const done = await collectAndTell(ctx, connection); out.collected += done.collected; out.failed += done.ok ? 0 : 1;
  }
  return out;
}

/** One run for one connection: what came is given to the person for plan files, and a problem becomes one task until it works again. */
export async function collectAndTell(ctx: Ctx, connection: RecordRow): Promise<{ ok: boolean; collected: number }> {
  const { owner } = await planFilePeople(ctx.agency.id); const key = `plan_pickup:${connection.id}`; let ok = true; let message: string; let collected = 0;
  try {
    const got = await collectPlanFiles(ctx, connection); const fresh = got.files.filter((f) => !f.duplicate); collected = fresh.length;
    for (const f of fresh) await createTask(ctx, { subject: 'Check the plan file and apply it', short: 'Check the plan file', lines: [['File', String(f.number)], `Collected from ${String(connection.name)}.${f.status === 'blocked' ? ' It could not be read in this plan’s layout.' : ''}`], type: 'review', priority: f.status === 'blocked' ? 'high' : 'normal', assignee_id: owner?.id ?? null, due_date: todayIn(ctx.agency.timezone), source: 'Plan data files', source_key: checkTask(f.id) });
    ok = !got.problems.length; const names = got.left.slice(0, 5).join(', ');
    message = [collected ? `${count(collected, 'new file')} collected.` : 'No new file.', got.left.length ? `${count(got.left.length, 'file')} with a name the setup does not know: ${names}${got.left.length > 5 ? ' and more' : ''}.` : '', ...got.problems].filter(Boolean).join(' ');
    if (got.left.length) await createTask(ctx, { subject: `Look at the files from ${String(connection.name)} that were not recognized`, short: 'Look at the unknown files', about: String(connection.name), description: `${message} They were not opened. Add their name to the plan’s setup, or ask the plan what they are.`, type: 'review', assignee_id: owner?.id ?? null, source: 'Plan data files', source_key: `${key}:names` }); else await closeTask(ctx, `${key}:names`);
  } catch (e) { if (!(e instanceof HttpError)) throw e; ok = false; message = e.message; }
  if (ok) await closeTask(ctx, `${key}:failed`); else await createTask(ctx, { subject: `Fix the collection of plan files from ${String(connection.name)}`, short: 'Fix the file collection', about: String(connection.name), description: message, type: 'review', priority: 'high', assignee_id: owner?.id ?? null, due_date: todayIn(ctx.agency.timezone), source: 'Plan data files', source_key: `${key}:failed` });
  await updateRecord(ctx, 'exchange_connection', connection.id, { last_plan_pull_at: now().toISOString(), last_plan_pull_ok: ok, last_plan_pull_message: message.slice(0, 250) }, { system: true }); return { ok, collected };
}
