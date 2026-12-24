// A report for somebody outside the agency. Asking for approval makes a sealed copy: the PDF and the data file exactly as the reader will get them, with their
// fingerprints, the definitions they were counted with and the agency's own list of what was left out. A second person decides on that copy, and only that copy
// leaves. It never changes: corrected data makes a new copy beside it. The state's rule for small numbers is in suppress.ts. A copy that names members is a
// disclosure: what it may hold and what it writes is in release-members.ts, and only somebody who manages compliance (the privacy officer) decides on it.
import { assertExport } from '../../platform/record-rights.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { RESTRICTED } from '../../platform/program-name.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord, visibleNames } from '../../platform/engine.js';
import { keepBuffer, readBlob } from '../documents/storage.js';
import { isFictionalOnly, mustBeFictional } from '../platform-console/tenant-info.js';
import { assertTotals, totalsCtx } from './audience.js';
import { CONTENT_TYPES, PHI_NOTE, toPdf, toXlsx, type ExportMeta } from './export.js';
import { howCounted, metricVersions, type HowCounted } from './metrics.js';
import { todayIn } from './period.js';
import { dashboardField, loadObjects, resolveDateRange, runReport, suppressionLogOf, type SuppressionEntry } from './run.js';
import { asList, buildMemberRows, logMembers, stillAllowed, type KeptBack, type MemberTerms, type SharedMember } from './release-members.js';
import { getReport, getSettings, notify, saveSettings, type ReportRow } from './store.js';
import { NOT_SHOWN_NOTE, SUPPRESSION_SOURCE } from './suppress.js';
import type { ReportDefinition, ReportResult } from './types.js';
import { readSealed } from '../../platform/kept-files.js';

registerDdl(
  `create table if not exists report_release_copy (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, release_id uuid not null unique, report_id uuid not null, report_version int not null, name text not null, description text,
     object text not null, definition jsonb not null, period_from date, period_to date, period_text text, result jsonb not null, how jsonb not null, metrics jsonb not null default '[]', left_out jsonb not null default '[]', cautions jsonb not null default '[]',
     pdf_path text not null, pdf_sha256 text not null, data_path text not null, data_sha256 text not null, practice boolean not null default false, cutoff timestamptz not null, built_by text, created_at timestamptz not null)`,
  // Who is in a copy that names members and what allows it, and who was left out of it.
  `alter table report_release_copy add column if not exists members jsonb`,
  `alter table report_release_copy add column if not exists kept_back jsonb`,
  `create table if not exists report_release_event (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, release_id uuid not null, kind text not null, format text, recipient text not null, recipient_type text, route text, members int not null default 0, user_id text, user_name text, at timestamptz not null)`,
  `create index if not exists report_release_event_idx on report_release_event (agency_id, release_id, at)`,
  `create index if not exists report_release_copy_report_idx on report_release_copy (agency_id, report_id, created_at desc)`,
);

export interface Copy {
  release_id: string; report_id: string; report_version: number; name: string; description: string | null; object: string; definition: ReportDefinition; period_from: string | null; period_to: string | null; period_text: string | null; result: ReportResult; how: HowCounted;
  metrics: unknown[]; left_out: SuppressionEntry[]; cautions: string[]; pdf_path: string; pdf_sha256: string; data_path: string; data_sha256: string; practice: boolean; cutoff: string; built_by: string | null; members: SharedMember[] | null; kept_back: KeptBack[] | null;
}
const COPY = `release_id::text, report_id::text, report_version, name, description, object, definition, to_char(period_from, 'YYYY-MM-DD') as period_from, to_char(period_to, 'YYYY-MM-DD') as period_to, period_text, result, how, metrics, left_out, cautions, pdf_path, pdf_sha256, data_path, data_sha256, practice, cutoff, built_by, members, kept_back`;
const ROW = `id::text, number, report_id, report_name, report_version, status, recipient, recipient_type, recipient_state, recipient_organization_id::text, purpose, requested_by, requested_at, decided_by, decided_at, decision_note, to_char(expires_on, 'YYYY-MM-DD') as expires_on, coalesce(names_members, false) as names_members, disclosure_purpose, legal_basis, basis_detail, categories, member_count::int as member_count, disclosed_at`;
interface ReleaseRow {
  recipient_type: string | null; recipient_state: string | null; recipient_organization_id: string | null; names_members: boolean; disclosure_purpose: MemberTerms['purpose'] | null; legal_basis: MemberTerms['basis'] | null; basis_detail: string | null; categories: string[] | null; member_count: number | null; disclosed_at: string | null;
  id: string; number: string; report_id: string; report_name: string; report_version: number; status: string; recipient: string; purpose: string; requested_by: string; requested_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; expires_on: string | null;
}
/** Who decides: totals an approver of releases, names only somebody who manages compliance. */
const decides = (ctx: Ctx, r: { names_members: boolean }) => (r.names_members ? ctx.can('compliance.manage') : ctx.can('report_release.edit'));
const termsOf = (r: ReleaseRow): MemberTerms => ({ recipient: r.recipient, organizationId: r.recipient_organization_id, state: r.recipient_state, basis: r.legal_basis!, basisDetail: r.basis_detail, categories: r.categories ?? [], purpose: r.disclosure_purpose! });
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
/** The agency says once, in writing, that and how it shares totals outside. Without it nothing is released. */
const NEEDS_APPROVAL = 'Your agency hasn’t recorded written approval for sharing totals externally. An approver can record it under Reports > Outside sharing.';
export const NOT_DEIDENTIFIED = 'Suppressing small numbers alone isn’t de-identification under 45 CFR 164.514.';

/** Words that point to one person: the name of a member on file, a client index number, a Social Security number or a member's date of birth. */
export async function identifiersIn(agencyId: string, text: string): Promise<string[]> {
  const found: string[] = []; const plain = text.replace(/\s+/g, ' '); if (!plain.trim()) return [];
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(plain)) found.push('a Social Security number'); if (/\b9\d{7}[A-Z]\d?\b/i.test(plain)) found.push('a client index number');
  const names = await query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null and length(last_name) > 1 and length(first_name) > 1 and (position(lower(first_name || ' ' || last_name) in lower($2)) > 0 or position(lower(last_name || ', ' || first_name) in lower($2)) > 0)`, [agencyId, plain]); if (names[0]!.n) found.push('the name of a member');
  const dates = [...plain.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g)].map((m) => `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`).filter((d) => !Number.isNaN(Date.parse(d)));
  if (dates.length && (await query(`select 1 from o_member where agency_id = $1 and deleted_at is null and date_of_birth = any($2::date[]) limit 1`, [agencyId, dates])).length) found.push('a member’s date of birth');
  return found;
}

/** Copies of the same kind of numbers that were approved before, so that nobody can take one from the other and find a few people. */
async function earlierCopies(agencyId: string, object: string, from: string | null, to: string | null): Promise<ReportResult[]> {
  const rows = await query<{ result: ReportResult; period_from: string | null; period_to: string | null }>(
    `select c.result, to_char(c.period_from, 'YYYY-MM-DD') as period_from, to_char(c.period_to, 'YYYY-MM-DD') as period_to from report_release_copy c join o_report_release r on r.id = c.release_id where c.agency_id = $1 and c.object = $2 and r.status = 'approved' and r.deleted_at is null order by c.created_at desc limit 200`, [agencyId, object]);
  // Two periods that don't touch have no people in common to subtract.
  return rows.filter((r) => !(from && r.period_to && r.period_to < from) && !(to && r.period_from && r.period_from > to)).map((r) => r.result);
}

export async function buildCopy(ctx: Ctx, report: ReportRow, period: { from: string | null; to: string | null; text: string | null }) {
  if (report.audience !== 'outside') throw badRequest('Only reports for readers outside the agency need an approval.');
  const settings = await getSettings(ctx.agency.id); const objects = await loadObjects(ctx); const def = report.definition; assertTotals(def, objects);
  const words = await identifiersIn(ctx.agency.id, [report.name, report.description, ...def.measures.map((m) => m.label), ...def.rows.map((g) => g.label), ...def.cols.map((g) => g.label), ...def.calcs.map((c) => c.label), ...def.buckets.flatMap((b) => [b.label, ...b.ranges.map((r) => r.label)])].filter(Boolean).join(' \n '));
  if (words.length) throw badRequest(`The report text contains ${words.join(' and ')}. Remove it first.`);
  const date = period.from || period.to ? ([period.from, period.to] as [string | null, string | null]) : null; const earlier = await earlierCopies(ctx.agency.id, def.object, period.from, period.to);
  const result = await runReport(totalsCtx(ctx), def, { dashboard: date ? { date } : null, details: false, fiscalStart: settings.fiscalStart, suppress: settings.suppressThreshold, hideZeros: report.hide_zeros, earlier, seconds: 300 });
  if (result.missing) throw badRequest(result.missing.message); if (date && result.notApplied.includes('date range')) throw badRequest('This report has no date field to filter by. Leave the period empty.');
  const root = objects.get(def.object)!; const how = await howCounted(ctx, def, dashboardField(objects, root, def, 'date'), 'outside'); const cautions: string[] = []; const left = suppressionLogOf(result);
  if (result.hidden && result.hidden.of && result.hidden.cells / result.hidden.of > 0.5) cautions.push(`${result.hidden.cells} of ${result.hidden.of} numbers are not shown. Use wider groups or a longer period.`);
  if (left.some((x) => x.reason === 'differencing')) cautions.push('Some numbers are hidden because an earlier released copy would reveal them.');
  return { settings, result, how, cautions, left, metrics: await metricVersions(ctx.agency.id, def), practice: isFictionalOnly(ctx.agency) };
}

const BLOB = 'blob:';
/** Copies made before the files were kept encrypted stand in a folder of their own. */
const readCopy = (agencyId: string, at: string) => (at.startsWith(BLOB) ? readBlob(agencyId, at.slice(BLOB.length)) : readSealed(agencyId, path.resolve(env.UPLOAD_DIR, at)));
const howLines = (how: HowCounted): string[] => [
  `Counts: ${how.records}${how.period ? `, by ${how.period.toLowerCase()}` : ''}`, ...(how.only.length ? [`Only: ${how.only.join('; ')}`] : []),
  ...how.measures.flatMap((m) => [`${m.label}: ${m.what}${m.only.length ? ` (${m.only.join('; ')})` : ''}${m.metric ? `. ${m.metric.name}, version ${m.metric.version}, ${m.metric.basis_label}` : ''}`]), ...(how.left_out.length ? [`Not counted: ${how.left_out.join(' ')}`] : []),
];

export interface ReleaseAsk { recipient: string; recipientType?: string | null; organizationId?: string | null; state?: string | null; purpose: string; date?: string | [string | null, string | null] | null; /** Set for a copy that names members. */ names?: { basis: MemberTerms['basis']; basisDetail?: string | null; categories: string[]; purpose: MemberTerms['purpose'] } | null }

export async function requestRelease(ctx: Ctx, report: ReportRow, input: ReleaseAsk) {
  const names: MemberTerms | null = input.names ? { recipient: input.recipient, organizationId: input.organizationId ?? null, state: input.state ?? null, basis: input.names.basis, basisDetail: input.names.basisDetail?.trim() || null, categories: input.names.categories, purpose: input.names.purpose } : null;
  if (!names && report.audience !== 'outside') throw badRequest('Only reports for readers outside the agency need an approval.');
  if (names?.basis === 'required_by_law' && !ctx.can('compliance.manage') && !ctx.can('phi.sensitive')) throw forbidden('A disclosure required by law is asked for by the privacy officer or a supervisor.');
  if (input.organizationId) await getRecord(ctx, 'organization', input.organizationId);
  if (names && report.audience !== 'internal') throw badRequest('A report of totals is never shared with names.'); if (report.kind === 'pack') throw badRequest('Share the reports of a pack one by one.');
  assertExport(ctx, report.definition.object);
  const pending = await query(`select 1 from o_report_release where agency_id = $1 and deleted_at is null and report_id = $2 and report_version = $3 and status = 'requested' and recipient = $4`, [ctx.agency.id, report.id, report.version, input.recipient]);
  if (pending.length) throw badRequest('This version of the report is already waiting for approval for this recipient.');
  const personal = await identifiersIn(ctx.agency.id, `${input.recipient} \n ${input.purpose}`); if (personal.length) throw badRequest(`The request contains ${personal.join(' and ')}. Remove it first.`);
  const settings = await getSettings(ctx.agency.id); if (!names && !settings.outside) throw badRequest(NEEDS_APPROVAL);
  const range = input.date ? resolveDateRange(input.date, todayIn(ctx.agency.timezone, now()), settings.fiscalStart) : null; const { periodText } = await import('./service.js');
  const period = { from: range?.[0] ?? null, to: range?.[1] ?? null, text: range ? periodText(ctx, [range[0], range[1]], settings.fiscalStart) : null };
  const built = names ? await buildNamed(ctx, report, period, names, settings.fiscalStart) : { ...(await buildCopy(ctx, report, period)), members: null, kept: null }; const def = names ? asList(report.definition) : report.definition;
  const record = await createRecord(ctx, 'report_release', {
    report_id: report.id, report_name: report.name, report_version: report.version, status: 'requested', recipient: input.recipient, recipient_type: input.recipientType ?? null, recipient_state: input.state ?? null, recipient_organization_id: input.organizationId ?? null, purpose: input.purpose, threshold: names ? null : settings.suppressThreshold,
    ...(names ? { names_members: true, disclosure_purpose: names.purpose, legal_basis: names.basis, basis_detail: names.basisDetail, categories: names.categories, member_count: built.members!.length } : {}), requested_by: ctx.user.id, requested_at: now().toISOString(), export_count: 0,
  }, { system: true });
  // The file says for whom it was made, so a copy that travels on can be traced.
  const meta: ExportMeta = {
    title: report.name, description: report.description, agencyName: ctx.agency.name, preparedBy: ctx.agency.legal_name || ctx.agency.name, asOf: now().toISOString(), timezone: ctx.agency.timezone, filters: period.text ? [`Period: ${period.text}`] : [], ...(names ? { phi: true } : {}),
    notes: [...(built.practice ? ['Practice copy with fictional people. Not for use outside.'] : []), `Prepared for ${input.recipient}, ${String(record.number)}.`, ...(names ? [PHI_NOTE] : []), ...(built.result.hidden?.cells ? [NOT_SHOWN_NOTE] : []), ...howLines(built.how)],
  };
  const pdf = await toPdf([{ title: report.name, description: report.description, filters: meta.filters, notes: meta.notes, result: built.result, def }], meta); const data = await toXlsx(built.result, def, meta);
  // Kept like every other file with member information: encrypted, and named by its fingerprint.
  const store = async (data: Buffer, type: string) => `${BLOB}${(await keepBuffer(ctx.agency.id, data, type)).sha256}`; const paths = { pdf: await store(pdf, CONTENT_TYPES.pdf), data: await store(data, CONTENT_TYPES.xlsx) };
  const [builder] = await query<{ saved_by: string | null }>(`select saved_by from report_version where agency_id = $1 and report_id = $2 and version = $3`, [ctx.agency.id, report.id, report.version]);
  await query(`insert into report_release_copy (agency_id, release_id, report_id, report_version, name, description, object, definition, period_from, period_to, period_text, result, how, metrics, left_out, cautions, pdf_path, pdf_sha256, data_path, data_sha256, practice, cutoff, built_by, created_at, members, kept_back)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$22,$24,$25)`,
  [ctx.agency.id, record.id, report.id, report.version, report.name, report.description, def.object, JSON.stringify(def), period.from, period.to, period.text, JSON.stringify(built.result), JSON.stringify(built.how), JSON.stringify(built.metrics), JSON.stringify(built.left), JSON.stringify(built.cautions), paths.pdf, sha(pdf), paths.data, sha(data), built.practice, meta.asOf, builder?.saved_by ?? null, built.members && JSON.stringify(built.members), built.kept && JSON.stringify(built.kept)]);
  const approvers = await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and $3 = any(held_permissions(m.agency_id, m.user_id)) and m.user_id <> $2`, [ctx.agency.id, ctx.user.id, names ? 'compliance.manage' : 'report_release.edit']);
  for (const a of approvers) await notify(ctx.agency.id, a.user_id, 'A report is waiting for your approval', `${ctx.user.name} asked to share “${report.name}” with ${input.recipient}${names ? `, with the names of ${count(built.members!.length, 'member')}` : ''}.`, `/reports/releases/${record.id}`, 'approval');
  return record;
}

/** The copy that names members. Nobody's permission for totals counts here: each member is asked for on their own. */
async function buildNamed(ctx: Ctx, report: ReportRow, period: { from: string | null; to: string | null; text: string | null }, names: MemberTerms, fiscalStart: number) {
  const date = period.from || period.to ? ([period.from, period.to] as [string | null, string | null]) : null; const objects = await loadObjects(ctx); const def = asList(report.definition);
  const built = await buildMemberRows(ctx, report.definition, names, { dashboard: date ? { date } : null, fiscalStart, seconds: 300 });
  if (date && built.result.notApplied.includes('date range')) throw badRequest('This report has no date to choose a period by. Leave the period empty.');
  const how = await howCounted(ctx, def, dashboardField(objects, objects.get(def.object)!, def, 'date'), 'internal'); const words = await identifiersIn(ctx.agency.id, [report.name, report.description].filter(Boolean).join(' \n ')); if (words.length) throw badRequest(`The name of this report holds ${words.join(' and ')}. Take that out first.`);
  return { ...built, how, left: [] as SuppressionEntry[], metrics: await metricVersions(ctx.agency.id, def), practice: isFictionalOnly(ctx.agency) };
}

const find = async (ctx: Ctx, id: string): Promise<ReleaseRow> => {
  if (!isUuid(id)) throw notFound('Request');
  const [r] = await query<ReleaseRow>(`select ${ROW} from o_report_release where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  // A copy with names is opened by the person who asked for it and by whoever decides.
  if (!r || (r.requested_by !== ctx.user.id && !(r.names_members ? decides(ctx, r) : ctx.can('report_release.view')))) throw notFound('Request'); return r;
};
const copyOf = async (ctx: Ctx, id: string) => (await query<Copy>(`select ${COPY} from report_release_copy where agency_id = $1 and release_id = $2`, [ctx.agency.id, id]))[0] ?? null;
/** Why this person may not decide, or null. Whoever built the report or asked for its release can't approve it. */
const mayNotDecide = (ctx: Ctx, r: ReleaseRow, copy: Copy | null): string | null =>
  !decides(ctx, r) ? (r.names_members ? 'Only the privacy officer decides on a report that names members.' : 'Your role cannot approve reports for outside sharing.') : r.requested_by === ctx.user.id ? 'You asked for this approval, so someone else has to decide it.' : copy?.built_by === ctx.user.id ? 'You built this version of the report, so someone else has to decide it.' : null;

export async function decideRelease(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null; expiresOn?: string | null }) {
  const r = await find(ctx, id); if (r.status !== 'requested') throw badRequest('This request has already been decided.'); const copy = await copyOf(ctx, id); const why = mayNotDecide(ctx, r, copy); if (why) throw forbidden(why);
  if (!input.approve && !input.note?.trim()) throw badRequest('Decline reason is required.');
  if (input.approve && !copy) throw badRequest('This request predates sealed copies. Decline it and ask for a new one.');
  if (input.approve && !r.names_members && !(await getSettings(ctx.agency.id)).outside) throw badRequest(NEEDS_APPROVAL);
  if (input.approve && r.names_members) await askAgain(ctx, r, copy!);
  const record = await updateRecord(ctx, 'report_release', id, { status: input.approve ? 'approved' : 'declined', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: input.note?.trim() || null, expires_on: input.approve ? input.expiresOn ?? null : null }, { system: true, reason: input.approve ? 'Approved for outside sharing' : 'Declined for outside sharing' });
  await notify(ctx.agency.id, r.requested_by, input.approve ? 'Your report was approved for outside sharing' : 'Your report was not approved for outside sharing', input.note?.trim() || null, `/reports/releases/${id}`, 'approval');
  return record;
}

const askAgain = async (ctx: Ctx, r: ReleaseRow, copy: Copy) => {
  const no = await stillAllowed(ctx, termsOf(r), copy.members ?? []);
  if (no.length) throw badRequest(`The sharing rules no longer allow ${count(no.length, 'member')} in this copy. Ask for a new copy.`);
};

/** The approved copy, byte for byte. A file that no longer matches its fingerprint is not given out. The first time a copy with names leaves, each member in it gets an entry in the disclosure log. */
/** A demo or practice agency holds invented people. Nothing of it may reach somebody outside who would take it for real. */
const refuseDemo = (ctx: Ctx) => { if (mustBeFictional(ctx.agency)) throw badRequest('This agency has no real records, so its reports can’t be taken out to share.'); };
export async function releasedFile(ctx: Ctx, id: string, format: 'pdf' | 'xlsx', route?: string | null): Promise<{ buffer: Buffer; fileName: string; contentType: string; rowCount: number; format: 'pdf' | 'xlsx' }> {
  refuseDemo(ctx); const r = await find(ctx, id); if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.'); const copy = await copyOf(ctx, id);
  if (r.status !== 'approved' || !copy) throw forbidden('An approver has to approve this copy before it can be downloaded.');
  if (r.expires_on && r.expires_on < todayIn(ctx.agency.timezone, now())) throw forbidden('This approval has ended. Ask for a new one.');
  const buffer = await readCopy(ctx.agency.id, format === 'pdf' ? copy.pdf_path : copy.data_path); const print = sha(buffer); if (print !== (format === 'pdf' ? copy.pdf_sha256 : copy.data_sha256)) throw badRequest('This file no longer matches the copy that was approved, so it can’t be used. Ask for a new release.');
  const fileName = `${r.report_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'report'}-${r.number.toLowerCase()}.${format}`; const at = now();
  if (r.names_members) {
    await askAgain(ctx, r, copy); if (!r.disclosed_at && !route) throw fieldError('route', 'Submission method is required.');
    if (!r.disclosed_at) {
      // One person at a time hands it out. Whoever already has an entry for this copy gets no second one, so a try that broke off is finished by the next.
      await transaction(async (q) => {
        await q(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`report_release:${id}`]); const [still] = await q<{ disclosed_at: string | null }>(`select disclosed_at from o_report_release where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (still?.disclosed_at) return;
        const done = new Set((await query<{ member_id: string }>(`select member_id::text from o_disclosure where agency_id = $1 and document_ref = $2 and deleted_at is null`, [ctx.agency.id, r.number])).map((d) => d.member_id));
        await logMembers(ctx, termsOf(r), copy.members!.filter((m) => !done.has(m.id)), { number: r.number, report: r.report_name, purposeText: r.purpose, route: route!, file: { name: fileName, sha256: print }, at });
        await q(`update o_report_release set disclosed_at = $3 where id = $1 and agency_id = $2`, [id, ctx.agency.id, at]);
      });
    }
  }
  const members = copy.members?.length ?? 0;
  await query(`insert into report_release_event (agency_id, release_id, kind, format, recipient, recipient_type, route, members, user_id, user_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [ctx.agency.id, id, (await query(`select 1 from report_release_event where agency_id = $1 and release_id = $2 limit 1`, [ctx.agency.id, id])).length ? 'again' : 'released', format, r.recipient, r.recipient_type, route ?? null, members, ctx.user.id, ctx.user.name, at]);
  const rowCount = copy.members ? copy.result.details?.rows.length ?? 0 : copy.result.rows.length;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'report', recordId: r.report_id, recordLabel: r.report_name, ...(copy.members ? { rows: rowCount } : {}), summary: `Downloaded the approved copy ${r.number} of “${r.report_name}” for ${r.recipient} as ${format.toUpperCase()}${members ? `, with the names of ${count(members, 'member')}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
  await query(`update o_report_release set export_count = coalesce(export_count, 0) + 1, last_exported_at = $3 where id = $1 and agency_id = $2`, [id, ctx.agency.id, at]);
  return { buffer, fileName, contentType: CONTENT_TYPES[format], rowCount, format };
}

defineAction({
  name: 'show_report_release', title: 'View report release', effect: 'read', permission: ['reports.view'], description: 'One request to share a report outside: the sealed copy as the reader will see it, how it was counted, what was left out and why, and every other copy of the report.', input: z.object({ id: z.uuid().describe('The request.') }),
  run: async (ctx, i) => {
    const r = await find(ctx, i.id); const copy = await copyOf(ctx, i.id); const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[r.requested_by, r.decided_by, copy?.built_by].filter(Boolean)])).map((u) => [u.id, u.name]));
    const history = await query(`select r.id::text, r.number, r.status, r.recipient, r.report_version, c.period_text, c.cutoff, r.decided_at, coalesce(r.export_count, 0)::int as downloads from o_report_release r left join report_release_copy c on c.release_id = r.id where r.agency_id = $1 and r.report_id = $2 and r.deleted_at is null and (r.requested_by = $4 or (coalesce(r.names_members, false) and $5::boolean) or (not coalesce(r.names_members, false) and $3::boolean)) order by r.requested_at desc`, [ctx.agency.id, r.report_id, ctx.can('report_release.view'), ctx.user.id, ctx.can('compliance.manage')]);
    const { pdf_path: _p, data_path: _d, built_by: _b, members: shared, kept_back: kept, ...shown } = copy ?? ({} as Copy);
    // Who is in the copy and who was left out, by the name the reader of this page may see.
    const known = await visibleNames(ctx, 'member', [...(shared ?? []).map((m) => m.id), ...(kept ?? []).flatMap((k) => (k.member_id ? [k.member_id] : []))]); const nameOf = (m: string | null) => (m ? known.get(m) ?? RESTRICTED : null);
    const events = await query(`select kind, format, recipient_type, route, members, user_name, at from report_release_event where agency_id = $1 and release_id = $2 order by at desc limit 50`, [ctx.agency.id, i.id]);
    if (copy?.members) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'report', recordId: r.report_id, recordLabel: r.report_name, rows: copy.members.length, summary: `Opened the copy ${r.number}, with the names of ${count(copy.members.length, 'member')}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ...r, requested_by_name: names.get(r.requested_by) ?? null, decided_by_name: names.get(r.decided_by ?? '') ?? null, built_by_name: names.get(copy?.built_by ?? '') ?? null, copy: copy ? shown : null, members: (shared ?? []).map((m) => ({ id: m.id, name: nameOf(m.id), rows: m.rows, basis: m.basis, reason: m.reason })), kept_back: (kept ?? []).map((k) => ({ ...k, name: nameOf(k.member_id) })), events, history, may_not_decide: r.status === 'requested' ? mayNotDecide(ctx, r, copy) : null, may_download: r.status === 'approved' && ctx.can('data.export'), rule: SUPPRESSION_SOURCE, caution: NOT_DEIDENTIFIED };
  },
});
defineAction({
  name: 'withdraw_report_release', title: 'Withdraw request', effect: 'change', permission: ['reports.view'], description: 'Takes back a request to share a report outside that nobody has decided yet.', input: z.object({ id: z.uuid().describe('The request.') }),
  run: async (ctx, i) => { const r = await find(ctx, i.id); if (r.requested_by !== ctx.user.id) throw forbidden('Only the person who asked can withdraw the request.'); if (r.status !== 'requested') throw badRequest('This request has already been decided.'); await updateRecord(ctx, 'report_release', i.id, { status: 'withdrawn' }, { system: true }); return { ok: true }; },
});
defineAction({
  name: 'record_outside_sharing_approval', title: 'Record approval for outside sharing', effect: 'final', permission: ['report_release.edit'], description: 'Records the agency’s own written approval for sharing totals outside: who approved it, on what date and how the numbers are protected. Without it no report leaves. Empty takes it back.',
  input: z.object({ approved_by: z.string().trim().max(120).describe('Who signed the approval. Empty takes the approval back.'), approved_on: z.string().max(10).nullable().describe('Date of the approval, YYYY-MM-DD.'), method: z.enum(['small_numbers', 'expert', 'safe_harbor']).describe('How totals are protected: small numbers left out, an expert determination, or safe harbor.'), note: z.string().trim().max(500).optional().describe('Where the document is kept.') }),
  run: async (ctx, i) => {
    if (i.approved_by && !/^\d{4}-\d{2}-\d{2}$/.test(i.approved_on ?? '')) throw fieldError('approved_on', 'Approval date is required.'); if (i.approved_on && i.approved_on > todayIn(ctx.agency.timezone, now())) throw fieldError('approved_on', 'The approval date can’t be in the future.');
    const outside = i.approved_by ? { approved_by: i.approved_by, approved_on: i.approved_on!, method: i.method, note: i.note || null, recorded_by: ctx.user.name, recorded_at: now().toISOString() } : null; await saveSettings(ctx.agency.id, { outside });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'report_settings', summary: outside ? `Recorded the approval for sharing totals outside, signed by ${outside.approved_by}` : 'Revoked the approval for sharing totals outside', ip: ctx.ip, userAgent: ctx.userAgent }); return { outside };
  },
});
/** The newest approved copy of a report, for its page. */
export const releasesOf = (ctx: Ctx, reportId: string) => query(
  `select r.id::text, r.number, r.status, r.recipient, coalesce(r.names_members, false) as names_members, r.purpose, r.report_version, r.requested_by, r.requested_at, r.decided_at, to_char(r.expires_on, 'YYYY-MM-DD') as expires_on, c.period_text from o_report_release r left join report_release_copy c on c.release_id = r.id where r.agency_id = $1 and r.deleted_at is null and r.report_id = $2 and (r.requested_by = $4 or (coalesce(r.names_members, false) and $5::boolean) or (not coalesce(r.names_members, false) and $3::boolean)) order by r.requested_at desc limit 20`,
  [ctx.agency.id, reportId, ctx.can('report_release.view'), ctx.user.id, ctx.can('compliance.manage')]);
export { getReport };
