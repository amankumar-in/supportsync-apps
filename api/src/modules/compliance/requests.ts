// Records requests: copies, inspections, corrections and accountings of disclosures, from receipt to release.
import { canDisclose } from '../clinical/consents.js';
import { addressLines, memberReach } from '../members/contact-use.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing, needs } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, date, datetime, money, multi, pick, ref, text, user } from '../../objects/helpers.js';
import { sysCreate, sysUpdate, sys } from '../clinical/common.js';
import { createRecord } from '../../platform/engine.js';
import { accountingRows, entriesToDecide, keepRefusal, stateOf, writeDisclosure, type DisclosureFile, type EntryDecision } from './disclosures.js';
import { disclosureCategories, type DisclosureCategory } from '../clinical/rules.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { ageOn, contactProblem, type ContactFacts } from '../portal/access.js';
import { displayName, logEvent } from '../portal/service.js';
import { createEvent } from '../scheduling/actions.js';
import { agencySetup } from '../workflow/store.js';
import { count, longDay, phoneText } from '../../lib/words.js';
import { licenseFor } from './license.js';
import { endHoldsOf } from './note-review.js';
import { endAllTasks, endTask, fileLetter, giveTask, manages, personName, tell, type Ask, type Step } from './flow.js';
import { assertItemsOpen, addGrievances, grievancesToAdd, buildPacket, gather, itemsOf, kindsIn, WITHHELD_NOTICE, type Item } from './packet.js';
import { complaintText, deliveryProblem, denialDraft, extensionDraft, letterAsks, onWebsite, refusalDraft, REFUSALS, reviewDraft, rightsContact, sendLetter, type LetterSent, FOR_REPRESENTATIVE, GROUNDS } from './letters.js';
import { amendmentSteps } from './amendments.js';
import { limitSteps } from './limit-steps.js';
import { limitsOf, isAbout, limitWords } from './limits.js';
import { MINOR_REASON, MINOR_SELF_REASON } from './packet-sources.js';
import { LAW, recordsClock } from './rules.js';
import { finish, isRecords, memberOf, nameOf, O, open, outsider, who, works } from './request-base.js';
import { officerFor, settingsFor } from './settings.js';
import { letterheadOf } from '../setup/brand.js';

/** May this person receive the member's records? Returns the reason it is refused, for staff only. */
export async function requesterProblem(ctx: Ctx, r: RecordRow): Promise<string | null> {
  if (r.requester === 'representative') {
    const m = await memberOf(ctx, r);
    if (m.safety_hold) return 'A safety hold is on. Nothing is gathered for a representative.';
    if (m.is_minor_consent) return 'This member consents to their own care. Their records and the list of disclosures do not go to a parent, guardian or other representative.';
    if (!r.contact_id) return 'Choose the representative from the member’s contacts.';
    const c = await getRecord(ctx, 'member_contact', String(r.contact_id), { system: true }).catch(ifMissing(null));
    if (!c || c.member_id !== r.member_id) return 'The representative is not one of this member’s contacts.';
    if (contactProblem({ ...c, deleted: Boolean(c.deleted_at) } as unknown as ContactFacts, agencyToday(ctx))) return 'The representative’s authority is not in force today.';
    if (!c.authority_basis && !c.is_guardian) return 'The representative has no authority on file. Record it on the contact.';
  }
  if (outsider(r) && !r.legal_basis && !r.consent_id) return 'Record a signed release or another legal basis first.';
  if (r.consent_id && outsider(r)) {
    const c = await getRecord(ctx, 'consent', String(r.consent_id), { system: true }).catch(ifMissing(null));
    if (!c || c.member_id !== r.member_id || c.type !== 'release_of_information' || !c.signed_on || !['active', 'expiring'].includes(String(c.status))) return 'The signed release is not in force.';
    const kept = (await limitsOf(ctx.agency.id, String(r.member_id))).find((l) => !l.kinds.length && isAbout(l, { name: r.requester_name as string | null, organizationId: r.requester_organization_id as string | null }));
    if (kept) return `${limitWords(kept, r.requester_name as string | null)} If the member now wants this, end that limit first.`;
    const named = ((c.categories as DisclosureCategory[] | null) ?? []); if (!named.length) return 'The signed release does not say which kinds of information may be shared.';
    if (!(await covered(ctx, r, named)).some(Boolean)) return `The signed release names ${c.recipient_name || (c._labels as Record<string, string> | undefined)?.recipient_organization_id || 'no recipient'}, not ${r.requester_name || 'this requester'}. Records go only to the person or organization on the release.`;
  }
  return null;
}
/** For each kind of information: does the release chosen for this request name this requester and this kind, today? The one rule for sharing decides (mayShare). */
async function covered(ctx: Ctx, r: RecordRow, kinds: DisclosureCategory[]): Promise<boolean[]> {
  const out: boolean[] = []; for (const category of kinds) out.push((await canDisclose(ctx, { memberId: String(r.member_id), category, recipientName: r.requester_name as string | null, recipientOrganizationId: r.requester_organization_id as string | null, purpose: r.requester === 'court' ? 'legal' : 'other', consentId: String(r.consent_id) })).allowed); return out;
}
const grievanceOptions = async (ctx: Ctx, r: RecordRow) => {
  const about = await picklistOptions(ctx.agency.id, 'grievance_category');
  return (await grievancesToAdd(ctx, r)).map((g) => ({ value: g.id, label: [`${g.kind === 'appeal' ? 'Appeal' : 'Grievance'} ${g.number}`, longDay(g.received_on), about.find((o) => o.value === g.category)?.label].filter(Boolean).join(', ') }));
};
const kindLabel = async (ctx: Ctx, k: string) => (await picklistOptions(ctx.agency.id, 'disclosure_category')).find((o) => o.value === k)?.label ?? k;
/** Without the member's own release, records about abortion, contraception or gender-affirming care do not go outside California, whatever order asks for them (Civil Code 56.108, 56.109). Nobody guesses where a requester is. */
export async function elsewhere(ctx: Ctx, r: RecordRow, kinds: DisclosureCategory[], keep: boolean): Promise<string | null> {
  const held = kinds.filter((k) => k === 'reproductive_health' || k === 'gender_affirming_care'); if (!held.length) return null;
  const state = await stateOf(ctx, r.requester_organization_id as string | null); if (state === 'CA') return null; const what = (await Promise.all(held.map((k) => kindLabel(ctx, k)))).join(' and ');
  const reason = state ? `${what} records do not go to a requester outside California without the member’s signed release.` : `${what} records go only to a requester in California without the member’s signed release. Choose the requester organization, with its state.`;
  if (keep) await keepRefusal(ctx, { memberId: String(r.member_id), recipientName: await who(ctx, r), categories: held, purpose: 'legal', reason, place: `Records request ${r.number}` }); return state ? `${reason} Leave them out.` : reason;
}
/** What the packet holds against what the release names. Another legal basis (law, subpoena, order) is judged by the person who recorded it. */
async function packetProblem(ctx: Ctx, r: RecordRow, kinds: DisclosureCategory[], keep = false): Promise<string | null> {
  if (!outsider(r)) return null; if (!r.consent_id) return elsewhere(ctx, r, kinds, keep); const ok = await covered(ctx, r, kinds); const missing = kinds.filter((_k, i) => !ok[i]); if (!missing.length) return null;
  const reason = `The signed release does not cover ${(await Promise.all(missing.map((k) => kindLabel(ctx, k)))).join(', ')}.`;
  if (keep) await keepRefusal(ctx, { memberId: String(r.member_id), recipientName: await who(ctx, r), categories: missing, purpose: 'other', reason, place: `Records request ${r.number}` });
  return `${reason} Leave those records out, or get a release that names them.`;
}
const included = async (ctx: Ctx, r: RecordRow) => (await itemsOf(ctx, r.id)).filter((i) => i.state === 'included');
/** The kinds in the packet: what the records say themselves, and what a person named. */
async function packetKinds(ctx: Ctx, r: RecordRow, items: Item[], named: string[]) {
  const { kinds, unsorted } = await kindsIn(ctx, items, (await memberOf(ctx, r)).is_minor_consent === true); const all = new Set<DisclosureCategory>([...kinds.keys(), ...(named as DisclosureCategory[])]); if (!all.size) all.add('general_medical');
  return { kinds, unsorted, all: disclosureCategories.filter((c) => all.has(c)) };
}
/** Who released or withheld what: one person must not decide both. */
const withheldBy = (items: Item[]) => new Set(items.filter((i) => i.state === 'withheld').map((i) => i.reviewer_id));

async function feeProblem(ctx: Ctx, r: RecordRow, fee: number): Promise<string | null> {
  if (!fee) return null;
  if (r.for_benefits) return 'These records support a public benefits claim or appeal, so the fee is $0 (Health and Safety Code 123110(d)).';
  if (r.kind !== 'copies') return 'Only copies can have a fee.';
  const s = await settingsFor(ctx.agency.id);
  if (s.fee_per_page === null || s.fee_cap === null) return 'The agency has no fee schedule. The fee is $0.';
  return fee > s.fee_cap ? `The fee is above the agency’s cap of $${s.fee_cap.toFixed(2)}.` : null;
}
async function suggestedFee(ctx: Ctx, r: RecordRow, pages: number | null): Promise<number> {
  const s = await settingsFor(ctx.agency.id);
  return r.for_benefits || r.kind !== 'copies' || r.format === 'electronic' || s.fee_per_page === null || s.fee_cap === null || !pages ? 0 : Math.min(Math.round(pages * s.fee_per_page * 100) / 100, s.fee_cap);
}
/** A confidential address is never offered; mail goes to the mailing address on file. */
const addressText = (m: RecordRow) => { const a = memberReach(m, 'mail').address; return a ? addressLines(a).join(', ') : ''; };

/** How it left, as a value of the disclosure log's own list. */
const DELIVERED: Record<string, string> = { member_app: 'member_website', mail: 'mail', fax: 'fax', secure_email: 'secure_email', in_person: 'in_person', pickup: 'in_person' };
async function disclose(ctx: Ctx, r: RecordRow, v: { route: string | null; description: string; documentRef: string | null; on: string; categories: string[]; address: string | null; files: DisclosureFile[] }): Promise<string> {
  const court = r.requester === 'court';
  const day = v.on === agencyToday(ctx) ? null : `${v.on}T20:00:00.000Z`; const part2 = v.categories.includes('sud_part2') && Boolean(r.consent_id) && outsider(r);
  const row = await writeDisclosure(ctx, {
    memberId: String(r.member_id), recipientName: await who(ctx, r), recipientAddress: v.address, purpose: outsider(r) ? (court ? 'legal' : 'other') : 'member_request', purposeDetail: `Records request ${r.number}`, categories: v.categories, description: v.description, route: v.route,
    legalBasis: r.consent_id ? 'release_of_information' : outsider(r) ? 'required_by_law' : 'member_request', consentId: r.consent_id as string | null, basisDetail: (r.legal_basis as string | null) ?? 'The member’s right to their own records, 45 CFR 164.524',
    documentRef: v.documentRef, files: v.files, part2Notice: part2, at: day, by: ctx.user.id,
  });
  return row.id;
}

/** The grounds of what is not included, for the letter that must go along (45 CFR 164.524(d)). Records that a representative may not see are for staff only and are never mentioned. */
async function denied(ctx: Ctx, r: RecordRow): Promise<{ grounds: string[]; mental: boolean }> {
  const items = (await itemsOf(ctx, r.id)).filter((i) => i.state === 'withheld' || (i.state === 'left_out' && i.state_reason === MINOR_SELF_REASON));
  const { kinds, unsorted } = items.length ? await kindsIn(ctx, items, false) : { kinds: new Map(), unsorted: [] };
  return { grounds: [...new Set(items.map((i) => (i.state === 'withheld' ? i.ground_code ?? 'other_law' : 'minor_self')))], mental: kinds.has('mental_health') || unsorted.length > 0 };
}
const letterAsk = (label: string, initial: string): Ask => ({ ...area('letter', label, { required: true }), initial, rows: 16 });
const releaseAsks = async (r: RecordRow, ctx: Ctx): Promise<Ask[]> => {
  const m = await memberOf(ctx, r); const doc = r.packet_id ? await getRecord(ctx, 'document', String(r.packet_id), { system: true }) : null;
  const paid = r.kind === 'copies' && !r.for_benefits ? [{ ...money('fee', 'Fee', { help: (await settingsFor(ctx.agency.id)).fee_source ?? undefined }), initial: await suggestedFee(ctx, r, Number(doc?.pages) || null) }] : [];
  const out = isRecords(r) ? await denied(ctx, r) : { grounds: [], mental: false };
  return [{ ...pick('delivery', 'Delivery method', 'records_delivery', { required: true }), initial: r.kind === 'inspect' ? 'inspected' : r.portal_account_id ? 'member_app' : undefined, ...(r.kind === 'inspect' ? {} : { choices: ['member_app', 'pickup', 'mail', 'secure_email', 'fax', 'other'] }) },
    ...(r.kind === 'inspect' ? [] : [{ ...area('deliver_to', 'Delivered to', { help: 'Address, fax number or person. Not needed for the member website.' }), initial: r.deliver_to ?? (r.requester === 'member' ? addressText(m) : ''), rows: 2 }]),
    { ...date('released_on', r.kind === 'inspect' ? 'Date shown' : 'Date released', { required: true, max: 0 }), initial: agencyToday(ctx) }, ...paid,
    ...(out.grounds.length ? [letterAsk('Letter about the records that are not included', await denialDraft(ctx, r, await who(ctx, r), out.grounds, out))] : [])];
};

export const requestSteps: Step[] = [
  {
    key: 'basis', label: 'Record legal basis', primary: true, open: (r, ctx) => open(r) && !['amendment', 'limit'].includes(String(r.kind)) && outsider(r) && !r.consent_id && !r.legal_basis && manages(ctx),
    asks: () => [{ ...ref('consent_id', 'Signed release', 'consent'), either: 'legal_basis' }, { ...text('legal_basis', 'Other legal basis', { help: 'Law, subpoena or order, with its number.' }), either: 'consent_id' }],
    run: async (ctx, r, v) => {
      if (!v.consent_id && !v.legal_basis) throw badRequest('Choose the signed release or enter the legal basis.');
      const problem = await requesterProblem(ctx, { ...r, ...v } as RecordRow); if (problem) throw badRequest(problem);
      return { patch: { ...v, basis_by: ctx.user.id } };
    },
  },
  {
    key: 'gather', label: 'Gather records', primary: (r) => r.status === 'received', open: (r, ctx) => ['received', 'gathering'].includes(String(r.status)) && isRecords(r) && works(r, ctx) && (!outsider(r) || Boolean(r.consent_id || r.legal_basis)),
    run: async (ctx, r) => {
      const problem = await requesterProblem(ctx, r); if (problem) throw badRequest(problem);
      const { found, drafts } = await gather(ctx, r);
      return { patch: { status: 'gathering' }, note: `${count(found, 'record')} included${drafts ? `, ${count(drafts, 'draft')} not signed and left out` : ''}` };
    },
  },
  {
    key: 'packet', label: 'Build packet', primary: true, open: async (r, ctx) => ['gathering', 'review'].includes(String(r.status)) && isRecords(r) && works(r, ctx) && (r.status !== 'review' || !(await itemsOf(ctx, r.id)).some((i) => i.asked_by && !i.decided_at)),
    // Notes, forms and documents are text: only a person can say what kind of information is in them.
    asks: async (r, ctx) => (outsider(r) ? [{ ...multi('packet_kinds', 'Kinds of information in this packet', 'disclosure_category', { required: true }), initial: (await packetKinds(ctx, r, await included(ctx, r), (r.packet_kinds as string[] | null) ?? [])).all }] : []),
    run: async (ctx, r, v) => {
      const problem = await requesterProblem(ctx, r); if (problem) throw badRequest(problem);
      const tags = await assertItemsOpen(ctx, r.id); const items = await itemsOf(ctx, r.id); const waiting = items.filter((i) => i.asked_by && !i.decided_at);
      if (waiting.length) throw badRequest(`A licensed reviewer still has to decide on ${count(waiting.length, 'record')}.`);
      const named = (v.packet_kinds as string[] | null) ?? []; const held = await packetKinds(ctx, r, items.filter((i) => i.state === 'included'), named);
      if (outsider(r)) {
        const dropped = [...held.kinds].find(([k]) => !named.includes(k)); if (dropped) throw badRequest(`The packet includes ${await kindLabel(ctx, dropped[0])} (${dropped[1]}). Keep it in the list, or remove the record.`);
        if (held.unsorted.length && !named.some((k) => !['general_medical', 'health_insurance'].includes(k))) throw badRequest(`${held.unsorted[0]!.label} is restricted. Select the type of information it holds, or leave it out.`);
        const refused = await packetProblem(ctx, r, held.all, true); if (refused) throw badRequest(refused);
      }
      const packet = await buildPacket(ctx, r, nameOf(await memberOf(ctx, r)), outsider(r) && r.consent_id && held.all.includes('sud_part2') ? String(r.consent_id) : null);
      const doc = await createDocumentFromBuffer(ctx, packet.data, { name: `Records ${r.number} ${agencyToday(ctx)}.${packet.extension}`, mime: packet.mime, kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), links: [{ object: O, recordId: r.id }], pages: packet.pages, sensitive: packet.items.some((i) => i.sensitive), ...(tags.length ? { sensitiveTags: tags, memberId: String(r.member_id) } : {}), locked: true, lockReason: `Records request ${r.number}`, text: '' });
      return { patch: { status: 'ready', packet_kinds: held.all, packet_id: doc.id, packet_sha256: doc.sha256, some_withheld: items.some((i) => i.state === 'withheld') }, note: `${count(packet.items.length, 'record')}, ${count(packet.pages, 'page')}` };
    },
  },
  {
    key: 'schedule', label: 'Schedule inspection', open: (r, ctx) => r.kind === 'inspect' && r.status === 'ready' && !r.inspection_id && works(r, ctx), asks: () => [datetime('start_at', 'Date and time', { required: true }), user('staff_id', 'Staff', { required: true })],
    run: async (ctx, r, v) => {
      const start = new Date(String(v.start_at));
      const made = await createEvent(ctx, { kind: 'appointment', title: 'Records inspection', start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600_000).toISOString(), staff_id: v.staff_id, member_id: r.requester === 'member' ? r.member_id : null, location_type: 'office' }, {}, r.member_id ? [String(r.member_id)] : []) as unknown as { event?: { id: string }; record?: { id: string }; id?: string };
      return { patch: { inspection_id: made.record?.id ?? made.event?.id ?? made.id } };
    },
  },
  {
    key: 'inspected', label: 'Record inspection', primary: true, open: (r, ctx) => r.kind === 'inspect' && r.status === 'ready' && works(r, ctx), asks: releaseAsks,
    run: async (ctx, r, v) => release(ctx, r, v),
  },
  {
    key: 'release', label: 'Release', primary: true, open: (r, ctx) => r.kind === 'copies' && r.status === 'ready' && works(r, ctx), warning: 'Released records can’t be recalled.', asks: releaseAsks,
    run: async (ctx, r, v) => release(ctx, r, v),
  },
  {
    key: 'entries', label: 'Decide entries to list', primary: true, open: async (r, ctx, s) => r.kind === 'accounting' && open(r) && manages(ctx) && (await undecided(ctx, r, s.accounting_leaves_out_tpo)).length > 0,
    asks: async (r, ctx, s) => {
      const list = await undecided(ctx, r, s.accounting_leaves_out_tpo);
      return [...list.map((d) => ({ ...pick(`entry_${d.id}`, `${longDay(dayIn(ctx.agency.timezone, new Date(d.disclosed_at)))}, ${d.recipient_name}: ${d.description}`, 'accounting_entry', { required: true, help: d.why }) })), { ...area('entries_reason', 'Reason', { help: 'Required when an entry is left out. The requester does not see it.' }), rows: 3 }];
    },
    run: async (ctx, r, v, s) => {
      const list = await undecided(ctx, r, s.accounting_leaves_out_tpo); const reason = (v.entries_reason as string | null) ?? null; const at = now().toISOString();
      const made: EntryDecision[] = list.map((d) => ({ disclosure_id: d.id, number: d.number, list: v[`entry_${d.id}`] === 'list', reason, by: ctx.user.id, by_name: ctx.user.name, at }));
      if (made.some((d) => !d.list) && !reason) throw badRequest('Reason is required when an entry is left out.');
      return { patch: { accounting_decisions: [...decisionsOf(r), ...made] }, note: made.map((d) => `${d.number} ${d.list ? 'listed' : 'left out'}`).join(', ') + (reason ? `. ${reason}` : '') };
    },
  },
  {
    key: 'accounting', label: 'Release accounting', primary: true, open: (r, ctx) => r.kind === 'accounting' && open(r) && works(r, ctx) && (!outsider(r) || Boolean(r.consent_id || r.legal_basis)), asks: async (r, ctx) => (await releaseAsks(r, ctx)),
    run: async (ctx, r, v, s) => {
      const problem = await requesterProblem(ctx, r); if (problem) throw badRequest(problem);
      const wait = (await undecided(ctx, r, s.accounting_leaves_out_tpo)).length; if (wait) throw badRequest(`The privacy officer still has to decide on ${count(wait, 'entry', 'entries')}.`);
      const { doc, listed, suspended, notListed } = await accountingPdf(ctx, r, s.accounting_leaves_out_tpo);
      const shared = await deliver(ctx, r, v, doc.id);
      return { patch: await finish(ctx, r, String(v.released_on), { packet_id: doc.id, packet_sha256: doc.sha256, delivery: v.delivery, deliver_to: v.deliver_to, fee: 0, ...shared }), note: `${count(listed, 'disclosure')} listed${suspended ? `. ${count(suspended, 'disclosure')} not listed at the request of a law enforcement or oversight agency; send a new accounting when that ends` : ''}${notListed ? `. ${count(notListed, 'disclosure')} not listed: ${outsider(r) ? 'the signed release does not cover them' : 'the member permitted them alone as a minor'}` : ''}` };
    },
  },
  ...amendmentSteps,
  ...limitSteps,
  {
    key: 'second', label: 'Assign second review', primary: (r) => Boolean(r.second_review_on), open: (r, ctx) => ['completed', 'denied'].includes(String(r.status)) && r.some_withheld === true && !r.second_reviewer && works(r, ctx), asks: () => [user('second_reviewer', 'Licensed reviewer', { required: true })],
    run: async (ctx, r, v) => { await secondReviewer(ctx, r, String(v.second_reviewer)); await endTask(ctx, O, r.id, 'second_ask'); return { patch: { second_review_on: r.second_review_on ?? agencyToday(ctx), second_reviewer: v.second_reviewer } }; },
  },
  {
    key: 'second_decide', label: 'Decide second review', primary: true, open: (r, ctx) => !r.second_decision && r.second_reviewer === ctx.user.id,
    asks: async () => [pick('decision', 'Decision', 'second_review_decision', { required: true }), { ...area('reason', 'Reason', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => {
      if (!ctx.can('compliance.review_withheld')) throw forbidden('Only a licensed reviewer can decide this.');
      const included = v.decision === 'released'; const license = await licenseFor(ctx);
      await query(`update records_request_item set second_reviewer_name = $3, second_decision = $4, second_reason = $5, second_at = $6, state = case when $7 then 'included' else state end where agency_id = $1 and request_id = $2 and state = 'withheld'`, [ctx.agency.id, r.id, `${ctx.user.name}, license ${license}`, v.decision, v.reason, now(), included]);
      if (included) await endHoldsOf(ctx, r.id);
      await endTask(ctx, O, r.id, 'second'); await giveTask(ctx, O, r, 'second_letter', 'Send review decision for', (r.assigned_to as string | null) ?? null, agencyToday(ctx), 'high');
      if (included) { await giveTask(ctx, O, r, 'release', 'Release records for', r.assigned_to as string, agencyToday(ctx), 'high'); await tell(ctx, r.assigned_to as string, O, r.id); }
      return { patch: { second_decision: v.decision, ...(included ? { status: 'gathering', packet_id: null, packet_sha256: null } : {}) }, note: String(v.reason) };
    },
  },
  {
    // The person is told in writing without delay, 45 CFR 164.524(d)(4).
    key: 'second_letter', label: 'Send review decision', primary: true, open: (r, ctx) => Boolean(r.second_decision) && !((r.letters as LetterSent[] | null) ?? []).some((l) => l.title === REVIEW_TITLE) && works(r, ctx),
    asks: async (r, ctx) => letterAsks(ctx, r, 'Letter', await reviewDraft(ctx, r, await who(ctx, r))),
    run: async (ctx, r, v) => { const { letters } = await sendLetter(ctx, 'records_request', r, REVIEW_TITLE, v); await endTask(ctx, O, r.id, 'second_letter'); return { patch: { letters } }; },
  },
  {
    key: 'extend', label: 'Extend due date', open: (r, ctx) => open(r) && ['accounting', 'amendment'].includes(String(r.kind)) && !r.extended_on && !(r.outer_due_on && agencyToday(ctx) > String(r.outer_due_on).slice(0, 10)) && manages(ctx), warning: 'One extension of 30 days is allowed. The letter with the reason and the new date must go before the legal limit.',
    asks: async (r, ctx) => [{ ...area('extension_reason', 'Reason, for the file', { required: true }), rows: 2 }, ...(await letterAsks(ctx, r, 'Letter to the requester', await extensionDraft(ctx, r, await who(ctx, r), LAW.records_outer_days)))],
    run: async (ctx, r, v) => {
      if (r.outer_due_on && agencyToday(ctx) > String(r.outer_due_on).slice(0, 10)) throw badRequest('The legal limit has passed, so it cannot be extended.');
      const until = addDays(String(r.outer_due_on).slice(0, 10), LAW.records_outer_days);
      const { letters } = await sendLetter(ctx, 'records_request', r, 'We need more time for your request', v);
      return { patch: { extended_on: v.letter_on, extension_reason: v.extension_reason, due_on: until, outer_due_on: until, letters }, note: String(v.extension_reason) };
    },
  },
  {
    key: 'assign', label: 'Assign', open: (r, ctx) => open(r) && manages(ctx), asks: (r) => [{ ...user('assigned_to', 'Assigned to', { required: true }), initial: r.assigned_to }],
    run: async (ctx, r, v) => { await endTask(ctx, O, r.id, 'work'); await giveTask(ctx, O, r, 'work', 'Complete records request', String(v.assigned_to), r.due_on as string | null, 'high'); await tell(ctx, String(v.assigned_to), O, r.id); return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } }; },
  },
  {
    key: 'deny', label: 'Deny', danger: true, warning: 'The whole request is refused, and the letter says why.',
    // A member's own request is refused as a whole only when a licensed reviewer withheld every record of it.
    open: async (r, ctx) => open(r) && isRecords(r) && manages(ctx) && (r.requester !== 'member' || (await allWithheld(ctx, r))),
    asks: async (r, ctx) => {
      const name = await who(ctx, r);
      if (await allWithheld(ctx, r)) return letterAsks(ctx, r, 'Denial letter', await denialDraft(ctx, r, name, (await denied(ctx, r)).grounds, { ...(await denied(ctx, r)), all: true }));
      const drafts = Object.fromEntries(await Promise.all(Object.keys(REFUSALS).map(async (k) => [k, await refusalDraft(ctx, r, name, k)] as const)));
      return [{ ...pick('denial_ground', 'Reason', 'records_refusal', { required: true }) }, { ...area('denial_reason', 'Details, for the file'), rows: 2 }, ...(await letterAsks(ctx, r, 'Denial letter', '')).map((a): Ask => (a.key === 'letter' ? { ...a, drafts: { by: 'denial_ground', text: drafts } } : a))];
    },
    run: async (ctx, r, v) => {
      const { letters } = await sendLetter(ctx, 'records_request', r, 'Your records request', v);
      return { patch: { ...(await finish(ctx, r, String(v.letter_on), {})), status: 'denied', denial_ground: v.denial_ground ?? null, denial_reason: v.denial_reason ?? null, some_withheld: r.some_withheld || (await allWithheld(ctx, r)), letters } };
    },
  },
  {
    // Kept apart from the chart, a grievance is in a packet only when the person who runs compliance puts it there.
    key: 'grievances', label: 'Add grievance to the records', open: async (r, ctx) => isRecords(r) && ['gathering', 'review'].includes(String(r.status)) && manages(ctx) && (await grievancesToAdd(ctx, r)).length > 0,
    asks: async (r, ctx) => [{ ...text('grievance_ids', 'Grievances and appeals', { required: true }), type: 'multipicklist' as const, options: await grievanceOptions(ctx, r) }, area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => ({ note: `${(await addGrievances(ctx, r, (v.grievance_ids as string[]).map(String), String(v.reason))).join(', ')} added. ${String(v.reason)}` }),
  },
  {
    key: 'papers', label: 'Add written request or proof', open: (r, ctx) => open(r) && works(r, ctx) && (!r.written_request_id || (r.for_benefits === true && !r.benefits_proof_id)),
    asks: (r) => [...(r.written_request_id ? [] : [{ ...text('written_request_id', 'Written request', { required: r.for_benefits !== true }), file: true }]), ...(r.for_benefits && !r.benefits_proof_id ? [{ ...text('benefits_proof_id', 'Proof that the records are for a claim or appeal'), file: true }] : [])],
    run: async (_ctx, _r, v) => { if (!v.written_request_id && !v.benefits_proof_id) throw badRequest('Add a file.'); return { patch: Object.fromEntries(Object.entries(v).filter(([, x]) => x)) }; },
  },
  {
    key: 'withdraw', label: 'Withdraw', open: (r, ctx) => open(r) && works(r, ctx), asks: () => [area('reason', 'Requester’s statement', { required: true })],
    run: async (ctx, r, v) => { await endAllTasks(ctx, O, r.id); return { patch: { status: 'withdrawn', completed_on: agencyToday(ctx) }, note: String(v.reason) }; },
  },
];

const REVIEW_TITLE = 'Decision on the review you asked for';
/** Everything that was found is withheld and decided, so there is nothing to release. */
async function allWithheld(ctx: Ctx, r: RecordRow): Promise<boolean> {
  const items = await itemsOf(ctx, r.id); return items.some((i) => i.state === 'withheld' || i.state_reason === MINOR_SELF_REASON) && !items.some((i) => i.state === 'included' || (i.asked_by && !i.decided_at));
}

async function secondReviewer(ctx: Ctx, r: RecordRow, id: string): Promise<void> {
  if (withheldBy(await itemsOf(ctx, r.id)).has(id)) throw badRequest('Choose a reviewer who did not withhold these records.');
  const [can] = await query<{ name: string }>(`select u.name from membership m join role x on x.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'compliance.review_withheld' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, id]);
  if (!can) throw badRequest('Choose a person who can decide on withheld records.');
  await giveTask(ctx, O, r, 'second', 'Decide second review of', id, null, 'high'); await tell(ctx, id, O, r.id);
}

/** Puts the released file where the requester gets it. The member app shows it after sign-in; its notice says only that something is ready. */
async function deliver(ctx: Ctx, r: RecordRow, v: Record<string, unknown>, documentId: string | null): Promise<Record<string, unknown>> {
  const on = String(v.released_on);
  if (on < String(r.received_on).slice(0, 10)) throw badRequest('Date released is before the received date.');
  const m = await memberOf(ctx, r);
  const stop = await deliveryProblem(ctx, r, String(v.delivery), String(v.deliver_to ?? '') || null); if (stop) throw badRequest(stop);
  if (v.delivery === 'member_app') { if (documentId) await onWebsite(ctx, r, documentId); }
  else if (['mail', 'fax', 'secure_email'].includes(String(v.delivery)) && !v.deliver_to) throw badRequest('Delivered to is required for this delivery method.');
  if (v.delivery === 'mail' && m.confidential_address && r.requester === 'member' && m.street && String(v.deliver_to).toLowerCase().includes(String(m.street).toLowerCase()) && !String(m.mailing_street ?? '').toLowerCase().includes(String(m.street).toLowerCase())) throw badRequest('The member’s home address is confidential. Use the mailing address.');
  const items = (await itemsOf(ctx, r.id)).filter((i) => i.state === 'included');
  const file = documentId ? await getRecord(ctx, 'document', documentId, { system: true }) : null;
  const disclosure = await disclose(ctx, r, {
    route: DELIVERED[String(v.delivery)] ?? 'other', on, address: v.delivery === 'mail' ? String(v.deliver_to ?? '') || null : null, documentRef: String(r.number), files: file ? [{ document_id: file.id, name: String(file.name), sha256: (file.sha256 as string | null) ?? null }] : [], categories: (await packetKinds(ctx, r, items, (r.packet_kinds as string[] | null) ?? [])).all,
    description: items.length ? `${count(items.length, 'record')} released for ${r.number}: ${[...new Set(items.map((i) => i.label.split(' · ')[0]))].join(', ')}` : `Accounting of disclosures for ${r.number}`,
  });
  return { disclosure_id: disclosure };
}

async function release(ctx: Ctx, r: RecordRow, v: Record<string, unknown>) {
  const problem = await requesterProblem(ctx, r); if (problem) throw badRequest(problem);
  await assertItemsOpen(ctx, r.id); const items = await itemsOf(ctx, r.id);
  const refused = await packetProblem(ctx, r, (await packetKinds(ctx, r, items.filter((i) => i.state === 'included'), (r.packet_kinds as string[] | null) ?? [])).all, true); if (refused) throw badRequest(refused);
  if (withheldBy(items).has(ctx.user.id)) throw badRequest('You withheld records from this request, so another person must release it.');
  const fee = Number(v.fee ?? 0); const bad = await feeProblem(ctx, r, fee); if (bad) throw badRequest(bad);
  // The letter first: a gap in it must stop the release before anything reaches the person.
  const letters = v.letter ? (await sendLetter(ctx, 'records_request', r, 'Records that are not included', { letter: v.letter, letter_delivery: v.delivery === 'inspected' ? 'pickup' : v.delivery, letter_on: v.released_on, letter_to: v.deliver_to })).letters : r.letters;
  const shared = await deliver(ctx, r, v, (r.packet_id as string) ?? null);
  await query(`update records_request_item set released = true where agency_id = $1 and request_id = $2 and state = 'included'`, [ctx.agency.id, r.id]);
  const s = await settingsFor(ctx.agency.id);
  return { patch: await finish(ctx, r, String(v.released_on), { delivery: v.delivery, deliver_to: v.deliver_to ?? r.deliver_to, fee, fee_basis: fee ? s.fee_source : r.for_benefits ? 'Free for a public benefits claim or appeal, Health and Safety Code 123110(d)' : null, member_note: items.some((i) => i.state === 'withheld') && r.requester === 'member' ? WITHHELD_NOTICE : null, letters, ...shared }) };
}

const decisionsOf = (r: RecordRow) => (r.accounting_decisions as EntryDecision[] | null) ?? [];
/** The entries this requester may learn of. What a minor permitted alone is not listed for a representative, and a third party gets only the kinds its release names. Staff are told how many are not listed. */
async function entriesFor(ctx: Ctx, r: RecordRow, leaveOut: boolean) {
  const found = await accountingRows(ctx, String(r.member_id), { from: r.from_date as string | null, to: r.to_date as string | null, leaveOut }); let rows = found.rows;
  if (r.requester === 'representative') rows = rows.filter((d) => !d.given_alone);
  if (outsider(r) && r.consent_id) {
    const kinds = [...new Set(rows.flatMap((d) => d.categories ?? []))] as DisclosureCategory[]; const ok = await covered(ctx, r, kinds); const allowed = new Set<string>(kinds.filter((_k, i) => ok[i]));
    rows = rows.filter((d) => d.categories?.length && d.categories.every((k) => allowed.has(k)));
  }
  return { ...found, rows, notListed: found.rows.length - rows.length };
}
/** Entries of this accounting that nobody has decided on yet. */
async function undecided(ctx: Ctx, r: RecordRow, leaveOut: boolean) {
  const { rows } = await entriesFor(ctx, r, leaveOut); const done = new Set(decisionsOf(r).map((d) => d.disclosure_id));
  const age = r.requester === 'representative' ? ageOn((await memberOf(ctx, r)).date_of_birth as string | null, agencyToday(ctx)) : null;
  return entriesToDecide(ctx, rows.filter((d) => !done.has(d.id)), r.requester !== 'member', r.requester === 'representative' && (age === null || age < 18));
}
async function accountingPdf(ctx: Ctx, r: RecordRow, leaveOutTpo: boolean) {
  if (!ctx.agency.phone) throw needs('Add the agency’s phone number on Agency profile first. The accounting names it.', { to: '/setup/agency', label: 'Open Agency profile', may: 'setup.agency' });
  const found = await entriesFor(ctx, r, leaveOutTpo); const { from, to, suspended, notListed } = found;
  const left = new Set(decisionsOf(r).filter((d) => !d.list).map((d) => d.disclosure_id)); const rows = found.rows.filter((d) => !left.has(d.id));
  const [kinds, purposes, bases, m, contact] = await Promise.all([picklistOptions(ctx.agency.id, 'disclosure_category'), picklistOptions(ctx.agency.id, 'disclosure_purpose'), picklistOptions(ctx.agency.id, 'disclosure_basis'), memberOf(ctx, r), rightsContact(ctx)]);
  const label = (l: typeof kinds, v: string) => l.find((o) => o.value === v)?.label ?? v;
  const at = (v: unknown) => longDay(dayIn(ctx.agency.timezone, new Date(v as string)));
  const entry = (d: (typeof rows)[number]) => [`## ${at(d.disclosed_at)}: ${d.recipient_name}`, d.recipient_address ? `Address: ${d.recipient_address}` : '', `What was shared: ${d.description}`, `Kind of information: ${(d.categories ?? []).map((k) => label(kinds, k)).join(', ')}`,
    `Why: ${label(purposes, d.purpose)}${d.purpose_detail ? `, ${d.purpose_detail}` : ''}`, d.legal_basis === 'none' ? 'This information was sent without your consent or another legal basis.' : `Legal basis: ${d.basis_detail || label(bases, d.legal_basis)}`].filter(Boolean).join('\n');
  // 45 CFR 164.528(b)(2): the date, who received it with the address if known, what was disclosed, and why.
  const body = `# Accounting of disclosures\nMember: ${nameOf(m)}\nRequest: ${r.number}\nPeriod: ${longDay(from)} to ${longDay(to)}\nPrepared: ${longDay(agencyToday(ctx))}\n\nThis is a list of the times ${ctx.agency.name} shared your health information.${leaveOutTpo ? ' It does not list sharing for treatment, payment or health care operations, sharing with you, or sharing that you authorized.' : ''}\n\n${rows.length ? rows.map(entry).join('\n\n') : 'There is nothing to list for this period.'}\n\n## Questions and complaints\n${complaintText(contact, ctx.agency.name)}`;
  if (contact.includes('[')) throw needs('The agency has no phone number on file, and the letter must have one. Add it to the agency profile first.', { to: '/setup/agency', label: 'Open Agency profile', may: 'setup.agency' });
  const doc = await createDocumentFromBuffer(ctx, await textToPdf({ title: 'Accounting of disclosures', body, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'records' }), footer: String(r.number) }), { name: `Accounting of disclosures ${r.number}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), links: [{ object: O, recordId: r.id }], text: body });
  return { doc, listed: rows.length, suspended, notListed };
}

/** Staff include or leave out an item, ask for a licensed decision, and the reviewer decides. */
export async function decideItem(ctx: Ctx, requestId: string, itemId: string, input: { action: 'include' | 'leave_out' | 'ask' | 'withhold' | 'keep'; reason?: string | null; ground?: string | null; exception?: string | null; reviewer?: string | null }): Promise<Item[]> {
  const r = await getRecord(ctx, O, requestId); const items = await itemsOf(ctx, requestId); const item = items.find((i) => i.id === itemId);
  if (!item) throw badRequest('This record is not on the request.');
  if (!['gathering', 'review', 'ready'].includes(String(r.status))) throw badRequest('This request can no longer be changed.');
  if (item.state === 'hidden') throw badRequest(`This record cannot go to a representative. ${item.state_reason ?? ''}`.trim());
  const reason = input.reason?.trim() || null;
  const reviewer = ctx.can('compliance.review_withheld');
  if (!works(r, ctx) && !(reviewer && ['withhold', 'keep'].includes(input.action))) throw forbidden();
  const set = (sql: string, params: unknown[]) => query(`update records_request_item set ${sql} where agency_id = $1 and request_id = $2 and id = $3`, [ctx.agency.id, requestId, itemId, ...params]);
  if (input.action === 'include') {
    if (item.state === 'withheld') throw badRequest('A licensed reviewer withheld this record. Only a reviewer can restore it.');
    if (item.sensitive && outsider(r) && !reason) throw badRequest('Explain how the release covers this restricted record.');
    if (item.state_reason === MINOR_SELF_REASON && !reason) throw badRequest('Explain why this member may have the record without a parent or guardian.');
    if (item.state_reason === MINOR_REASON && !reason) throw badRequest('Explain why the parent or guardian may have this record.');
    if (item.sensitive && !ctx.can('phi.sensitive')) throw forbidden('This record is restricted.');
    await set(`state = 'included', state_reason = $4, decided_at = $5`, [reason, now()]);
  } else if (input.action === 'leave_out') {
    if (r.requester === 'member' && !(r.scope as string[] | null)?.length && !r.from_date && !r.to_date) throw badRequest('The member asked for the whole record. Only a licensed reviewer can leave out a record.');
    await set(`state = 'left_out', state_reason = $4, decided_at = $5`, [reason ?? 'Outside the request', now()]);
  } else if (input.action === 'ask') {
    if (!reason) throw badRequest('Reason is required.');
    if (!input.reviewer || input.reviewer === ctx.user.id) throw badRequest('Choose another person as the licensed reviewer.');
    const [can] = await query<{ name: string }>(`select u.name from membership m join role x on x.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'compliance.review_withheld' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, input.reviewer]);
    if (!can) throw badRequest('Choose a person who can decide on withheld records.');
    await set(`asked_by = $4, asked_by_name = $5, asked_reason = $6, reviewer_id = $7, reviewer_name = $8, decided_at = null`, [ctx.user.id, ctx.user.name, reason, input.reviewer, can.name]);
    await query(`update o_records_request set status = 'review' where id = $1 and agency_id = $2`, [requestId, ctx.agency.id]);
    await giveTask(ctx, O, r, `review:${input.reviewer}`, 'Decide on records to withhold for', input.reviewer, r.due_on as string | null, 'high'); await tell(ctx, input.reviewer, O, requestId);
  } else {
    if (!reviewer) throw forbidden('Only a licensed reviewer can decide this.');
    if (item.asked_by === ctx.user.id) throw badRequest('You asked for this decision, so another person must make it.');
    const license = await licenseFor(ctx);
    if (input.action === 'withhold') {
      const ground = input.ground ? GROUNDS[input.ground] : undefined;
      if (!reason || !ground || input.ground === 'minor_self') throw badRequest('The legal ground and a reason are required to withhold a record.');
      const blocking = (await settingsFor(ctx.agency.id)).info_blocking_applies ? input.exception?.trim() || null : null;
      if (FOR_REPRESENTATIVE.includes(input.ground!) && r.requester !== 'representative') throw badRequest('This ground is only for a request by a representative.');
      await set(`state = 'withheld', reviewer_id = $4, reviewer_name = $5, reviewer_license = $6, ground = $7, blocking_exception = $8, decided_at = $9, ground_code = $10`, [ctx.user.id, ctx.user.name, license, reason, blocking, now(), input.ground]);
    } else await set(`state = 'included', reviewer_id = $4, reviewer_name = $5, state_reason = $6, ground = null, ground_code = null, decided_at = $7`, [ctx.user.id, ctx.user.name, reason, now()]);
    if (!(await itemsOf(ctx, requestId)).some((i) => i.asked_by && !i.decided_at && i.reviewer_id === ctx.user.id)) await endTask(ctx, O, requestId, `review:${ctx.user.id}`);
  }
  // A built packet no longer matches once an item changes.
  if (r.status === 'ready') await sysUpdate(ctx, O, requestId, { status: 'gathering', packet_id: null, packet_sha256: null }, 'Records changed');
  return itemsOf(ctx, requestId);
}

/** A new request gets its due date, a person and that person's task. */
export async function onRecordsRequest(ctx: Ctx, r: RecordRow, isNew: boolean): Promise<void> {
  if (!open(r) || r.extended_on) return;
  const s = await settingsFor(ctx.agency.id); const setup = await agencySetup(ctx.agency.id);
  const clock = recordsClock(String(r.kind), String(r.received_on).slice(0, 10), s, setup.calendar);
  const patch: Record<string, unknown> = { due_on: clock.due, outer_due_on: clock.outer, due_basis: clock.basis };
  if (isNew && !r.assigned_to) { patch.assigned_to = await officerFor(ctx.agency.id, [r.subject_user_id as string]); if (patch.assigned_to) patch.owner_id = patch.assigned_to; }
  if (Object.entries(patch).some(([k, v]) => String(r[k] ?? '').slice(0, 200) !== String(v ?? '').slice(0, 200))) await sysUpdate(ctx, O, r.id, patch);
  if (isNew) { const to = (patch.assigned_to ?? r.assigned_to) as string | null; await giveTask(ctx, O, r, 'work', r.requester === 'court' ? 'Review subpoena or court order' : r.kind === 'limit' ? 'Answer request to limit sharing' : 'Complete records request', to, clock.due, 'high'); await tell(ctx, to, O, r.id); }
}
/** Shown on the request: who withheld what is for staff only. */
export const requestExtras = async (ctx: Ctx, r: RecordRow) => ({ items: await itemsOf(ctx, r.id), problem: open(r) ? (await requesterProblem(ctx, r)) ?? (r.status === 'ready' && withheldBy(await itemsOf(ctx, r.id)).has(ctx.user.id) ? 'You withheld records from this request, so another person must release it.' : null) : null, released_by_name: await personName(r.released_by) });
export const madeFrom = (ctx: Ctx, input: Record<string, unknown>) => sysCreate(ctx, O, input);

