// A report that names members, for somebody outside the agency. That is a disclosure and not a release of totals (45 CFR 164.502 and 164.528): the sharing rules are
// asked for every member and every kind of information, whoever may not be shared is left out of the copy, the privacy officer decides on what is left, and the first
// time the copy leaves one entry per member goes into the disclosure log. Precedent: the release of information queue of a records department.
//
// Records with a sensitive tag never go out this way: the questions run with the tags closed. A row whose own words name such care is kept back as well when the reader
// is outside California or nobody knows where they are (Civil Code 56.108 and 56.109).
import { query } from '../../db/client.js';
import { closedTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { personId } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { fieldError } from '../../platform/actions.js';
import { RESTRICTED } from '../../platform/program-name.js';
import { canDisclose } from '../clinical/consents.js';
import type { DisclosureCategory, ShareDecision } from '../clinical/rules.js';
import { writeDisclosure } from '../compliance/disclosures.js';
import { SENSITIVE_WORDS } from '../health-exchange/sensitivity.js';
import { TELLS } from '../security/part2-mode.js';
import { loadObjects, runReport, type RunOptions } from './run.js';
import type { ReportDefinition, ReportResult } from './types.js';

/** What a report may carry. Substance use treatment records and services a minor consented to alone leave one member at a time, with their own notice and release. */
export const SHAREABLE = ['general_medical', 'health_insurance', 'mental_health', 'sud_other', 'housing', 'idd', 'hiv', 'genetic', 'criminal_legal', 'reproductive_health', 'gender_affirming_care'] as const;
const SENSITIVE_KINDS = new Set<string>(['mental_health', 'sud_other', 'hiv', 'genetic', 'reproductive_health', 'gender_affirming_care']);
export const RELEASE_BASES = ['treatment_payment_operations', 'release_of_information', 'required_by_law'] as const;
export const RELEASE_PURPOSES = ['care_coordination', 'treatment', 'payment', 'operations', 'legal', 'other'] as const;
export interface MemberTerms { recipient: string; /** The organization on file, whose consents and state then count. */ organizationId?: string | null; state: string | null; basis: (typeof RELEASE_BASES)[number]; basisDetail: string | null; categories: string[]; purpose: (typeof RELEASE_PURPOSES)[number] }
/** One member in the copy, with what allows it. */
export interface SharedMember { id: string; rows: number; basis: string; consent_id: string | null; reason: string }
/** What was kept back, for the agency only. */
export interface KeptBack { member_id: string | null; rows: number; why: 'not_allowed' | 'sensitive' | 'restricted' | 'no_member'; reason: string }

const MOST_MEMBERS = 2000; const MOST_ROWS = 20_000;
const TREATMENT = new RegExp(TELLS.replace(/\\[mM]/g, '\\b'), 'i'); const SERVICE = /domestic violence|intimate partner|sexual (assault|abuse|health)|\bst[di]s?\b|psychiatr|mental health|behavioral health|safe house|human trafficking/i;
// Diagnosis codes for mental health, substance use, HIV, pregnancy ended and gender identity say as much as words.
const CODES = /\b(F\d{2}|B20|Z21|O04|Z33\.2|Z30|F64|Z87\.890)(\.\w+)?\b/;
export const namesSensitiveCare = (cells: unknown[]): boolean => { const text = cells.filter((v) => typeof v === 'string').join(' · '); return TREATMENT.test(text) || SERVICE.test(text) || CODES.test(text) || SENSITIVE_WORDS.some(([re]) => re.test(text)); };

export function checkTerms(t: MemberTerms): void {
  if (!t.categories.length) throw fieldError('categories', 'Information categories is required.');
  const closed = t.categories.filter((c) => !(SHAREABLE as readonly string[]).includes(c));
  if (closed.length) throw fieldError('categories', 'Substance use treatment records and services a minor consented to are sent from the member’s own record, one member at a time.');
  if (t.purpose === 'legal' && t.basis !== 'required_by_law') throw fieldError('basis', 'A legal purpose needs the law or order that requires it.');
  if (t.basis === 'required_by_law' && !t.basisDetail?.trim()) throw fieldError('basisDetail', 'Name the law, order or contract that requires it.');
  if (t.state !== 'CA' && t.categories.some((c) => SENSITIVE_KINDS.has(c))) throw fieldError('state', t.state ? 'Sensitive information does not leave California in a report.' : 'Enter the recipient’s state. Sensitive information is not sent when it is unknown.');
}

/** May this member's information go to this reader today? One answer for all the kinds of information the copy holds. */
async function mayGo(ctx: Ctx, memberId: string, t: MemberTerms): Promise<{ allowed: boolean; reason: string; basis: string; consent_id: string | null; decisions: ShareDecision[] }> {
  if (t.basis === 'required_by_law') return { allowed: true, reason: `Required by law: ${t.basisDetail!.trim()}`, basis: 'required_by_law', consent_id: null, decisions: [] };
  const decisions: ShareDecision[] = [];
  for (const category of t.categories) decisions.push(await canDisclose(ctx, { memberId, category: category as DisclosureCategory, recipientName: t.recipient, recipientOrganizationId: t.organizationId, purpose: t.purpose, outOfState: t.state !== 'CA' }));
  const no = decisions.filter((d) => !d.allowed); const say = (list: ShareDecision[]) => [...new Set(list.map((d) => d.reason))].join(' ');
  if (no.length) return { allowed: false, reason: say(no), basis: 'none', consent_id: null, decisions };
  if (t.basis === 'release_of_information' && decisions.some((d) => d.basis !== 'release_of_information')) return { allowed: false, reason: 'No signed release of information names this recipient.', basis: 'none', consent_id: null, decisions };
  const bases = new Set(decisions.map((d) => d.basis)); const basis = ['ascmi_permission', 'release_of_information', 'ab133'].find((b) => bases.has(b as ShareDecision['basis'])) ?? 'treatment_payment_operations';
  return { allowed: true, reason: say(decisions), basis, consent_id: decisions.find((d) => d.consent_id)?.consent_id ?? null, decisions };
}
/** Several at a time: a plan's roster has hundreds of members. */
async function each<T, R>(list: T[], work: (item: T) => Promise<R>): Promise<R[]> { const out: R[] = []; for (let i = 0; i < list.length; i += 8) out.push(...(await Promise.all(list.slice(i, i + 8).map(work)))); return out; }

/** The report as a plain list: totals over people who are not in the copy would say something about them. */
export const asList = (def: ReportDefinition): ReportDefinition => ({ ...def, rows: [], cols: [], measures: [], highlights: [], blocks: [], showDetails: true, chart: { type: 'table' } });
/** The way from a row to its member: the row itself, its own member, or the member of its case, claim, charge or referral. */
type Way = { own: true } | { own: false; field: string; ref: string } | null;
const wayOf = (objects: Awaited<ReturnType<typeof loadObjects>>, key: string): Way => {
  const root = objects.get(key); if (!root) return null; if (key === 'member' || root.fieldMap.get('member_id')?.ref === 'member') return { own: true };
  for (const field of ['episode_id', 'claim_id', 'service_line_id', 'referral_id']) { const ref = root.fieldMap.get(field)?.ref; if (ref && objects.get(ref)?.fieldMap.get('member_id')?.ref === 'member') return { own: false, field, ref }; }
  return null;
};
export async function namesMembers(ctx: Ctx, def: ReportDefinition): Promise<boolean> { return !def.blocks?.length && wayOf(await loadObjects(ctx), def.object) !== null; }

export async function buildMemberRows(ctx: Ctx, def: ReportDefinition, terms: MemberTerms, options: RunOptions): Promise<{ result: ReportResult; members: SharedMember[]; kept: KeptBack[]; cautions: string[] }> {
  checkTerms(terms); if (!(await namesMembers(ctx, def))) throw badRequest('The records of this report don’t belong to single members, so it can’t be shared with names.');
  return closedTags(async () => {
    const objects = await loadObjects(ctx); const root = objects.get(def.object)!; const way = wayOf(objects, def.object)!; const table = (key: string) => `o_${key.replace(/[^a-z0-9_]/g, '')}`; const result = await runReport(ctx, asList(def), { ...options, details: { page: 1, pageSize: MOST_ROWS } });
    if (result.missing) throw badRequest(result.missing.message); const found = result.details; if (!found?.rows.length) throw badRequest('This report has no records to share.');
    if (found.total > MOST_ROWS) throw badRequest(`This report has ${found.total.toLocaleString('en-US')} rows, and a copy holds ${MOST_ROWS.toLocaleString('en-US')} at most. Choose a shorter period or add a filter.`);
    const ids = [...new Set(found.rows.map((r) => r.id))];
    const of = root.key === 'member' ? new Map(ids.map((id) => [id, id])) : new Map((await query<{ id: string; member_id: string | null }>(way.own ? `select id::text, member_id::text from ${table(root.key)} where agency_id = $1 and id = any($2::uuid[])`
      : `select t.id::text, x.member_id::text from ${table(root.key)} t join ${table(way.ref)} x on x.id = t.${way.field} and x.agency_id = t.agency_id where t.agency_id = $1 and t.id = any($2::uuid[])`, [ctx.agency.id, ids])).map((r) => [r.id, r.member_id]));
    const kept = new Map<string, KeptBack>(); const keep = (member: string | null, why: KeptBack['why'], reason: string) => { const key = `${member}|${why}`; const at = kept.get(key); if (at) at.rows += 1; else kept.set(key, { member_id: member, rows: 1, why, reason }); };
    const outside = terms.state !== 'CA'; const byMember = new Map<string, typeof found.rows>(); let telling = 0;
    for (const row of found.rows) {
      const member = of.get(row.id) ?? null; const tells = namesSensitiveCare(row.values);
      if (!member) keep(null, 'no_member', 'The row belongs to no member on file, so nothing says whether it may be shared.');
      else if (row.values.some((v) => v === RESTRICTED)) keep(member, 'restricted', 'Restricted records are not part of a report that leaves.');
      else if (tells && outside) keep(member, 'sensitive', terms.state ? 'Names sensitive care, and the recipient is outside California.' : 'Names sensitive care, and the recipient’s state is not known.');
      else { if (tells) telling += 1; byMember.set(member, [...(byMember.get(member) ?? []), row]); }
    }
    if (byMember.size > MOST_MEMBERS) throw badRequest(`This report names ${byMember.size.toLocaleString('en-US')} members, and a copy holds ${MOST_MEMBERS.toLocaleString('en-US')} at most. Add a filter.`);
    const members: SharedMember[] = [];
    await each([...byMember], async ([id, rows]) => { const may = await mayGo(ctx, id, terms); if (may.allowed) members.push({ id, rows: rows.length, basis: may.basis, consent_id: may.consent_id, reason: may.reason }); else rows.forEach(() => keep(id, 'not_allowed', may.reason)); });
    if (!members.length) throw badRequest(`Nobody in this report may be shared with this recipient. ${[...new Set([...kept.values()].map((k) => k.reason))].slice(0, 3).join(' ')}`);
    const goes = new Set(members.map((m) => m.id)); const rows = found.rows.filter((r) => { const m = of.get(r.id); return m && goes.has(m) && byMember.get(m)!.includes(r); }).map((r) => ({ ...r, links: {} }));
    const cautions = telling && !terms.categories.some((c) => SENSITIVE_KINDS.has(c)) ? [`${count(telling, 'row')} ${telling === 1 ? 'names' : 'name'} sensitive care, but the request lists no sensitive information.`] : [];
    return { result: { ...result, phi: true as const, recordCount: rows.length, details: { ...found, rows, total: rows.length, page: 1, pageSize: rows.length } }, members, kept: [...kept.values()], cautions };
  });
}

/** The rules are asked again on the day the copy leaves: somebody may have taken a permission back since it was made. */
export async function stillAllowed(ctx: Ctx, terms: MemberTerms, members: SharedMember[]): Promise<string[]> {
  checkTerms(terms); const alive = new Set((await query<{ id: string }>(`select id::text from o_member where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, members.map((m) => m.id)])).map((r) => r.id));
  return closedTags(async () => (await each(members, async (m) => (alive.has(m.id) && (await mayGo(ctx, m.id, terms)).allowed ? null : m.id))).filter((x): x is string => Boolean(x)));
}

/** One entry per member. The copy leaves whole, so this runs inside the transaction that hands it out. */
export async function logMembers(ctx: Ctx, terms: MemberTerms, members: SharedMember[], release: { number: string; report: string; purposeText: string; route: string; file: { name: string; sha256: string }; at: Date }): Promise<number> {
  for (const m of members) {
    const may = await closedTags(() => mayGo(ctx, m.id, terms));
    await writeDisclosure(ctx, {
      memberId: m.id, recipientName: terms.recipient, recipientOrganizationId: terms.organizationId ?? null, recipientState: terms.state, purpose: terms.purpose, purposeDetail: release.purposeText, categories: terms.categories, description: `Report “${release.report}”, ${count(m.rows, 'row')} about this member (${release.number})`,
      route: release.route, documentRef: release.number, files: [{ name: release.file.name, sha256: release.file.sha256 }], legalBasis: may.basis, consentId: may.consent_id, basisDetail: may.reason, checkResult: may.decisions, by: personId(ctx), at: release.at,
    });
  }
  return members.length;
}
