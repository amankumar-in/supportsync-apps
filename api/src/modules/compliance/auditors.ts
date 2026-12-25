// Access of an outside auditor: approved in writing by the privacy officer for named programs, a period of records and a last day (COMP-227).
// Without such an approval the role opens nothing. An auditor reads: no change, no export, no report, no download, and each view is in the audit trail.
// Precedents: EpicCare Link access for external reviewers (a chosen set of patients, an end date) and the read-only auditor seat of Credible.
import { readableTitles } from '../../platform/change-gate.js';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import type { AuditorScope } from '../../platform/auditor-scope.js';
import { limitsOf } from '../../platform/staff-roles.js';
import { approvedTags } from '../../platform/sensitive.js';
import { usDay } from '../../lib/words.js';
import { supportMay } from '../platform-console/support-access.js';
import { notifyUsers } from '../scheduling/notify.js';

registerDdl(
  `create table if not exists auditor_access (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, organization text not null, purpose text not null, program_ids uuid[] not null, from_on date not null, to_on date not null, starts_on date not null, ends_on date not null,
     document_id uuid, part2 boolean not null default false, counsel_name text, counsel_on date, counsel_document_id uuid, approved_by text not null, approved_by_name text not null, approved_at timestamptz not null, ended_at timestamptz, ended_by_name text, end_reason text)`,
  `create index if not exists auditor_access_user_idx on auditor_access (agency_id, user_id, ends_on)`,
);
export interface AuditorAccess { id: string; user_id: string; organization: string; purpose: string; program_ids: string[]; from_on: string; to_on: string; starts_on: string; ends_on: string; document_id: string | null; part2: boolean; counsel_name: string | null; counsel_on: string | null; counsel_document_id: string | null; approved_by_name: string; approved_at: Date; ended_at: Date | null; ended_by_name: string | null; end_reason: string | null }
const COLUMNS = `a.id, a.user_id, a.organization, a.purpose, a.program_ids, a.from_on::text, a.to_on::text, a.starts_on::text, a.ends_on::text, a.document_id, a.part2, a.counsel_name, a.counsel_on::text, a.counsel_document_id, a.approved_by_name, a.approved_at, a.ended_at, a.ended_by_name, a.end_reason`;

export const isAuditor = (role: { key: string; based_on?: string | null }): boolean => (role.based_on ?? role.key) === 'auditor';
/** The person's own sign-in, notices and settings. */
const OWN = /^\/api\/(meta|session|me\/|notifications|client-errors|auth\/|help)/;
const FILE = '/api/documents/:id/content';
/** The scope of an auditor nobody has approved, or whose approval is over. */
export const NONE = 'not-approved';
function mayAsk(request: FastifyRequest): boolean {
  const route = request.routeOptions.url ?? ''; if (OWN.test(route)) return true;
  // Staff talk among themselves: nothing of it is part of an audit.
  if (/^\/api\/chat(\/|$)/.test(route)) return false; if (request.headers.upgrade) return false;
  if (route === FILE && request.method === 'GET') { const q = (request.query ?? {}) as Record<string, unknown>; return !['true', '1'].includes(String(q.download)) && !['true', '1'].includes(String(q.print)); }
  // The list of files has its own address; what it gives is narrowed to the approval like every list.
  if (request.method === 'POST' && /^\/api\/o\/document\/(query|lookup)$/.test(route)) return true;
  // How the agency runs its staff and its money is outside every approval. The register of licenses is in the auditor's role to read.
  if (/^\/api\/(workforce|time|funding)(\/|$)/.test(route) && route !== '/api/workforce/credentials') return false;
  return supportMay(request.method, route, (request.params ?? {}) as Record<string, string>, ['*']);
}

/** What the approval of this person opens, read again with every request so that an end counts at once. */
export async function auditorScope(request: FastifyRequest, ctx: Pick<Ctx, 'agency' | 'user' | 'role'>): Promise<AuditorScope> {
  const today = dayIn(ctx.agency.timezone, now());
  const [a] = await query<AuditorAccess>(`select ${COLUMNS} from auditor_access a where a.agency_id = $1 and a.user_id = $2 and a.ended_at is null and a.starts_on <= $3::date and a.ends_on >= $3::date order by a.approved_at desc limit 1`, [ctx.agency.id, ctx.user.id, today]);
  // Without an approval their own pages still answer, so that the app can say that nothing is open yet. No record does.
  if (!a && OWN.test(request.routeOptions.url ?? '')) { request.staff!.auditor = NONE; return { id: NONE, programs: [], from: '1900-01-01', to: '1900-01-01', ends: '', part2: false, members: [], episodes: [] }; }
  if (!a) throw new HttpError(403, 'access_ended', 'Your access as an auditor is not approved, has not started or has ended. The agency’s privacy officer approves it.');
  if (!mayAsk(request)) throw new HttpError(403, 'auditor_read_only', 'An auditor reads records here. Changes, exports, reports and downloads are closed.');
  request.staff!.auditor = a.id;
  const scope: AuditorScope = { id: a.id, programs: a.program_ids, from: a.from_on, to: a.to_on, ends: a.ends_on, part2: a.part2, members: [], episodes: [] };
  // A case with a sensitive tag counts only when every tag on it is approved for this person.
  const tags = await approvedTags({ ...ctx, auditor: scope } as Ctx);
  const cases = await openTags('auditor', () => query<{ id: string; member_id: string }>(`select id, member_id from o_episode where agency_id = $1 and deleted_at is null and program_id = any($2::uuid[]) and member_id is not null
      and coalesce(enrolled_on, agency_day(agency_id, created_at)) <= $4::date and (closed_on is null or closed_on >= $3::date) and (sensitive_tags is null or sensitive_tags <@ $5::text[])`, [ctx.agency.id, a.program_ids, a.from_on, a.to_on, tags]));
  return { ...scope, members: [...new Set(cases.map((c) => c.member_id))], episodes: cases.map((c) => c.id) };
}

// ---------- Approving and ending ----------
const mayApprove = (ctx: Ctx) => { if (!ctx.can('privacy.grant_sensitive')) throw forbidden('Only the privacy officer approves an auditor.'); };
const day = z.iso.date();
defineAction({
  name: 'list_auditor_access', title: 'Outside auditors', effect: 'read', permission: ['privacy.grant_sensitive'], description: 'The auditors of this agency, what each may read, until when, who approved it, and how many records they opened.', input: z.object({}),
  run: async (ctx) => {
    mayApprove(ctx); const today = agencyToday(ctx);
    const rows = await query<AuditorAccess & { name: string; opened: number; last_at: Date | null }>(`select ${COLUMNS}, u.name, (select count(*)::int from audit_log l where l.agency_id = a.agency_id and l.user_id = a.user_id and l.action = 'view' and l.record_id is not null and l.at >= a.approved_at and (a.ended_at is null or l.at <= a.ended_at)) as opened,
      (select max(l.at) from audit_log l where l.agency_id = a.agency_id and l.user_id = a.user_id and l.at >= a.approved_at and (a.ended_at is null or l.at <= a.ended_at)) as last_at from auditor_access a join "user" u on u.id = a.user_id where a.agency_id = $1 order by a.ended_at is not null, a.ends_on desc limit 200`, [ctx.agency.id]);
    const people = await query<{ id: string; name: string }>(`select u.id, u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and coalesce(r.based_on, r.key) = 'auditor' order by u.name`, [ctx.agency.id]);
    const programs = await query<{ id: string; name: string; part2: boolean }>(`select id, name, coalesce(record_tag, '') = 'part2' as part2 from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    return { people, programs, accesses: rows.map((r) => ({ ...r, state: r.ended_at ? 'ended' : r.ends_on < today ? 'over' : r.starts_on > today ? 'planned' : 'active' })) };
  },
});
const input = z.object({
  user_id: z.string().min(1, 'Auditor is required.').max(80).describe('The auditor. The person must hold the role Auditor.'), organization: z.string().trim().min(2, 'Organization is required.').max(200).describe('Who the auditor works for.'), purpose: z.string().trim().min(3, 'Purpose is required.').max(1000).describe('What the audit is about and who asked for it.'),
  program_ids: z.array(z.uuid()).min(1, 'Choose at least one program.').max(50).describe('The programs whose cases are open.'), from_on: day.describe('First day of the records.'), to_on: day.describe('Last day of the records.'), starts_on: day.describe('First day of the access.'), ends_on: day.describe('Last day of the access.'),
  document_id: z.uuid().nullish().describe('The auditor’s written request or engagement letter.'), part2: z.boolean().default(false).describe('Whether substance use treatment records are part of the audit.'), counsel_name: z.string().trim().max(200).nullish().describe('The lawyer who confirmed that the auditor may see them.'), counsel_on: day.nullish().describe('Date of the confirmation.'), counsel_document_id: z.uuid().nullish().describe('The written confirmation.'),
});
defineAction({
  name: 'approve_auditor_access', title: 'Approve an outside auditor', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Opens the cases of the chosen programs to an auditor, for reading only, between two dates. An approval that is still running is replaced.', input,
  run: async (ctx, i) => {
    mayApprove(ctx); if (i.user_id === ctx.user.id) throw forbidden('Nobody approves their own access.'); const today = agencyToday(ctx);
    const [who] = await query<{ key: string; based_on: string | null; name: string }>(`select r.key, r.based_on, u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.user_id]);
    if (!who || !limitsOf(who) || !isAuditor(who)) throw fieldError('user_id', 'Choose a person with the role Auditor. An administrator adds them under Admin, Staff.');
    if (i.to_on < i.from_on) throw fieldError('to_on', 'The last day of the records is before the first.'); if (i.ends_on < i.starts_on || i.ends_on < today) throw fieldError('ends_on', 'The last day of the access is in the past or before its first day.');
    const programs = await query<{ id: string; name: string; tag: string | null }>(`select id, name, record_tag as tag from o_program where agency_id = $1 and deleted_at is null and id = any($2::uuid[])`, [ctx.agency.id, i.program_ids]); if (programs.length !== new Set(i.program_ids).size) throw fieldError('program_ids', 'A program was not found. Choose again.');
    if (i.part2 && (!i.counsel_name || !i.counsel_on)) throw fieldError(i.counsel_name ? 'counsel_on' : 'counsel_name', 'Substance use treatment records open to an auditor only after a lawyer confirmed it. Enter the name and the date.'); if (i.counsel_on && i.counsel_on > today) throw fieldError('counsel_on', 'The date is in the future.');
    const closed = programs.find((p) => p.tag === 'part2'); if (closed && !i.part2) throw fieldError('program_ids', `${closed.name} holds substance use treatment records. Record the lawyer’s confirmation, or leave the program out.`);
    for (const [key, id] of [['document_id', i.document_id], ['counsel_document_id', i.counsel_document_id]] as const) if (id && !(await query(`select 1 from o_document where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id])).length) throw fieldError(key, 'The file was not found. Upload it again.');
    await query(`update auditor_access set ended_at = $3, ended_by_name = $4, end_reason = 'Replaced by a new approval' where agency_id = $1 and user_id = $2 and ended_at is null`, [ctx.agency.id, i.user_id, now(), ctx.user.name]);
    const [made] = await query<{ id: string }>(`insert into auditor_access (agency_id, user_id, organization, purpose, program_ids, from_on, to_on, starts_on, ends_on, document_id, part2, counsel_name, counsel_on, counsel_document_id, approved_by, approved_by_name, approved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
      [ctx.agency.id, i.user_id, i.organization, i.purpose, i.program_ids, i.from_on, i.to_on, i.starts_on, i.ends_on, i.document_id ?? null, i.part2, i.part2 ? i.counsel_name : null, i.part2 ? i.counsel_on : null, i.part2 ? i.counsel_document_id ?? null : null, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'auditor_approved', object: 'staff_account', recordId: i.user_id, summary: `Approved ${who.name} (${i.organization}) as auditor until ${usDay(i.ends_on)}: ${programs.map((p) => p.name).join(', ')}, records of ${usDay(i.from_on)} to ${usDay(i.to_on)}${i.part2 ? ', with substance use treatment records' : ''}`, reason: i.purpose, ip: ctx.ip, userAgent: ctx.userAgent });
    await notifyUsers(ctx.agency.id, [i.user_id], { kind: 'info', title: 'Your access as an auditor was approved', body: `You can read records until ${usDay(i.ends_on)}.`, link: '/' });
    return { id: made!.id };
  },
});
defineAction({
  name: 'end_auditor_access', title: 'End the access of an auditor', effect: 'change', permission: ['privacy.grant_sensitive'], description: 'Closes the records to the auditor at once.', input: z.object({ access_id: z.uuid().describe('The approval.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it ends.') }),
  run: async (ctx, i) => {
    mayApprove(ctx); const [a] = await query<{ user_id: string; ended_at: Date | null }>(`select user_id, ended_at from auditor_access where agency_id = $1 and id = $2`, [ctx.agency.id, i.access_id]); if (!a) throw notFound('Access'); if (a.ended_at) throw conflict('This access has already ended.');
    await query(`update auditor_access set ended_at = $3, ended_by_name = $4, end_reason = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, i.access_id, now(), ctx.user.name, i.reason]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'auditor_ended', object: 'staff_account', recordId: a.user_id, summary: 'Ended the access of an auditor', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent }); return { ended: true };
  },
});
defineAction({
  name: 'show_auditor_views', title: 'What an auditor opened', effect: 'read', permission: ['privacy.grant_sensitive'], description: 'Every record, list and page that an auditor opened during one approval.', input: z.object({ access_id: z.uuid().describe('The approval.') }),
  run: async (ctx, i) => {
    mayApprove(ctx); const [a] = await query<{ user_id: string; approved_at: Date; ended_at: Date | null }>(`select user_id, approved_at, ended_at from auditor_access where agency_id = $1 and id = $2`, [ctx.agency.id, i.access_id]); if (!a) throw badRequest('This approval was not found.');
    return { entries: await readableTitles(ctx, await query<Record<string, unknown>>(`select at, action, object, record_id, record_label, summary from audit_log where agency_id = $1 and user_id = $2 and at >= $3 and ($4::timestamptz is null or at <= $4) order by at desc limit 1000`, [ctx.agency.id, a.user_id, a.approved_at, a.ended_at])) };
  },
});
