// A report with rows about single members that goes to somebody outside the agency (COMP-103). The sharing check answers for every member first and whoever it
// refuses is left out; the file is sealed; the privacy officer decides on that file; and as it goes out, the disclosure log gets one entry per member.
// Totals have their own way out (reports/release.ts). Precedents: Epic Release of Information for a group of patients, and Looker's review before a look leaves.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { canDiscloseMany } from '../clinical/consents.js';
import type { DisclosureCategory, ShareDecision } from '../clinical/rules.js';
import { keepBuffer, readBlob } from '../documents/storage.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { toXlsx } from '../reports/export.js';
import { metaFor, periodText } from '../reports/service.js';
import { loadObjects, runReport } from '../reports/run.js';
import { getReport, getSettings } from '../reports/store.js';
import type { DashboardFilters, ReportResult } from '../reports/types.js';
import { notifyUsers } from '../scheduling/notify.js';
import { systemCtx } from '../workflow/store.js';
import { writeDisclosure } from './disclosures.js';
import { officerFor } from './settings.js';

registerDdl(
  `create table if not exists member_release (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, number text not null, report_id uuid not null, report_name text not null, period_text text, filters text[] not null default '{}',
     recipient_name text not null, recipient_organization_id uuid, recipient_state text not null, purpose text not null, purpose_detail text, categories text[] not null, law text, route text not null, columns text[] not null, row_count int not null,
     members jsonb not null, left_out jsonb not null default '[]', no_member int not null default 0, file_sha text not null, rows_sha text not null, practice boolean not null default false, status text not null default 'requested',
     requested_by text not null, requested_by_name text not null, requested_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decision_note text, sent_by_name text, sent_at timestamptz, changed_at timestamptz not null, unique (agency_id, number))`,
  `create index if not exists member_release_report on member_release (agency_id, report_id, requested_at desc)`,
);

/** What a report never holds: records of a substance use treatment program leave one by one, with the federal notice and the consent's scope. */
const KINDS = ['general_medical', 'health_insurance', 'mental_health', 'sud_other', 'housing', 'idd', 'hiv', 'genetic', 'criminal_legal', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care'] as const;
const PURPOSES = ['care_coordination', 'treatment', 'payment', 'operations', 'legal', 'other'] as const;
/** The check reads every consent of every member, so one file stays within what a person can review. */
const MOST = 1000;
const TASK = (id: string) => `member_release:${id}:decide`;

interface Included { id: string; name: string; basis: string; consent_id: string | null; reason: string }
interface LeftOut { id: string; name: string; reason: string }
interface Row {
  id: string; number: string; report_id: string; report_name: string; period_text: string | null; filters: string[]; recipient_name: string; recipient_organization_id: string | null; recipient_state: string; purpose: string; purpose_detail: string | null; categories: DisclosureCategory[];
  law: string | null; route: string; columns: string[]; row_count: number; members: Included[]; left_out: LeftOut[]; no_member: number; file_sha: string; rows_sha: string; practice: boolean; status: 'requested' | 'approved' | 'declined' | 'withdrawn' | 'sending' | 'sent';
  requested_by: string; requested_by_name: string; requested_at: Date; decided_by_name: string | null; decided_at: Date | null; decision_note: string | null; sent_by_name: string | null; sent_at: Date | null;
}
const officer = (ctx: Ctx) => ctx.can('privacy.grant_sensitive');
const mayAsk = (ctx: Ctx) => { if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.'); };

/** The member behind each record of a report. Null where a record is about nobody on file. */
async function membersOf(ctx: Ctx, object: string, ids: string[]): Promise<Map<string, string>> {
  if (object === 'member') return new Map(ids.map((id) => [id, id]));
  const objects = await loadObjects(ctx); const root = objects.get(object); const own = root?.fieldMap.get('member_id')?.ref === 'member';
  const via = own ? null : ['episode_id', 'claim_id', 'service_line_id', 'referral_id'].find((k) => { const ref = root?.fieldMap.get(k)?.ref; return ref && objects.get(ref)?.fieldMap.get('member_id')?.ref === 'member'; });
  if (!own && !via) throw badRequest('The rows of this report are not about single members. Share its totals instead.');
  const rows = await query<{ id: string; member_id: string | null }>(own ? `select t.id, t.member_id from o_${object} t where t.agency_id = $1 and t.id = any($2::uuid[])`
    : `select t.id, x.member_id from o_${object} t join o_${root!.fieldMap.get(via!)!.ref!} x on x.id = t.${via} and x.agency_id = t.agency_id where t.agency_id = $1 and t.id = any($2::uuid[])`, [ctx.agency.id, ids]);
  return new Map(rows.filter((r) => r.member_id).map((r) => [r.id, r.member_id!]));
}

type About = Pick<Row, 'categories' | 'recipient_name' | 'recipient_organization_id' | 'recipient_state' | 'purpose' | 'law'>;
/** Whether this member's information may go, and on what it rests. A legal duty needs no permission; its citation stands on the request. */
async function answerFor(ctx: Ctx, memberId: string, r: About): Promise<{ allowed: boolean; basis: string; consent_id: string | null; reason: string }> {
  if (r.law) return { allowed: true, basis: 'required_by_law', consent_id: null, reason: `Required by law: ${r.law}` };
  const { allowed, decisions } = await canDiscloseMany(ctx, { memberId, categories: r.categories, recipientName: r.recipient_name, recipientOrganizationId: r.recipient_organization_id, purpose: r.purpose, outOfState: r.recipient_state !== 'CA' });
  const words = (list: ShareDecision[]) => [...new Set(list.map((d) => d.reason))].join(' ');
  if (!allowed) return { allowed, basis: 'none', consent_id: null, reason: words(decisions.filter((d) => !d.allowed)) };
  const bases = decisions.map((d) => d.basis); const basis = (['ascmi_permission', 'release_of_information', 'ab133'] as const).find((b) => bases.includes(b)) ?? 'treatment_payment_operations';
  return { allowed, basis, consent_id: decisions.find((d) => d.consent_id)?.consent_id ?? null, reason: words(decisions) };
}

const day = z.iso.date();
const request = z.object({
  report_id: z.uuid().describe('The saved report. Its rows must be about members.'), recipient_name: z.string().trim().min(2, 'Recipient is required.').max(250).describe('Who will receive the file.'), recipient_organization_id: z.uuid().nullish().describe('The organization on file, when there is one.'),
  recipient_state: z.string().length(2, 'Recipient’s state is required.').toUpperCase().describe('The US state of the recipient, two letters.'), purpose: z.enum(PURPOSES, 'Purpose is required.').describe('Why it is shared.'), purpose_detail: z.string().trim().max(500).nullish().describe('Purpose details.'),
  categories: z.array(z.enum(KINDS)).min(1, 'Information categories is required.').describe('The kinds of information in the columns of the report.'), law: z.string().trim().max(500).nullish().describe('The law that requires it, with its citation. Leave out when it rests on each member’s permission.'),
  route: z.string().min(1, 'Submission method is required.').max(60).describe('How the file will be sent, a value of the list share_route.'), date: z.union([z.string().max(40), z.tuple([day.nullable(), day.nullable()])]).nullish().describe('Reporting period: a named period such as last_month, or the first and last day.'),
  filters: z.object({ program: z.array(z.uuid()), payer: z.array(z.uuid()), payerCategory: z.array(z.string().max(60)), careManager: z.array(z.string().max(80)), team: z.uuid().nullable() }).partial().nullish().describe('The filters chosen on the report: programs, health plans, care managers or a team.'),
});

export async function requestMemberRelease(ctx: Ctx, i: z.infer<typeof request>): Promise<{ id: string; number: string }> {
  mayAsk(ctx); const report = await getReport(ctx, i.report_id);
  if (report.kind === 'pack' || report.audience !== 'internal') throw badRequest('Only a report that shows records can be shared this way.');
  if (i.purpose === 'legal' && !i.law) throw fieldError('law', 'Law or order is required.'); if (i.law && !officer(ctx) && !ctx.can('phi.sensitive')) throw forbidden('A disclosure required by law is asked for by the privacy officer or a supervisor.');
  if (i.recipient_organization_id) await getRecord(ctx, 'organization', i.recipient_organization_id);
  const settings = await getSettings(ctx.agency.id); const dashboard: DashboardFilters = { ...report.preset, ...i.filters, ...(i.date ? { date: i.date as DashboardFilters['date'] } : {}) };
  const result = await runReport(ctx, report.definition, { dashboard, details: { page: 1, pageSize: 50_000 }, fiscalStart: settings.fiscalStart, seconds: 300 });
  if (result.missing) throw badRequest(result.missing.message); if (!result.details) throw badRequest('This report shows totals only. Add its records first, or share the totals.');
  if (i.date && result.notApplied.includes('date range')) throw fieldError('date', 'This report has no date to choose a period by. Leave the period empty.');
  if (!result.details.total) throw badRequest('This report has no records in this period.'); if (result.details.total > 50_000) throw badRequest('This report has more than 50,000 rows. Choose a shorter period.');

  const whose = await membersOf(ctx, report.definition.object, result.details.rows.map((r) => r.id)); const ids = [...new Set(whose.values())];
  if (!ids.length) throw badRequest('None of the rows is about a member on file.'); if (ids.length > MOST) throw badRequest(`This report holds ${count(ids.length, 'member')}. One file holds ${MOST.toLocaleString('en-US')} at most. Choose a shorter period, or limit the report.`);
  const names = new Map((await query<{ id: string; name: string }>(`select id, concat_ws(' ', first_name, last_name) as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])).map((m) => [m.id, m.name]));
  const about: About = { categories: i.categories, recipient_name: i.recipient_name, recipient_organization_id: i.recipient_organization_id ?? null, recipient_state: i.recipient_state, purpose: i.purpose, law: i.law || null };
  const members: Included[] = []; const left: LeftOut[] = [];
  for (const id of ids) { const a = await answerFor(ctx, id, about); const name = names.get(id) ?? 'Member'; if (a.allowed) members.push({ id, name, basis: a.basis, consent_id: a.consent_id, reason: a.reason }); else left.push({ id, name, reason: a.reason }); }
  if (!members.length) throw badRequest(`Nobody in this report may be shared with ${i.recipient_name}. ${left[0]!.reason}`);

  // Only the rows leave, and no totals: a total would count the people who were left out.
  const goes = new Set(members.map((m) => m.id)); const rows = result.details.rows.filter((r) => goes.has(whose.get(r.id) ?? '')); const noMember = result.details.rows.filter((r) => !whose.has(r.id)).length;
  const sealed: ReportResult = { ...result, rowGroups: [], colGroups: [], measures: [], columns: [], rows: [], details: { ...result.details, rows, total: rows.length } }; const practice = isFictionalOnly(ctx.agency); const at = now(); const period = periodText(ctx, dashboard.date, settings.fiscalStart);
  const [last] = await query<{ n: number }>(`select count(*)::int as n from member_release where agency_id = $1`, [ctx.agency.id]); const number = `MR-${String((last?.n ?? 0) + 1).padStart(5, '0')}`;
  const meta = await metaFor(ctx, report.name, null, report.definition, sealed, period, dashboard, [...(practice ? ['Practice copy with fictional people. Not for use outside.'] : []), `Prepared for ${i.recipient_name}, ${number}.`]);
  const file = await toXlsx(sealed, report.definition, { ...meta, preparedBy: ctx.agency.legal_name || ctx.agency.name });
  const labels = sealed.details!.columns.map((c) => c.label);
  const kept = await keepBuffer(ctx.agency.id, file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); const preview = await keepBuffer(ctx.agency.id, Buffer.from(JSON.stringify({ columns: labels, rows: rows.map((r) => r.values) })), 'application/json');
  const [made] = await query<{ id: string }>(`insert into member_release (agency_id, number, report_id, report_name, period_text, recipient_name, recipient_organization_id, recipient_state, purpose, purpose_detail, categories, law, route, columns, row_count, members, left_out, no_member, file_sha, rows_sha, practice, requested_by, requested_by_name, requested_at, changed_at, filters)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$24,$25) returning id`, [ctx.agency.id, number, report.id, report.name, period, i.recipient_name, about.recipient_organization_id, i.recipient_state, i.purpose, i.purpose_detail || null, i.categories, about.law, i.route, labels, rows.length,
    JSON.stringify(members), JSON.stringify(left), noMember, kept.sha256, preview.sha256, practice, ctx.user.id, ctx.user.name, at, meta.filters]);
  await log(ctx, made!.id, number, `Asked to share “${report.name}” with ${i.recipient_name}: ${count(members.length, 'member')}${left.length ? `, ${left.length} left out by the sharing check` : ''}`);
  const to = await officerFor(ctx.agency.id, [ctx.user.id]); if (to) await createTask(await systemCtx(ctx.agency.id), { subject: 'Approve or decline a report with member records', assignee_id: to, due_date: null, source: 'Report release', source_key: TASK(made!.id) });
  return { id: made!.id, number };
}
const log = (ctx: Ctx, id: string, number: string, summary: string, rows?: number) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: rows === undefined ? 'update' : 'export', ...(rows === undefined ? {} : { rows }), object: 'report', recordId: id, recordLabel: number, summary, ip: ctx.ip, userAgent: ctx.userAgent });

async function find(ctx: Ctx, id: string): Promise<Row> {
  const [r] = await query<Row>(`select * from member_release where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!r || (!officer(ctx) && r.requested_by !== ctx.user.id)) throw notFound('Request'); return r;
}
const release = z.uuid().describe('The request to share a report with member records.');

defineAction({
  name: 'request_member_release', title: 'Ask to share a report with member records', effect: 'change', permission: ['reports.view', 'data.export'], description: 'Makes a sealed file of a report whose rows are about members, without the members the sharing check refuses, and asks the privacy officer to approve it.', input: request,
  run: (ctx, i) => requestMemberRelease(ctx, i),
});
defineAction({
  name: 'list_member_releases', title: 'List reports shared with member records', effect: 'read', permission: ['reports.view'], description: 'The requests to share a report with member records outside the agency: all of them for the privacy officer, a person’s own for everybody else.', input: z.object({ report_id: z.uuid().nullish().describe('Only of this report.') }),
  run: async (ctx, i) => ({ releases: await query(`select id, number, report_id, report_name, period_text, recipient_name, purpose, status, row_count, jsonb_array_length(members) as member_count, jsonb_array_length(left_out) as left_count, requested_by_name, requested_at, decided_at, sent_at from member_release
    where agency_id = $1 and ($2::boolean or requested_by = $3) and ($4::uuid is null or report_id = $4) order by status = 'requested' desc, requested_at desc limit 500`, [ctx.agency.id, officer(ctx), ctx.user.id, i.report_id ?? null]) }),
});
defineAction({
  name: 'show_member_release', title: 'View a report with member records', effect: 'read', permission: ['reports.view'], description: 'One request: the recipient, the legal basis, the members in the file, who was left out and why, and the first rows of the file.', input: z.object({ id: release }),
  run: async (ctx, i) => {
    const r = await find(ctx, i.id); const { rows } = JSON.parse((await readBlob(ctx.agency.id, r.rows_sha)).toString('utf8')) as { rows: Array<Array<string | number | boolean | null>> };
    const { file_sha: _f, rows_sha: _r, requested_by, ...shown } = r;
    if (requested_by !== ctx.user.id) await log(ctx, r.id, r.number, `Opened the file “${r.report_name}” that waits for ${r.recipient_name}`, Math.min(rows.length, 200));
    return { ...shown, rows: rows.slice(0, 200), mine: requested_by === ctx.user.id, may_decide: r.status === 'requested' && officer(ctx) && requested_by !== ctx.user.id, may_send: ['approved', 'sending', 'sent'].includes(r.status) && (officer(ctx) || ctx.can('data.export')) };
  },
});
defineAction({
  name: 'decide_member_release', title: 'Decide on a report with member records', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'The privacy officer approves or declines the sealed file. Whoever asked for it cannot decide.',
  input: z.object({ id: release, approve: z.boolean().describe('True approves the file, false declines it.'), note: z.string().trim().max(2000).nullish().describe('Comments. Required to decline.') }),
  run: async (ctx, i) => {
    const r = await find(ctx, i.id); if (r.requested_by === ctx.user.id) throw forbidden('You asked for this approval, so someone else has to decide it.'); if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.');
    const [done] = await query(`update member_release set status = $3, decided_by = $4, decided_by_name = $5, decided_at = $6, decision_note = $7, changed_at = $6 where agency_id = $1 and id = $2 and status = 'requested' returning id`, [ctx.agency.id, r.id, i.approve ? 'approved' : 'declined', ctx.user.id, ctx.user.name, now(), i.note || null]);
    if (!done) throw conflict('This request has already been decided.');
    await log(ctx, r.id, r.number, `${i.approve ? 'Approved' : 'Declined'} sharing “${r.report_name}” with ${r.recipient_name}`); await closeTask(ctx, TASK(r.id));
    await notifyUsers(ctx.agency.id, [r.requested_by], { kind: 'approval', title: i.approve ? 'Your report was approved for release' : 'Your report was not approved for release', body: r.number, link: `/compliance/disclosures?tab=reports&release=${r.id}` });
    return { ok: true };
  },
});
defineAction({
  name: 'withdraw_member_release', title: 'Withdraw a request to share member records', effect: 'change', permission: ['reports.view'], description: 'Takes back a request that nobody has decided, or an approved file that was never sent.', input: z.object({ id: release }),
  run: async (ctx, i) => {
    const r = await find(ctx, i.id); if (r.requested_by !== ctx.user.id && !officer(ctx)) throw forbidden('Only the person who asked can withdraw the request.');
    const [done] = await query(`update member_release set status = 'withdrawn', changed_at = $3 where agency_id = $1 and id = $2 and status in ('requested', 'approved') returning id`, [ctx.agency.id, r.id, now()]); if (!done) throw conflict('This file was already sent, or the request is closed.');
    await log(ctx, r.id, r.number, `Withdrew the request to share “${r.report_name}”`); await closeTask(ctx, TASK(r.id)); return { ok: true };
  },
});

/** The approved file. The first time it goes out, each member gets an entry in the disclosure log before the file is handed over. */
export async function sendMemberRelease(ctx: Ctx, id: string): Promise<{ buffer: Buffer; name: string }> {
  mayAsk(ctx); const r = await find(ctx, id); if (!['approved', 'sending', 'sent'].includes(r.status)) throw forbidden('The privacy officer has to approve this file before it can be downloaded.');
  const buffer = await readBlob(ctx.agency.id, r.file_sha);
  if (r.status !== 'sent') {
    // One download at a time writes the entries. One that stopped halfway is taken up again after ten minutes, and nobody is logged twice.
    const [mine] = await query(`update member_release set status = 'sending', changed_at = $3 where agency_id = $1 and id = $2 and (status = 'approved' or (status = 'sending' and changed_at < $4)) returning id`, [ctx.agency.id, r.id, now(), new Date(now().getTime() - 600_000)]);
    if (!mine) throw conflict('This file is being logged right now. Try again in a few minutes.');
    try {
      // What was allowed on the day of the request may have ended since.
      const system = await systemCtx(ctx.agency.id); const ended: string[] = []; const fresh = new Map<string, Awaited<ReturnType<typeof answerFor>>>();
      for (const m of r.members) { const a = await answerFor(system, m.id, r); fresh.set(m.id, a); if (!a.allowed) ended.push(m.name); }
      if (ended.length) throw new HttpError(409, 'permission_ended', `The permission of ${count(ended.length, 'member')} in this file has changed since it was made: ${ended.slice(0, 5).join(', ')}${ended.length > 5 ? ' and others' : ''}. Withdraw it and ask for a new file.`);
      const logged = new Set((await query<{ member_id: string }>(`select member_id from o_disclosure where agency_id = $1 and document_ref = $2 and deleted_at is null`, [ctx.agency.id, r.number])).map((d) => d.member_id)); const at = now(); const label = `${r.report_name}: ${r.columns.join(', ')}`.slice(0, 9000);
      for (const m of r.members) {
        if (logged.has(m.id)) continue; const a = fresh.get(m.id)!;
        await writeDisclosure(ctx, { memberId: m.id, recipientName: r.recipient_name, recipientOrganizationId: r.recipient_organization_id, recipientState: r.recipient_state, purpose: r.purpose, purposeDetail: r.purpose_detail, categories: r.categories, description: label, route: r.route, documentRef: r.number, files: [{ name: `${r.number}.xlsx`, sha256: r.file_sha }], legalBasis: a.basis, consentId: a.consent_id, basisDetail: a.reason, at, by: ctx.user.id });
      }
      await query(`update member_release set status = 'sent', sent_by_name = $3, sent_at = $4, changed_at = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, r.id, ctx.user.name, at]);
    } catch (error) { await query(`update member_release set status = 'approved', changed_at = $3 where agency_id = $1 and id = $2 and status = 'sending'`, [ctx.agency.id, r.id, now()]); throw error; }
  }
  await log(ctx, r.id, r.number, `Downloaded “${r.report_name}” for ${r.recipient_name}`, r.row_count);
  return { buffer, name: `${r.report_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'report'}-${r.number.toLowerCase()}-PHI.xlsx` };
}
