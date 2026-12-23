// Records requests: copies, inspections, corrections and accountings of disclosures, from receipt to release.
import { canDisclose } from '../clinical/consents.js';
import { memberReach } from '../members/contact-use.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, date, datetime, money, multi, pick, ref, text, user } from '../../objects/helpers.js';
import { sysCreate, sysUpdate, sys } from '../clinical/common.js';
import { createRecord } from '../../platform/engine.js';
import { accountingRows, entriesToDecide, keepRefusal, writeDisclosure, type DisclosureFile, type EntryDecision } from './disclosures.js';
import { disclosureCategories, type DisclosureCategory } from '../clinical/rules.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { contactProblem, type ContactFacts } from '../portal/access.js';
import { displayName, logEvent } from '../portal/service.js';
import { createEvent } from '../scheduling/actions.js';
import { agencySetup } from '../workflow/store.js';
import { count, longDay, phoneText } from '../../lib/words.js';
import { endAllTasks, endTask, fileLetter, giveTask, manages, personName, tell, type Ask, type Step } from './flow.js';
import { buildPacket, gather, itemsOf, kindsIn, WITHHELD_NOTICE, type Item } from './packet.js';
import { complaintText, rightsContact } from './letters.js';
import { MINOR_REASON } from './packet-sources.js';
import { LAW, recordsClock } from './rules.js';
import { officerFor, settingsFor } from './settings.js';

const O = 'records_request';
const works = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
const open = (r: RecordRow) => !['completed', 'denied', 'withdrawn'].includes(String(r.status));
const isRecords = (r: RecordRow) => ['copies', 'inspect'].includes(String(r.kind));
const outsider = (r: RecordRow) => ['third_party', 'court'].includes(String(r.requester));
const memberOf = (ctx: Ctx, r: RecordRow) => getRecord(ctx, 'member', String(r.member_id), { system: true });
const nameOf = (m: RecordRow) => displayName(m as unknown as Parameters<typeof displayName>[0]);
const who = async (ctx: Ctx, r: RecordRow) => (r.requester === 'member' ? nameOf(await memberOf(ctx, r)) : String(r.requester_name || 'Requester'));

/** May this person receive the member's records? Returns the reason it is refused, for staff only. */
export async function requesterProblem(ctx: Ctx, r: RecordRow): Promise<string | null> {
  if (r.requester === 'representative') {
    const m = await memberOf(ctx, r);
    if (m.safety_hold) return 'A safety hold is on. Nothing is gathered for a representative.';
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
    const named = ((c.categories as DisclosureCategory[] | null) ?? []); if (!named.length) return 'The signed release does not say which kinds of information may be shared.';
    if (!(await covered(ctx, r, named)).some(Boolean)) return `The signed release names ${c.recipient_name || (c._labels as Record<string, string> | undefined)?.recipient_organization_id || 'no recipient'}, not ${r.requester_name || 'this requester'}. Records go only to the person or organization on the release.`;
  }
  return null;
}
/** For each kind of information: does the release chosen for this request name this requester and this kind, today? The one rule for sharing decides (mayShare). */
async function covered(ctx: Ctx, r: RecordRow, kinds: DisclosureCategory[]): Promise<boolean[]> {
  const out: boolean[] = []; for (const category of kinds) out.push((await canDisclose(ctx, { memberId: String(r.member_id), category, recipientName: r.requester_name as string | null, recipientOrganizationId: r.requester_organization_id as string | null, purpose: r.requester === 'court' ? 'legal' : 'other', consentId: String(r.consent_id) })).allowed); return out;
}
const kindLabel = async (ctx: Ctx, k: string) => (await picklistOptions(ctx.agency.id, 'disclosure_category')).find((o) => o.value === k)?.label ?? k;
/** What the packet holds against what the release names. Another legal basis (law, subpoena, order) is judged by the person who recorded it. */
async function packetProblem(ctx: Ctx, r: RecordRow, kinds: DisclosureCategory[], keep = false): Promise<string | null> {
  if (!outsider(r) || !r.consent_id) return null; const ok = await covered(ctx, r, kinds); const missing = kinds.filter((_k, i) => !ok[i]); if (!missing.length) return null;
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
  if (r.for_benefits) return 'These records support a public benefits claim or appeal, so the fee is $0.';
  if (r.kind !== 'copies') return 'Only copies can have a fee.';
  const s = await settingsFor(ctx.agency.id);
  if (s.fee_per_page === null || s.fee_cap === null) return 'The agency has no fee schedule. The fee is $0.';
  return fee > s.fee_cap ? `The fee is above the agency’s cap of $${s.fee_cap.toFixed(2)}.` : null;
}
async function suggestedFee(ctx: Ctx, r: RecordRow, pages: number | null): Promise<number> {
  const s = await settingsFor(ctx.agency.id);
  return r.for_benefits || r.kind !== 'copies' || s.fee_per_page === null || s.fee_cap === null || !pages ? 0 : Math.min(Math.round(pages * s.fee_per_page * 100) / 100, s.fee_cap);
}
/** A confidential address is never offered; mail goes to the mailing address on file. */
const addressText = (m: RecordRow) => { const a = memberReach(m, 'mail').address; return a ? [a.street, a.unit, a.city, a.state, a.zip].filter(Boolean).join(', ') : ''; };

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

const releaseAsks = async (r: RecordRow, ctx: Ctx): Promise<Ask[]> => {
  const m = await memberOf(ctx, r); const doc = r.packet_id ? await getRecord(ctx, 'document', String(r.packet_id), { system: true }) : null;
  const paid = r.kind === 'copies' ? [{ ...money('fee', 'Fee', { help: r.for_benefits ? 'For a public benefits claim: $0.' : undefined }), initial: await suggestedFee(ctx, r, Number(doc?.pages) || null) }] : [];
  return [{ ...pick('delivery', 'Delivery method', 'records_delivery', { required: true }), initial: r.portal_account_id ? 'member_app' : undefined }, { ...area('deliver_to', 'Delivered to', { help: 'Address, fax number or person. Not needed for the member website.' }), initial: r.deliver_to ?? (r.requester === 'member' ? addressText(m) : ''), rows: 2 }, { ...date('released_on', 'Date released', { required: true, max: 0 }), initial: agencyToday(ctx) }, ...paid];
};

async function finish(ctx: Ctx, r: RecordRow, on: string, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
  await endAllTasks(ctx, O, r.id);
  return { status: 'completed', completed_on: on, late: Boolean(r.due_on && on > String(r.due_on).slice(0, 10)), released_by: ctx.user.id, released_at: now().toISOString(), ...extra };
}

export const requestSteps: Step[] = [
  {
    key: 'basis', label: 'Record legal basis', primary: true, open: (r, ctx) => open(r) && outsider(r) && !r.consent_id && !r.legal_basis && manages(ctx),
    asks: () => [ref('consent_id', 'Signed release', 'consent'), text('legal_basis', 'Other legal basis', { help: 'Law, subpoena or order, with its number.' })],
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
    key: 'packet', label: 'Build packet', primary: true, open: (r, ctx) => ['gathering', 'review'].includes(String(r.status)) && isRecords(r) && works(r, ctx),
    // Notes, forms and documents are text: only a person can say what kind of information is in them.
    asks: async (r, ctx) => (outsider(r) ? [{ ...multi('packet_kinds', 'Kinds of information in this packet', 'disclosure_category', { required: true }), initial: (await packetKinds(ctx, r, await included(ctx, r), (r.packet_kinds as string[] | null) ?? [])).all }] : []),
    run: async (ctx, r, v) => {
      const problem = await requesterProblem(ctx, r); if (problem) throw badRequest(problem);
      const items = await itemsOf(ctx, r.id); const waiting = items.filter((i) => i.asked_by && !i.decided_at);
      if (waiting.length) throw badRequest(`A licensed reviewer still has to decide on ${count(waiting.length, 'record')}.`);
      const named = (v.packet_kinds as string[] | null) ?? []; const held = await packetKinds(ctx, r, items.filter((i) => i.state === 'included'), named);
      if (outsider(r)) {
        const dropped = [...held.kinds].find(([k]) => !named.includes(k)); if (dropped) throw badRequest(`The packet holds ${await kindLabel(ctx, dropped[0])} (${dropped[1]}). Keep it in the list, or leave the record out.`);
        if (held.unsorted.length && !named.some((k) => !['general_medical', 'health_insurance'].includes(k))) throw badRequest(`${held.unsorted[0]!.label} is restricted. Say what kind of information it holds, or leave it out.`);
        const refused = await packetProblem(ctx, r, held.all, true); if (refused) throw badRequest(refused);
      }
      const packet = await buildPacket(ctx, r, nameOf(await memberOf(ctx, r)), outsider(r) && r.consent_id && held.all.includes('sud_part2') ? String(r.consent_id) : null);
      const doc = await createDocumentFromBuffer(ctx, packet.data, { name: `Records ${r.number} ${agencyToday(ctx)}.${packet.extension}`, mime: packet.mime, kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), links: [{ object: O, recordId: r.id }], pages: packet.pages, sensitive: packet.items.some((i) => i.sensitive), locked: true, lockReason: `Records request ${r.number}`, text: '' });
      return { patch: { status: 'ready', packet_kinds: held.all, packet_id: doc.id, packet_sha256: doc.sha256, some_withheld: items.some((i) => i.state === 'withheld') }, note: `${count(packet.items.length, 'record')}, ${count(packet.pages, 'page')}` };
    },
  },
  {
    key: 'schedule', label: 'Schedule inspection', open: (r, ctx) => r.kind === 'inspect' && r.status === 'ready' && !r.inspection_id && works(r, ctx), asks: () => [datetime('start_at', 'Date and time', { required: true }), user('staff_id', 'Staff', { required: true })],
    run: async (ctx, r, v) => {
      const start = new Date(String(v.start_at));
      const made = await createEvent(ctx, { kind: 'appointment', title: 'Records inspection', start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600_000).toISOString(), staff_id: v.staff_id, member_id: r.requester === 'member' ? r.member_id : null, location_type: 'office' }) as unknown as { event?: { id: string }; record?: { id: string }; id?: string };
      return { patch: { inspection_id: made.record?.id ?? made.event?.id ?? made.id } };
    },
  },
  {
    key: 'inspected', label: 'Record inspection', primary: true, open: (r, ctx) => r.kind === 'inspect' && r.status === 'ready' && works(r, ctx), asks: (_r, ctx) => [{ ...date('released_on', 'Date shown', { required: true, max: 0 }), initial: agencyToday(ctx) }, { ...pick('delivery', 'Method', 'records_delivery', { required: true }), initial: 'inspected' }],
    run: async (ctx, r, v) => release(ctx, r, v),
  },
  {
    key: 'release', label: 'Release', primary: true, open: (r, ctx) => r.kind === 'copies' && r.status === 'ready' && works(r, ctx), warning: 'Released records cannot be taken back.', asks: releaseAsks,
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
      const { doc, listed, suspended } = await accountingPdf(ctx, r, s.accounting_leaves_out_tpo);
      const shared = await deliver(ctx, r, v, doc.id);
      return { patch: await finish(ctx, r, String(v.released_on), { packet_id: doc.id, packet_sha256: doc.sha256, delivery: v.delivery, deliver_to: v.deliver_to, fee: 0, ...shared }), note: `${count(listed, 'disclosure')} listed${suspended ? `. ${count(suspended, 'disclosure')} not listed at the request of a law enforcement or oversight agency; send a new accounting when that ends` : ''}` };
    },
  },
  {
    key: 'amend', label: 'Decide amendment', primary: true, open: (r, ctx) => r.kind === 'amendment' && open(r) && works(r, ctx), asks: async (r, ctx) => [pick('amendment_decision', 'Decision', 'amendment_decision', { required: true }), { ...area('amendment_reason', 'Reason', { required: true }), rows: 4 }, { ...area('letter', 'Decision letter', { required: true }), initial: `Dear ${await who(ctx, r)},\n\nYou asked us on ${longDay(r.received_on)} to change your records (${r.number}).\n\n[Our decision and the reason.]\n\n[If denied: you can send us a statement of disagreement. It stays with your record and goes with it whenever the record is shared.]`, rows: 12 }],
    run: async (ctx, r, v) => {
      if (/\[[^\]]+\]/.test(String(v.letter))) throw badRequest('Replace the text in square brackets in the letter.');
      const letter = await fileLetter(ctx, O, r, 'Decision on your request to change your records', String(v.letter));
      return { patch: await finish(ctx, r, agencyToday(ctx), { ...(v.amendment_decision === 'denied' ? { status: 'denied' } : {}), amendment_decision: v.amendment_decision, amendment_reason: v.amendment_reason, packet_id: letter }) };
    },
  },
  {
    key: 'disagree', label: 'Add statement of disagreement', open: (r, ctx) => r.amendment_decision === 'denied' && !r.disagreement && works(r, ctx), asks: () => [{ ...area('disagreement', 'Statement of disagreement', { required: true }), rows: 6 }],
    run: async (ctx, r, v) => {
      // The statement travels with the record: it is filed on the member's chart, where every later packet finds it.
      const pdf = await textToPdf({ title: 'Statement of disagreement', body: `# Statement of disagreement\nRequest: ${r.number}\n\n${v.disagreement}`, agencyName: ctx.agency.name });
      await createDocumentFromBuffer(ctx, pdf, { name: `Statement of disagreement ${r.number}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), memberId: String(r.member_id), text: String(v.disagreement) });
      return { patch: { disagreement: v.disagreement } };
    },
  },
  {
    key: 'second', label: 'Assign second review', primary: (r) => Boolean(r.second_review_on), open: (r, ctx) => r.status === 'completed' && r.some_withheld === true && !r.second_reviewer && works(r, ctx), asks: () => [user('second_reviewer', 'Licensed reviewer', { required: true })],
    run: async (ctx, r, v) => { await secondReviewer(ctx, r, String(v.second_reviewer)); await endTask(ctx, O, r.id, 'second_ask'); return { patch: { second_review_on: r.second_review_on ?? agencyToday(ctx), second_reviewer: v.second_reviewer } }; },
  },
  {
    key: 'second_decide', label: 'Decide second review', primary: true, open: (r, ctx) => !r.second_decision && r.second_reviewer === ctx.user.id,
    asks: () => [pick('decision', 'Decision', 'second_review_decision', { required: true }), text('license', 'License number', { required: true }), { ...area('reason', 'Reason', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => {
      if (!ctx.can('compliance.review_withheld')) throw forbidden('Only a licensed reviewer can decide this.');
      const included = v.decision === 'released';
      await query(`update records_request_item set second_reviewer_name = $3, second_decision = $4, second_reason = $5, second_at = $6, state = case when $7 then 'included' else state end where agency_id = $1 and request_id = $2 and state = 'withheld'`, [ctx.agency.id, r.id, `${ctx.user.name}, ${v.license}`, v.decision, v.reason, now(), included]);
      await endTask(ctx, O, r.id, 'second');
      if (included) { await giveTask(ctx, O, r, 'release', 'Release records for', r.assigned_to as string, agencyToday(ctx), 'high'); await tell(ctx, r.assigned_to as string, O, r.id); }
      return { patch: { second_decision: v.decision, ...(included ? { status: 'gathering', packet_id: null, packet_sha256: null } : {}) }, note: String(v.reason) };
    },
  },
  {
    key: 'extend', label: 'Extend due date', open: (r, ctx) => open(r) && ['accounting', 'amendment'].includes(String(r.kind)) && !r.extended_on && manages(ctx), warning: 'One 30-day extension is allowed. Tell the requester in writing before the due date.',
    asks: () => [area('extension_reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      if (r.outer_due_on && agencyToday(ctx) > String(r.outer_due_on).slice(0, 10)) throw badRequest('The legal limit has passed, so it cannot be extended.');
      const until = addDays(String(r.outer_due_on).slice(0, 10), LAW.records_outer_days);
      return { patch: { extended_on: agencyToday(ctx), extension_reason: v.extension_reason, due_on: until, outer_due_on: until }, note: String(v.extension_reason) };
    },
  },
  {
    key: 'assign', label: 'Assign', open: (r, ctx) => open(r) && manages(ctx), asks: (r) => [{ ...user('assigned_to', 'Assigned to', { required: true }), initial: r.assigned_to }],
    run: async (ctx, r, v) => { await endTask(ctx, O, r.id, 'work'); await giveTask(ctx, O, r, 'work', 'Complete records request', String(v.assigned_to), r.due_on as string | null, 'high'); await tell(ctx, String(v.assigned_to), O, r.id); return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } }; },
  },
  {
    key: 'deny', label: 'Deny', danger: true, open: (r, ctx) => open(r) && isRecords(r) && manages(ctx), asks: async (r, ctx) => [{ ...area('denial_reason', 'Denial reason', { required: true }), rows: 3 }, { ...area('letter', 'Denial letter', { required: true }), initial: `Dear ${await who(ctx, r)},\n\nWe received your records request ${r.number} on ${longDay(r.received_on)}. We cannot complete it.\n\n[The reason.]\n\n[How to ask for a review or file a complaint.]\n\nYou can call us${ctx.agency.phone ? ` at ${phoneText(ctx.agency.phone)}` : ''} with questions.`, rows: 12 }],
    run: async (ctx, r, v) => {
      // Refusing a member's whole request withholds every record, which takes the documented review of each record.
      if (r.requester === 'member') throw badRequest('A member’s own request cannot be denied as a whole. Withhold single records through a licensed reviewer.');
      if (/\[[^\]]+\]/.test(String(v.letter))) throw badRequest('Replace the text in square brackets in the letter.');
      const letter = await fileLetter(ctx, O, r, 'Your records request', String(v.letter));
      return { patch: { ...(await finish(ctx, r, agencyToday(ctx), {})), status: 'denied', denial_reason: v.denial_reason, packet_id: letter } };
    },
  },
  {
    key: 'withdraw', label: 'Withdraw', open: (r, ctx) => open(r) && works(r, ctx), asks: () => [area('reason', 'What the requester said', { required: true })],
    run: async (ctx, r, v) => { await endAllTasks(ctx, O, r.id); return { patch: { status: 'withdrawn', completed_on: agencyToday(ctx) }, note: String(v.reason) }; },
  },
];

async function secondReviewer(ctx: Ctx, r: RecordRow, id: string): Promise<void> {
  if (withheldBy(await itemsOf(ctx, r.id)).has(id)) throw badRequest('Choose a reviewer who did not withhold these records.');
  const [can] = await query(`select 1 from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'compliance.review_withheld' = any(x.permissions)`, [ctx.agency.id, id]);
  if (!can) throw badRequest('Choose a person who can decide on withheld records.');
  await giveTask(ctx, O, r, 'second', 'Decide second review of', id, null, 'high'); await tell(ctx, id, O, r.id);
}

/** Puts the released file where the requester gets it. The member app shows it after sign-in; its notice says only that something is ready. */
async function deliver(ctx: Ctx, r: RecordRow, v: Record<string, unknown>, documentId: string | null): Promise<Record<string, unknown>> {
  const on = String(v.released_on);
  if (on < String(r.received_on).slice(0, 10)) throw badRequest('Date released is before the received date.');
  const m = await memberOf(ctx, r);
  if (v.delivery === 'member_app') {
    if (r.requester !== 'member') throw badRequest('Only the member can get records in the member website.');
    const [account] = await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and kind = 'member' and status = 'active'`, [ctx.agency.id, r.member_id]);
    if (!account) throw badRequest('This member has no member website account. Choose another delivery method.');
    if (documentId) {
      await updateRecord(ctx, 'document', documentId, sys({ member_id: r.member_id }), { system: true, reason: `Released for ${r.number}` });
      await query(`insert into portal_share (agency_id, member_id, kind, ref_id, shared_by, shared_by_name, shared_at) select $1,$2,'document',$3,$4,$5,$6 where not exists (select 1 from portal_share where agency_id = $1 and member_id = $2 and kind = 'document' and ref_id = $3)`, [ctx.agency.id, r.member_id, documentId, ctx.user.id, ctx.user.name, now()]);
    }
    await logEvent({ agencyId: ctx.agency.id, memberId: String(r.member_id), actorKind: 'staff', actorName: ctx.user.name, action: 'records_released', detail: { request: r.id } });
  } else if (['mail', 'fax', 'secure_email'].includes(String(v.delivery)) && !v.deliver_to) throw badRequest('Delivered to is required for this delivery method.');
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
  const items = await itemsOf(ctx, r.id);
  const refused = await packetProblem(ctx, r, (await packetKinds(ctx, r, items.filter((i) => i.state === 'included'), (r.packet_kinds as string[] | null) ?? [])).all, true); if (refused) throw badRequest(refused);
  if (withheldBy(items).has(ctx.user.id)) throw badRequest('You withheld records from this request, so another person must release it.');
  const fee = Number(v.fee ?? 0); const bad = await feeProblem(ctx, r, fee); if (bad) throw badRequest(bad);
  const shared = await deliver(ctx, r, v, (r.packet_id as string) ?? null);
  await query(`update records_request_item set released = true where agency_id = $1 and request_id = $2 and state = 'included'`, [ctx.agency.id, r.id]);
  const s = await settingsFor(ctx.agency.id);
  return { patch: await finish(ctx, r, String(v.released_on), { delivery: v.delivery, deliver_to: v.deliver_to ?? r.deliver_to, fee, fee_basis: fee ? s.fee_source : null, member_note: items.some((i) => i.state === 'withheld') && r.requester === 'member' ? WITHHELD_NOTICE : null, ...shared }) };
}

const decisionsOf = (r: RecordRow) => (r.accounting_decisions as EntryDecision[] | null) ?? [];
/** Entries of this accounting that nobody has decided on yet. */
async function undecided(ctx: Ctx, r: RecordRow, leaveOut: boolean) {
  const { rows } = await accountingRows(ctx, String(r.member_id), { from: r.from_date as string | null, to: r.to_date as string | null, leaveOut }); const done = new Set(decisionsOf(r).map((d) => d.disclosure_id));
  return entriesToDecide(ctx, rows.filter((d) => !done.has(d.id)), r.requester !== 'member');
}
async function accountingPdf(ctx: Ctx, r: RecordRow, leaveOutTpo: boolean) {
  if (!ctx.agency.phone) throw badRequest('Add the agency’s phone number on Agency profile first. The accounting names it.');
  const found = await accountingRows(ctx, String(r.member_id), { from: r.from_date as string | null, to: r.to_date as string | null, leaveOut: leaveOutTpo }); const { from, to, suspended } = found;
  const left = new Set(decisionsOf(r).filter((d) => !d.list).map((d) => d.disclosure_id)); const rows = found.rows.filter((d) => !left.has(d.id));
  const [kinds, purposes, bases, m, contact] = await Promise.all([picklistOptions(ctx.agency.id, 'disclosure_category'), picklistOptions(ctx.agency.id, 'disclosure_purpose'), picklistOptions(ctx.agency.id, 'disclosure_basis'), memberOf(ctx, r), rightsContact(ctx)]);
  const label = (l: typeof kinds, v: string) => l.find((o) => o.value === v)?.label ?? v;
  const at = (v: unknown) => longDay(dayIn(ctx.agency.timezone, new Date(v as string)));
  const entry = (d: (typeof rows)[number]) => [`## ${at(d.disclosed_at)}: ${d.recipient_name}`, d.recipient_address ? `Address: ${d.recipient_address}` : '', `What was shared: ${d.description}`, `Kind of information: ${(d.categories ?? []).map((k) => label(kinds, k)).join(', ')}`,
    `Why: ${label(purposes, d.purpose)}${d.purpose_detail ? `, ${d.purpose_detail}` : ''}`, d.legal_basis === 'none' ? 'This information was sent without your consent or another legal basis.' : `Legal basis: ${d.basis_detail || label(bases, d.legal_basis)}`].filter(Boolean).join('\n');
  // 45 CFR 164.528(b)(2): the date, who received it with the address if known, what was disclosed, and why.
  const body = `# Accounting of disclosures\nMember: ${nameOf(m)}\nRequest: ${r.number}\nPeriod: ${longDay(from)} to ${longDay(to)}\nPrepared: ${longDay(agencyToday(ctx))}\n\nThis is a list of the times ${ctx.agency.name} shared your health information.${leaveOutTpo ? ' It does not list sharing for treatment, payment or health care operations, sharing with you, or sharing that you authorized.' : ''}\n\n${rows.length ? rows.map(entry).join('\n\n') : 'We did not share your health information in this period.'}\n\n## Questions and complaints\n${complaintText(contact, ctx.agency.name)}`;
  const doc = await createDocumentFromBuffer(ctx, await textToPdf({ title: 'Accounting of disclosures', body, agencyName: ctx.agency.name, footer: String(r.number) }), { name: `Accounting of disclosures ${r.number}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), links: [{ object: O, recordId: r.id }], text: body });
  return { doc, listed: rows.length, suspended };
}

/** Staff include or leave out an item, ask for a licensed decision, and the reviewer decides. */
export async function decideItem(ctx: Ctx, requestId: string, itemId: string, input: { action: 'include' | 'leave_out' | 'ask' | 'withhold' | 'keep'; reason?: string | null; license?: string | null; exception?: string | null; reviewer?: string | null }): Promise<Item[]> {
  const r = await getRecord(ctx, O, requestId); const items = await itemsOf(ctx, requestId); const item = items.find((i) => i.id === itemId);
  if (!item) throw badRequest('This record is not on the request.');
  if (!['gathering', 'review', 'ready'].includes(String(r.status))) throw badRequest('This request can no longer be changed.');
  if (item.state === 'hidden') throw badRequest(`This record cannot go to a representative. ${item.state_reason ?? ''}`.trim());
  const reason = input.reason?.trim() || null;
  const reviewer = ctx.can('compliance.review_withheld');
  if (!works(r, ctx) && !(reviewer && ['withhold', 'keep'].includes(input.action))) throw forbidden();
  const set = (sql: string, params: unknown[]) => query(`update records_request_item set ${sql} where agency_id = $1 and request_id = $2 and id = $3`, [ctx.agency.id, requestId, itemId, ...params]);
  if (input.action === 'include') {
    if (item.state === 'withheld') throw badRequest('A licensed reviewer withheld this record. Only a reviewer can put it back.');
    if (item.sensitive && outsider(r) && !reason) throw badRequest('Say how the release covers this restricted record.');
    if (item.state_reason === MINOR_REASON && !reason) throw badRequest('Say why the parent or guardian may have this record.');
    if (item.sensitive && !ctx.can('phi.sensitive')) throw forbidden('This record is restricted.');
    await set(`state = 'included', state_reason = $4, decided_at = $5`, [reason, now()]);
  } else if (input.action === 'leave_out') {
    if (r.requester === 'member' && !(r.scope as string[] | null)?.length && !r.from_date && !r.to_date) throw badRequest('The member asked for the whole record. A record can only be left out by a licensed reviewer.');
    await set(`state = 'left_out', state_reason = $4, decided_at = $5`, [reason ?? 'Outside the request', now()]);
  } else if (input.action === 'ask') {
    if (!reason) throw badRequest('Reason is required.');
    if (!input.reviewer || input.reviewer === ctx.user.id) throw badRequest('Choose another person as the licensed reviewer.');
    const [can] = await query(`select 1 from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'compliance.review_withheld' = any(x.permissions)`, [ctx.agency.id, input.reviewer]);
    if (!can) throw badRequest('Choose a person who can decide on withheld records.');
    await set(`asked_by = $4, asked_by_name = $5, asked_reason = $6, reviewer_id = $7, decided_at = null`, [ctx.user.id, ctx.user.name, reason, input.reviewer]);
    await query(`update o_records_request set status = 'review' where id = $1 and agency_id = $2`, [requestId, ctx.agency.id]);
    await giveTask(ctx, O, r, `review:${input.reviewer}`, 'Decide on records to withhold for', input.reviewer, r.due_on as string | null, 'high'); await tell(ctx, input.reviewer, O, requestId);
  } else {
    if (!reviewer) throw forbidden('Only a licensed reviewer can decide this.');
    if (item.asked_by === ctx.user.id) throw badRequest('You asked for this decision, so another person must make it.');
    if (input.action === 'withhold') {
      if (!reason || !input.license?.trim()) throw badRequest('License number and legal ground are required to withhold a record.');
      await set(`state = 'withheld', reviewer_id = $4, reviewer_name = $5, reviewer_license = $6, ground = $7, blocking_exception = $8, decided_at = $9`, [ctx.user.id, ctx.user.name, input.license.trim(), reason, input.exception?.trim() || null, now()]);
    } else await set(`state = 'included', reviewer_id = $4, reviewer_name = $5, state_reason = $6, ground = null, decided_at = $7`, [ctx.user.id, ctx.user.name, reason, now()]);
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
  if (isNew) { const to = (patch.assigned_to ?? r.assigned_to) as string | null; await giveTask(ctx, O, r, 'work', r.requester === 'court' ? 'Review subpoena or court order' : 'Complete records request', to, clock.due, 'high'); await tell(ctx, to, O, r.id); }
}
/** Shown on the request: who withheld what is for staff only. */
export const requestExtras = async (ctx: Ctx, r: RecordRow) => ({ items: await itemsOf(ctx, r.id), problem: open(r) ? (await requesterProblem(ctx, r)) ?? (r.status === 'ready' && withheldBy(await itemsOf(ctx, r.id)).has(ctx.user.id) ? 'You withheld records from this request, so another person must release it.' : null) : null, released_by_name: await personName(r.released_by) });
export const madeFrom = (ctx: Ctx, input: Record<string, unknown>) => sysCreate(ctx, O, input);

