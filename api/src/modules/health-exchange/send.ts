// Sends a member's summary out: chosen parts and dates, checked entry by entry against the member's consents, as a C-CDA
// document, a FHIR file or a PDF. A copy of exactly what left is filed on the member and the disclosure is logged.
// Precedents: athenaOne and eClinicalWorks clinical summary (choose sections, choose dates, preview, send).
import { randomUUID } from 'node:crypto';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { confirmedRoute } from '../partners/agreements.js';
import { logEvent, todayOf } from '../clinical/common.js';
import { canDiscloseMany, logDisclosure } from '../clinical/consents.js';
import { disclosureCategories, type DisclosureCategory } from '../clinical/rules.js';
import { correctionsFor } from './corrections.js';
import { keepRefusal, part2Statement, shaOf } from '../compliance/disclosures.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { writeCcda } from './ccda-write.js';
import { collect, labeller, senderOf, SEND_KINDS } from './collect.js';
import { bundleOf, provenanceOf, resourcesOf, type OutOptions } from './fhir.js';
import { KIND_LABELS, VITALS_OUT, words, type Entry, type Kind, type Summary } from './model.js';
import { letterheadOf } from '../setup/brand.js';

export type OutFormat = 'ccda' | 'fhir' | 'pdf';
export const keyOf = (e: Entry) => `${e.kind}:${e.id}`;
export interface Recipient { kind: 'member' | 'other'; name?: string | null; organization_id?: string | null; care_team_member_id?: string | null; out_of_state?: boolean; purpose?: string | null }
export interface SendInput { kinds: Kind[]; from?: string | null; to?: string | null; recipient: Recipient; /** Kinds of information staff corrected, by entry. */ categories?: Record<string, DisclosureCategory>; left_out?: string[]; format: OutFormat; route?: string | null; /** Which confirmed address or number, when there is more than one. */ route_id?: string | null; note?: string | null }

/** Every record of a minor who consents to their own care needs the minor's own release, whatever the entry says. */
export function asMinorConsent(s: Summary, minor: boolean): Summary {
  return minor ? { ...s, entries: s.entries.map((e) => (e.category === 'general_medical' || e.category === 'mental_health' ? { ...e, category: 'minor_consent_service' as const } : e)) } : s;
}

async function prepare(ctx: Ctx, memberId: string, input: Pick<SendInput, 'kinds' | 'from' | 'to' | 'recipient' | 'categories'>) {
  assertCan(ctx, 'disclosure.create'); const member = await getRecord(ctx, 'member', memberId); const own = input.recipient.kind === 'member';
  if (input.categories && Object.keys(input.categories).length && !ctx.can('phi.sensitive')) throw forbidden('Only people who may see restricted records can change the kind of information.');
  const kinds = input.kinds.filter((k) => SEND_KINDS.includes(k)); if (!kinds.length) throw badRequest('Choose at least one part of the record.');
  if (input.from && input.to && input.from > input.to) throw badRequest('The start date is after the end date.');
  const summary = asMinorConsent(await collect(ctx, memberId, { kinds, from: input.from, to: input.to, forMember: own }), member.is_minor_consent === true);
  for (const e of summary.entries) { const fixed = input.categories?.[keyOf(e)]; if (fixed) { if (!(disclosureCategories as readonly string[]).includes(fixed)) throw badRequest('Choose the kind of information.'); e.category = fixed; } }
  const present = [...new Set(['general_medical', ...summary.entries.map((e) => e.category)].filter((c): c is DisclosureCategory => Boolean(c) && c !== 'unsorted'))];
  const named = Boolean(input.recipient.name?.trim() || input.recipient.organization_id);
  const check = own || !named ? null : await canDiscloseMany(ctx, { memberId, categories: present, recipientName: input.recipient.name, recipientOrganizationId: input.recipient.organization_id, purpose: input.recipient.purpose ?? undefined, outOfState: input.recipient.out_of_state });
  const verdict = (e: Entry): { allowed: boolean; reason: string | null } => {
    if (own) return { allowed: true, reason: null };
    if (e.category === 'unsorted') return { allowed: false, reason: 'This entry is restricted and its kind of information is not set.' };
    const d = check?.decisions.find((x) => x.category === e.category); return d ? { allowed: d.allowed, reason: d.allowed ? null : d.reason } : { allowed: true, reason: null };
  };
  const consentFor = (category: string, list: Entry[]) => (list.some((e) => e.category === category) ? check?.decisions.find((d) => d.category === category)?.consent_id ?? null : null);
  return { member, summary, verdict, consentFor, named: own || named, own };
}

export async function previewSummary(ctx: Ctx, memberId: string, input: Pick<SendInput, 'kinds' | 'from' | 'to' | 'recipient' | 'categories'>) {
  const p = await prepare(ctx, memberId, input); const label = await labeller(ctx.agency.id);
  return { named: p.named, can_sort: ctx.can('phi.sensitive'), groups: SEND_KINDS.filter((k) => p.summary.entries.some((e) => e.kind === k)).map((kind) => ({ kind, label: KIND_LABELS[kind], entries: p.summary.entries.filter((e) => e.kind === kind).map((e) => ({ key: keyOf(e), name: e.name, detail: detailOf(e, label), date: e.date ?? null, category: e.category, restricted: e.sensitive === true, ...p.verdict(e) })) })) };
}

/** One line of facts beside an entry's name. */
export function detailOf(e: Pick<Entry, 'kind' | 'data' | 'code'>, label: (list: string, value: unknown) => string): string {
  const d = e.data; const join = (...x: unknown[]) => x.filter((v) => v !== null && v !== undefined && v !== '').join(', ');
  switch (e.kind) {
    case 'problem': return join(e.code, label('diagnosis_status', d.status)); case 'medication': return join(d.dose, label('med_route', d.route), d.frequency, d.as_needed && !/as needed/i.test(String(d.frequency ?? '')) ? 'as needed' : null, d.status === 'active' ? null : label('med_status', d.status));
    case 'allergy': return join(d.reaction, d.severity && d.severity !== 'unknown' ? label('allergy_severity', d.severity) : null); case 'immunization': return join(label('immunization_status', d.status), d.lot_number ? `lot ${d.lot_number}` : null);
    case 'result': return join(words(d.value, d.unit), d.flag && d.flag !== 'unknown' ? label('lab_flag', d.flag) : null, d.reference_range ? `range ${d.reference_range}` : null);
    case 'vital': { const v = VITALS_OUT.filter((x) => d[x.field] !== null && d[x.field] !== undefined && !['systolic', 'diastolic'].includes(x.field)).map((x) => `${x.name.replace(/^Body /, '').replace(/ by pulse oximetry|, 0 to 10/g, '')} ${d[x.field]}${({ '[in_i]': ' in', '[lb_av]': ' lb', '[degF]': ' °F', '%': '%' } as Record<string, string>)[x.unit] ?? ''}`); return [d.systolic ? `Blood pressure ${d.systolic}/${d.diastolic ?? '?'}` : '', ...v].filter(Boolean).join(', '); }
    case 'goal': return join(label('goal_status', d.status), d.target_date ? `target ${dayWords(String(d.target_date))}` : null); case 'team': return join(label('care_team_role', d.role), d.organization_name, d.phone); case 'visit': return join(d.provider, d.location, d.reason);
    case 'stay': return join(d.admit_date ? `admitted ${dayWords(String(d.admit_date))}` : null, d.discharge_date ? `discharged ${dayWords(String(d.discharge_date))}` : null, d.reason, d.diagnosis_code, d.disposition); case 'procedure': return join(e.code, d.provider, d.facility, d.happened_on ? null : d.happened_text, d.detail); case 'family': return join(label('family_relationship', d.relationship), d.age_at_onset !== null && d.age_at_onset !== undefined ? `onset at ${d.age_at_onset}` : null, d.deceased === true ? 'deceased' : null, d.detail); case 'social': return join(label('social_history_status', d.status), d.detail); case 'appointment': return join(d.minutes ? `${d.minutes} minutes` : null, d.provider, d.location); case 'text': return String(d.text ?? ''); default: return '';
  }
}
export const dayWords = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

/** The readable copy: plain headings and lines, for a person or a fax. */
const tel = (v: string) => { const d = v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v; };
export function summaryText(s: Summary, kinds: Kind[], label: (list: string, value: unknown) => string, sender: { name: string; phone: string | null }): string {
  const p = s.person!; const line = (e: Entry) => `- ${[e.name, detailOf(e, label)].filter(Boolean).join(': ')}${e.date ? ` (${dayWords(e.date)})` : ''}`;
  return [`# ${s.title}`, `**${words(p.first_name, p.middle_name, p.last_name)}**`, `Date of birth: ${dayWords(p.date_of_birth) || 'Not recorded'}`, ...p.ids.map((i) => `${i.kind === 'medi_cal' ? 'Medi-Cal ID' : 'Member number'}: ${i.value}`), ...(p.phone ? [`Phone: ${tel(p.phone)}`] : []), `Made on ${dayWords(s.date)} by ${sender.name}${sender.phone ? `, ${tel(sender.phone)}` : ''}`,
    ...(s.notice ? ['', '## Notice to the recipient', s.notice] : []), ...kinds.flatMap((k) => { const list = s.entries.filter((e) => e.kind === k); return ['', `## ${KIND_LABELS[k]}`, ...(list.length ? list.map(line) : ['No entries in this summary'])]; }), ...(s.corrections ? ['', '## Corrections of these records', s.corrections.replace(/^#+ (.*)$/gm, '**$1**')] : [])].join('\n');
}

export async function render(ctx: Ctx, memberId: string, summary: Summary, kinds: Kind[], format: OutFormat, base: string, range: { from: string | null; to: string } ): Promise<{ data: Buffer; mime: string; ext: string }> {
  const label = await labeller(ctx.agency.id); const sender = senderOf(ctx); const at = now();
  if (format === 'pdf') return { data: Buffer.from(await textToPdf({ title: summary.title, agencyName: sender.name, letterhead: await letterheadOf(ctx.agency, { paper: 'records' }), body: summaryText(summary, kinds, label, sender) })), mime: 'application/pdf', ext: 'pdf' };
  if (format === 'ccda') return { data: Buffer.from(writeCcda(summary, new Set(kinds), { documentId: randomUUID(), at, sender, author: ctx.user.id === 'system' ? null : { name: ctx.user.name }, labels: label, from: range.from, to: range.to }), 'utf8'), mime: 'application/xml', ext: 'xml' };
  const o: OutOptions = { base, memberId, sender, labels: label, at, notice: summary.notice, corrections: summary.corrections }; const all = resourcesOf(summary, o);
  return { data: Buffer.from(JSON.stringify(bundleOf('collection', [...all, provenanceOf(all, o, randomUUID())], o), null, 2), 'utf8'), mime: 'application/fhir+json', ext: 'json' };
}

export async function sendSummary(ctx: Ctx, memberId: string, input: SendInput, base: string) {
  const p = await prepare(ctx, memberId, input); if (!p.named) throw badRequest('Enter who receives the record.');
  if (!p.own && !input.recipient.purpose) throw badRequest('Choose the purpose.');
  if (!p.own && !input.route) throw fieldError('route', 'Submission method is required.');
  const routeId = p.own ? null : await confirmedRoute(ctx, { organizationId: input.recipient.organization_id, route: input.route!, routeId: input.route_id });
  const skip = new Set(input.left_out ?? []); const chosen = p.summary.entries.filter((e) => !skip.has(keyOf(e))); const refused = chosen.filter((e) => !p.verdict(e).allowed);
  if (refused.length) await keepRefusal(ctx, { memberId, recipientName: input.recipient.name, categories: [...new Set(refused.map((e) => String(e.category)))].filter((c) => c !== 'unsorted'), purpose: input.recipient.purpose, reason: [...new Set(refused.map((e) => p.verdict(e).reason))].filter(Boolean).join(' '), place: 'Health summary' });
  if (refused.length) throw forbidden(`${count(refused.length, 'entry', 'entries')} cannot be shared with this recipient. Leave ${refused.length === 1 ? 'it' : 'them'} out: ${refused.slice(0, 5).map((e) => e.name).join(', ')}${refused.length > 5 ? ', …' : ''}.`);
  if (!chosen.length) throw badRequest('Choose at least one entry.');
  const corrections = await correctionsFor(ctx, memberId, chosen);
  const kinds = SEND_KINDS.filter((k) => input.kinds.includes(k)); const part2 = p.own ? null : p.consentFor('sud_part2', chosen); const summary: Summary = { ...p.summary, entries: chosen, ...(part2 ? { notice: await part2Statement(ctx, memberId, part2) } : {}), ...(corrections ? { corrections } : {}) }; const file = await render(ctx, memberId, summary, kinds, input.format, base, { from: input.from ?? null, to: input.to ?? todayOf(ctx) });
  const categories = [...new Set<DisclosureCategory>(['general_medical', ...chosen.map((e) => e.category as DisclosureCategory)])]; const formatName = { ccda: 'C-CDA document', fhir: 'FHIR file', pdf: 'PDF' }[input.format]; const parts = kinds.filter((k) => chosen.some((e) => e.kind === k)).map((k) => KIND_LABELS[k].toLowerCase()).join(', ');
  const who = p.own ? 'the member' : input.recipient.name?.trim() || 'the recipient';
  const name = `Health summary, ${dayWords(todayOf(ctx)).replace(/,/g, '')}.${file.ext}`;
  // Checked and logged before the file exists for anyone: a refusal here leaves nothing behind.
  const logged = p.own ? null : await logDisclosure(ctx, { memberId, recipientName: input.recipient.name!.trim(), recipientOrganizationId: input.recipient.organization_id, careTeamMemberId: input.recipient.care_team_member_id, outOfState: input.recipient.out_of_state, purpose: input.recipient.purpose!, categories, description: `Health summary (${formatName}): ${parts}${input.from || input.to ? `, ${dayWords(input.from) || 'start'} to ${dayWords(input.to) || 'today'}` : ''}`, route: input.route, routeId, files: [{ name, sha256: shaOf(file.data) }], part2Notice: Boolean(part2), place: 'Health summary' });
  const document = await createDocumentFromBuffer(ctx, file.data, { name, mime: file.mime, category: 'clinical', memberId, description: `Sent to ${who}`, sensitive: chosen.some((e) => e.sensitive || !['general_medical', 'health_insurance', 'mental_health', 'housing'].includes(String(e.category))), documentDate: todayOf(ctx), kind: 'generated', source: 'health_summary', text: null });
  await logEvent(ctx, 'member', p.member, 'export', `Health summary made for ${who}: ${count(chosen.length, 'entry', 'entries')}, ${formatName}${Object.keys(input.categories ?? {}).length ? `; kind of information corrected on ${count(Object.keys(input.categories!).length, 'entry', 'entries')}` : ''}`);
  return { document: { id: document.id, name: document.name }, disclosure: logged ? { id: logged.disclosure.id, number: logged.disclosure.number ?? null } : null, entries: chosen.length };
}
