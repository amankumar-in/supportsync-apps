// Plan data files: the standard files a plan and an ECM or Community Supports provider trade.
// The contract for screens is in docs/api/exchange.md.
import { assertOurs } from '../platform/ours.js';
import { assertClean } from '../modules/documents/storage.js';
import { assertExport } from '../platform/record-rights.js';
import { moduleOpen } from '../modules/platform-console/holdings.js';
import { count, usDay } from '../lib/words.js';
import { now } from '../lib/clock.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../platform/engine.js';
import type { RecordRow } from '../platform/types.js';
import { addDays, cadenceText, expectedDates } from '../modules/exchange/calendar.js';
import { dryRun, readForMapping, runExport, runImport, type Mapping } from '../modules/exchange/generic.js';
import { applyInbound, cancelInbound, isInboundKind, receiveInbound, resolveRow, setScope, summarizeInbound } from '../modules/exchange/inbound.js';
import '../modules/exchange/proposals.js';
import { followUpSentFiles } from '../modules/exchange/delivery.js';
import { rowsToFixSql } from '../modules/exchange/keys.js';
import { SENT, acknowledgeOutbound, cancelOutbound, changesSinceBuilt, changesText, decideOutbound, decideProtectedContact, editRow, generateOutbound, isOutboundKind, outboundSummary, refreshOutbound, startOutbound, submitOutbound } from '../modules/exchange/outbound.js';
import { checkProfile, NAME_PARTS, readTemplate, recognizeName, templatesToAskFor, EXTRA_SOURCES, headerSlots, QUESTIONS_FOR_PLAN, routeLabels, writePlanFile, fileNameFor, packagingOf, type Cadence, type Profile } from '../modules/exchange/packaging.js';
import { confirmProfile, createProfile, dropPlanned, editionToday, ensureDefaults, NOT_CONFIRMED_WARNING, toProfile, unconfirmProfile, updateProfile, versionsOf } from '../modules/exchange/profiles.js';
import { allFiles, codeLists, FILE_KINDS, FILE_NAMES, formats, isFileKind, nullSemantics, requirementLabel, SCHEMA_VERSION, schemaSummary, sourceIssues, codesOf, effectiveOf, fileSchema, valueListFor, type FileKind } from '../modules/exchange/schema.js';
import { defaultSettings, getSettings, logEvent, saveSettings, todayIn } from '../modules/exchange/settings.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { readTable } from '../modules/exchange/table.js';
import { reconcile } from '../modules/exchange/reconcile.js';
import { closeTask, createTask, notify } from '../modules/clinical/common.js';
import { collectDuePlanFiles, collectPlanFiles } from '../modules/exchange/pickup.js';
import { planFilePeople, reportingOwner } from '../modules/exchange/people.js';
import { checkTask, OPEN_ROW } from '../modules/exchange/queue.js';
import { removeSecret, saveSecret, withSecret } from '../modules/exchange/connections.js';
import { comparePeriods, gapOwners, labelsOf, proofPack, reportFile, validationReport, warningGroups } from '../modules/exchange/report.js';
import { deliverOutbound, recordEnteredByHand, retryDueSends } from '../modules/exchange/send.js';
import { connectionFor, testConnection } from '../modules/exchange/sftp.js';
import { isAway } from '../modules/messaging/rules.js';
import { userSetting } from '../modules/messaging/settings.js';
import { addBusinessDays } from '../modules/workflow/calendar.js';
import { agencySetup } from '../modules/workflow/store.js';
import { keepFile, readKept } from '../modules/exchange/store.js';
import { conditionText } from '../modules/exchange/validate.js';
import { every, once, type Job } from '../lib/jobs.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD.');
const uuid = (label: string) => z.string().refine(isUuid, `Choose ${label}.`);
const STATEWIDE_NOTE = 'The columns, codes and rules follow the layout DHCS publishes for every plan. Each plan’s own packaging (file type, headers, order, names, timing and route) must be confirmed with that plan before real use.';

async function upload(request: FastifyRequest): Promise<{ data: Buffer; fileName: string; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw badRequest('Choose a file to upload.');
  const part = await request.file();
  if (!part) throw badRequest('Choose a file to upload.');
  const data = await part.toBuffer();
  if (part.file.truncated) throw badRequest('The file is too large (50 MB at most).');
  await assertClean(data);
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(part.fields)) {
    const field = Array.isArray(value) ? value[0] : value;
    if (field && 'value' in field && typeof field.value === 'string') fields[key] = field.value;
  }
  return { data, fileName: part.filename || 'file', fields };
}

const FILE_SQL = `select f.*, ${rowsToFixSql('f')} as rows_to_fix, p.name as payer_name, pr.name as profile_name, pr.status as profile_status,
    u1.name as received_by_name, u2.name as prepared_by_name, u3.name as approved_by_name, u4.name as delivered_by_name, u5.name as applied_by_name, u6.name as ack_recorded_by_name
  from o_exchange_file f left join o_payer p on p.id = f.payer_id left join o_exchange_profile pr on pr.id = f.profile_id
  left join "user" u1 on u1.id = f.received_by left join "user" u2 on u2.id = f.prepared_by left join "user" u3 on u3.id = f.approved_by
  left join "user" u4 on u4.id = f.delivered_by left join "user" u5 on u5.id = f.applied_by left join "user" u6 on u6.id = f.ack_recorded_by`;

async function fileView(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw notFound('File');
  const [file] = await query<Record<string, unknown>>(`${FILE_SQL} where f.agency_id = $1 and f.id = $2`, [ctx.agency.id, id]);
  if (!file) throw notFound('File');
  const events = await query(`select id, at, user_name, action, summary from exchange_event where agency_id = $1 and file_id = $2 order by at desc, id desc limit 200`, [ctx.agency.id, id]);
  const inbound = file.direction === 'inbound';
  const settings = await getSettings(ctx.agency.id);
  const versions = file.direction === 'outbound' && file.kind !== 'CUSTOM'
    ? await query(`select id, number, version, status, delivered_at from o_exchange_file where agency_id = $1 and kind = $2 and payer_id = $3 and direction = 'outbound' and period_start = $4 and period_end = $5 and deleted_at is null order by version`, [ctx.agency.id, file.kind, file.payer_id, file.period_start, file.period_end])
    : [];
  return {
    file, events, versions,
    kindName: isFileKind(file.kind) ? FILE_NAMES[file.kind].name : 'Other file',
    summary: file.kind === 'CUSTOM' ? file.counts : inbound ? { ...((file.counts ?? {}) as object), ...(await summarizeInbound(id)) } : await outboundSummary(id),
    warning: file.practice === true ? NOT_CONFIRMED_WARNING : null,
    rules: { requireSecondApprover: settings.requireSecondApprover, youPrepared: file.prepared_by === ctx.user.id },
    // Shown on a file still being prepared or approved, so nobody signs off on rows that no longer match the records.
    outOfDate: file.kind !== 'CUSTOM' && !inbound && ['draft', 'awaiting_approval'].includes(String(file.status)) ? changesText(await changesSinceBuilt(ctx, file as RecordRow)) : null,
    connection: file.direction === 'outbound' && file.payer_id ? Boolean(await connectionFor(ctx, String(file.payer_id), 'rtf')) : false,
    warnings: !inbound && file.kind !== 'CUSTOM' && file.status === 'draft' ? await warningGroups(ctx.agency.id, id) : [],
    // How the plan takes this file, by its setup.
    route: !inbound && file.kind !== 'CUSTOM' && file.profile_id ? packagingOf(toProfile(await getRecord(ctx, 'exchange_profile', String(file.profile_id), { system: true })), file.kind as FileKind).route ?? 'not_set' : null,
    proof: await proofOf(ctx, file.proof),
  };
}

async function proofOf(ctx: Ctx, given: unknown) {
  const list = (given as Array<{ document_id: string; what: string; on: string; by: string }> | null) ?? []; if (!list.length) return [];
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from o_document where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, list.map((p) => p.document_id)])).map((d) => [d.id, d.name])); return list.map((p) => ({ ...p, name: names.get(p.document_id) ?? 'Document' }));
}

/** One calendar line per expected file, with whether it arrived or left. */
/** The rows of a plan's file name everybody in it, whatever program they are in. Only people who work on plan files read them; whoever may only view sees the files and their counts. */
const assertRows = (ctx: Ctx) => { assertCan(ctx, 'exchange_file.view'); if (!ctx.can('exchange_file.edit') && !ctx.can('exchange_file.create')) throw forbidden('The rows of a plan file are open to people who work on plan files.'); };
/** Where a file stands, in the words of the reporting calendar. A period counts as reported once the plan confirmed the file. */
function stageOf(state: string, f: { status: string; errors: number } | undefined): string {
  if (f && ['acknowledged', 'accepted'].includes(f.status)) return 'reported'; if (f?.status === 'rejected') return 'rejected'; if (state === 'done') return f?.status === 'sent' ? 'sent' : 'received'; if (state === 'overdue') return 'overdue';
  return !f ? 'not_started' : ['approved', 'generated'].includes(f.status) ? 'ready' : f.errors ? 'errors' : 'building';
}
export async function calendar(ctx: Ctx, today: string) {
  const from = addDays(today, -45);
  const to = addDays(today, 45);
  const profiles = await query<{ id: string; name: string; payer_id: string; payer_name: string; status: string; files: Profile['files']; holidays: string[] | null; set_up_on: string }>(
    `select pr.id, pr.name, pr.payer_id, p.name as payer_name, pr.status, pr.files, pr.holidays, to_char((pr.created_at at time zone '${(ctx.agency.timezone || 'America/Los_Angeles').replace(/'/g, '')}')::date, 'YYYY-MM-DD') as set_up_on from o_exchange_profile pr join o_payer p on p.id = pr.payer_id where pr.agency_id = $1 and pr.deleted_at is null and pr.payer_id is not null`, [ctx.agency.id]);
  const files = await query<{ id: string; number: string; kind: string; payer_id: string; direction: string; status: string; errors: number; period_start: string | null; period_end: string | null; created_on: string; delivered_on: string | null }>(
    `select id, number, kind, payer_id, direction, status, ${rowsToFixSql('o_exchange_file')} as errors, to_char(period_start, 'YYYY-MM-DD') as period_start, to_char(period_end, 'YYYY-MM-DD') as period_end,
            to_char((created_at at time zone $2)::date, 'YYYY-MM-DD') as created_on, to_char((delivered_at at time zone $2)::date, 'YYYY-MM-DD') as delivered_on
       from o_exchange_file where agency_id = $1 and deleted_at is null and kind <> 'CUSTOM' and status not in ('cancelled','blocked','simulated') and created_at > $3::date - 120 order by created_at`,
    [ctx.agency.id, ctx.agency.timezone || 'America/Los_Angeles', today]);
  const items: Array<Record<string, unknown>> = [];
  for (const profile of profiles) {
    for (const kind of FILE_KINDS) {
      const spec = profile.files?.[kind];
      if (!spec || spec.enabled === false) continue;
      const direction = allFiles().find((f) => f.id === kind)!.direction;
      const mine = files.filter((f) => f.kind === kind && f.payer_id === profile.payer_id);
      const used = new Set<string>();
      for (const cadence of (spec.cadences ?? []) as Cadence[]) {
        // Nothing was expected before the plan's file setup existed: a new agency does not start with a list of overdue files.
        const expected = expectedDates(cadence, profile.set_up_on > from ? profile.set_up_on : from, to, profile.holidays ?? []);
        expected.forEach((e, index) => {
          const next = expected[index + 1]?.due ?? addDays(e.due, cadence.every === 'quarter' ? 92 : cadence.every === 'month' ? 31 : cadence.every === 'two_weeks' ? 14 : 7);
          let match = direction === 'outbound'
            ? mine.filter((f) => f.period_start === e.periodStart && f.period_end === e.periodEnd).sort((a, b) => (SENT.includes(a.status) ? -1 : 1) - (SENT.includes(b.status) ? -1 : 1))[0]
            // A received file counts toward the expected date it arrived on or after (allowing three days early), up to the next expected date.
            : mine.find((f) => !used.has(f.id) && f.created_on >= addDays(e.windowStart ?? e.due, -3) && f.created_on < next);
          if (match && direction === 'inbound') used.add(match.id);
          if (!match) match = undefined;
          const done = match && (direction === 'inbound' || SENT.includes(match.status));
          const state = done ? 'done' : e.due < today ? 'overdue' : match ? 'in_progress' : e.due === today ? 'due_today' : 'upcoming';
          items.push({
            key: `${profile.id}:${kind}:${cadence.label ?? ''}:${e.due}`, kind, kindName: FILE_NAMES[kind].name, direction, payerId: profile.payer_id, payerName: profile.payer_name, profileId: profile.id, profileStatus: profile.status,
            label: e.label || cadenceText(cadence), due: e.due, windowStart: e.windowStart, periodStart: e.periodStart, periodEnd: e.periodEnd, state, stage: stageOf(state, match), timingConfirmed: e.confirmed, basis: e.basis, source: e.source,
            file: match ? { id: match.id, number: match.number, status: match.status } : null,
            message: state === 'overdue' ? (direction === 'inbound' ? 'Expected from the plan and not received.' : match ? 'Past its date and not sent yet.' : 'Past its date and not started.') : null,
          });
        });
      }
    }
  }
  return items.sort((a, b) => String(a.due).localeCompare(String(b.due)));
}

export { reportingOwner };

/**
 * The reporting cycle starts with a task. For each file a plan requires, a task is made when its period has
 * ended (or its date is within a week) and nobody has started the file. One task per file and date; it is not made
 * again once the file exists. The task goes to the person the agency chose for plan files, else to someone who may
 * prepare them.
 */
export async function makeReportingTasks(ctx: Ctx, today = todayIn(ctx.agency.timezone)): Promise<number> {
  const items = (await calendar(ctx, today)) as Array<{ key: string; kind: string; kindName: string; direction: string; payerId: string; payerName: string; due: string; periodStart: string | null; periodEnd: string | null; state: string; file: { id: string } | null; timingConfirmed?: boolean; source?: { title: string; date?: string | null } | null }>;
  const settings = await getSettings(ctx.agency.id); const { owner, backup } = await planFilePeople(ctx.agency.id); if (!owner) return 0; const assignee = owner.id; const helper = backup ? ` Backup: ${backup.name}.` : ' Nobody else works on plan files, so there is no backup.';
  let made = await askForLateFiles(ctx, items, settings.inboundGraceDays, owner.id, helper, today);
  const owed = items.filter((i) => i.direction === 'outbound' && !i.file && ['overdue', 'due_today', 'upcoming'].includes(i.state) && i.due <= addDays(today, settings.reminderDays) && (!i.periodEnd || i.periodEnd < today));
  for (const item of owed) {
    const key = `exchange-report:${item.key}`;
    const [has] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, key]);
    if (has) continue;
    const words = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); const period = item.periodStart && item.periodEnd ? `${words(item.periodStart)} to ${words(item.periodEnd)}` : 'the period';
    await createTask(ctx, {
      subject: `Prepare the ${item.kindName} for ${item.payerName}: ${period}`, short: 'Prepare the plan file', about: `${item.kindName}, ${item.payerName}`.slice(0, 80), priority: item.state === 'overdue' ? 'high' : 'normal', due_date: item.due, assignee_id: assignee, type: 'follow_up',
      description: `Due ${words(item.due)}${item.timingConfirmed === false ? ` (not confirmed with the plan${item.source ? `; from ${item.source.title}${item.source.date ? `, ${words(item.source.date)}` : ''}` : ''})` : ''}. Open Plan data files, choose Send, and prepare the file for ${period}. The file lists what each member’s record is missing before it can be sent.${helper}`,
      source: 'Plan data files', source_key: key,
    });
    made += 1;
  }
  return made;
}
type Item = { key: string; kind: string; kindName: string; direction: string; payerId: string; payerName: string; due: string; state: string; file: { id: string } | null; timingConfirmed?: boolean };
/** A file the plan has not sent some business days after its day: one task to check the way it comes, or to ask the plan. It closes when the file is here. */
async function askForLateFiles(ctx: Ctx, items: Item[], grace: number, owner: string, helper: string, today: string): Promise<number> {
  const keyOf = (i: Item) => `exchange-late:${i.key}`; const open = new Set((await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and source_key like 'exchange-late:%' and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id])).map((t) => t.source_key)); let made = 0; const { calendar: days } = await agencySetup(ctx.agency.id);
  for (const i of items.filter((x) => x.direction === 'inbound')) {
    if (i.state === 'done') {
      if (open.has(keyOf(i))) await closeTask(ctx, keyOf(i));
      // It came, and nobody applied it for as long.
      const [waits] = await query<{ number: string }>(`select number from o_exchange_file where agency_id = $1 and id = $2 and status = 'checked' and agency_day(agency_id, created_at) < $3::date`, [ctx.agency.id, i.file!.id, addDays(today, -Math.max(grace, 1))]);
      if (waits && !(await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, checkTask(i.file!.id)])).length) { await createTask(ctx, { subject: 'Check the plan file and apply it', short: 'Check the plan file', lines: [['File', String(waits.number)], `The ${i.kindName} from ${i.payerName} was received and not applied yet.${helper}`], type: 'review', due_date: today, assignee_id: owner, source: 'Plan data files', source_key: checkTask(i.file!.id) }); made += 1; }
      continue;
    }
    if (i.state !== 'overdue' || addBusinessDays(i.due, grace, days) >= today) continue;
    if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, keyOf(i)])).length) continue;
    await createTask(ctx, { subject: `Find the missing ${i.kindName} from ${i.payerName}, expected ${usDay(i.due)}`, short: 'Find the missing plan file', about: `${i.kindName}, ${i.payerName}`, priority: 'high', due_date: today, assignee_id: owner, type: 'follow_up', source: 'Plan data files', source_key: keyOf(i),
      description: `Expected ${usDay(i.due)}${i.timingConfirmed === false ? ' (this schedule is not confirmed with the plan)' : ''}. Check the plan’s folder or portal and how the file reaches you, or ask the plan. Receive it under Plan data files as soon as it is there.${helper}` }); made += 1;
  }
  return made;
}
/** The backup hears once about plan file work that is late, or whose owner is away. */
export async function tellBackup(ctx: Ctx, today = todayIn(ctx.agency.timezone)): Promise<number> {
  const { backup } = await planFilePeople(ctx.agency.id); if (!backup) return 0; let told = 0;
  for (const t of await query<{ id: string; subject: string; due: string | null; assignee_id: string | null }>(`select id, subject, to_char(due_date, 'YYYY-MM-DD') as due, assignee_id from o_task t where agency_id = $1 and deleted_at is null and status not in ('done', 'cancelled') and (source_key like 'exchange-report:%' or source_key like 'exchange-late:%') and assignee_id is distinct from $2 and not exists (select 1 from exchange_record_link l where l.agency_id = t.agency_id and l.link_key = 'backup-told:' || t.id)`, [ctx.agency.id, backup.id])) {
    const late = Boolean(t.due && t.due < today); const away = t.assignee_id ? isAway((await userSetting(ctx.agency.id, t.assignee_id)).out_of_office, now()) : true; if (!late && !away) continue;
    await query(`insert into exchange_record_link (agency_id, link_key, object, record_id) values ($1, $2, 'task', $3) on conflict do nothing`, [ctx.agency.id, `backup-told:${t.id}`, t.id]);
    await notify(ctx, backup.id, late ? 'A plan file is late' : 'The person for plan files is away', `${t.subject}. You are the backup for this work.`, `/o/task/${t.id}`); told += 1;
  }
  return told;
}
let reportingTimer: Job | null = null; let pickupTimer: Job | null = null;

export async function exchangeRoutes(app: FastifyInstance) {
  // Every six hours: a task for each required file that nobody has started.
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || reportingTimer) return;
    const tick = async () => {
      try {
        const { systemCtx } = await import('../modules/workflow/store.js');
        for (const a of await query<{ id: string }>(`select distinct agency_id as id from o_exchange_profile where deleted_at is null and ${moduleOpen('agency_id', 'exchange')}`)) await inAgency(a.id, async () => { const ctx = await systemCtx(a.id); await makeReportingTasks(ctx); await tellBackup(ctx); await followUpSentFiles(ctx); });
      } catch (error) { app.log.error({ error: (error as Error).message }, 'Reporting task check failed'); }
    };
    reportingTimer = every(() => { void tick(); }, 6 * 60 * 60 * 1000);
    once(() => { void tick(); }, 90_000);
    pickupTimer ??= every(() => { void collectDuePlanFiles().catch((error: Error) => app.log.error({ error: error.message }, 'Collecting plan files failed')); void retryDueSends().catch((error: Error) => app.log.error({ error: error.message }, 'Sending plan files again failed')); }, 10 * 60 * 1000);
  });
  // ---------- what every screen needs ----------
  app.get('/api/exchange/options', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    await ensureDefaults(ctx);
    const payers = await query(`select id, name, short_name, type, ack_window_days from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]);
    const profiles = await query(`select id, name, payer_id, status, is_reference, confirmation_ref, confirmed_on, files from o_exchange_profile where agency_id = $1 and deleted_at is null order by is_reference desc nulls last, name`, [ctx.agency.id]);
    const connections = await query<Record<string, unknown>>(`select id, name, payer_id, status, last_test_ok, last_tested_at, secret_name, route, send_plan_files, offered_fingerprint, file_encryption from o_exchange_connection where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    const signIn = await withSecret(ctx.agency.id, connections as Array<{ id: string; secret_name?: unknown }>);
    const programs = await query(`select id, name, type from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    const people = await query(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]);
    return {
      today: todayIn(ctx.agency.timezone), schemaVersion: SCHEMA_VERSION, statewideNote: STATEWIDE_NOTE, notConfirmedWarning: NOT_CONFIRMED_WARNING,
      files: schemaSummary(), payers, programs, people,
      profiles: profiles.map((p) => ({ ...p, files: undefined, enabled: FILE_KINDS.filter((k) => (p.files as Profile['files'])?.[k]?.enabled !== false && (p.files as Profile['files'])?.[k]) })),
      connections: connections.map(({ secret_name: _, ...c }) => ({ ...c, secretIsSet: signIn.has(String(c.id)) })),
      routes: Object.entries(routeLabels).map(([value, label]) => ({ value, label })), extraSources: EXTRA_SOURCES, nameParts: NAME_PARTS, sampleOffered: isFictionalOnly(ctx.agency) && !profiles.some((p) => p.status === 'fictional'), questionsForPlan: QUESTIONS_FOR_PLAN,
      can: {
        receive: ctx.can('exchange_file.create'), work: ctx.can('exchange_file.edit'), send: ctx.can('plan_files.send'), manage: ctx.can('plan_files.manage'), rows: ctx.can('exchange_file.edit') || ctx.can('exchange_file.create'), setup: ctx.can('exchange_profile.edit'), createSetup: ctx.can('exchange_profile.create'),
        connections: ctx.can('exchange_connection.edit'), seeConnections: ctx.can('exchange_connection.view'), maps: ctx.can('exchange_mapping.view'), editMaps: ctx.can('exchange_mapping.edit'), importData: ctx.can('data.import'), exportData: ctx.can('data.export'),
      },
    };
  });

  /** The statewide layout in full: every column of every file, the formats and the code lists. */
  app.get('/api/exchange/schemas', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    return {
      version: SCHEMA_VERSION, note: STATEWIDE_NOTE,
      files: allFiles().map((x) => { const version = editionToday(ctx, x.id); return { ...fileSchema(x.id, version), version, effectiveOn: effectiveOf(x.id, version) }; }).map((f) => ({
        ...f, name: FILE_NAMES[f.id].name, plain: FILE_NAMES[f.id].plain,
        columns: f.columns.map((c) => ({ ...c, requirementLabel: requirementLabel[c.requirement], conditionText: c.condition ? conditionText(f.id, c.condition, f.version) : null, values: c.codes ? codesOf(c.codes, f.id, f.version) : valueListFor(c)?.values ?? [], listed: valueListFor(c) ? `${valueListFor(c)!.source}, ${valueListFor(c)!.edition}` : null, formatText: c.format === 'code' ? null : formats()[c.format]?.description ?? c.format, nullMeaning: nullSemantics(c.format) })),
      })),
      codeLists: codeLists(), sourceIssues: sourceIssues(),
    };
  });

  app.get('/api/exchange/overview', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    await ensureDefaults(ctx);
    const today = todayIn(ctx.agency.timezone);
    const [counts] = await query<Record<string, number>>(
      `select (select count(*)::int from exchange_file_row r join o_exchange_file f on f.id = r.file_id where r.agency_id = $1 and ${OPEN_ROW}) as review,
              (select count(*)::int from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'inbound' and status = 'checked') as to_apply,
              (select count(*)::int from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status = 'draft') as drafts,
              (select count(*)::int from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status = 'awaiting_approval') as awaiting_approval,
              (select count(*)::int from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status in ('approved','generated')) as to_send,
              (select count(*)::int from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status = 'sent') as awaiting_plan,
              (select count(*)::int from exchange_send where agency_id = $1 and state in ('waiting', 'sending', 'unsure', 'failed', 'lost')) as deliveries`, [ctx.agency.id]);
    const recent = await query(`${FILE_SQL} where f.agency_id = $1 and f.deleted_at is null order by f.created_at desc limit 8`, [ctx.agency.id]);
    const items = await calendar(ctx, today);
    const unconfirmed = await query(`select pr.id, pr.name, p.name as payer_name from o_exchange_profile pr join o_payer p on p.id = pr.payer_id where pr.agency_id = $1 and pr.deleted_at is null and pr.status = 'not_confirmed'`, [ctx.agency.id]);
    return { today, counts: { ...counts, overdue: items.filter((i) => i.state === 'overdue').length }, calendar: items, recent, unconfirmed, statewideNote: STATEWIDE_NOTE };
  });

  // ---------- settings ----------
  app.get('/api/exchange/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    return { settings: await getSettings(ctx.agency.id), defaults: defaultSettings(), canEdit: ctx.can('exchange_profile.edit') };
  });
  app.put('/api/exchange/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_profile.edit');
    const body = z.object({
      requireSecondApprover: z.boolean().optional(), reviewScore: z.number().int().min(40, 'Use a number from 40 to 100.').max(100, 'Use a number from 40 to 100.').optional(), taskAssigneeId: z.string().nullable().optional(), backupId: z.string().nullable().optional(),
      inboundGraceDays: z.number().int().min(0).max(30, 'Use a number from 0 to 30.').optional(), reminderDays: z.number().int().min(1, 'Use a number from 1 to 30.').max(30, 'Use a number from 1 to 30.').optional(), maxFileMb: z.number().int().min(1, 'Use a number from 1 to 50.').max(50, 'Use a number from 1 to 50.').optional(),
      staff: z.record(z.string(), z.object({ type: z.enum(['1', '2']).optional(), phone: z.string().regex(/^\d{10}$/, 'Enter phone numbers as 10 digits.').optional().or(z.literal('')) })).optional(),
      csServiceByProgram: z.record(z.string(), z.string()).optional(), repeatReferralStatus: z.record(z.string(), z.boolean()).optional(), ackDays: z.record(z.string(), z.number().int().min(1).max(60)).optional(),
      // A method without a value is not confirmed: its contacts are listed as gaps and are in no count.
      crosswalks: z.object({ outreachMethod: z.record(z.string(), z.enum(['In-Person', 'Telephonic/electronic']).nullable()).optional(), interactionMethod: z.record(z.string(), z.enum(['in_person', 'remote']).nullable()).optional() }).strict().optional(),
    }).strict().parse(request.body);
    for (const [field, kind, ids] of [['taskAssigneeId', 'user', body.taskAssigneeId], ['backupId', 'user', body.backupId], ['staff', 'user', Object.keys(body.staff ?? {})], ['csServiceByProgram', 'program', Object.keys(body.csServiceByProgram ?? {})], ['repeatReferralStatus', 'payer', Object.keys(body.repeatReferralStatus ?? {})], ['ackDays', 'payer', Object.keys(body.ackDays ?? {})]] as const) await assertOurs(ctx.agency.id, field, kind, ids);
    const before = await getSettings(ctx.agency.id);
    const saved = await saveSettings(ctx, body as never);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'exchange_settings', summary: 'Changed plan data file settings', changes: Object.fromEntries(Object.keys(body).map((k) => [k, { from: (before as never)[k], to: (saved as never)[k] }])), ip: ctx.ip, userAgent: ctx.userAgent });
    return { settings: saved };
  });

  // ---------- plan file setups ----------
  app.get<{ Params: { id: string } }>('/api/exchange/profiles/:id', async (request) => {
    const ctx = await requireMember(request);
    const record = await getRecord(ctx, 'exchange_profile', request.params.id);
    const profile: Profile = { ...toProfile(record), editions: Object.fromEntries(FILE_KINDS.map((k) => [k, editionToday(ctx, k)])) };
    const [payer] = record.payer_id ? await query<{ name: string }>(`select name from o_payer where id = $1 and agency_id = $2`, [record.payer_id, ctx.agency.id]) : [];
    return {
      profile: record, payerName: payer?.name ?? null, problems: checkProfile({ ...profile, status: 'not_confirmed' }),
      warning: record.status === 'not_confirmed' ? NOT_CONFIRMED_WARNING : null, askFor: templatesToAskFor(profile), versions: record.is_reference ? [] : await versionsOf(ctx, record.id),
      proposed: FILE_KINDS.flatMap((kind) => (packagingOf(profile, kind).enabled === false ? [] : (packagingOf(profile, kind).extraColumns ?? []).filter((x) => !x.mutuallyAgreed).map((x) => ({ kind, header: x.header })))),
      headers: Object.fromEntries(FILE_KINDS.map((kind) => [kind, headerSlots(profile, kind).map((s) => ({ header: s.header, columnId: s.columnId, extra: Boolean(s.extra) }))])),
      cadenceText: Object.fromEntries(FILE_KINDS.map((kind) => [kind, (packagingOf(profile, kind).cadences ?? []).map(cadenceText)])),
      exampleNames: Object.fromEntries(FILE_KINDS.map((kind) => [kind, fileNameFor(kind, packagingOf(profile, kind), { npi: ctx.agency.npi, provider: ctx.agency.legal_name || ctx.agency.name, periodStart: todayIn(ctx.agency.timezone), producedAt: now(), timezone: ctx.agency.timezone })])),
      cadenceNames: Object.fromEntries(FILE_KINDS.map((kind) => [kind, (packagingOf(profile, kind).cadences ?? []).map((c) => (c.fileName ? fileNameFor(kind, packagingOf(profile, kind), { npi: ctx.agency.npi, provider: ctx.agency.legal_name || ctx.agency.name, periodStart: todayIn(ctx.agency.timezone), producedAt: now(), timezone: ctx.agency.timezone }, c.fileName) : null))])),
    };
  });
  app.post('/api/exchange/profiles', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_profile.create');
    const body = z.object({ name: z.string().trim().min(1, 'Name is required.').max(120), payerId: uuid('a plan').nullish(), from: z.union([z.enum(['statewide', 'blank', 'sample']), z.object({ copy: uuid('a setup to copy') })]).optional() }).parse(request.body);
    reply.code(201);
    return { profile: await createProfile(ctx, body) };
  });
  app.patch<{ Params: { id: string } }>('/api/exchange/profiles/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_profile.edit');
    const body = z.object({ name: z.string().trim().min(1).max(120).optional(), notes: z.string().max(5000).nullable().optional(), files: z.record(z.string(), z.record(z.string(), z.unknown())).optional(), holidays: z.array(isoDate).max(200).optional(), reason: z.string().trim().max(500).nullish(), effectiveOn: isoDate.nullish() }).parse(request.body);
    for (const kind of Object.keys(body.files ?? {})) if (!isFileKind(kind)) throw badRequest('Unknown kind of file.');
    return { profile: await updateProfile(ctx, request.params.id, body as never) };
  });
  app.post<{ Params: { id: string } }>('/api/exchange/profiles/:id/confirm', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_profile.edit');
    const body = z.object({ confirmationRef: z.string().trim().min(5, 'Enter where the plan confirmed it: who, how, and when.').max(250), confirmedOn: isoDate.nullish(), deliveryRoute: z.enum(['sftp', 'portal', 'secure_email'], { error: 'Delivery route is required.' }), documentId: uuid('a file').nullish(), cites: z.string().trim().max(250).nullish(), columns: z.record(z.string(), z.record(z.string(), z.enum(['agreed', 'left_out']))).optional(), timing: z.boolean().optional() }).parse(request.body);
    return { profile: await confirmProfile(ctx, request.params.id, body) };
  });
  app.post<{ Params: { id: string } }>('/api/exchange/profiles/:id/unconfirm', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_profile.edit');
    const body = z.object({ reason: z.string().trim().max(500).default('') }).parse(request.body ?? {});
    return { profile: await unconfirmProfile(ctx, request.params.id, body.reason) };
  });
  app.delete<{ Params: { id: string } }>('/api/exchange/profiles/:id/planned', async (request) => { const ctx = await requireMember(request); assertCan(ctx, 'exchange_profile.edit'); await getRecord(ctx, 'exchange_profile', request.params.id); await dropPlanned(ctx, request.params.id); return { ok: true }; });
  /** Reads the plan's own blank template and proposes the settings that fit it. Nothing is saved. */
  app.post<{ Params: { id: string; kind: string } }>('/api/exchange/profiles/:id/template/:kind', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'exchange_profile.edit'); const record = await getRecord(ctx, 'exchange_profile', request.params.id); const kind = request.params.kind; if (!isFileKind(kind)) throw badRequest('Unknown kind of file.');
    const { data, fileName, fields } = await upload(request); const spec = packagingOf(toProfile(record), kind); const table = await readTable(data, fileName, { sheet: fields.sheet || null }).catch((error) => { if (fields.sheet) throw error; return readTable(data, fileName, { sheet: spec.sheet ?? null }); });
    return { ...readTemplate(kind, table, editionToday(ctx, kind)), sheets: table.sheetNames ?? [], sheet: table.sheet ?? null };
  });
  /** Which plan and which file a name belongs to, by the name patterns of the setups. The name goes in the body, never in an address. */
  app.post('/api/exchange/recognize', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'exchange_file.create'); const { fileName } = z.object({ fileName: z.string().max(260) }).parse(request.body);
    const hits = (await query<{ payer_id: string; status: string; files: Profile['files'] }>(`select payer_id, status, files from o_exchange_profile where agency_id = $1 and deleted_at is null and payer_id is not null order by (status = 'confirmed') desc, created_at`, [ctx.agency.id])).flatMap((p) => { const hit = recognizeName({ status: 'not_confirmed', files: p.files ?? {} }, fileName); return hit ? [{ payerId: p.payer_id, kind: hit.kind, label: hit.cadence?.label ?? null, scope: hit.cadence?.scope ?? null, period: hit.period }] : []; });
    return { match: hits.length === 1 ? hits[0] : null, possible: hits.length };
  });
  /** An empty file in the plan's packaging: handy to send to the plan and ask "is this your layout?". */
  app.get<{ Params: { id: string; kind: string } }>('/api/exchange/profiles/:id/template/:kind', async (request, reply) => {
    const ctx = await requireMember(request);
    const record = await getRecord(ctx, 'exchange_profile', request.params.id);
    if (!isFileKind(request.params.kind)) throw badRequest('Unknown kind of file.');
    const profile = toProfile(record);
    const { buffer, contentType } = await writePlanFile(profile, request.params.kind, []);
    const ext = packagingOf(profile, request.params.kind).format === 'xlsx' ? 'xlsx' : 'csv';
    return reply.header('Content-Type', contentType).header('Content-Disposition', `attachment; filename="${request.params.kind}_blank_${String(record.name).replace(/[^A-Za-z0-9]+/g, '_')}.${ext}"`).send(buffer);
  });

  // ---------- connections ----------
  /** Writes or replaces the password or key. It is stored encrypted and never comes back in an answer. */
  app.delete<{ Params: { id: string } }>('/api/exchange/connections/:id/secret', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_connection.edit');
    return removeSecret(ctx, request.params.id);
  });
  app.put<{ Params: { id: string } }>('/api/exchange/connections/:id/secret', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_connection.edit');
    return saveSecret(ctx, request.params.id, z.object({ secret: z.string('Password or key is required.').min(1, 'Password or key is required.').max(20_000) }).parse(request.body).secret);
  });
  app.post<{ Params: { id: string } }>('/api/exchange/connections/:id/test', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_connection.edit');
    return testConnection(ctx, request.params.id);
  });
  /** Collects new files from the plan's folder and checks each one. Nothing is applied. */
  app.post<{ Params: { id: string } }>('/api/exchange/connections/:id/pull', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.create');
    const body = z.object({ kind: z.string().refine(isInboundKind, 'Choose which kind of file to collect.').nullish(), nameContains: z.string().max(60).nullable().optional() }).parse(request.body);
    const connection = await getRecord(ctx, 'exchange_connection', request.params.id, { system: true });
    const got = await collectPlanFiles(ctx, connection, body);
    return { found: got.files.length, files: got.files, notRecognized: got.left, problems: got.problems };
  });

  // ---------- receiving ----------
  app.post('/api/exchange/inbound', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.create');
    const { data, fileName, fields } = await upload(request);
    const body = z.object({ kind: z.string().refine(isInboundKind, 'Choose which kind of file this is.'), payerId: uuid('the plan that sent it'), scope: z.enum(['full', 'additions', 'auto']).optional() }).parse(fields);
    const { file, duplicate } = await receiveInbound(ctx, { kind: body.kind as 'MIF' | 'CS_AUTH', payerId: body.payerId, fileName, data, source: 'upload', scope: body.scope === 'full' || body.scope === 'additions' ? body.scope : null });
    reply.code(duplicate ? 200 : 201);
    return { ...(await fileView(ctx, file.id)), duplicate };
  });
  app.post<{ Params: { id: string } }>('/api/exchange/files/:id/apply', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.edit');
    const body = z.object({ acknowledgeNotConfirmed: z.boolean().optional() }).parse(request.body ?? {});
    const outcome = await applyInbound(ctx, request.params.id, body);
    return { ...(await fileView(ctx, request.params.id)), appliedNow: outcome.appliedNow, nothingToDo: outcome.nothingToDo };
  });

  /** Staff correct whether a member file lists everyone the plan assigns or only additions. */
  app.post<{ Params: { id: string } }>('/api/exchange/files/:id/scope', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.edit');
    const body = z.object({ scope: z.enum(['full', 'additions']) }).parse(request.body);
    await setScope(ctx, request.params.id, body.scope);
    return fileView(ctx, request.params.id);
  });

  /** Rows waiting for a person to say who they are, across every file. */
  app.get('/api/exchange/review', async (request) => {
    const ctx = await requireMember(request);
    assertRows(ctx);
    const rows = await query<Record<string, unknown> & { candidates: Array<{ id: string }> }>(
      `select r.id, r.file_id, r.row_index, r."values", r.member_label, r.match_status, r.match_reason, r.fits, r.candidates, r.problems, r.owner_id, o.name as owner_name, to_char(r.asked_on, 'YYYY-MM-DD') as asked_on, r.asked_note, f.number as file_number, f.kind, f.file_name, f.status as file_status, f.created_at as received_at, p.name as payer_name
         from exchange_file_row r join o_exchange_file f on f.id = r.file_id left join o_payer p on p.id = f.payer_id left join "user" o on o.id = r.owner_id
        where r.agency_id = $1 and ${OPEN_ROW} order by f.created_at, r.row_index limit 500`, [ctx.agency.id]);
    const ids = [...new Set(rows.flatMap((r) => r.candidates.map((c) => c.id)))].filter(isUuid);
    const members = ids.length && ctx.can('member.view')
      ? await query<Record<string, unknown>>(`select id, number, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') as date_of_birth, cin, plan_member_id, phone, street, city, zip, status from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])
      : [];
    const identity = (kind: string, values: Record<string, string>) => {
      const k = kind as FileKind;
      const find = (label: string) => allFiles().find((f) => f.id === k)?.columns.find((c) => c.label.startsWith(label))?.id ?? '';
      return {
        cin: values[find('Medi-Cal Member Client Index Number')] ?? '', firstName: values[find('Member First Name')] ?? '', lastName: values[find('Member Last Name')] ?? '', dateOfBirth: values[find('Member Date of Birth')] ?? '',
        phone: values[find(k === 'MIF' ? 'Member Primary Phone Number' : 'Member Phone Number')] ?? '', street: values[find('Member Residential Address')] ?? '', city: values[find('Member Residential City')] ?? '', zip: values[find('Member Residential Zip Code')] ?? '',
      };
    };
    return { rows: rows.map(({ values, ...r }) => ({ ...r, fromPlan: identity(String(r.kind), values as Record<string, string>) })), members: Object.fromEntries(members.map((m) => [m.id, m])), canDecide: ctx.can('exchange_file.edit') };
  });
  app.post<{ Params: { id: string } }>('/api/exchange/rows/:id/resolve', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.edit');
    const body = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('use_existing'), memberId: uuid('the member') }), z.object({ decision: z.literal('create_new') }), z.object({ decision: z.literal('skip'), reason: z.string().trim().min(3, 'Reason is required.').max(250) }),
      z.object({ decision: z.literal('by_hand'), memberId: uuid('the member you entered') }), z.object({ decision: z.literal('ask_plan'), note: z.string().trim().min(3, 'Say who you asked and what.').max(500) }),
    ]).parse(request.body);
    return resolveRow(ctx, request.params.id, body);
  });

  // ---------- comparing a return file with billing ----------
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/billing-compare', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    // The comparison names charges and claims, so it needs sight of billing too.
    if (!ctx.can('service_line.view') && !ctx.can('claim.view')) throw forbidden('Comparing with billing needs access to charges or claims.');
    return reconcile(ctx, request.params.id);
  });

  // ---------- sending ----------
  app.post('/api/exchange/outbound', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.create');
    const body = z.object({ kind: z.string().refine(isOutboundKind, 'Choose which file to prepare.'), payerId: uuid('the plan'), periodStart: isoDate, periodEnd: isoDate, correctsFileId: uuid('the file to correct').nullable().optional() }).parse(request.body);
    assertCan(ctx, 'plan_files.send'); const file = await startOutbound(ctx, body as never);
    reply.code(201);
    return fileView(ctx, file.id);
  });
  const step = (path: string, run: (ctx: Ctx, id: string, body: unknown) => Promise<RecordRow>) => app.post<{ Params: { id: string } }>(`/api/exchange/files/:id/${path}`, async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'plan_files.send');
    await run(ctx, request.params.id, request.body ?? {});
    return fileView(ctx, request.params.id);
  });
  step('refresh', (ctx, id) => refreshOutbound(ctx, id));
  step('submit', (ctx, id, body) => submitOutbound(ctx, id, z.object({ reasons: z.record(z.string(), z.string().max(500)).optional() }).parse(body)));
  step('approve', (ctx, id, body) => decideOutbound(ctx, id, { approve: true, ...z.object({ note: z.string().max(500).optional() }).parse(body) }));
  step('return', (ctx, id, body) => decideOutbound(ctx, id, { approve: false, ...z.object({ note: z.string().trim().min(1, 'Enter what needs to change.').max(500) }).parse(body) }));
  step('generate', (ctx, id) => generateOutbound(ctx, id));
  step('deliver', (ctx, id, body) => deliverOutbound(ctx, id, z.object({ route: z.enum(['sftp', 'portal', 'secure_email'], 'Choose how the file goes.'), reference: z.string().max(250).nullable().optional(), at: z.string().max(40).nullable().optional(), document_ids: z.array(z.uuid()).max(10).nullable().optional() }).parse(body)));
  step('entered-by-hand', (ctx, id, body) => recordEnteredByHand(ctx, id, z.object({ route: z.enum(['portal', 'secure_email']), reference: z.string().max(250).nullable().optional(), at: z.string().max(40).nullable().optional(), document_ids: z.array(z.uuid()).max(10).nullable().optional(), note: z.string().trim().min(10, 'Enter which template you filled in and who received it.').max(1000) }).parse(body)));
  step('acknowledge', (ctx, id, body) => acknowledgeOutbound(ctx, id, z.object({ reference: z.string().trim().min(1, 'Enter the plan’s confirmation.').max(250), receivedOn: isoDate.nullable().optional(), note: z.string().max(500).nullable().optional() }).parse(body)));
  step('cancel', (ctx, id, body) => cancelOutbound(ctx, id, z.object({ reason: z.string().trim().min(1, 'Cancellation reason is required.').max(500) }).parse(body).reason));
  // A received file that was never applied (a practice upload, the wrong file) is set aside by whoever works on received files.
  app.post<{ Params: { id: string } }>('/api/exchange/files/:id/cancel-received', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'exchange_file.edit');
    await cancelInbound(ctx, request.params.id, z.object({ reason: z.string().trim().min(1, 'Cancellation reason is required.').max(500) }).parse(request.body ?? {}).reason);
    return fileView(ctx, request.params.id);
  });
  app.patch<{ Params: { id: string } }>('/api/exchange/rows/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'plan_files.send');
    const body = z.object({ reason: z.string().max(500).optional(), excluded: z.boolean() }).parse(request.body);
    const { file, row } = await editRow(ctx, request.params.id, body);
    return { row, summary: await outboundSummary(file.id) };
  });

  app.post<{ Params: { id: string } }>('/api/exchange/rows/:id/protected-contact', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'plan_files.send');
    const { file, row } = await decideProtectedContact(ctx, request.params.id, z.object({ share: z.boolean('Choose whether to send it to the plan.'), reason: z.string().trim().min(1, 'Reason is required.').max(500) }).parse(request.body));
    return { row, summary: await outboundSummary(file.id) };
  });

  // ---------- the log, one file, its rows, its bytes ----------
  app.get('/api/exchange/files', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    const q = z.object({ direction: z.enum(['inbound', 'outbound']).optional(), kind: z.string().optional(), payerId: z.string().optional(), status: z.string().optional(), from: isoDate.optional(), to: isoDate.optional(), q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(25) }).parse(request.query);
    const where = ['f.agency_id = $1'];
    const params: unknown[] = [ctx.agency.id];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (q.direction) add('f.direction = ?', q.direction);
    if (q.kind) add('f.kind = ?', q.kind);
    if (q.payerId && isUuid(q.payerId)) add('f.payer_id = ?', q.payerId);
    if (q.status) add('f.status = ?', q.status);
    // A file of a period that touches these days; one without a period counts by the day it came or was made.
    if (q.from) add('coalesce(f.period_end, agency_day(f.agency_id, f.created_at)) >= ?::date', q.from);
    if (q.to) add('coalesce(f.period_start, agency_day(f.agency_id, f.created_at)) <= ?::date', q.to);
    if (q.q?.trim()) add(`(f.file_name ilike ? or f.number ilike $${params.length + 1} or f.sha256 ilike $${params.length + 1})`, `%${q.q.trim().replace(/[%_\\]/g, '\\$&')}%`);
    const [count] = await query<{ n: number }>(`select count(*)::int as n from o_exchange_file f where ${where.join(' and ')}`, params);
    const rows = await query(`${FILE_SQL} where ${where.join(' and ')} order by f.created_at desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`, params);
    return { files: rows, total: count?.n ?? 0, page: q.page, pageSize: q.pageSize, note: 'Removed entries stay listed and are marked as removed. Files and history can’t be erased.' };
  });
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    return fileView(ctx, request.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/rows', async (request) => {
    const ctx = await requireMember(request);
    assertRows(ctx);
    const q = z.object({ show: z.enum(['all', 'errors', 'warnings', 'review', 'new', 'matched', 'invalid', 'changed', 'left_out', 'by_hand', 'failed']).default('all'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(25) }).parse(request.query);
    const file = await getRecord(ctx, 'exchange_file', request.params.id, { system: true });
    const filter: Record<string, string> = {
      all: '', errors: `and 'error' = any(levels) and not excluded`, warnings: `and 'warning' = any(levels) and not excluded`, review: `and match_status = 'review'`, new: `and match_status = 'new'`, matched: `and match_status = 'matched'`,
      invalid: `and match_status = 'invalid'`, changed: `and change in ('new','changed')`, left_out: 'and excluded = true', by_hand: `and overrides <> '{}'::jsonb`, failed: `and result->>'action' = 'failed'`,
    };
    const [count] = await query<{ n: number }>(`select count(*)::int as n from exchange_file_row where file_id = $1 and agency_id = $2 ${filter[q.show]}`, [file.id, ctx.agency.id]);
    const rows = await query(
      `select id, row_key, row_index, raw, "values", extras, problems, member_id, member_label, match_status, match_reason, candidates, change, change_cells, overrides, links, excluded, excluded_reason, result - 'hints' - 'notes' as result, applied_at
         from exchange_file_row where file_id = $1 and agency_id = $2 ${filter[q.show]} order by row_index limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`, [file.id, ctx.agency.id]);
    const columns = isFileKind(file.kind) ? allFiles().find((f) => f.id === file.kind)!.columns.map((c) => ({ id: c.id, label: c.label, table: c.table, requirement: c.requirement, format: c.format, codes: c.codes })) : [];
    if (q.page === 1) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: 'Opened the rows of a plan data file', ip: ctx.ip, userAgent: ctx.userAgent });
    const owners = file.direction === 'outbound' && file.status === 'draft' ? await gapOwners(ctx, file.id) : {};
    return { rows: rows.map(({ row_key, ...r }) => ({ ...r, owner: owners[String(row_key)] ?? null })), total: count?.n ?? 0, page: q.page, pageSize: q.pageSize, columns, labels: isFileKind(file.kind) ? labelsOf(file.kind, String(file.schema_version ?? '') || undefined) : {} };
  });
  /** Every issue with its rule and the page of the state's guide; the same as a file with `download`. */
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/report', async (request, reply) => {
    const ctx = await requireMember(request); assertRows(ctx); const q = z.object({ level: z.enum(['error', 'warning']).optional(), column: z.string().max(60).optional(), download: z.enum(['1']).optional() }).parse(request.query);
    const file = await getRecord(ctx, 'exchange_file', request.params.id); if (!q.download) return validationReport(ctx, file, q);
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${String(file.number)}_validation.csv"`).send(await reportFile(ctx, file, q));
  });
  /** What is different from the last file the plan got. */
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/compare', async (request) => {
    const ctx = await requireMember(request); assertRows(ctx); const file = await getRecord(ctx, 'exchange_file', request.params.id); if (!isOutboundKind(file.kind)) throw badRequest('Only a file for a plan can be compared.'); return comparePeriods(ctx, file);
  });
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/proof-pack', async (request, reply) => {
    const ctx = await requireMember(request); assertRows(ctx); const pack = await proofPack(ctx, await getRecord(ctx, 'exchange_file', request.params.id));
    return reply.header('Content-Type', 'application/zip').header('Content-Disposition', `attachment; filename="${pack.name}"`).send(pack.data);
  });
  /** The stored copy, byte for byte. Every download is recorded. */
  app.get<{ Params: { id: string } }>('/api/exchange/files/:id/download', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_file.view');
    const file = await getRecord(ctx, 'exchange_file', request.params.id, { system: true });
    if (!ctx.can('data.export') && !ctx.can(file.direction === 'outbound' && file.kind !== 'CUSTOM' ? 'plan_files.send' : 'exchange_file.edit')) throw forbidden('Downloading a file needs permission to export data or to work on plan data files.');
    if (!file.sha256) throw badRequest('This file has not been made yet, so there is nothing to download.');
    const data = await readKept(ctx.agency.id, String(file.sha256));
    await logEvent(ctx, file.id, 'downloaded', `Downloaded ${String(file.file_name)}.`, { sha256: file.sha256 });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: Number(file.row_count ?? 0), object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: `Downloaded plan data file ${String(file.file_name)}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', String(file.content_type ?? 'application/octet-stream')).header('Content-Disposition', `attachment; filename="${String(file.file_name).replace(/[^A-Za-z0-9._-]+/g, '_')}"`).header('X-File-SHA256', String(file.sha256)).send(data);
  });
  /** What plans have sent about one member, exactly as received. */
  app.get<{ Params: { id: string } }>('/api/exchange/members/:id/plan-data', async (request) => {
    const ctx = await requireMember(request);
    assertRows(ctx);
    const member = await getRecord(ctx, 'member', request.params.id, { audit: true });
    const rows = await query(
      `select r.id, r.row_index, r.raw, r.problems, r.change, r.change_cells, r.result - 'hints' - 'notes' as result, f.id as file_id, f.number as file_number, f.kind, f.file_name, f.created_at as received_at, p.name as payer_name
         from exchange_file_row r join o_exchange_file f on f.id = r.file_id left join o_payer p on p.id = f.payer_id
        where r.agency_id = $1 and r.member_id = $2 and f.direction = 'inbound' order by f.created_at desc limit 24`, [ctx.agency.id, member.id]);
    return { rows };
  });

  // ---------- other layouts: column maps, dry run, import, export ----------
  const mappingOf = async (ctx: Ctx, id: string): Promise<{ record: RecordRow; mapping: Mapping }> => {
    const record = await getRecord(ctx, 'exchange_mapping', id);
    return { record, mapping: { direction: record.direction as Mapping['direction'], object: String(record.object), columns: (record.columns ?? []) as Mapping['columns'], options: (record.options ?? {}) as Mapping['options'] } };
  };
  /** Reads just the header row of a file, to start a column map from it. */
  app.post('/api/exchange/jobs/headers', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_mapping.view');
    const { data, fileName } = await upload(request);
    const table = await readForMapping(data, fileName);
    return { headers: table.headers, sample: table.rows.slice(0, 5), rows: table.rows.length, sheet: table.sheet ?? null, sheetNames: table.sheetNames ?? [] };
  });
  app.post('/api/exchange/jobs/dry-run', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'exchange_mapping.view');
    const { data, fileName, fields } = await upload(request);
    const { mapping } = await mappingOf(ctx, z.object({ mappingId: uuid('a column map') }).parse(fields).mappingId);
    if (mapping.direction !== 'import') throw badRequest('This column map is for exports. Choose an import column map.');
    const result = await dryRun(ctx, mapping, await readForMapping(data, fileName, mapping.options));
    return { ...result, rows: result.rows.slice(0, 200) };
  });
  app.post('/api/exchange/jobs/import', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'data.import');
    const { data, fileName, fields } = await upload(request);
    const { record, mapping } = await mappingOf(ctx, z.object({ mappingId: uuid('a column map') }).parse(fields).mappingId);
    if (mapping.direction !== 'import') throw badRequest('This column map is for exports. Choose an import column map.');
    assertCan(ctx, `${mapping.object}.create`);
    const kept = await keepFile(ctx.agency.id, data);
    const [same] = await query<{ id: string; number: string }>(`select id, number from o_exchange_file where agency_id = $1 and sha256 = $2 and mapping_id = $3 and direction = 'inbound' and deleted_at is null limit 1`, [ctx.agency.id, kept.sha256, record.id]);
    if (same) return { duplicate: true, fileId: same.id, number: same.number, message: `This file was already imported with this column map (${same.number}). Nothing was changed.` };
    const result = await runImport(ctx, mapping, await readForMapping(data, fileName, mapping.options));
    const file = await createRecord(ctx, 'exchange_file', {
      kind: 'CUSTOM', direction: 'inbound', status: 'applied', mapping_id: record.id, payer_id: record.payer_id ?? null, file_name: fileName.slice(0, 240), sha256: kept.sha256, size_bytes: kept.size, source: 'upload',
      row_count: result.created + result.failed + result.skipped, error_count: result.failed + result.skipped, warning_count: 0, counts: { created: result.created, failed: result.failed, skipped: result.skipped, object: mapping.object }, received_by: ctx.user.id, applied_by: ctx.user.id, applied_at: now().toISOString(), version: 1,
    }, { system: true });
    await logEvent(ctx, file.id, 'applied', `Imported ${fileName} with the column map “${String(record.name)}”: ${result.created} created, ${result.skipped} skipped for errors, ${result.failed} not saved.`, { issues: result.issues.slice(0, 100) });
    reply.code(201);
    return { duplicate: false, fileId: file.id, number: file.number, created: result.created, failed: result.failed, skipped: result.skipped, issues: result.issues.slice(0, 200) };
  });
  app.post('/api/exchange/jobs/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'data.export');
    const { record, mapping } = await mappingOf(ctx, z.object({ mappingId: uuid('a column map') }).parse(request.body).mappingId);
    if (mapping.direction !== 'export') throw badRequest('This column map is for imports. Choose an export column map.');
    assertExport(ctx, mapping.object);
    const out = await runExport(ctx, mapping);
    const kept = await keepFile(ctx.agency.id, out.buffer);
    const fileName = `${String(record.name).replace(/[^A-Za-z0-9]+/g, '_')}_${todayIn(ctx.agency.timezone).replaceAll('-', '')}.${out.extension}`;
    const file = await createRecord(ctx, 'exchange_file', {
      kind: 'CUSTOM', direction: 'outbound', status: 'generated', mapping_id: record.id, payer_id: record.payer_id ?? null, file_name: fileName, sha256: kept.sha256, size_bytes: kept.size, content_type: out.contentType, source: 'download',
      row_count: out.rows, error_count: 0, warning_count: 0, counts: { rows: out.rows, object: mapping.object }, prepared_by: ctx.user.id, generated_at: now().toISOString(), version: 1,
    }, { system: true });
    await logEvent(ctx, file.id, 'made', `Created ${fileName} with the column map “${String(record.name)}”: ${out.rows} row${out.rows === 1 ? '' : 's'}.`, { sha256: kept.sha256 });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: out.rows, object: mapping.object, summary: `Exported ${count(out.rows, 'record')} with the column map ${String(record.name)}`, ip: ctx.ip, userAgent: ctx.userAgent });
    reply.code(201);
    return { fileId: file.id, number: file.number, fileName, rows: out.rows };
  });
  /** Saves a column map after checking it names real fields. (Listing and deleting use the ordinary record routes.) */
  app.post('/api/exchange/mappings', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({
      id: uuid('a column map').optional(), name: z.string().trim().min(1, 'Give the column map a name.').max(120), direction: z.enum(['import', 'export']), object: z.string().min(1, 'Choose a record type.'), payerId: uuid('a plan').nullable().optional(), notes: z.string().max(2000).nullable().optional(),
      columns: z.array(z.object({ header: z.string().max(200), field: z.string().max(80), transforms: z.array(z.record(z.string(), z.unknown())).max(12).optional() })).min(1, 'Add at least one column.').max(300),
      options: z.object({ format: z.enum(['csv', 'xlsx']).optional(), sheet: z.string().max(60).nullable().optional(), delimiter: z.enum([',', '|', '\t', ';']).optional() }).optional(),
    }).parse(request.body);
    const { getObject } = await import('../platform/registry.js');
    const def = getObject(body.object);
    if (!def) throw badRequest('Choose a record type.');
    const data = { name: body.name, direction: body.direction, object: body.object, payer_id: body.payerId ?? null, notes: body.notes ?? null, columns: body.columns, options: body.options ?? {} };
    if (body.id) return { mapping: await updateRecord(ctx, 'exchange_mapping', body.id, data) };
    reply.code(201);
    return { mapping: await createRecord(ctx, 'exchange_mapping', data) };
  });
}
