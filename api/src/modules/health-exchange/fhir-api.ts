// The read-only FHIR R4 service (US Core) that connected apps use. Who is asking decides what they get:
//   a member's app: what the member sees in the member app (shared results only); a helper gets no restricted entries;
//   a staff app: exactly what that staff member's role shows; a partner's system: only what the member's consents allow
//   for that partner, and each member read is on the disclosure list once a day.
import { matchKey } from '../../db/tags.js';
import { SERVICES } from './smart.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { isUuid, type AgencyRow, type Ctx } from '../../lib/context.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { audit } from '../../platform/audit.js';
import { canDiscloseMany, logDisclosure } from '../clinical/consents.js';
import { toDay, type DisclosureCategory } from '../clinical/rules.js';
import { agencyHas } from '../platform-console/entitlements.js';
import type { Viewer } from '../portal/access.js';
import { allowed, forMember, grantsForAccount, loadMember, type AccountRow, type View } from '../portal/service.js';
import { keepTally, type Tally } from '../portal/visibility.js';
import { ctxForUser } from '../reports/store.js';
import { systemCtxFor } from '../workflow/store.js';
import { keepRefusal, part2Statement } from '../compliance/disclosures.js';
import { correctionsFor } from './corrections.js';
import { formsOut } from './forms-out.js';
import { collect, labeller, personOf, SEND_KINDS, senderOf } from './collect.js';
import { bundleOf, KINDS_OF, organizationOut, patientOut, provenanceOf, resourcesOf, type OutOptions, type Resource } from './fhir.js';
import type { Kind, Summary } from './model.js';
import { asMinorConsent, render } from './send.js';
import { resolveExchange } from './settings.js';
import { RESOURCES, resourcesIn, scopeAllows, type AppRow, type Served, type TokenRow } from './smart.js';

export class FhirError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
export const outcome = (code: string, text: string, severity: 'error' | 'information' = 'error'): Resource => ({ resourceType: 'OperationOutcome', issue: [{ severity, code, diagnostics: text }] });
const none = (type: string) => new FhirError(404, 'not-found', `${type} not found.`);
const refused = (text = 'This access does not cover that information.') => new FhirError(403, 'forbidden', text);

/** Everything one call needs: whose eyes it reads with, and the one member it is limited to, if any. */
export interface Caller { agency: AgencyRow; token: TokenRow; app: AppRow; ctx: Ctx; base: string; onlyMember: string | null; hideSensitive: boolean; forMember: boolean; /** A member's app: whose view it is, for the one visibility check. */ view?: Parameters<typeof allowed>[0]; keep?: () => Promise<void>; /** Set while a partner reads substance use treatment records: goes along with the answer. */ notice?: string; /** Corrections of the records a partner reads. */ corrections?: string }

export async function callerOf(agency: AgencyRow, base: string, found: { token: TokenRow; app: AppRow }): Promise<Caller> {
  const { token, app } = found; const system = systemCtxFor(agency); const ended = () => new FhirError(401, 'login', 'This connection has ended. Sign in again.');
  if (app.kind === 'system') return { agency, token, app, ctx: { ...system, user: { ...system.user, name: app.name } }, base, onlyMember: null, hideSensitive: false, forMember: false };
  if (app.kind === 'staff') { const ctx = token.user_id ? await ctxForUser(agency.id, token.user_id) : null; if (!ctx) throw ended(); return { agency, token, app, ctx, base, onlyMember: token.member_id, hideSensitive: !ctx.can('phi.sensitive'), forMember: false }; }
  // The member app's own rules, checked again at every call: a closed account or an ended helper grant stops the app at once.
  if (!resolveExchange(agency.settings).member_apps || !agencyHas(agency, 'portal') || !token.member_id || !token.account_id) throw ended();
  const [account] = await query<AccountRow>(`select * from portal_account where agency_id = $1 and id = $2 and status = 'active'`, [agency.id, token.account_id]); if (!account) throw ended();
  const own = account.kind === 'member' && account.member_id === token.member_id;
  // The one check of the member website, with the reason kept (portal/visibility.ts): the helper's grant, and what the agency shows.
  const member = await loadMember(agency.id, token.member_id); if (!member) throw ended(); const base_ = { agency: await forMember(agency, member.id), member, today: dayIn(agency.timezone, now()), seen: new Map() as Tally };
  const viewers: Viewer[] = own ? [{ kind: 'member', memberId: member.id }] : (await grantsForAccount(agency.id, account.id)).filter((x) => x.member?.id === member.id).map((x) => ({ kind: 'helper', accountId: account.id, grant: x.grant, contact: x.contact }));
  const viewer = viewers.find((v) => allowed({ ...base_, viewer: v }, { scope: 'health' }, 'app').allow); const view = viewer ? { ...base_, viewer } : null;
  if (!view) { await keepTally(agency.id, member.id, { key: account.id, name: app.name }, base_.seen); throw ended(); }
  return { agency, token, app, ctx: { ...system, user: { ...system.user, name: app.name } }, base, onlyMember: token.member_id, hideSensitive: !own, forMember: true, view, keep: () => keepTally(agency.id, member.id, { key: account.id, name: app.name }, view.seen) };
}

async function optionsFor(c: Caller, memberId: string): Promise<OutOptions> { return { base: c.base, memberId, sender: senderOf(c.ctx), labels: await labeller(c.agency.id), at: now(), notice: c.notice, corrections: c.corrections }; }

/** The member's summary as this caller may have it. */
async function summaryFor(c: Caller, memberId: string, kinds: Kind[]): Promise<Summary> {
  let member: RecordRow; try { member = await getRecord(c.ctx, 'member', memberId, c.app.kind === 'staff' ? {} : { system: true }); } catch { throw none('Patient'); }
  let s = asMinorConsent(await collect(c.ctx, memberId, { kinds, forMember: c.forMember, sharedResultsOnly: c.forMember }), member.is_minor_consent === true && !c.forMember);
  if (c.view) { const view = c.view; s = { ...s, entries: s.entries.filter((e) => allowed(view, { scope: 'health', sensitive: c.hideSensitive && (e.sensitive === true || !['general_medical', 'health_insurance'].includes(String(e.category))) }, 'app').allow) }; await c.keep?.(); }
  else if (c.hideSensitive) s = { ...s, entries: s.entries.filter((e) => !e.sensitive && (c.app.kind === 'staff' || ['general_medical', 'health_insurance'].includes(String(e.category)))) };
  if (c.app.kind === 'system') s = await withConsent(c, memberId, s);
  return s;
}

/** A partner's system gets only the kinds of information the member's consents allow for that partner, and the reading is logged. */
async function withConsent(c: Caller, memberId: string, s: Summary): Promise<Summary> {
  const [org] = await query<{ name: string; state: string | null }>(`select name, state from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [c.agency.id, c.app.organization_id]); if (!org) throw refused('The organization for this connection is not on file.');
  const present = [...new Set(['general_medical', ...s.entries.map((e) => e.category)].filter((x): x is DisclosureCategory => Boolean(x) && x !== 'unsorted'))]; const outOfState = Boolean(org.state && org.state.toUpperCase() !== 'CA');
  const check = await canDiscloseMany(c.ctx, { memberId, categories: present, recipientName: org.name, recipientOrganizationId: c.app.organization_id, purpose: c.app.purpose ?? undefined, outOfState }); const allowed = new Set(check.decisions.filter((d) => d.allowed).map((d) => d.category));
  if (!allowed.has('general_medical')) { await keepRefusal(c.ctx, { memberId, recipientName: org.name, categories: ['general_medical'], purpose: c.app.purpose, reason: check.decisions.find((d) => d.category === 'general_medical')!.reason, place: `Connected system ${c.app.name}` }); throw refused('The member’s information cannot be shared with this organization.'); }
  const kept = s.entries.filter((e) => allowed.has(e.category as DisclosureCategory)); const categories = [...new Set<DisclosureCategory>(['general_medical', ...kept.map((e) => e.category as DisclosureCategory)])].sort(); const today = dayIn(c.agency.timezone, now());
  const part2 = categories.includes('sud_part2') ? check.decisions.find((d) => d.category === 'sud_part2')?.consent_id : null; const notice = part2 ? await part2Statement(c.ctx, memberId, part2) : undefined; c.notice = notice;
  const [already] = await query(`select 1 from audit_log where agency_id = $1 and object = 'connected_app' and action = 'disclose' and record_id = $2 and summary = $3 limit 1`, [c.agency.id, c.app.id, readLine(memberId, today, categories)]);
  if (!already) {
    await logDisclosure(c.ctx, { memberId, recipientName: org.name, recipientOrganizationId: c.app.organization_id, outOfState, purpose: c.app.purpose!, categories, description: `Read by connected system ${c.app.name}`, route: 'health_information_exchange', part2Notice: Boolean(notice), place: `Connected system ${c.app.name}` });
    await audit({ agencyId: c.agency.id, userId: null, userName: c.app.name, action: 'disclose', object: 'connected_app', recordId: c.app.id, recordLabel: c.app.name, summary: readLine(memberId, today, categories) });
  }
  c.corrections = await correctionsFor(c.ctx, memberId, kept);
  return { ...s, entries: kept, notice, corrections: c.corrections };
}
const readLine = (memberId: string, day: string, categories: string[]) => `Record ${memberId} read on ${day}: ${categories.join(', ')}`;

// ---------- Search ----------

/** Search parameters each type understands. Anything else is refused rather than ignored, so nobody mistakes a full list for a filtered one. */
export const PARAMS: Record<Served, string[]> = {
  Patient: ['_id', 'identifier', 'name', 'family', 'given', 'birthdate', 'gender'], Condition: ['clinical-status', 'code', 'category', 'onset-date'], MedicationRequest: ['status', 'intent', 'authoredon'], AllergyIntolerance: ['clinical-status'], Immunization: ['status', 'date'], Observation: ['category', 'code', 'date', 'status'],
  DiagnosticReport: ['category', 'code', 'date', 'status'], Goal: ['lifecycle-status', 'target-date'], CarePlan: ['category', 'status'], CareTeam: ['status'], Procedure: ['date', 'status', 'code'], FamilyMemberHistory: ['status'], Encounter: ['date', 'status', 'class'], Coverage: ['status'], DocumentReference: ['category', 'type', 'date', 'status'], Provenance: [], Organization: ['_id', 'name'], QuestionnaireResponse: ['questionnaire', 'status', 'authored'],
};
type Params = Record<string, string[]>;
export function paramsOf(input: Record<string, unknown>): Params { const out: Params = {}; for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== '') out[k] = (Array.isArray(v) ? v : [v]).map(String); return out; }
const FIELD: Record<string, string> = { 'clinical-status': 'clinicalStatus', 'lifecycle-status': 'lifecycleStatus', category: 'category', code: 'code', type: 'type', class: 'class' };
const DATE_FIELDS = ['effectiveDateTime', 'occurrenceDateTime', 'onsetDateTime', 'authoredOn', 'performedDateTime', 'date'];

export function matches(r: Resource, key: string, values: string[]): boolean {
  const any = r as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (['status', 'intent'].includes(key) || (key === 'lifecycle-status')) return values.every((v) => v.split(',').includes(String(any[FIELD[key] ?? key])));
  if (['date', 'onset-date', 'authoredon', 'target-date'].includes(key)) {
    const at = key === 'target-date' ? any.target?.[0]?.dueDate : any.period?.start ?? DATE_FIELDS.map((f) => any[f]).find(Boolean); if (!at) return false;
    return values.every((v) => { const m = /^(eq|ne|ge|le|gt|lt)?(\d{4}(?:-\d{2}(?:-\d{2})?)?)/.exec(v); if (!m) throw new FhirError(400, 'value', `“${v}” is not a date.`); const wanted = m[2]!; const have = String(at).slice(0, wanted.length); return { eq: have === wanted, ne: have !== wanted, ge: have >= wanted, le: have <= wanted, gt: have > wanted, lt: have < wanted }[m[1] ?? 'eq']!; });
  }
  const codes = [any[FIELD[key] ?? key]].flat().filter(Boolean).flatMap((c) => (c.coding ?? [c]) as Array<{ system?: string; code?: string }>);
  return values.every((v) => v.split(',').some((one) => { const bar = one.lastIndexOf('|'); const system = bar < 0 ? null : one.slice(0, bar); const code = one.slice(bar + 1); return codes.some((c) => (!code || c.code === code) && (!system || c.system === system)); }));
}

export async function readOne(c: Caller, type: string, id: string): Promise<Resource> {
  assertServed(c, type);
  if (type === 'Organization') { const o = await optionsFor(c, ''); if (id !== c.agency.id) throw none(type); return organizationOut(o); }
  if (type === 'QuestionnaireResponse') { const [hit] = isUuid(id) ? await completedForms(c, { memberId: c.onlyMember, ids: [id] }) : []; if (!hit) throw none(type); return hit; }
  // Ids of what belongs to one record start with that record's own id, so the member is found from it.
  const memberId = c.onlyMember ?? (await memberOfResource(c, type, id)); if (!memberId) throw none(type); const list = await resourcesFor(c, type as Served, memberId); const hit = list.find((r) => r.id === id); if (!hit) throw none(type); return hit;
}
const TABLE: Partial<Record<Served, string>> = { Condition: 'o_diagnosis', MedicationRequest: 'o_medication', AllergyIntolerance: 'o_allergy', Immunization: 'o_immunization', Goal: 'o_care_plan_goal', Procedure: 'o_health_history', FamilyMemberHistory: 'o_health_history', Encounter: 'o_note', Coverage: 'o_coverage' };
async function memberOfResource(c: Caller, type: string, id: string): Promise<string | null> {
  const own = id.slice(0, 36); if (!isUuid(own)) return null; if (['Patient', 'CareTeam', 'CarePlan', 'DocumentReference', 'Provenance'].includes(type)) return own;
  for (const table of type === 'Observation' ? ['o_lab_result', 'o_vital_sign', 'o_health_history'] : type === 'DiagnosticReport' ? ['o_lab_result'] : [TABLE[type as Served]]) { if (!table) continue; const [row] = table === 'o_care_plan_goal' ? await query<{ member_id: string }>(`select p.member_id from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where g.agency_id = $1 and g.id = $2`, [c.agency.id, own]) : await query<{ member_id: string }>(`select member_id from ${table} where agency_id = $1 and id = $2`, [c.agency.id, own]); if (row) return row.member_id; }
  return null;
}
function assertServed(c: Caller, type: string): asserts type is Served {
  if (!(RESOURCES as readonly string[]).includes(type)) throw new FhirError(404, 'not-supported', `${type} is not available from this server.`); if (!scopeAllows(c.token.scopes, type)) throw refused(`This access does not include ${type}.`);
}

export async function resourcesFor(c: Caller, type: Served, memberId: string): Promise<Resource[]> {
  if (c.onlyMember && memberId !== c.onlyMember) throw refused(); const o = await optionsFor(c, memberId);
  if (type === 'QuestionnaireResponse') return completedForms(c, { memberId });
  if (type === 'Coverage') { await summaryFor(c, memberId, []); return coverageOf(c, memberId); }
  const kinds = type === 'DocumentReference' || type === 'Provenance' ? SEND_KINDS : KINDS_OF[type] ?? []; const s = await summaryFor(c, memberId, kinds); const all = resourcesOf(s, o);
  if (type === 'DocumentReference') return [documentOf(o)]; if (type === 'Provenance') return [provenanceOf(all, o, `${memberId}-provenance`)];
  return all.filter((r) => r.resourceType === type);
}
const documentOf = (o: OutOptions): Resource => ({ resourceType: 'DocumentReference', id: `${o.memberId}-summary`, meta: { profile: ['http://hl7.org/fhir/us/core/StructureDefinition/us-core-documentreference'] }, status: 'current', type: { coding: [{ system: 'http://loinc.org', code: '34133-9', display: 'Summarization of Episode Note' }], text: 'Health summary' }, category: [{ coding: [{ system: 'http://hl7.org/fhir/us/core/CodeSystem/us-core-documentreference-category', code: 'clinical-note' }] }], subject: { reference: `Patient/${o.memberId}` }, date: o.at.toISOString(), content: [{ attachment: { contentType: 'application/xml', url: `${o.base}/Binary/${o.memberId}-ccda`, title: 'Health summary (C-CDA)' }, format: { system: 'http://ihe.net/fhir/ihe.formatcode.fhir/CodeSystem/formatcode', code: 'urn:hl7-org:sdwg:ccda-structuredBody:2.1' } }] });

/** Forms: for an app of the agency's own staff only (forms-out.ts). */
async function completedForms(c: Caller, s: Parameters<typeof formsOut>[2]): Promise<Resource[]> { if (c.app.kind !== 'staff') throw refused('Completed forms are read by the agency’s own staff apps only.'); return formsOut(c.ctx, c.base, s); }

async function coverageOf(c: Caller, memberId: string): Promise<Resource[]> {
  if (!c.ctx.can('coverage.view')) return []; const rows = (await listRecords(c.ctx, 'coverage', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 50 })).records; const label = (r: RecordRow, k: string) => (r._labels as Record<string, string> | undefined)?.[k] ?? null;
  return rows.map((r) => ({ resourceType: 'Coverage', id: r.id, meta: { profile: ['http://hl7.org/fhir/us/core/StructureDefinition/us-core-coverage'] }, status: r.status === 'inactive' ? 'cancelled' : 'active', type: { text: String(r.plan_name ?? label(r, 'payer_id') ?? 'Health plan') }, ...(r.member_number_text ? { subscriberId: String(r.member_number_text) } : {}), beneficiary: { reference: `Patient/${memberId}` }, relationship: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/subscriber-relationship', code: r.subscriber_name ? 'other' : 'self' }] }, period: { ...(toDay(r.effective_date) ? { start: toDay(r.effective_date) } : {}), ...(toDay(r.end_date) ? { end: toDay(r.end_date) } : {}) }, payor: [{ display: label(r, 'payer_id') ?? 'Health plan' }], ...(r.rank ? { order: Number(r.rank) } : {}) }));
}

export async function search(c: Caller, type: string, input: Record<string, unknown>): Promise<Resource> {
  assertServed(c, type); const p = paramsOf(input); const count = Math.min(Math.max(Number(p._count?.[0] ?? 100) || 100, 1), 500); const page = Math.max(Number(p._page?.[0] ?? 1) || 1, 1);
  const known = [...PARAMS[type], 'patient', 'subject', '_id', '_count', '_page', '_format', '_revinclude', '_include', '_sort', '_summary', '_total']; const unknown = Object.keys(p).filter((k) => !known.includes(k)); if (unknown.length) throw new FhirError(400, 'not-supported', `This server cannot search ${type} by ${unknown.join(', ')}.`);
  let rows: Resource[]; let memberId = c.onlyMember;
  if (type === 'Organization') rows = [organizationOut(await optionsFor(c, ''))].filter((r) => !p._id || p._id.includes(r.id!));
  else if (type === 'Patient') rows = await searchPatients(c, p);
  else if (type === 'QuestionnaireResponse') {
    const given = (p.patient ?? p.subject)?.[0]?.replace(/^.*Patient\//, ''); if (given && !isUuid(given)) throw none('Patient'); if (given && c.onlyMember && given !== c.onlyMember) throw refused(); memberId = c.onlyMember ?? given ?? null;
    if (!memberId && !p.questionnaire && !p._id) throw new FhirError(400, 'required', 'Give the patient or the questionnaire to search for.');
    rows = await completedForms(c, { memberId, form: p.questionnaire?.[0], status: p.status, authored: p.authored, ids: p._id?.flatMap((v) => v.split(',')).filter(isUuid) });
  }
  else {
    const given = (p.patient ?? p.subject)?.[0]?.replace(/^.*Patient\//, ''); if (given) { if (!isUuid(given)) throw none('Patient'); if (c.onlyMember && given !== c.onlyMember) throw refused(); memberId = given; }
    if (!memberId) throw new FhirError(400, 'required', 'Enter a patient to search for.'); rows = await resourcesFor(c, type, memberId); if (p._id) rows = rows.filter((r) => p._id!.some((v) => v.split(',').includes(r.id!)));
    for (const [k, v] of Object.entries(p)) if (PARAMS[type].includes(k) && k !== '_id') rows = rows.filter((r) => matches(r, k, v));
  }
  const total = rows.length; const shown = rows.slice((page - 1) * count, page * count); const o = await optionsFor(c, memberId ?? ''); const link = (n: number) => `${c.base}/${type}?${new URLSearchParams([...Object.entries(p).filter(([k]) => k !== '_page').flatMap(([k, vs]) => vs.map((v) => [k, v] as [string, string])), ['_page', String(n)]])}`;
  const bundle = bundleOf('searchset', shown, o, { total, link: [{ relation: 'self', url: link(page) }, ...(total > page * count ? [{ relation: 'next', url: link(page + 1) }] : []), ...(page > 1 ? [{ relation: 'previous', url: link(page - 1) }] : [])] });
  if (p._revinclude?.includes('Provenance:target') && shown.length && memberId) (bundle.entry as unknown[]).push({ fullUrl: `${c.base}/Provenance/${memberId}-provenance`, resource: provenanceOf(shown, o, `${memberId}-provenance`), search: { mode: 'include' } });
  return bundle;
}

async function searchPatients(c: Caller, p: Params): Promise<Resource[]> {
  if (c.onlyMember) { const s = await summaryFor(c, c.onlyMember, []); const one = patientOut(s.person!, await optionsFor(c, c.onlyMember)); return !p._id || p._id.includes(one.id!) ? [one] : []; }
  const id = p.identifier?.[0]?.split('|').pop()?.trim(); const flat = (v?: string[]) => v?.[0]?.trim().toLowerCase();
  if (!p._id && !id && !((p.family || p.name) && p.birthdate)) throw new FhirError(400, 'required', 'Search with an identifier, or with a name and birth date.');
  const values: unknown[] = [c.agency.id]; const add = (v: unknown) => `$${values.push(v)}`; const where = ['agency_id = $1', 'deleted_at is null'];
  if (p._id) where.push(`id = any(${add(p._id.flatMap((v) => v.split(',')).filter(isUuid))}::uuid[])`); if (id) where.push(`(upper(number) = upper(${add(id)}) or cin__match = ${add(matchKey(c.agency.id, 'cin', id))})`); if (p.birthdate) where.push(`date_of_birth = ${add(p.birthdate[0]!.replace(/^eq/, ''))}::date`);
  if (p.birthdate && !/^(eq)?\d{4}-\d{2}-\d{2}$/.test(p.birthdate[0]!)) throw new FhirError(400, 'value', 'Enter the full birth date.');
  if (p.family) where.push(`starts_with(lower(last_name), ${add(flat(p.family))})`); if (p.given) where.push(`starts_with(lower(first_name), ${add(flat(p.given))})`); if (p.name) where.push(`(starts_with(lower(last_name), ${add(flat(p.name))}) or starts_with(lower(first_name), $${values.length}) or lower(first_name || ' ' || last_name) = $${values.length})`);
  if (p.gender) where.push(`sex_at_birth = ${add(({ female: 'F', male: 'M' } as Record<string, string>)[p.gender[0]!] ?? 'U')}`);
  const out: Resource[] = [];
  for (const row of await query<{ id: string }>(`select id from o_member where ${where.join(' and ')} order by last_name, first_name limit 20`, values)) { try { const s = await summaryFor(c, row.id, []); out.push(patientOut(s.person!, await optionsFor(c, row.id))); } catch (e) { if (!(e instanceof FhirError)) throw e; } }
  return out;
}

/** The whole record in one bundle (Patient/$everything). */
export async function everything(c: Caller, memberId: string): Promise<Resource> {
  assertServed(c, 'Patient'); if (c.onlyMember && memberId !== c.onlyMember) throw refused(); if (!isUuid(memberId)) throw none('Patient'); const s = await summaryFor(c, memberId, SEND_KINDS); const o = await optionsFor(c, memberId);
  const all = [...resourcesOf(s, o), ...(scopeAllows(c.token.scopes, 'Coverage') ? await coverageOf(c, memberId) : [])].filter((r) => r.resourceType === 'Organization' || scopeAllows(c.token.scopes, r.resourceType)); return bundleOf('searchset', all, o, { total: all.length });
}
export async function binary(c: Caller, id: string): Promise<{ data: Buffer; mime: string }> {
  assertServed(c, 'DocumentReference'); const m = /^([0-9a-f-]{36})-ccda$/i.exec(id); if (!m) throw none('Binary'); if (c.onlyMember && m[1] !== c.onlyMember) throw refused(); const s = await summaryFor(c, m[1]!, SEND_KINDS); return render(c.ctx, m[1]!, s, SEND_KINDS, 'ccda', c.base, { from: null, to: dayIn(c.agency.timezone, now()) });
}

export async function logRequest(agencyId: string, entry: { appId: string | null; memberId: string | null; action: string; resource: string | null; status: number; results: number | null }) {
  await query(`insert into fhir_request (agency_id, app_id, member_id, at, action, resource, status, results) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [agencyId, entry.appId, entry.memberId, now(), entry.action, entry.resource, entry.status, entry.results]);
}

// ---------- What this server says about itself ----------

export const smartConfiguration = (base: string) => ({
  issuer: base, authorization_endpoint: `${base}/auth/authorize`, token_endpoint: `${base}/auth/token`, revocation_endpoint: `${base}/auth/revoke`, introspection_endpoint: `${base}/auth/introspect`, grant_types_supported: ['authorization_code', 'client_credentials'], response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'], token_endpoint_auth_signing_alg_values_supported: ['RS384', 'ES384'], scopes_supported: ['launch', 'launch/patient', 'offline_access', 'online_access', ...SERVICES.map((x) => `member/${x}`), ...['patient', 'user', 'system'].flatMap((x) => RESOURCES.map((r) => `${x}/${r}.rs`))],
  capabilities: ['launch-ehr', 'launch-standalone', 'client-public', 'client-confidential-symmetric', 'client-confidential-asymmetric', 'context-ehr-patient', 'context-standalone-patient', 'permission-offline', 'permission-online', 'permission-patient', 'permission-user', 'permission-v1', 'permission-v2', 'authorize-post'].filter((x) => x !== 'authorize-post'),
});
export function capability(agency: AgencyRow, base: string): Resource {
  return { resourceType: 'CapabilityStatement', status: 'active', date: dayIn(agency.timezone, now()), publisher: agency.legal_name || agency.name, kind: 'instance', software: { name: 'SupportSync' }, implementation: { description: `${agency.name} health records`, url: base }, fhirVersion: '4.0.1', format: ['json'],
    rest: [{ mode: 'server', security: { cors: true, service: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/restful-security-service', code: 'SMART-on-FHIR' }] }], extension: [{ url: 'http://fhir-registry.smarthealthit.org/StructureDefinition/oauth-uris', extension: [{ url: 'authorize', valueUri: `${base}/auth/authorize` }, { url: 'token', valueUri: `${base}/auth/token` }, { url: 'revoke', valueUri: `${base}/auth/revoke` }] }] },
      operation: [{ name: 'export', definition: 'http://hl7.org/fhir/uv/bulkdata/OperationDefinition/export' }],
      resource: RESOURCES.map((type) => ({ type, interaction: [{ code: 'read' }, { code: 'search-type' }], ...(type === 'Patient' ? { operation: [{ name: 'everything', definition: 'http://hl7.org/fhir/OperationDefinition/Patient-everything' }] } : {}), searchParam: [...(['Patient', 'Organization'].includes(type) ? [] : ['patient', '_id']), ...PARAMS[type]].map((name) => ({ name, type: /date|authoredon/.test(name) ? 'date' : ['patient'].includes(name) ? 'reference' : ['name', 'family', 'given'].includes(name) ? 'string' : 'token' })) })) }] };
}
export { resourcesIn };
