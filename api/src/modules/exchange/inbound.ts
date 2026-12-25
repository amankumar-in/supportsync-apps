// Files a plan sends: the Member Information File (who the plan assigned to the agency) and the
// Community Supports Authorization Status File (what the plan decided on each request).
//
// A file is kept exactly as received, read through the plan's setup, checked cell by cell against
// DHCS's layout, and matched to members. Nothing touches a member record until a person applies it.
// A row that might be an existing member under another ID waits for a person to decide: records are
// never merged automatically. Receiving the same file twice changes nothing.
import { levelsOf, RECORD_TYPE } from './keys.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { matchKey } from '../../db/tags.js';
import { isEcmSql, isEcmType } from '../casework/program-rules.js';
import { createHash } from 'node:crypto';
import { claim, release } from './sftp.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { assertPlanFilesOpen } from './send.js';
import { differs, keepProposal, type Proposal } from './proposals.js';
import { openChange } from '../eligibility/reviews.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError, notFound, ifMissing, logFailure, fits } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, normalizePhone, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { findDuplicates } from '../../routes/crm.js';
import { packagingOf, readPlanFile, recognizeName, statewideToIso, type Profile } from './packaging.js';
import { editionToday, isPractice, NOT_CONFIRMED_WARNING, profileWith, requireProfile, toProfile } from './profiles.js';
import { codeMeaning, col, columnsOf, FILE_NAMES, type FileKind } from './schema.js';
import { getSettings, logEvent, todayIn, type ExchangeSettings } from './settings.js';
import { checkIncoming, keepFile } from './store.js';
import { applyPlanClinical, isNothing, LAST_PCP_VISIT, planDemographics, planValues, rememberPlanValues } from './plan-data.js';
import { planFilePeople } from './people.js';
import { syncFileTasks } from './queue.js';
import { compareWithRecord, noteDifferences, noteReturned, partLabel } from './values.js';
import { countProblems, validateRows, type Problem, type Row } from './validate.js';

export type InboundKind = 'MIF' | 'CS_AUTH';
export const isInboundKind = (value: unknown): value is InboundKind => value === 'MIF' || value === 'CS_AUTH';

const M = (label: string) => col('MIF', label);
const A = (label: string) => col('CS_AUTH', label);
const IDENTITY: Record<InboundKind, { cin: string; first: string; last: string; dob: string }> = {
  MIF: { cin: M('Medi-Cal Member Client Index Number (CIN)'), first: M('Member First Name'), last: M('Member Last Name'), dob: M('Member Date of Birth (MM/DD/YYYY)') },
  CS_AUTH: { cin: A('Medi-Cal Member Client Index Number (CIN)'), first: A('Member First Name'), last: A('Member Last Name'), dob: A('Member Date of Birth (MM/DD/YYYY)') },
};
/** Columns about the file itself, not the member; left out when comparing one file with the last. */
const FILE_LEVEL = new Set([M('Member Information File Production Date (MM/DD/YYYY)'), M('Member Information File Reporting Period'), A('Community Supports Authorization Status File Production Date (MM/DD/YYYY)'), A('Community Supports Authorization Status File Reporting Period')]);
const CS_SERVICE_COLUMNS = columnsOf('CS_AUTH').filter((c) => c.format === 'ind1');
const serviceName = (label: string) => label.split(': ').slice(1).join(': ');
const SYSTEM_CIN = /^\d{8}[A-Za-z]$/;

interface FileRowRecord {
  id: string; file_id: string; row_index: number; raw: Record<string, string>; values: Row; problems: Problem[]; row_key: string | null;
  member_id: string | null; member_label: string | null; match_status: string | null; match_reason: string | null; candidates: Candidate[];
  change: string | null; change_cells: ChangeCell[]; result: RowResult | null; applied_at: string | null;
  /** What the match said before errors held the row. */ fits: 'matched' | 'new' | null; owner_id: string | null; asked_on: string | null; asked_note: string | null;
}
interface Candidate { id: string; name: string; reasons: string[]; score: number }
interface ChangeCell { column: string; label: string; from: string; to: string }
export interface RowResult {
  action: 'created' | 'updated' | 'unchanged' | 'skipped' | 'failed' | 'by_hand';
  memberId?: string; memberCreated?: boolean; coverageId?: string; /** Coverage nobody recorded yet waits as a coverage change. */ coverageProposed?: boolean; /** What this row filled in on the member. */ supplied?: string[]; referralId?: string; referralCreated?: boolean;
  authorizationIds?: string[]; authorizationsCreated?: number; authorizationsUpdated?: number; taskIds?: string[];
  differences?: Array<{ field: string; label: string; ours: string; plan: string }>; notes?: string[]; error?: string;
}

const zeroPhone = (value: string) => !value || /^0+$/.test(value);

// ---------- matching ----------

interface Person { cin: string; first: string; last: string; dob: string | null; phone: string }

export async function matchMember(ctx: Ctx, person: Person, settings: ExchangeSettings): Promise<{ status: 'matched' | 'new' | 'review'; memberId: string | null; label: string | null; reason: string; candidates: Candidate[] }> {
  if (person.cin) {
    const rows = await query<{ id: string; first_name: string; last_name: string; dob: string | null }>(
      `select id, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') as dob from o_member
        where agency_id = $1 and deleted_at is null and (cin__match = $2 or plan_member_id__match = $3) limit 5`, [ctx.agency.id, matchKey(ctx.agency.id, 'cin', person.cin), matchKey(ctx.agency.id, 'plan_member_id', person.cin)]);
    if (rows.length === 1) {
      const m = rows[0]!;
      const label = `${m.last_name}, ${m.first_name}`;
      if (person.dob && m.dob && m.dob !== person.dob) return { status: 'review', memberId: null, label: null, reason: 'A member has this Medi-Cal ID but a different date of birth.', candidates: [{ id: m.id, name: label, reasons: ['Same Medi-Cal ID (CIN)', 'Different date of birth'], score: 90 }] };
      return { status: 'matched', memberId: m.id, label, reason: 'Same Medi-Cal ID (CIN).', candidates: [] };
    }
    if (rows.length > 1) return { status: 'review', memberId: null, label: null, reason: 'More than one member has this Medi-Cal ID.', candidates: rows.map((m) => ({ id: m.id, name: `${m.last_name}, ${m.first_name}`, reasons: ['Same Medi-Cal ID (CIN)'], score: 90 })) };
  }
  const candidates = (await findDuplicates(ctx, 'member', { first_name: person.first, last_name: person.last, date_of_birth: person.dob, phone: person.phone || null })).filter((c) => c.score >= settings.reviewScore);
  if (candidates.length) return { status: 'review', memberId: null, label: null, reason: 'No member has this Medi-Cal ID, but a similar record exists.', candidates: candidates.slice(0, 5) };
  return { status: 'new', memberId: null, label: null, reason: 'No member with this Medi-Cal ID or a similar name and date of birth.', candidates: [] };
}

const personOf = (kind: InboundKind, row: Row): Person => {
  const id = IDENTITY[kind];
  const phone = row[kind === 'MIF' ? M('Member Primary Phone Number') : A('Member Phone Number')] ?? '';
  return { cin: (row[id.cin] ?? '').trim().toUpperCase(), first: (row[id.first] ?? '').trim(), last: (row[id.last] ?? '').trim(), dob: statewideToIso(row[id.dob]), phone: zeroPhone(phone) ? '' : phone };
};

/** What tells one member's row from another's, in this file and in the next one. It holds the key of the Medi-Cal ID and never the ID itself, as do the keys of what a row led to. */
function rowKey(agencyId: string, kind: InboundKind, row: Row): string | null {
  const given = (row[IDENTITY[kind].cin] ?? '').trim(); if (!given) return null; const cin = matchKey(agencyId, 'cin', given);
  if (kind === 'MIF') return cin;
  const services = CS_SERVICE_COLUMNS.filter((c) => row[c.id] === '1').map((c) => c.id.split('.').pop()).join('+') || 'none';
  return `${cin}|${services}|${row[A('Date MCP Received Request for Authorization (MM/DD/YYYY)')] ?? ''}`;
}

// ---------- receiving ----------

export interface ReceiveInput { kind: InboundKind; payerId: string; profileId?: string | null; fileName: string; data: Buffer; source: 'upload' | 'sftp'; remotePath?: string | null; scope?: 'full' | 'additions' | null }

/** Columns that change from month to month by design: shown, but not counted as a change to the member. */
const ROUTINE_CHANGE = new Set([M('ECM Member Record: New/Continuing/Returned/Termed (final report)')]);

/**
 * Whether a member file lists everyone the plan assigns (the monthly file) or only members added since (CenCal's
 * weekly additions). In order: what the person receiving it said; the rows themselves (once a full list has been
 * applied, a full list carries Continuing members, so a file with none is additions, whatever its name says); the
 * name (a weekly name carries _W_ where the monthly carries _M_); a second file for a period that already has a full
 * list. Only a full list is compared for members who left. Staff can correct it on the file afterwards.
 */
async function scopeOf(ctx: Ctx, input: ReceiveInput, periodStart: string | null, payerId: string, rows: Row[], profile: Profile): Promise<{ scope: 'full' | 'additions'; why: string }> {
  if (input.kind !== 'MIF') return { scope: 'full', why: '' };
  if (input.scope) return { scope: input.scope, why: 'Chosen when the file was received.' };
  const [anyFull] = await query<{ id: string }>(`select id from o_exchange_file where agency_id = $1 and payer_id = $2 and kind = 'MIF' and direction = 'inbound' and status = 'applied' and deleted_at is null and coalesce(scope, 'full') = 'full' limit 1`, [ctx.agency.id, payerId]);
  const recordType = M('ECM Member Record: New/Continuing/Returned/Termed (final report)');
  const continuing = rows.filter((r) => (r[recordType] ?? '').trim() === 'Continuing').length;
  // The period the file reports: a monthly list covers the month; a weekly one a few days.
  const periodCell = (rows[0]?.[M('Member Information File Reporting Period')] ?? '').split('.');
  const pStart = statewideToIso(periodCell[0]); const pEnd = statewideToIso(periodCell[1]);
  const days = pStart && pEnd ? Math.round((Date.parse(`${pEnd}T00:00:00Z`) - Date.parse(`${pStart}T00:00:00Z`)) / 86_400_000) + 1 : null;
  if (days !== null && days > 0 && days <= 14) return { scope: 'additions', why: `The file reports ${count(days, 'day')} (${periodCell[0]} to ${periodCell[1]}), not a month, so it lists only additions.` };
  if (anyFull) {
    // Far fewer members than the plan's current list: a partial file, not the whole list.
    const [roster] = await query<{ n: number }>(
      `select count(distinct r.row_key)::int as n from exchange_file_row r join o_exchange_file f on f.id = r.file_id
        where f.agency_id = $1 and f.payer_id = $2 and f.kind = 'MIF' and f.direction = 'inbound' and f.status = 'applied' and f.deleted_at is null and r.row_key is not null
          and coalesce(r.match_status, '') not in ('invalid', 'skipped')
          and f.created_at >= (select max(created_at) from o_exchange_file where agency_id = $1 and payer_id = $2 and kind = 'MIF' and direction = 'inbound' and status = 'applied' and deleted_at is null and coalesce(scope, 'full') = 'full')`,
      [ctx.agency.id, payerId]);
    const current = roster?.n ?? 0;
    if (current >= 4 && rows.length < current / 2) return { scope: 'additions', why: `It lists ${count(rows.length, 'member')}, compared with ${current} on the plan’s current list, so it’s treated as additions only.` };
    if (rows.length && continuing === 0) return { scope: 'additions', why: 'No member in the file is marked Continuing, so it lists only additions.' };
  }
  const named = recognizeName(profile, input.fileName); if (named?.kind === input.kind && named.cadence?.scope) return { scope: named.cadence.scope, why: `The file name is the one of “${named.cadence.label || 'this file'}” in the plan’s setup.` };
  if (/_W_/i.test(input.fileName)) return { scope: 'additions', why: 'The file name marks it as a weekly file (_W_).' };
  if (/_M_/i.test(input.fileName)) return { scope: 'full', why: 'The file name marks it as the monthly file (_M_).' };
  if (!periodStart) return { scope: 'full', why: 'Nothing in the file says it is partial.' };
  const [full] = await query<{ id: string }>(`select id from o_exchange_file where agency_id = $1 and payer_id = $2 and kind = 'MIF' and direction = 'inbound' and status = 'applied' and deleted_at is null and coalesce(scope, 'full') = 'full' and period_start = $3::date limit 1`, [ctx.agency.id, payerId, periodStart]);
  return full ? { scope: 'additions', why: 'A full list for this month was already applied.' } : { scope: 'full', why: 'Nothing in the file says it is partial.' };
}

/** Members a full file no longer lists, compared with the last full list and later additions (only usable rows). */
async function droppedSince(ctx: Ctx, kind: InboundKind, payerId: string, fileId: string | null, keys: Set<string>): Promise<Array<{ key: string; name: string }>> {
  const identity = IDENTITY[kind];
  const [previous] = await query<{ id: string }>(
    `select id from o_exchange_file where agency_id = $1 and kind = $2 and payer_id = $3 and direction = 'inbound' and status = 'applied' and deleted_at is null and coalesce(scope, 'full') = 'full' ${fileId ? 'and id <> $4 and created_at < (select created_at from o_exchange_file where id = $4)' : ''} order by created_at desc limit 1`,
    fileId ? [ctx.agency.id, kind, payerId, fileId] : [ctx.agency.id, kind, payerId]);
  if (!previous) return [];
  const rows = await query<{ row_key: string; values: Row; member_label: string | null }>(
    `select distinct on (r.row_key) r.row_key, r."values", r.member_label from exchange_file_row r join o_exchange_file f on f.id = r.file_id
      where f.agency_id = $1 and f.kind = $2 and f.payer_id = $3 and f.direction = 'inbound' and f.status = 'applied' and f.deleted_at is null and r.row_key is not null and coalesce(r.match_status, '') not in ('invalid', 'skipped')
        and f.created_at >= (select created_at from o_exchange_file where id = $4) ${fileId ? 'and f.id <> $5' : ''}
      order by r.row_key, f.created_at desc`, fileId ? [ctx.agency.id, kind, payerId, previous.id, fileId] : [ctx.agency.id, kind, payerId, previous.id]);
  return rows.filter((r) => !keys.has(r.row_key)).map((r) => ({ key: r.row_key, name: r.member_label ?? `${r.values[identity.last] ?? ''}, ${r.values[identity.first] ?? ''}` }));
}

/** Staff correct what a member file covers. Who left is worked out again; a "no longer in the file" task from a wrong guess is closed. */
export async function setScope(ctx: Ctx, fileId: string, scope: 'full' | 'additions'): Promise<RecordRow> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  if (file.kind !== 'MIF' || file.direction !== 'inbound') throw badRequest('Only a member file from a plan lists members.');
  if (file.scope === scope) return file;
  const keys = new Set((await query<{ row_key: string }>(`select row_key from exchange_file_row where file_id = $1 and row_key is not null`, [fileId])).map((r) => r.row_key));
  const dropped = scope === 'full' ? await droppedSince(ctx, 'MIF', String(file.payer_id), fileId, keys) : [];
  const changes = { ...((file.changes ?? {}) as object), dropped };
  const counts = { ...((file.counts ?? {}) as object), droppedSinceLast: dropped.length, scopeReason: `Changed by ${ctx.user.name}.` };
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { scope, changes, counts }, { system: true, reason: 'What the file covers was corrected' });
  if (scope === 'additions') {
    const [link] = await query<{ record_id: string }>(`select record_id from exchange_record_link where agency_id = $1 and link_key = $2`, [ctx.agency.id, `MIF-dropped:${fileId}`]);
    if (link) await updateRecord(ctx, 'task', link.record_id, { status: 'cancelled', cancel_reason: 'The file has only additions, so no one was removed' }, { system: true, reason: 'The file has only additions, so no one was removed' }).catch(logFailure('Canceling the review of members missing from a file'));
  } else if (file.status === 'applied' && dropped.length) {
    const a = await applyContext(ctx, file);
    await task(a, `MIF-dropped:${fileId}`, {
      subject: `Check ${count(dropped.length, 'member')} no longer in the plan’s member file`, short: 'Check who left the plan’s file', about: String(a.payer.name).slice(0, 80), type: 'review', priority: 'high',
      description: `These members were in the last member file from ${String(a.payer.name)} and are not in ${String(file.number)}: ${dropped.slice(0, 40).map((d) => d.name).join('; ')}${dropped.length > 40 ? '; and more (see the file)' : ''}. Check coverage and whether each is still assigned. Nothing was closed automatically.`,
    }, { action: 'unchanged' });
  }
  await logEvent(ctx, fileId, 'scope_changed', `${ctx.user.name} said this file lists ${scope === 'full' ? 'all assigned members' : 'only members added since the last full list'}. ${dropped.length ? `${dropped.length} member${dropped.length === 1 ? '' : 's'} not included.` : 'No one is treated as removed from the plan.'}`, { scope });
  return saved;
}

export async function receiveInbound(ctx: Ctx, input: ReceiveInput): Promise<{ file: RecordRow; duplicate: boolean }> {
  await assertPlanFilesOpen(ctx);
  // Two copies of one file that arrive at the same moment are read one after the other, so the second finds the first.
  const key = `file:${input.payerId}:${input.kind}:${createHash('sha256').update(input.data).digest('hex')}`; for (let tries = 0; !(await claim(ctx.agency.id, key, 5)); tries += 1) { if (tries >= 60) throw conflict('This file is being read right now. Try again in a minute.'); await new Promise((r) => setTimeout(r, 250)); }
  try { return await receiveOne(ctx, input); } finally { await release(ctx.agency.id, key); }
}
/** An earlier file of the same plan and period with mostly the same members: this one corrects it. Staff can say otherwise on the file. */
async function correctedBy(ctx: Ctx, kind: InboundKind, payerId: string, scope: string, start: string | null, end: string | null, keys: Set<string>): Promise<{ id: string; number: string } | null> {
  if (!start || !end || !keys.size) return null;
  const [last] = await query<{ id: string; number: string; keys: string[] }>(
    `select f.id, f.number, coalesce(array_agg(r.row_key) filter (where r.row_key is not null), '{}') as keys from o_exchange_file f left join exchange_file_row r on r.file_id = f.id
      where f.agency_id = $1 and f.kind = $2 and f.payer_id = $3 and f.direction = 'inbound' and f.deleted_at is null and f.status in ('checked', 'applied') and coalesce(f.scope, 'full') = $4 and f.period_start = $5::date and f.period_end = $6::date
      group by f.id, f.number, f.created_at order by f.created_at desc limit 1`, [ctx.agency.id, kind, payerId, scope, start, end]);
  return last && last.keys.length && last.keys.filter((k) => keys.has(k)).length >= last.keys.length / 2 ? last : null;
}
/** Once the corrected file is applied, what waited in the older one for the same members is answered; a file never applied is replaced. */
async function settleCorrected(ctx: Ctx, file: RecordRow): Promise<void> {
  if (!file.previous_file_id) return; const older = await getRecord(ctx, 'exchange_file', String(file.previous_file_id), { system: true }).catch(ifMissing(null)); if (!older) return;
  const done = await query(`update exchange_file_row o set match_status = 'skipped', match_reason = $3, resolved_by = $4, resolved_at = $5 where o.file_id = $1 and o.match_status in ('review', 'invalid') and o.row_key is not null and exists (select 1 from exchange_file_row n where n.file_id = $2 and n.row_key = o.row_key) returning 1`, [older.id, file.id, `The corrected file ${String(file.number)} has this row.`, ctx.user.id, now()]);
  if (older.status === 'checked' && !(await query(`select 1 from exchange_file_row o where o.file_id = $1 and o.match_status <> 'skipped' and not exists (select 1 from exchange_file_row n where n.file_id = $2 and n.row_key = o.row_key) limit 1`, [older.id, file.id])).length) await updateRecord(ctx, 'exchange_file', older.id, { status: 'replaced' }, { system: true, reason: `Replaced by the corrected file ${String(file.number)}` });
  await logEvent(ctx, older.id, 'corrected', `The plan’s corrected file ${String(file.number)} was applied.${done.length ? ` ${count(done.length, 'open row')} here ${done.length === 1 ? 'is' : 'are'} settled by it.` : ''}`, { fileId: file.id }); await syncFileTasks(ctx, older.id);
}
/** Staff say which earlier file a received one corrects, or that it corrects none. */
export async function setCorrected(ctx: Ctx, fileId: string, earlierId: string | null): Promise<RecordRow> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true }); if (file.direction !== 'inbound') throw badRequest('Only a file from a plan can be marked as a correction here.'); if (earlierId === fileId) throw badRequest('A file cannot correct itself.');
  const earlier = earlierId ? await getRecord(ctx, 'exchange_file', earlierId, { system: true }) : null; if (earlier && (earlier.kind !== file.kind || earlier.payer_id !== file.payer_id || earlier.direction !== 'inbound' || new Date(String(earlier.created_at)) > new Date(String(file.created_at)))) throw badRequest('Choose an earlier file of the same kind from the same plan.');
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { previous_file_id: earlier?.id ?? null }, { system: true, reason: 'Which file it corrects was set' });
  await logEvent(ctx, fileId, 'corrects', earlier ? `${ctx.user.name} said this file corrects ${String(earlier.number)}.` : `${ctx.user.name} said this file corrects no earlier one.`, { fileId: earlier?.id ?? null });
  if (saved.status === 'applied') await settleCorrected(ctx, saved); return saved;
}
async function receiveOne(ctx: Ctx, input: ReceiveInput): Promise<{ file: RecordRow; duplicate: boolean }> {
  const payer = await getRecord(ctx, 'payer', input.payerId, { system: true });
  const profileRecord = await requireProfile(ctx, input.payerId, input.profileId);
  const edition = editionToday(ctx, input.kind); const profile = profileWith(profileRecord, input.kind, edition);
  const checkedHow = await checkIncoming(input.data, (await getSettings(ctx.agency.id)).maxFileMb); const kept = await keepFile(ctx.agency.id, input.data);

  // The same bytes for the same plan and kind of file are the same file: nothing new is created.
  const find = async () => (await query<{ id: string }>(`select id from o_exchange_file where agency_id = $1 and sha256 = $2 and kind = $3 and payer_id = $4 and direction = 'inbound' and deleted_at is null order by created_at limit 1`, [ctx.agency.id, kept.sha256, input.kind, payer.id]))[0];
  const same = await find();
  if (same) {
    // Collected from the plan's folder again under another date: remember where, so that it is not collected every time.
    if (input.remotePath) await query(`update o_exchange_file set remote_path = coalesce(remote_path, $2) where id = $1`, [same.id, input.remotePath]);
    await logEvent(ctx, same.id, 'received_again', `The same file was received again (${input.fileName}). Nothing was changed.`, { source: input.source });
    return { file: await getRecord(ctx, 'exchange_file', same.id, { system: true }), duplicate: true };
  }

  const base = {
    kind: input.kind, direction: 'inbound', payer_id: payer.id, profile_id: profileRecord.id, schema_version: edition, profile_version: Number(profileRecord.version ?? 1), practice: isPractice(profile),
    file_name: input.fileName.slice(0, 240), sha256: kept.sha256, size_bytes: kept.size, source: input.source, remote_path: input.remotePath ?? null, received_by: ctx.user.id.startsWith('system') ? null : ctx.user.id, version: 1,
  };
  let mapped;
  try {
    mapped = await readPlanFile(profile, input.kind, input.data, input.fileName);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const file = await createRecord(ctx, 'exchange_file', { ...base, status: 'blocked', row_count: 0, error_count: 1, warning_count: 0, header_problems: [{ level: 'error', message: error.message }], counts: {} }, { system: true });
    await logEvent(ctx, file.id, 'received', `Received ${input.fileName}, but it could not be read: ${error.message}`, { source: input.source });
    return { file, duplicate: false };
  }

  const schemaColumns = columnsOf(input.kind, edition);
  const headerProblems: Array<{ level: 'error' | 'warning'; message: string }> = [];
  for (const h of mapped.unexpectedHeaders) headerProblems.push({ level: 'error', message: `The column “${h}” is not in the DHCS list for this file and is not an agreed extra column of this plan. Its values are kept with the file and are not used. Ask the plan, or add the column to the setup when it was agreed.` });
  if (mapped.encoding === 'windows-1252' && packagingOf(profile, input.kind).encoding !== 'windows-1252') headerProblems.push({ level: 'warning', message: 'The file is not written in UTF-8. It was read as Windows-1252; check names with accents.' });
  for (const h of mapped.missingHeaders) headerProblems.push({ level: 'error', message: `The file is missing the column "${h}".` });
  const identity = IDENTITY[input.kind];
  const identityMissing = [identity.cin, identity.first, identity.last, identity.dob].filter((id) => !mapped.columnsFound.includes(id));
  const blocked = mapped.missingHeaders.length > schemaColumns.length / 2 || identityMissing.length > 0;
  if (blocked) headerProblems.unshift({ level: 'error', message: `This does not look like a ${FILE_NAMES[input.kind].name} in this plan’s layout: ${mapped.missingHeaders.length} of ${schemaColumns.length} expected columns were not found. Check that the right kind of file and plan are chosen, or update the plan’s file setup.` });

  const problems = validateRows(input.kind, mapped.rows, { version: edition, plan: { extraCodes: packagingOf(profile, input.kind).extraCodes } });
  const byRow = new Map<number, Problem[]>();
  for (const p of problems) byRow.set(p.row, [...(byRow.get(p.row) ?? []), p]);

  const first = mapped.rows[0] ?? {};
  const period = (first[input.kind === 'MIF' ? M('Member Information File Reporting Period') : A('Community Supports Authorization Status File Reporting Period')] ?? '').split('.');
  const { scope, why: scopeWhy } = await scopeOf(ctx, input, statewideToIso(period[0]), payer.id, mapped.rows, profile);

  // What the plan said last time, to show what is new, gone or different. Each member is compared with the latest row
  // any applied file gave for them; who left is judged only between full lists, and only among rows that were applied.
  const [previous] = await query<{ id: string; number: string }>(
    `select id, number from o_exchange_file where agency_id = $1 and kind = $2 and payer_id = $3 and direction = 'inbound' and status = 'applied' and deleted_at is null and coalesce(scope, 'full') = 'full' order by created_at desc limit 1`, [ctx.agency.id, input.kind, payer.id]);
  const previousRows = previous ? await query<{ row_key: string; values: Row; member_label: string | null }>(
    `select distinct on (r.row_key) r.row_key, r."values", r.member_label from exchange_file_row r join o_exchange_file f on f.id = r.file_id
      where f.agency_id = $1 and f.kind = $2 and f.payer_id = $3 and f.direction = 'inbound' and f.status = 'applied' and f.deleted_at is null and r.row_key is not null and coalesce(r.match_status, '') not in ('invalid', 'skipped')
        and f.created_at >= (select created_at from o_exchange_file where id = $4)
      order by r.row_key, f.created_at desc`, [ctx.agency.id, input.kind, payer.id, previous.id]) : [];
  const previousByKey = new Map(previousRows.map((r) => [r.row_key, r]));
  const labelOf = new Map(schemaColumns.map((c) => [c.id, c.label]));

  const settings = await getSettings(ctx.agency.id);
  const counts = { rows: mapped.rows.length, valid: 0, withErrors: 0, matched: 0, new: 0, review: 0, invalid: 0, skipped: 0, newSinceLast: 0, changedSinceLast: 0, sameAsLast: 0, droppedSinceLast: 0 };
  const seenKeys = new Set<string>();
  const firstRowOf = new Map<string, number>();
  const prepared: Array<Record<string, unknown>> = [];

  for (let i = 0; i < mapped.rows.length; i += 1) {
    const row = mapped.rows[i]!;
    const rowProblems = byRow.get(i) ?? [];
    const key = rowKey(ctx.agency.id, input.kind, row);
    const repeatOf = key ? firstRowOf.get(key) : undefined;
    if (key && repeatOf !== undefined) rowProblems.push({ row: i, column: identity.cin, label: labelOf.get(identity.cin) ?? null, level: 'warning', code: 'repeated', message: `This member is also on row ${repeatOf + 1}. Row ${repeatOf + 1} is used; this row isn’t applied.` });
    if (key && repeatOf === undefined) firstRowOf.set(key, i);
    if (key) seenKeys.add(key);
    const hasError = rowProblems.some((p) => p.level === 'error');
    if (hasError) counts.withErrors += 1; else counts.valid += 1;
    const identityError = rowProblems.some((p) => p.level === 'error' && p.column !== null && [identity.cin, identity.first, identity.last, identity.dob].includes(p.column));
    let fits: 'matched' | 'new' | null = null;
    let match: Awaited<ReturnType<typeof matchMember>> | { status: 'invalid' | 'skipped'; memberId: null; label: null; reason: string; candidates: Candidate[] };
    if (blocked || identityError) match = { status: 'invalid', memberId: null, label: null, reason: 'Can’t match: the Medi-Cal ID, name or date of birth is missing or unreadable.', candidates: [] };
    else if (repeatOf !== undefined) match = { status: 'skipped', memberId: null, label: null, reason: `Duplicate of row ${repeatOf + 1}, which is used.`, candidates: [] };
    else {
      match = await matchMember(ctx, personOf(input.kind, row), settings);
      // A row with errors is never applied by itself: it waits in the queue, with each reason, until a person decides (EXCH-069).
      const errors = rowProblems.filter((p) => p.level === 'error').length;
      if (errors && (match.status === 'matched' || match.status === 'new')) {
        fits = match.status; const candidates = match.memberId ? [{ id: match.memberId, name: match.label ?? '', reasons: ['Same Medi-Cal ID (CIN)'], score: 100 }] : match.candidates;
        match = { ...match, status: 'review', memberId: null, reason: `${count(errors, 'value')} missing or invalid`, candidates };
      }
    }
    if (match.status === 'skipped') counts.skipped += 1; else counts[match.status] += 1;

    let change: string | null = null;
    const cells: ChangeCell[] = [];
    if (previous && key) {
      const before = previousByKey.get(key);
      if (!before) { change = 'new'; counts.newSinceLast += 1; }
      else {
        for (const column of schemaColumns) {
          if (FILE_LEVEL.has(column.id)) continue;
          const from = before.values[column.id] ?? '';
          const to = row[column.id] ?? '';
          if (from !== to) cells.push({ column: column.id, label: column.label, from, to });
        }
        // New → Continuing is the plan's routine relabel from one month to the next, not a change to the member.
        change = cells.some((c) => !ROUTINE_CHANGE.has(c.column) || ['Termed', 'Returned'].includes(c.to)) ? 'changed' : 'same';
        if (change === 'changed') counts.changedSinceLast += 1; else counts.sameAsLast += 1;
      }
    }
    prepared.push({ i, raw: mapped.raw[i], values: row, extras: mapped.extras[i], problems: rowProblems, key, match, fits, change, cells });
  }
  const dropped = previous && scope === 'full' ? previousRows.filter((r) => !seenKeys.has(r.row_key)).map((r) => ({ key: r.row_key, name: r.member_label ?? `${r.values[identity.last] ?? ''}, ${r.values[identity.first] ?? ''}` })) : [];
  counts.droppedSinceLast = dropped.length;
  // Counted from the rows as stored, so the totals match what each row shows (repeated members included).
  const totals = countProblems(prepared.flatMap((p) => p.problems as Problem[]));

  const corrects = blocked ? null : await correctedBy(ctx, input.kind, payer.id, scope, statewideToIso(period[0]), statewideToIso(period[1]), seenKeys);
  const owner = (await planFilePeople(ctx.agency.id)).owner?.id ?? null;

  const file = await createRecord(ctx, 'exchange_file', {
    ...base, previous_file_id: corrects?.id ?? null, status: blocked ? 'blocked' : 'checked', row_count: mapped.rows.length, error_count: totals.errors + headerProblems.filter((p) => p.level === 'error').length, warning_count: totals.warnings + headerProblems.filter((p) => p.level === 'warning').length,
    header_problems: headerProblems, counts: { ...counts, scopeReason: scopeWhy }, period_start: statewideToIso(period[0]), period_end: statewideToIso(period[1]), scope,
    changes: previous ? { comparedWith: { id: previous.id, number: previous.number }, new: counts.newSinceLast, changed: counts.changedSinceLast, same: counts.sameAsLast, dropped } : null,
  }, { system: true });

  for (const p of prepared) {
    const match = p.match as { status: string; memberId: string | null; label: string | null; reason: string; candidates: Candidate[] };
    const values = p.values as Row;
    await query(
      `insert into exchange_file_row (agency_id, file_id, row_index, raw, "values", extras, problems, row_key, member_id, member_label, match_status, match_reason, candidates, change, change_cells, fits, owner_id, levels, record_type)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [ctx.agency.id, file.id, p.i, sealedJson(ctx.agency.id, p.raw), sealedJson(ctx.agency.id, values), sealedJson(ctx.agency.id, p.extras ?? {}), sealedJson(ctx.agency.id, p.problems), p.key, match.memberId,
        match.label ?? `${values[identity.last] ?? ''}, ${values[identity.first] ?? ''}`, match.status, match.reason, sealedJson(ctx.agency.id, match.candidates), p.change, sealedJson(ctx.agency.id, p.cells), p.fits, ['review', 'invalid'].includes(match.status) ? owner : null, levelsOf(p.problems), input.kind === 'MIF' ? values[RECORD_TYPE] ?? null : null],
    );
  }
  await logEvent(ctx, file.id, 'received', `Received ${input.fileName}${scope === 'additions' ? ' (additions only, so no one is treated as having left)' : ''}: ${mapped.rows.length} row${mapped.rows.length === 1 ? '' : 's'}, ${totals.errors} error${totals.errors === 1 ? '' : 's'}, ${totals.warnings} warning${totals.warnings === 1 ? '' : 's'}.`, { source: input.source, sha256: kept.sha256, profileStatus: profile.status, checked: checkedHow });
  if (corrects) await logEvent(ctx, file.id, 'corrects', `Taken as the corrected version of ${corrects.number}: same plan, period and members.`, { fileId: corrects.id });
  await syncFileTasks(ctx, file.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'import', object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: `Received plan file ${input.fileName} (${input.kind}, ${count(mapped.rows.length, 'row')})`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { file, duplicate: false };
}

// ---------- applying ----------

async function linkFor(agencyId: string, key: string): Promise<{ object: string; record_id: string } | null> {
  const [row] = await query<{ object: string; record_id: string }>(`select l.object, l.record_id from exchange_record_link l where l.agency_id = $1 and l.link_key = $2`, [agencyId, key]);
  return row ?? null;
}
async function setLink(agencyId: string, key: string, object: string, recordId: string, fileId: string): Promise<void> {
  await query(`insert into exchange_record_link (agency_id, link_key, object, record_id, file_id) values ($1,$2,$3,$4,$5) on conflict (agency_id, link_key) do nothing`, [agencyId, key, object, recordId, fileId]);
}

interface ApplyContext { ctx: Ctx; file: RecordRow; payer: RecordRow; settings: ExchangeSettings; reason: string; today: string; /** What the plan's setup says about the number in a member file. */ authorizationNumber: { means: 'by_letter' | 'outreach' | 'services'; confirmed?: boolean } | null; programs: { ecm: string | null; /** ECM after a release from custody. */ release: string | null; cs: string | null } }

/** The value of a cell, unless the cell broke a rule: a value the plan got wrong is kept with the file but never copied onto a record. */
const reader = (row: FileRowRecord) => {
  const bad = new Set(row.problems.filter((p) => p.level === 'error').map((p) => p.column));
  return (id: string) => (bad.has(id) ? '' : (row.values[id] ?? '').trim());
};

const MEMBER_LABELS: Record<string, string> = {
  first_name: 'First name', last_name: 'Last name', date_of_birth: 'Date of birth', phone: 'Phone', email: 'Email', street: 'Street', city: 'City', state: 'State', zip: 'ZIP code',
  mailing_street: 'Mailing street', mailing_city: 'Mailing city', mailing_state: 'Mailing state', mailing_zip: 'Mailing ZIP code', mrn: 'Medical record number', best_time: 'Best time to reach',
  preferred_contact: 'Preferred contact', cin: 'Medi-Cal ID (CIN)', plan_member_id: 'Plan member ID', spoken_language: 'Spoken language', written_language: 'Written language',
  sex_at_birth: 'Sex assigned at birth', plan_race_code: 'Race or ethnicity code from the plan', pcp_organization_id: 'Primary care provider',
};
/** Fields the record's own defaults fill in (English): a default nobody chose does not count as staff data. */
const DEFAULTED: Record<string, string> = { spoken_language: 'english', written_language: 'english' };

/** California ZIP codes run from 90001 to 96162; the layout has no state column, so the state follows the ZIP. */
const stateOfZip = (zip: string) => (/^9[0-6]\d{3}$/.test(zip) && Number(zip) <= 96162 ? 'CA' : '');

/** The assigned primary care clinic as an organization, found by NPI (or name) or added once. */
async function pcpOrganization(a: ApplyContext, v: (id: string) => string): Promise<string | null> {
  const name = v(M('Primary Care Provider/Clinic Name (Assigned PCP)'));
  if (!name) return null;
  const npi = /^\d{10}$/.test(v(M('Primary Care Provider/Clinic National Provider Identifier (NPI)'))) ? v(M('Primary Care Provider/Clinic National Provider Identifier (NPI)')) : '';
  const [found] = await query<{ id: string }>(
    `select id from o_organization where agency_id = $1 and deleted_at is null and (${npi ? 'npi = $3 or ' : ''}lower(name) = lower($2)) order by (npi is not null) desc limit 1`, npi ? [a.ctx.agency.id, name, npi] : [a.ctx.agency.id, name]);
  if (found) return found.id;
  const phone = normalizePhone(v(M('Primary Care Provider/Clinic Phone Number'))) || null;
  const created = await createRecord(a.ctx, 'organization', { name: name.slice(0, 200), type: 'clinic_or_medical_group', npi: npi || null, phone, notes: `Added as an assigned primary care provider from the plan’s member file ${String(a.file.number)}.` }, { system: true, reason: a.reason });
  return created.id;
}

async function upsertMember(a: ApplyContext, row: FileRowRecord, kind: InboundKind, result: RowResult): Promise<RecordRow> {
  const v = reader(row);
  const id = IDENTITY[kind];
  const L = kind === 'MIF' ? M : A;
  const homeless = v(L('Member Homelessness Indicator')) === '1';
  const placeholder = (value: string) => (['No fixed current address', 'HOMELESS'].includes(value) ? '' : value);
  const phoneRaw = v(kind === 'MIF' ? M('Member Primary Phone Number') : A('Member Phone Number'));
  const phone = zeroPhone(phoneRaw) ? null : normalizePhone(phoneRaw);
  const notes: string[] = result.notes ?? (result.notes = []);
  if (phoneRaw && !zeroPhone(phoneRaw) && !phone) notes.push(`The plan’s phone number (${phoneRaw}) is not a valid US number and was not copied.`);
  const cin = v(id.cin).toUpperCase();
  const zip = (value: string) => (/^\d{5}$/.test(value) && value !== '99999' ? value : '');
  const street = placeholder(v(L('Member Residential Address')));
  const resZip = zip(v(L('Member Residential Zip Code')));
  const mailStreet = placeholder(v(L('Member Mailing Address')));
  const mailZip = zip(v(L('Member Mailing Zip Code')));
  const facts = kind === 'MIF' ? planDemographics(v) : null;
  if (facts?.language.unknown.length) notes.push(`Language codes not on the agency’s list were not copied: ${facts.language.unknown.join('; ')}.`);
  const fromPlan: Record<string, unknown> = {
    first_name: v(id.first), last_name: v(id.last), date_of_birth: statewideToIso(v(id.dob)),
    ...(SYSTEM_CIN.test(cin) ? { cin } : { plan_member_id: cin }),
    mrn: v(L('Medical Record Number (MRN)')), phone, email: v(L('Member Email')).toLowerCase(),
    street, city: v(L('Member Residential City')), state: street || resZip ? stateOfZip(resZip) : '', zip: resZip,
    mailing_street: mailStreet, mailing_city: v(L('Member Mailing City')), mailing_state: mailStreet || mailZip ? stateOfZip(mailZip) : '', mailing_zip: mailZip,
    ...(kind === 'MIF' ? {
      best_time: v(M('Best Contact Time for Member/Caregiver')), preferred_contact: ({ phone: 'phone_call', email: 'email' } as Record<string, string>)[v(M('Best Contact Method for Member/Caregiver'))] ?? '',
      spoken_language: facts!.language.spoken ?? '', written_language: facts!.language.written ?? '', sex_at_birth: facts!.sex ?? '', plan_race_code: facts!.raceCode ?? '',
      pcp_organization_id: await pcpOrganization(a, v),
    } : {}),
  };
  if (!SYSTEM_CIN.test(cin)) notes.push(`The plan’s member ID (${cin}) is not in the usual Medi-Cal form (8 digits and a letter). It was saved as the plan’s member ID instead of the Medi-Cal ID.`);
  // Placeholders the plan types in free-text cells ("Unknown", "None on file") are not values.
  const PLACEHOLDER_FIELDS = new Set(['best_time', 'email', 'mrn', 'street', 'city', 'mailing_street', 'mailing_city']);
  const filled = Object.fromEntries(Object.entries(fromPlan).filter(([key, value]) => value !== '' && value !== null && value !== undefined && !(PLACEHOLDER_FIELDS.has(key) && isNothing(String(value)))));

  const from = { fileId: a.file.id, rowId: row.id, row: row.row_index };
  if (row.member_id) {
    const member = await getRecord(a.ctx, 'member', row.member_id, { system: true });
    const before = await planValues(a.ctx.agency.id, member.id);
    // Empty places are filled. Whatever is on the record already stays, and each difference waits for a person beside its source.
    const { fill, differ, agreed } = compareWithRecord(member, filled, (field, ours) => DEFAULTED[field] === ours && !before.has(field));
    const patch: Record<string, unknown> = { ...fill };
    if (homeless && member.no_fixed_address !== true && !member.street) patch.no_fixed_address = true;
    if (Object.keys(patch).length) { await updateRecord(a.ctx, 'member', member.id, patch, { system: true, reason: `${a.reason}, row ${row.row_index + 1}` }); result.action = 'updated'; }
    await rememberPlanValues(a.ctx.agency.id, member.id, from, agreed.values);
    result.supplied = [...new Set(Object.keys(fill).map((f) => MEMBER_LABELS[f] ?? f))];
    if (differ.length) result.differences = differ.map((d) => ({ field: d.part, label: partLabel(d.part), ours: d.part === 'pcp_organization_id' ? '' : Object.values(d.ours).filter(Boolean).join(', '), plan: d.part === 'pcp_organization_id' ? v(M('Primary Care Provider/Clinic Name (Assigned PCP)')) : Object.values(d.plan).filter(Boolean).join(', ') }));
    await noteDifferences(a.ctx, member, differ, agreed.parts, { ...from, file: String(a.file.number), assignee: a.settings.taskAssigneeId ?? (typeof member.care_manager_id === 'string' ? member.care_manager_id : null) });
    result.memberId = member.id;
    return getRecord(a.ctx, 'member', member.id, { system: true });
  }
  const created = await createRecord(a.ctx, 'member', { ...filled, status: 'prospect', no_fixed_address: homeless }, { system: true, reason: a.reason });
  await rememberPlanValues(a.ctx.agency.id, created.id, from, filled); result.supplied = Object.keys(filled).map((f) => MEMBER_LABELS[f] ?? f);
  result.memberId = created.id; result.memberCreated = true; result.action = 'created';
  return created;
}

/** Coverage in a plan's file is evidence. A missing detail is filled; coverage that is not on record, or differs, waits for a person as a coverage change. */
async function noteCoverage(a: ApplyContext, member: RecordRow, row: FileRowRecord, input: { planName: string; effective: string | null; dual?: boolean | null; why: string; ended?: boolean }, result: RowResult): Promise<void> {
  const [existing] = await query<{ id: string; medicare_dual: boolean | null; plan_name: string | null }>(`select id, medicare_dual, plan_name from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and (end_date is null or end_date >= $4::date) order by effective_date desc nulls last limit 1`, [a.ctx.agency.id, member.id, a.payer.id, a.today]);
  const dual = input.dual ?? null; const fileNo = String(a.file.number); const at = `file ${fileNo}, row ${row.row_index + 1}`;
  if (existing) {
    const patch: Record<string, unknown> = {}; if (dual !== null && existing.medicare_dual === null) patch.medicare_dual = dual; if (!existing.plan_name && input.planName) patch.plan_name = input.planName;
    if (Object.keys(patch).length) await updateRecord(a.ctx, 'coverage', existing.id, patch, { system: true, reason: a.reason });
    result.coverageId = existing.id;
    if (dual !== null && existing.medicare_dual !== null && existing.medicare_dual !== dual) await openChange(a.ctx, { memberId: member.id, coverageId: existing.id, payerId: String(a.payer.id), source: 'plan_file', kinds: ['details'], summary: [`The plan’s ${at} says this member ${dual ? 'also has' : 'does not have'} Medicare.`], proposals: [{ key: 'medicare_dual', on: 'coverage', field: 'medicare_dual', label: 'Also has Medicare', from: existing.medicare_dual ? 'Yes' : 'No', to: dual ? 'Yes' : 'No', state: 'open' }], subject: 'Check whether the member has Medicare: the plan’s file differs', short: 'Check for Medicare' });
    return;
  }
  if (input.ended) return;
  const change = await openChange(a.ctx, {
    memberId: member.id, coverageId: null, payerId: String(a.payer.id), source: 'plan_file', kinds: ['plan_file_new'], noTask: true, newPlan: input.planName || null, summary: [`The plan’s ${at} lists this member. No coverage with ${String(a.payer.name)} is on record.`],
    newCoverage: { plan_name: input.planName || String(a.payer.name), member_number: String(member.cin ?? member.plan_member_id ?? '') || null, from: input.effective, from_why: input.effective ? `The file does not say when coverage began; this is ${input.why}.` : 'The file gives no date to start from.', medicare: dual, file_id: a.file.id, file: fileNo, row: row.row_index + 1 },
  });
  if (change) result.coverageProposed = true;
}

/** A task for a person: the agency's chosen person for plan file work, else the member's lead care manager, else the unassigned queue. Never just whoever pressed Apply. */
async function task(a: ApplyContext, key: string, data: Record<string, unknown>, result: RowResult, member?: RecordRow): Promise<void> {
  if (await linkFor(a.ctx.agency.id, key)) return;
  const assignee = a.settings.taskAssigneeId ?? (typeof member?.care_manager_id === 'string' ? member.care_manager_id : null);
  const created = await createRecord(a.ctx, 'task', { status: 'open', assignee_id: assignee, ...(assignee ? { owner_id: assignee } : {}), source: 'Plan data files', source_key: key.slice(0, 250), ...data }, { system: true, reason: a.reason });
  await setLink(a.ctx.agency.id, key, 'task', created.id, a.file.id);
  (result.taskIds ??= []).push(created.id);
}

/** A file that differs from a confirmed authorization changes nothing by itself: a person decides. A repeat of what somebody already dismissed is not asked again. */
async function proposeChange(a: ApplyContext, id: string, p: Proposal, result: RowResult): Promise<boolean> {
  const current = await getRecord(a.ctx, 'authorization', id, { system: true }).catch(ifMissing(null)); if (!current) return false; result.authorizationIds = [...(result.authorizationIds ?? []), id];
  const facts = (x: unknown) => { const { file_id: _f, file: _n, row: _r, ...rest } = (x ?? {}) as Proposal; return JSON.stringify(rest); };
  if (current.status !== 'proposed' && (!differs(current, p).length || facts(current.proposal_dismissed) === facts(p))) { if (current.proposal) await updateRecord(a.ctx, 'authorization', id, { proposal: null }, { system: true, reason: a.reason }); return false; }
  if (facts(current.proposal) === facts(p)) return false;
  await keepProposal(a.ctx, current, p, a.reason);
  result.authorizationsUpdated = (result.authorizationsUpdated ?? 0) + 1; if (result.action === 'unchanged') result.action = 'updated'; return true;
}

async function applyMifRow(a: ApplyContext, row: FileRowRecord): Promise<RowResult> {
  if (!a.programs.ecm) throw badRequest('Add an Enhanced Care Management program (Setup > Programs, type ECM) before applying a member file.');
  const result: RowResult = { action: 'unchanged', notes: [] };
  const v = reader(row);
  // The plan's final report for someone who was never assigned here: nothing to set up.
  if (v(M('ECM Member Record: New/Continuing/Returned/Termed (final report)')) === 'Termed' && !row.member_id) {
    return { action: 'skipped', notes: ['The plan lists this person as termed and never assigned them to your agency, so no member was created.'] };
  }
  const member = await upsertMember(a, row, 'MIF', result);
  const name = `${v(M('Member Last Name'))}, ${v(M('Member First Name'))}`;
  const cin = v(M('Medi-Cal Member Client Index Number (CIN)')).toUpperCase();
  /** Stands for the ID in the keys of what this row leads to. */ const cinKey = matchKey(a.ctx.agency.id, 'cin', cin);
  const assigned = statewideToIso(v(M('Member Assignment to ECM Provider (MM/DD/YYYY)')));
  const dual = v(M('Member Dually Enrolled in Medicare'));
  await noteCoverage(a, member, row, { planName: v(M('Member’s Managed Care Plan')), effective: assigned, dual: dual === '1' ? true : dual === '0' ? false : null, why: 'the day the plan assigned the member to you', ended: v(M('ECM Member Record: New/Continuing/Returned/Termed (final report)')) === 'Termed' }, result);
  const seenOn = statewideToIso(v(M('Last Visit Date (MM/DD/YYYY)'))); if (seenOn) await rememberPlanValues(a.ctx.agency.id, member.id, { fileId: a.file.id, rowId: row.id, row: row.row_index }, { [LAST_PCP_VISIT]: seenOn });

  const clinical = await applyPlanClinical({ ctx: a.ctx, reason: a.reason, fileNo: String(a.file.number), linkFor: (key) => linkFor(a.ctx.agency.id, key), setLink: (key, object, id) => setLink(a.ctx.agency.id, key, object, id, a.file.id) }, member, v);
  if (clinical.added) { (result.notes ??= []).push(`${clinical.added} health record${clinical.added === 1 ? '' : 's'} added from the plan’s data (conditions, emergency and hospital use, medications, family contacts).`); if (result.action === 'unchanged') result.action = 'updated'; }
  result.notes!.push(...clinical.notes);
  const recordType = v(M('ECM Member Record: New/Continuing/Returned/Termed (final report)'));
  const authNumber = v(M('Member ECM Authorization Number'));
  const authStart = statewideToIso(v(M('ECM Benefit Authorization Effective Date by MCP (MM/DD/YYYY)')));
  const authEnd = statewideToIso(v(M('ECM Benefit Authorization End Date (MM/DD/YYYY)')));
  const fileNo = String(a.file.number);

  // The ECM work that is already open for this member, in either ECM program. New work goes to the program for care after a release from custody when the plan names that population and the agency has the program.
  const [open] = await openTags('arrival', () => query<{ id: string; program_id: string; referral: boolean }>(
    `select x.id, x.program_id, x.rank = 2 as referral from (
       select e.id, e.program_id, 1 as rank, e.created_at from o_episode e join o_program p on p.id = e.program_id and ${isEcmSql('p')} where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.stage <> 'closed'
       union all select r.id, r.program_id, 2, r.created_at from o_referral r join o_program p on p.id = r.program_id and ${isEcmSql('p')} where r.agency_id = $1 and r.member_id = $2 and r.payer_id = $3 and r.deleted_at is null and r.status in ('new','in_review','waiting')) x
      order by x.rank, x.created_at limit 1`, [a.ctx.agency.id, member.id, a.payer.id]));
  const populations = [...new Set(Object.entries(a.settings.crosswalks.populationFromMif).filter(([column]) => v(column) === '1').map(([, value]) => value))];
  const program = open?.program_id ?? (a.programs.release && populations.some((p) => p === 'justice_adult' || p === 'justice_child') ? a.programs.release : a.programs.ecm);

  // The plan's authorization, kept as its own record.
  if (authStart) {
    const key = `MIF-auth:${a.payer.id}:${cinKey}:${authStart}`;
    const link = await linkFor(a.ctx.agency.id, key);
    const data = { plan_reference: authNumber || null, start_date: authStart, end_date: authEnd }; const proposal: Proposal = { ...data, status: 'approved', decision_on: null, denial_reason: null, file_id: a.file.id, file: fileNo, row: row.row_index + 1 };
    if (link) await proposeChange(a, link.record_id, proposal, result);
    else {
      // DHCS labels this column "ECM Benefit Authorization", but a plan may send the number of its outreach authorization here. What the
      // number covers is part of the plan's setup; while nobody said, it is kept as outreach, which covers no services.
      const rule = a.authorizationNumber; const byLetter = rule?.means === 'by_letter';
      const kind = rule?.means === 'services' || (byLetter && /^W/i.test(authNumber)) ? 'initial' : 'outreach';
      const why = [
        `Listed in the plan’s file ${fileNo}, row ${row.row_index + 1}.`,
        kind === 'initial' ? (byLetter ? 'The number starts with W, which the plan uses for services.' : 'The plan’s setup says that this number covers services.')
          : byLetter && /^A/i.test(authNumber) ? 'The number starts with A, which the plan uses for outreach only.' : rule?.means === 'outreach' ? 'The plan’s setup says that this number covers outreach only.' : 'Nothing says whether the number covers outreach or services, so it is kept as outreach.',
        rule?.confirmed ? '' : 'What the number covers is not confirmed with the plan.', kind === 'outreach' ? 'ECM services need their own authorization.' : '',
        // The plan's public guide, shown as a hint and never written as the authorization's units.
        kind === 'outreach' && /cencal/i.test(String(a.payer.name ?? '')) ? 'Expected from the plan’s public guide, not confirmed by contract: six weeks and 10 units.' : '',
      ].filter(Boolean).join(' ');
      const created = await createRecord(a.ctx, 'authorization', { member_id: member.id, payer_id: a.payer.id, program_id: program, type: kind, status: 'proposed', ...data, proposal, submitted_via: 'Plan member file', notes: why }, { system: true, reason: a.reason });
      await setLink(a.ctx.agency.id, key, 'authorization', created.id, a.file.id);
      result.authorizationsCreated = 1; result.authorizationIds = [created.id];
      if (result.action === 'unchanged') result.action = 'updated';
    }
  }

  if (recordType === 'Termed') {
    await task(a, `MIF-termed:${a.payer.id}:${cinKey}:${String(a.file.period_end ?? a.today).slice(0, 10)}`, {
      subject: `Decide whether the case of ${name} closes: the plan’s file lists it as ended (Termed)`, short: 'Decide whether the case closes', type: 'review', priority: 'high', member_id: member.id,
      description: `The plan’s member file ${fileNo} marks this member’s ECM record as Termed (final report). Nothing was closed automatically. Review the member’s episode and close it with the right reason if services have ended.`,
    }, result, member);
    // The end of ECM is a reason to look at the coverage behind it. It ends nothing by itself.
    const [held] = await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(status, 'active') = 'active' order by effective_date desc nulls last limit 1`, [a.ctx.agency.id, member.id, a.payer.id]);
    if (held) await openChange(a.ctx, { memberId: member.id, coverageId: held.id, payerId: String(a.payer.id), source: 'plan_file', kinds: ['plan_file_ended'], summary: [`The plan’s member file ${fileNo} lists this member’s ECM as ended. Check whether their coverage is still active.`], subject: 'Check coverage: the plan’s file lists ECM as ended', short: 'Check if ECM ended' });
    return result;
  }

  const referralKey = `MIF-referral:${a.payer.id}:${cinKey}:${assigned ?? 'no-date'}`;
  if (await linkFor(a.ctx.agency.id, referralKey)) return result;
  // A member who comes back: the case they had is offered to be linked. Nothing is reopened.
  const returned = async (referralId: string) => { if (recordType === 'Returned' && row.member_id) await noteReturned(a.ctx, member, referralId, { fileId: a.file.id, rowId: row.id, row: row.row_index, assignee: a.settings.taskAssigneeId ?? (typeof member.care_manager_id === 'string' ? member.care_manager_id : null) }); };
  if (open) {
    if (recordType === 'New' || recordType === 'Returned') result.notes!.push(`The plan lists this member as ${recordType}, but an open referral or episode already exists, so no second referral was added.`);
    if (open.referral) await returned(open.id);
    return result;
  }
  // The same person may already be on file from another route (a hospital referral, say) before they had a member record.
  const dob = statewideToIso(v(M('Member Date of Birth (MM/DD/YYYY)')));
  // One with a sensitive tag is the same work only in the same program, and only the person's birth date can be asked for: its names are sealed.
  const same = (x: string | null, y: string) => (x ?? '').trim().toLowerCase() === y.trim().toLowerCase();
  const [closed] = (await openTags('arrival', () => query<{ id: string; first: string | null; last: string | null }>(
    `select id, person_first_name as first, person_last_name as last from o_referral where agency_id = $1 and deleted_at is null and member_id is null and status in ('new','in_review','waiting') and sensitive_tags is not null and program_id = $2 and person_dob = $3::date order by created_at`,
    [a.ctx.agency.id, program, dob]))).filter((r) => same(r.first, v(M('Member First Name'))) && same(r.last, v(M('Member Last Name'))));
  const [plain] = closed ? [] : await query<{ id: string; number: string }>(
    `select id, number from o_referral where agency_id = $1 and deleted_at is null and member_id is null and status in ('new','in_review','waiting')
       and lower(person_last_name) = lower($2) and lower(person_first_name) = lower($3) and person_dob = $4::date order by created_at limit 1`,
    [a.ctx.agency.id, v(M('Member Last Name')), v(M('Member First Name')), dob]);
  const earlier = closed ?? plain;
  if (earlier) {
    await openTags('arrival', () => updateRecord(a.ctx, 'referral', earlier.id, { member_id: member.id, payer_id: a.payer.id, plan_reference: authNumber || null, ...(SYSTEM_CIN.test(cin) ? { person_cin: cin } : {}) }, { system: true, reason: `${a.reason}: the plan assigned this person, who was already referred` }));
    await setLink(a.ctx.agency.id, referralKey, 'referral', earlier.id, a.file.id);
    result.referralId = earlier.id; await returned(earlier.id);
    result.notes!.push(`This person was already referred${plain ? ` (${plain.number})` : ''}. That referral now points at the member; no second referral was added.`);
    if (result.action === 'unchanged') result.action = 'updated';
    return result;
  }
  // A due date needs the plan's own document. Without it the referral arrives with none, and the plan's setup page says what is missing (PROG-011).
  const windowDays = isFictionalOnly(a.ctx.agency) || String(a.payer.ack_window_ref ?? '').trim() ? Number(a.payer.ack_window_days ?? 0) : 0;
  const acknowledgeBy = windowDays > 0 ? new Date(new Date(`${a.today}T00:00:00Z`).getTime() + windowDays * 86_400_000).toISOString().slice(0, 10) : null;
  const address = [v(M('Member Residential Address')), v(M('Member Residential City')), v(M('Member Residential Zip Code'))].filter(Boolean).join(', ');
  const referrerPhone = v(M('Referring Individual Phone Number'));
  // The referring organization is linked when the file names one the agency already knows; when the file names none,
  // the plan itself assigned the member. An organization is never made up from a name in a file.
  const referringOrg = v(M('Referring Organization Name'));
  const [knownOrg] = referringOrg ? await query<{ id: string }>(`select id from o_organization where agency_id = $1 and deleted_at is null and lower(btrim(name)) = lower(btrim($2)) order by created_at limit 1`, [a.ctx.agency.id, referringOrg]) : [];
  const sourceOrganizationId = knownOrg?.id ?? (!referringOrg && typeof a.payer.organization_id === 'string' ? a.payer.organization_id : null);
  const referral = await createRecord(a.ctx, 'referral', {
    direction: 'in', status: 'new', program_id: program, payer_id: a.payer.id, received_at: now().toISOString(), referral_date: assigned, origin: 'plan_assignment_file',
    source_organization_id: sourceOrganizationId,
    referrer_name: [v(M('Referring Individual Name')), v(M('Referring Organization Name'))].filter(Boolean).join(' · ').slice(0, 250), referrer_phone: zeroPhone(referrerPhone) ? null : normalizePhone(referrerPhone), referrer_email: v(M('Referring Individual Email Address')).toLowerCase() || null,
    referrer_relationship: codeMeaning('referrer_rel', v(M('Referring Individual Relationship to Member'))),
    member_id: member.id, person_first_name: v(M('Member First Name')), person_last_name: v(M('Member Last Name')), person_dob: statewideToIso(v(M('Member Date of Birth (MM/DD/YYYY)'))),
    person_cin: SYSTEM_CIN.test(cin) ? cin : null, person_phone: member.phone ?? null, person_address: address.slice(0, 250) || null, populations,
    // Carried from the member record the same row just filled, so nobody retypes it.
    person_language: member.spoken_language ?? null,
    referral_type: ({ 1: 'community', 2: 'plan' } as Record<string, string>)[v(M('Referral Type'))] ?? null,
    plan_reference: authNumber || null, acknowledge_by: acknowledgeBy, owner_id: typeof member.care_manager_id === 'string' ? member.care_manager_id : null,
    // The plan's file names the member by Medi-Cal ID, and the row was matched (or created) on it.
    ...(SYSTEM_CIN.test(cin) ? { identity_confirmed_at: now().toISOString(), identity_confirmed_how: `Matched on the Medi-Cal ID in ${fileNo}` } : {}),
    reason: `Assigned by ${String(a.payer.name)} in its member file ${fileNo} (${recordType || 'record type not given'}${v(M('Referral Type')) ? `; ${codeMeaning('referral_type', v(M('Referral Type')))}` : ''}).`,
    notes: `All values the plan sent are stored with file ${fileNo}, row ${row.row_index + 1}.`,
  }, { system: true, reason: a.reason });
  await setLink(a.ctx.agency.id, referralKey, 'referral', referral.id, a.file.id);
  result.referralId = referral.id; result.referralCreated = true; await returned(referral.id);
  if (result.action === 'unchanged') result.action = 'updated';
  await task(a, `MIF-assign:${referral.id}`, {
    subject: `Confirm the plan’s ${recordType === 'Returned' ? 'returned' : 'new'} assignment of ${name} and start outreach`, short: 'Confirm and start outreach', type: 'follow_up', priority: 'high', member_id: member.id, referral_id: referral.id, due_date: acknowledgeBy,
    description: acknowledgeBy
      ? `${String(a.payer.name)} assigned this member for Enhanced Care Management. Acknowledge the assignment by ${acknowledgeBy} (${count(windowDays, 'day')}, as set on the payer).`
      : `${String(a.payer.name)} assigned this member for Enhanced Care Management. No acknowledgment deadline is set for this payer, so this task has no due date. Set “Days allowed to acknowledge a referral” on the payer once the plan confirms it.`,
  }, result, member);
  return result;
}

async function applyCsAuthRow(a: ApplyContext, row: FileRowRecord): Promise<RowResult> {
  const result: RowResult = { action: 'unchanged', notes: [] };
  const v = reader(row);
  const member = await upsertMember(a, row, 'CS_AUTH', result);
  const cin = v(A('Medi-Cal Member Client Index Number (CIN)')).toUpperCase();
  /** Stands for the ID in the keys of what this row leads to. */ const cinKey = matchKey(a.ctx.agency.id, 'cin', cin);
  const status = v(A('Referral Authorization Status'));
  const start = statewideToIso(v(A('Authorization Effective Date (MM/DD/YYYY)')));
  await noteCoverage(a, member, row, { planName: v(A('MCP Name')), effective: start, why: 'the authorization’s first day' }, result);
  const services = CS_SERVICE_COLUMNS.filter((c) => v(c.id) === '1');
  if (!services.length) { result.notes!.push('No Community Supports service is marked on this row, so no authorization was recorded.'); return result; }
  const received = statewideToIso(v(A('Date MCP Received Request for Authorization (MM/DD/YYYY)')));
  const mapped = (a.settings.crosswalks.csAuthStatus as Record<string, string>)[status];
  if (!mapped) { result.notes!.push('The authorization status is missing or not a listed value, so no authorization was recorded.'); return result; }
  const denial = v(A('Denial Reason Code'));
  const name = `${v(A('Member Last Name'))}, ${v(A('Member First Name'))}`;
  for (const service of services) {
    const label = serviceName(service.label);
    const key = `CS_AUTH:${a.payer.id}:${cinKey}:${service.id}:${received ?? 'no-date'}`;
    const data: Record<string, unknown> = {
      status: mapped, plan_reference: v(A('Authorization Number')) || null, requested_on: received, decision_on: status === '1' || status === '4' ? statewideToIso(v(A('Date MCP Provides a Response About the Request for Authorization (MM/DD/YYYY)'))) : null,
      start_date: start, end_date: statewideToIso(v(A('Authorization End Date (MM/DD/YYY)'))), denial_reason: status === '4' && denial ? `${denial}: ${codeMeaning('cs_denial', denial) ?? ''}` : null,
    };
    const link = await linkFor(a.ctx.agency.id, key);
    const proposal: Proposal = { status: mapped as Proposal['status'], plan_reference: data.plan_reference as string | null, start_date: start, end_date: data.end_date as string | null, decision_on: data.decision_on as string | null, denial_reason: data.denial_reason as string | null, file_id: a.file.id, file: String(a.file.number), row: row.row_index + 1 };
    const current = link ? await getRecord(a.ctx, 'authorization', link.record_id, { system: true }).catch(ifMissing(null)) : null;
    let authId: string;
    let statusChanged = false;
    if (current) { authId = current.id; statusChanged = (await proposeChange(a, current.id, proposal, result)) && current.status !== mapped; } else {
      const created = await createRecord(a.ctx, 'authorization', {
        member_id: member.id, payer_id: a.payer.id, program_id: a.programs.cs, type: Number(v(A('Reauthorization Request')) || 0) > 0 ? 'reauthorization' : 'initial', ...data, status: 'proposed', proposal, submitted_via: 'Plan authorization status file',
        notes: `Community Supports service: ${label}. As listed in the plan’s file ${String(a.file.number)}, row ${row.row_index + 1}.`,
      }, { system: true, reason: a.reason });
      await setLink(a.ctx.agency.id, key, 'authorization', created.id, a.file.id);
      authId = created.id; statusChanged = true;
      result.authorizationsCreated = (result.authorizationsCreated ?? 0) + 1;
      if (result.action === 'unchanged') result.action = 'updated';
    }
    (result.authorizationIds ??= []).push(authId);
    if (statusChanged && (status === '1' || status === '3' || status === '4')) {
      const what = status === '1' ? 'approved' : status === '3' ? 'needs more information' : 'denied';
      await task(a, `CS_AUTH-task:${authId}:${status}`, {
        subject: status === '1' ? `Start ${label} for ${name}: the plan approved it` : status === '3' ? `Send the plan what is missing for ${label} for ${name}` : `Tell ${name} that the plan denied ${label}`, short: status === '1' ? 'Start the approved service' : status === '3' ? 'Send what is missing' : 'Tell about the denial', type: 'authorization', priority: status === '1' ? 'normal' : 'high', member_id: member.id,
        description: status === '1' ? `${String(a.payer.name)} approved ${label}${start ? ` from ${start}` : ''}. Start the service and record it.` : status === '3' ? `${String(a.payer.name)} needs more information before deciding on ${label}. Send what is missing.` : `${String(a.payer.name)} denied ${label}${denial ? ` (${codeMeaning('cs_denial', denial)})` : ''}. Tell the member and whoever referred them.`,
      }, result);
    }
  }
  return result;
}

const rowsOf = (fileId: string, where = '') => query<FileRowRecord>(`select * from exchange_file_row where file_id = $1 ${where} order by row_index`, [fileId]);

async function applyContext(ctx: Ctx, file: RecordRow): Promise<ApplyContext> {
  const programs = await query<{ id: string; type: string }>(`select id, type from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and type in ('ecm', 'reentry', 'cs') order by created_at`, [ctx.agency.id]);
  const setup = file.profile_id ? await getRecord(ctx, 'exchange_profile', String(file.profile_id), { system: true }).catch(ifMissing(null)) : null;
  return {
    authorizationNumber: setup ? toProfile(setup).files.MIF?.authorizationNumber ?? null : null,
    ctx, file, payer: await getRecord(ctx, 'payer', String(file.payer_id), { system: true }), settings: await getSettings(ctx.agency.id), reason: `Plan file ${String(file.number)}`, today: todayIn(ctx.agency.timezone),
    programs: { /* An agency that only gives ECM after a release from custody has that program alone. */ ecm: (programs.find((p) => p.type === 'ecm') ?? programs.find((p) => isEcmType(p.type)))?.id ?? null, release: programs.find((p) => p.type === 'reentry')?.id ?? null, cs: programs.find((p) => p.type === 'cs')?.id ?? null },
  };
}

async function applyOne(a: ApplyContext, row: FileRowRecord): Promise<RowResult> {
  let result: RowResult;
  try {
    result = a.file.kind === 'MIF' ? await applyMifRow(a, row) : await applyCsAuthRow(a, row);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    result = { action: 'failed', error: error.message };
  }
  await query(`update exchange_file_row set result = $2, applied_at = $3, member_id = coalesce($4, member_id) where id = $1`, [row.id, JSON.stringify(result), result.action === 'failed' ? null : now(), result.memberId ?? null]);
  return result;
}

async function summarize(fileId: string) {
  const rows = await query<{ match_status: string | null; result: RowResult | null; applied_at: string | null }>(`select match_status, result, applied_at from exchange_file_row where file_id = $1`, [fileId]);
  const sum = (pick: (r: RowResult) => number | boolean | undefined) => rows.reduce((n, r) => n + Number((r.result && pick(r.result)) || 0), 0);
  return {
    applied: rows.filter((r) => r.applied_at).length, failed: rows.filter((r) => r.result?.action === 'failed').length,
    waitingForReview: rows.filter((r) => r.match_status === 'review').length, notUsable: rows.filter((r) => r.match_status === 'invalid').length, skipped: rows.filter((r) => r.match_status === 'skipped').length,
    membersCreated: sum((r) => r.memberCreated), membersUpdated: rows.filter((r) => r.result && !r.result.memberCreated && r.result.action === 'updated').length, membersUnchanged: rows.filter((r) => r.result?.action === 'unchanged').length,
    coveragesProposed: sum((r) => r.coverageProposed), enteredByHand: rows.filter((r) => r.match_status === 'by_hand').length, referralsCreated: sum((r) => r.referralCreated), authorizationsCreated: sum((r) => r.authorizationsCreated), authorizationsUpdated: sum((r) => r.authorizationsUpdated),
    tasksCreated: sum((r) => r.taskIds?.length), rowsWithDifferences: rows.filter((r) => r.result?.differences?.length).length,
  };
}

export interface ApplyOutcome { file: RecordRow; summary: Awaited<ReturnType<typeof summarize>>; appliedNow: number; nothingToDo: boolean }

/** Sets a received file aside before anything of it was applied: a practice upload, the wrong file, one the plan withdrew. It stays on record with the reason; nothing in a member's record changes. */
export async function cancelInbound(ctx: Ctx, fileId: string, reason: string): Promise<RecordRow> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  if (file.direction !== 'inbound') throw badRequest('Only a file received from a plan is set aside here.');
  if (!['received', 'checked', 'blocked'].includes(String(file.status))) throw conflict(file.status === 'cancelled' ? 'This file is already canceled.' : 'Rows of this file were applied, so it can no longer be canceled.');
  const [used] = await query<{ n: number }>(`select count(*)::int as n from exchange_file_row where file_id = $1 and applied_at is not null`, [fileId]);
  if (used && used.n > 0) throw conflict('Rows of this file were applied, so it can no longer be canceled.');
  if (!reason.trim()) throw badRequest('Enter why you’re canceling this file.');
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'cancelled' }, { system: true, reason: `Received file canceled: ${reason.trim()}` });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'exchange_file', recordId: fileId, summary: `Received file ${String(file.number ?? '')} canceled before it was applied: ${reason.trim()}` });
  return saved;
}

/** Applies every row that is matched or new and not yet applied. Running it again does nothing more. */
export async function applyInbound(ctx: Ctx, fileId: string, options: { acknowledgeNotConfirmed?: boolean } = {}): Promise<ApplyOutcome> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  if (file.direction !== 'inbound' || !isInboundKind(file.kind)) throw badRequest('Only a file received from a plan can be applied.');
  if (file.status === 'replaced') throw badRequest('The plan sent a corrected file, which was applied. This one stays on record and is not applied.');
  if (file.status === 'blocked') throw badRequest('This file could not be read, so it cannot be applied. Fix the plan’s file setup or ask the plan for a corrected file.');
  await assertPlanFilesOpen(ctx); if (file.practice === true && !isFictionalOnly(ctx.agency)) throw conflict('This plan has not confirmed its file layout, so its files can’t be applied to real members. Record the confirmation under File setup. Until then, enter the members manually.');
  // The way the plan delivers its files is part of what it confirms (PROG-044). Until it is on record, assigned members are keyed by hand.
  if (!isFictionalOnly(ctx.agency) && file.profile_id && !(await getRecord(ctx, 'exchange_profile', String(file.profile_id), { system: true })).delivery_route) throw conflict('It is not recorded how this plan delivers its files, so its files can’t be applied. Record the delivery route under File setup. Until then, enter the members manually.');
  if (file.practice === true && file.status !== 'applied' && options.acknowledgeNotConfirmed !== true) throw badRequest(`${NOT_CONFIRMED_WARNING} Confirm that this is a practice file before you apply it.`);
  const a = await applyContext(ctx, file);
  const pending = await rowsOf(fileId, `and match_status in ('matched','new') and applied_at is null`);
  if (file.kind === 'MIF' && pending.length && !a.programs.ecm) throw badRequest('Add an Enhanced Care Management program (Setup > Programs, type ECM) before applying a member file.');
  let appliedNow = 0;
  for (const row of pending) if ((await applyOne(a, row)).action !== 'failed') appliedNow += 1;
  const summary = await summarize(fileId);
  const first = file.status !== 'applied';
  const saved = first || appliedNow
    ? await updateRecord(ctx, 'exchange_file', fileId, { status: 'applied', ...(first ? { applied_by: ctx.user.id, applied_at: now().toISOString() } : {}), counts: { ...((file.counts ?? {}) as object), ...summary } }, { system: true })
    : file;
  if (first || appliedNow) {
    // Members the last file listed and this one does not: one task for a person to look into, nothing closed automatically.
    const dropped = ((file.changes as { dropped?: Array<{ key: string; name: string }> } | null)?.dropped ?? []);
    if (first && file.kind === 'MIF' && dropped.length) {
      const result: RowResult = { action: 'unchanged' };
      await task(a, `MIF-dropped:${fileId}`, {
        subject: `Check ${count(dropped.length, 'member')} no longer in the plan’s member file`, short: 'Check who left the plan’s file', about: String(a.payer.name).slice(0, 80), type: 'review', priority: 'high',
        description: `These members were in the last member file from ${String(a.payer.name)} and are not in ${String(file.number)}: ${dropped.slice(0, 40).map((d) => d.name).join('; ')}${dropped.length > 40 ? '; and more (see the file)' : ''}. Check coverage and whether each is still assigned. Nothing was closed automatically.`,
      }, result);
    }
    await logEvent(ctx, fileId, 'applied', `Applied ${appliedNow} row${appliedNow === 1 ? '' : 's'}: ${summary.membersCreated} new member${summary.membersCreated === 1 ? '' : 's'}, ${summary.referralsCreated} referral${summary.referralsCreated === 1 ? '' : 's'}, ${summary.authorizationsCreated} authorization${summary.authorizationsCreated === 1 ? '' : 's'}, ${summary.tasksCreated} task${summary.tasksCreated === 1 ? '' : 's'}. ${summary.waitingForReview} to match.`, { summary, acknowledgedNotConfirmed: file.practice === true });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'import', object: 'exchange_file', recordId: fileId, recordLabel: String(file.number), summary: `Applied plan file ${String(file.file_name)}: ${count(appliedNow, 'row')}`, ip: ctx.ip, userAgent: ctx.userAgent });
  }
  if (first) await settleCorrected(ctx, saved);
  await syncFileTasks(ctx, fileId);
  return { file: saved, summary, appliedNow, nothingToDo: !first && appliedNow === 0 };
}

// ---------- the review queue ----------

export type Decision = { decision: 'use_existing'; memberId: string } | { decision: 'create_new' } | { decision: 'skip'; reason?: string } | { decision: 'by_hand'; memberId: string } | { decision: 'ask_plan'; note: string };

/** A person decides who an uncertain row is. If the file was already applied, the row is applied straight away. */
export async function resolveRow(ctx: Ctx, rowId: string, input: Decision): Promise<{ row: FileRowRecord; result: RowResult | null }> {
  const [row] = await query<FileRowRecord>(`select * from exchange_file_row where id = $1 and agency_id = $2`, [rowId, ctx.agency.id]);
  if (!row) throw notFound('Row');
  if (!['review', 'invalid'].includes(String(row.match_status))) throw badRequest('This row has already been decided.');
  if (row.match_status === 'invalid' && ['use_existing', 'create_new'].includes(input.decision)) throw badRequest('The Medi-Cal ID, name or date of birth on this row cannot be read, so it cannot be taken in. Enter the member manually, or ask the plan.');
  const file = await getRecord(ctx, 'exchange_file', row.file_id, { system: true }); if (file.status === 'replaced') throw badRequest('The plan sent a corrected file. Decide there.');
  if (input.decision === 'ask_plan') {
    await query(`update exchange_file_row set asked_on = $2, asked_note = $3 where id = $1`, [rowId, todayIn(ctx.agency.timezone), fits(input.note, 500, 'note')]); await logEvent(ctx, file.id, 'plan_asked', `Row ${row.row_index + 1}: ${ctx.user.name} asked the plan. ${input.note}`.slice(0, 1000), { rowId });
    const [waiting] = await query<FileRowRecord>(`select * from exchange_file_row where id = $1`, [rowId]); return { row: waiting!, result: null };
  }
  let memberId: string | null = null;
  let label: string | null = row.member_label;
  let status: string;
  if (input.decision === 'use_existing' || input.decision === 'by_hand') {
    const member = await getRecord(ctx, 'member', input.memberId, { system: true });
    memberId = member.id; label = `${String(member.last_name)}, ${String(member.first_name)}`; status = input.decision === 'by_hand' ? 'by_hand' : 'matched';
  } else status = input.decision === 'create_new' ? 'new' : 'skipped';
  const wrong = row.problems.some((p) => p.level === 'error') ? ' The wrong values stay in the file.' : '';
  const reason = input.decision === 'by_hand' ? `${ctx.user.name} entered this member by hand.` : input.decision === 'use_existing' ? `${ctx.user.name} chose the existing member.${wrong}` : input.decision === 'create_new' ? `${ctx.user.name} said this is a new person.${wrong}` : `${ctx.user.name} set this row aside${input.decision === 'skip' && input.reason ? `: ${input.reason}` : '.'}`;
  await query(`update exchange_file_row set match_status = $2, member_id = $3, member_label = $4, match_reason = $5, resolved_by = $6, resolved_at = $7 where id = $1`, [rowId, status, memberId, label, reason, ctx.user.id, now()]);
  await logEvent(ctx, file.id, 'row_decided', `Row ${row.row_index + 1} (${row.member_label ?? 'no name'}): ${reason}`, { rowId, decision: input.decision, memberId });
  let result: RowResult | null = null;
  // Entered by hand: the member counts as assigned by this file, and nothing of the row is written.
  if (status === 'by_hand') { result = { action: 'by_hand', memberId: memberId! }; await query(`update exchange_file_row set result = $2, applied_at = $3 where id = $1`, [rowId, JSON.stringify(result), now()]); }
  if (file.status === 'applied' && (status === 'matched' || status === 'new')) {
    const [fresh] = await query<FileRowRecord>(`select * from exchange_file_row where id = $1`, [rowId]);
    result = await applyOne(await applyContext(ctx, file), fresh!);
    await updateRecord(ctx, 'exchange_file', file.id, { counts: { ...((file.counts ?? {}) as object), ...(await summarize(file.id)) } }, { system: true });
  } else if (file.status === 'applied') {
    await updateRecord(ctx, 'exchange_file', file.id, { counts: { ...((file.counts ?? {}) as object), ...(await summarize(file.id)) } }, { system: true });
  }
  await syncFileTasks(ctx, file.id);
  const [after] = await query<FileRowRecord>(`select * from exchange_file_row where id = $1`, [rowId]);
  return { row: after!, result };
}

export { summarize as summarizeInbound };
