// The one way into the disclosure log. Whatever sends a member's information out of the agency writes its entry here, and a refused try
// is kept too. An entry is never changed: a correction is a new entry that names the one it replaces.
// Precedent: MRO and Epic's Release of Information (accounting of disclosures). Law: 45 CFR 164.528 and 42 CFR 2.32.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { afterwards, query, rehearsing } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, picklistOptions } from '../../platform/engine.js';
import { disclosureCategories } from '../clinical/rules.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, sys, sysUpdate } from '../clinical/common.js';
import { givenAloneSql } from '../documents/minor-rules.js';
import { textToPdf } from '../documents/pdf.js';
import { manages } from './flow.js';
import { MINOR_ALONE, MINOR_REASON } from './packet-sources.js';
import { officerFor, settingsFor } from './settings.js';
import { letterheadOf } from '../setup/brand.js';

const D = 'disclosure';
/** The fingerprint of a file as it left. */
export const shaOf = (data: Uint8Array | Buffer) => createHash('sha256').update(data).digest('hex');
/** The short statement of 42 CFR 2.32(a)(2). */
export const PART2_NOTICE = '42 CFR part 2 prohibits unauthorized use or disclosure of these records.';

/** The notice as this agency sends it: counsel's own wording from Compliance settings, else the statement of the regulation. */
export const part2Notice = async (agencyId: string): Promise<string> => { const s = await settingsFor(agencyId); return s.part2_notice?.trim() || PART2_NOTICE; };

export interface DisclosureFile { document_id?: string | null; name: string; sha256: string | null }
export interface Entry {
  memberId: string; episodeId?: string | null; recipientName: string; recipientOrganizationId?: string | null; careTeamMemberId?: string | null;
  /** The recipient's US state. Left out, it is taken from the organization on file; still unknown, it stays empty. */ recipientState?: string | null; recipientAddress?: string | null; outOfState?: boolean;
  purpose: string; purposeDetail?: string | null; categories: string[]; description: string; route?: string | null; /** The confirmed address or number it went to; its delivery is then followed. */ routeId?: string | null; documentRef?: string | null; files?: DisclosureFile[]; referralOutId?: string | null;
  legalBasis: string; consentId?: string | null; basisDetail?: string | null; checkResult?: unknown; /** The notice of 42 CFR 2.32 and the scope of the consent went with it. */ part2Notice?: boolean;
  at?: Date | string | null; by?: string | null; /** Correcting an earlier entry. */ correctsId?: string; correction?: string; voided?: boolean;
}

/** The state an organization on file is in. Null when it is not known. */
export const stateOf = async (ctx: Ctx, organizationId: string | null | undefined): Promise<string | null> => (organizationId ? (await query<{ state: string | null }>(`select state from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, organizationId]))[0]?.state?.trim().toUpperCase() || null : null);
const placeOf = async (ctx: Ctx, e: Entry): Promise<{ state: string | null; address: string | null }> => {
  const [o] = e.recipientOrganizationId ? await query<{ street: string | null; unit: string | null; city: string | null; state: string | null; zip: string | null }>(`select street, unit, city, state, zip from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, e.recipientOrganizationId]) : [];
  const address = o?.street ? [o.street, o.unit, o.city, [o.state, o.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null;
  return { state: (e.recipientState ?? o?.state)?.toUpperCase() || null, address: e.recipientAddress?.trim() || address };
};

/** Writes one entry. Whether the information may leave is decided before this, by the caller's own check (canDisclose, a records request, the law named in it). */
export async function writeDisclosure(ctx: Ctx, e: Entry): Promise<RecordRow> {
  const place = await placeOf(ctx, e);
  return createRecord(ctx, D, sys({
    member_id: e.memberId, episode_id: e.episodeId ?? null, recipient_name: e.recipientName, recipient_organization_id: e.recipientOrganizationId ?? null, care_team_member_id: e.careTeamMemberId ?? null,
    recipient_state: place.state, recipient_address: place.address, out_of_state: place.state ? place.state !== 'CA' : e.outOfState ?? false,
    purpose: e.purpose, purpose_detail: e.purposeDetail ?? null, categories: e.categories, description: e.description, route: e.route ?? null, route_id: e.routeId ?? null, delivery: e.routeId ? 'waiting' : null, document_ref: e.documentRef ?? null, files: e.files?.length ? e.files : null, referral_out_id: e.referralOutId ?? null,
    legal_basis: e.legalBasis, consent_id: e.consentId ?? null, basis_detail: e.basisDetail ?? null, check_result: e.checkResult ?? null, part2_notice: e.part2Notice === true,
    disclosed_at: new Date(e.at ?? now()).toISOString(), disclosed_by: e.by ?? null, corrects_id: e.correctsId ?? null, correction: e.correction ?? null, voided: e.voided === true,
  }), { system: true });
}

// ---------- Whether it arrived ----------

defineAction({
  name: 'record_disclosure_delivery', title: 'Record whether a disclosure arrived', effect: 'change', permission: ['disclosure.create'],
  description: 'Records on an entry of the disclosure log whether the recipient received what was sent, on which day, and what went wrong when it failed. A failed one asks its sender to send it again.',
  input: z.object({ disclosure_id: z.uuid().describe('The entry of the disclosure log.'), outcome: z.enum(['received', 'failed']).describe('Received, or failed.'), on: z.iso.date().describe('The day it was received or failed.'), note: z.string().trim().max(1000).default('').describe('How it was confirmed, or why it failed.') }),
  run: async (ctx, i) => {
    const d = await getRecord(ctx, D, i.disclosure_id); if (d.voided) throw conflict('This entry was entered in error.'); if (d.disclosed_by !== ctx.user.id && !manages(ctx)) throw forbidden('Only the person who sent it, or the privacy officer, records its delivery.');
    if (i.on > agencyToday(ctx)) throw fieldError('on', 'Date cannot be in the future.'); if (i.on < dayIn(ctx.agency.timezone, new Date(String(d.disclosed_at)))) throw fieldError('on', 'Date cannot be before the disclosure.');
    if (i.note.length < 3) throw fieldError('note', i.outcome === 'failed' ? 'What went wrong is required.' : 'How it was confirmed is required.');
    await sysUpdate(ctx, D, d.id, { delivery: i.outcome, delivery_on: i.on, delivery_by: ctx.user.id, delivery_note: i.note });
    const key = `disclosure:${d.id}:resend`;
    if (i.outcome === 'failed') await createTask(ctx, { subject: 'Send the disclosure again', short: 'Send the disclosure again', lines: [['Disclosure', String(d.number)]], assignee_id: (d.disclosed_by as string | null) ?? ctx.user.id, due_date: agencyToday(ctx), member_id: String(d.member_id), episode_id: (d.episode_id as string | null) ?? null, source: 'Disclosure log', source_key: key }); else await closeTask(ctx, key);
    return { id: d.id, delivery: i.outcome };
  },
});

// ---------- Refused tries ----------

export interface Refusal { memberId: string; recipientName?: string | null; categories: string[]; purpose?: string | null; reason: string; /** Where the person was, in words: "Fax", "Health summary". */ place: string }
/** Keeps a try that the sharing rules stopped. The same try within the hour is one line, counted. */
export async function keepRefusal(ctx: Ctx, r: Refusal): Promise<void> { if (!rehearsing()) await afterwards(() => writeRefusal(ctx, r)); }
async function writeRefusal(ctx: Ctx, r: Refusal): Promise<void> {
  const who = ctx.user.id.startsWith('system') ? null : ctx.user.id; const recipient = r.recipientName?.trim() || null; const at = now();
  const [same] = await query<{ id: string; tries: number | null }>(`select id, tries::int as tries from o_disclosure_refusal where agency_id = $1 and member_id = $2 and tried_by is not distinct from $3 and recipient_name is not distinct from $4 and place = $5 and reason = $6 and tried_at > $7 and coalesce(categories::text[], '{}') = $8::text[] and deleted_at is null limit 1`, [ctx.agency.id, r.memberId, who, recipient, r.place, r.reason, new Date(at.getTime() - 3_600_000), r.categories ?? []]);
  if (same) { await sysUpdate(ctx, 'disclosure_refusal', same.id, { tries: (same.tries ?? 1) + 1, tried_at: at.toISOString() }); return; }
  await createRecord(ctx, 'disclosure_refusal', sys({ member_id: r.memberId, recipient_name: recipient, categories: r.categories, purpose: r.purpose ?? null, reason: r.reason, place: r.place, tried_by: who, tried_at: at.toISOString(), tries: 1 }), { system: true });
}

// ---------- The notice for substance use treatment records ----------

const words = (day: unknown) => (day ? new Date(`${String(day).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null);
/** 42 CFR 2.32: a disclosure made with the person's consent goes out with the statement and with a copy of the consent or a clear explanation of its scope. This is both, as text. */
export async function part2Statement(ctx: Ctx, memberId: string, consentId: string): Promise<string> {
  const c = await getRecord(ctx, 'consent', consentId, { system: true }); if (c.member_id !== memberId) throw badRequest('This consent belongs to another member.');
  const m = await getRecord(ctx, 'member', memberId, { system: true }); const list = await picklistOptions(ctx.agency.id, 'disclosure_category'); const kinds = ((c.categories as string[] | null) ?? []).map((k) => list.find((o) => o.value === k)?.label ?? k);
  const named = c.recipient_name || (c._labels as Record<string, string> | undefined)?.recipient_organization_id;
  return [await part2Notice(ctx.agency.id), '', 'Scope of the consent', `Person: ${[m.first_name, m.middle_name, m.last_name].filter(Boolean).join(' ')}`, named ? `May be shared with: ${named}` : 'May be shared with: the health care partners named on the consent form', kinds.length ? `Information: ${kinds.join(', ')}` : 'Information: Substance use treatment records (Part 2)',
    c.purpose ? `Purpose: ${c.purpose}` : 'Purpose: Care coordination', `Signed: ${words(c.signed_on) ?? 'Date not recorded'}`, c.expires_on ? `Ends: ${words(c.expires_on)}` : 'Ends: when the person takes it back'].join('\n');
}
export async function part2Page(ctx: Ctx, memberId: string, consentId: string): Promise<Buffer> {
  return Buffer.from(await textToPdf({ title: 'Notice to the recipient', agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'records' }), body: `# Notice to the recipient\n\n${await part2Statement(ctx, memberId, consentId)}` }));
}
/** Refuses to log a send of these records while nobody has said that the notice went along. */
export function needPart2Notice(categories: string[], consentId: string | null | undefined, attached: boolean | undefined): void {
  if (categories.includes('sud_part2') && consentId && !attached) throw fieldError('part2_notice', 'Substance use treatment records leave only with the federal notice and the scope of the consent (42 CFR 2.32). Add the notice page, then confirm it.');
}

// ---------- Corrections ----------

/** The entries that count: a corrected one gives way to its correction, and one made in error is left out. */
export const CURRENT = `not exists (select 1 from o_disclosure x where x.agency_id = d.agency_id and x.corrects_id = d.id and x.deleted_at is null) and d.voided is not true`;
export interface Correction { reason: string; entered_in_error?: boolean; recipient_name?: string; recipient_state?: string | null; purpose?: string; purpose_detail?: string | null; categories?: string[]; description?: string; route?: string | null; disclosed_at?: string }
export async function correctDisclosure(ctx: Ctx, id: string, c: Correction): Promise<RecordRow> {
  if (!manages(ctx)) throw forbidden('Only a person who manages compliance can correct the disclosure log.');
  const d = await getRecord(ctx, D, id); const reason = c.reason.trim(); if (!reason) throw fieldError('reason', 'Reason is required.');
  if ((await query(`select 1 from o_disclosure where agency_id = $1 and corrects_id = $2 and deleted_at is null`, [ctx.agency.id, id])).length) throw conflict('This entry was already corrected. Correct the newer entry.');
  if (d.voided) throw conflict('This entry was marked as entered in error.');
  const at = c.disclosed_at ?? String(d.disclosed_at instanceof Date ? d.disclosed_at.toISOString() : d.disclosed_at); if (new Date(at) > now()) throw fieldError('disclosed_at', 'Date and time cannot be in the future.');
  const pick = <T,>(next: T | undefined, old: unknown) => (next === undefined ? old : next) as T; const recipient = pick(c.recipient_name, d.recipient_name); const same = recipient === d.recipient_name;
  const next: Entry = {
    memberId: String(d.member_id), episodeId: d.episode_id as string | null, recipientName: recipient, recipientOrganizationId: same ? (d.recipient_organization_id as string | null) : null, careTeamMemberId: same ? (d.care_team_member_id as string | null) : null,
    recipientState: pick(c.recipient_state, d.recipient_state), recipientAddress: same ? (d.recipient_address as string | null) : null, outOfState: d.out_of_state === true, purpose: pick(c.purpose, d.purpose), purposeDetail: pick(c.purpose_detail, d.purpose_detail), categories: pick(c.categories, d.categories), description: pick(c.description, d.description),
    route: pick(c.route, d.route), documentRef: d.document_ref as string | null, files: (d.files as DisclosureFile[] | null) ?? [], referralOutId: d.referral_out_id as string | null, legalBasis: String(d.legal_basis), consentId: d.consent_id as string | null, basisDetail: d.basis_detail as string | null, checkResult: d.check_result, part2Notice: d.part2_notice === true,
    at, by: d.disclosed_by as string | null, correctsId: id, correction: `${reason} (${ctx.user.name})`, voided: c.entered_in_error === true,
  };
  if (!next.categories?.length) throw fieldError('categories', 'Information categories is required.');
  return writeDisclosure(ctx, next);
}

// ---------- A law enforcement or oversight agency asks that the member not be told yet (45 CFR 164.528(a)(2)) ----------

export interface Suspension { until: string; asked_by: string; form: 'written' | 'oral'; stated_on: string; reason?: string | null }
export async function suspendAccounting(ctx: Ctx, id: string, s: Suspension): Promise<RecordRow> {
  if (!manages(ctx)) throw forbidden('Only a person who manages compliance can do this.');
  const d = await getRecord(ctx, D, id); if (d.legal_basis !== 'required_by_law') throw badRequest('Only disclosures to oversight or law enforcement agencies can be temporarily excluded (45 CFR 164.528(a)(2)).');
  if (s.stated_on > agencyToday(ctx)) throw fieldError('stated_on', 'Request date cannot be in the future.'); if (s.until <= agencyToday(ctx)) throw fieldError('until', 'Choose a day after today.');
  if (s.form === 'oral' && s.until > addDays(s.stated_on, 30)) throw fieldError('until', `An oral request is valid for up to 30 days, until ${words(addDays(s.stated_on, 30))}. Get it in writing to extend it.`);
  // Accounting lists it again by itself the day after; somebody looks whether the member got an accounting without it.
  await createTask(ctx, { subject: 'Check whether the member needs a new accounting: a disclosure is listed again', short: 'Check the accounting', lines: [['Disclosure', String(d.number)]], assignee_id: (await officerFor(ctx.agency.id)) ?? ctx.user.id, due_date: addDays(s.until, 1), source: 'Compliance', source_key: `disclosure:${id}:suspended` });
  return sysUpdate(ctx, D, id, { suspended_until: s.until, suspended_for: s.asked_by.trim(), suspended_form: s.form, suspended_stated_on: s.stated_on }, `Left out of the member’s accounting until ${words(s.until)}: ${s.asked_by.trim()}`);
}

// ---------- The accounting a member asks for ----------

const TPO = ['treatment', 'payment', 'operations', 'care_coordination'];
export interface Accounted { id: string; number: string; disclosed_at: Date; recipient_name: string; recipient_address: string | null; recipient_state: string | null; purpose: string; purpose_detail: string | null; categories: string[]; description: string; legal_basis: string; basis_detail: string | null; correction: string | null; /** Shared under a permission the member gave alone while under 18. */ given_alone: boolean }
/**
 * What the accounting lists, 45 CFR 164.528(a) and (b): up to six years back. The law does not ask for disclosures for treatment, payment and operations, to the member,
 * or made with a signed authorization; an agency may leave those out. One that nothing allowed is always listed. A disclosure under a pending law enforcement request is never listed, and staff are told how many there are.
 */
export async function accountingRows(ctx: Ctx, memberId: string, o: { from?: string | null; to?: string | null; leaveOut: boolean }): Promise<{ rows: Accounted[]; from: string; to: string; suspended: number }> {
  const today = agencyToday(ctx); const oldest = `${Number(today.slice(0, 4)) - 6}${today.slice(4) === '-02-29' ? '-02-28' : today.slice(4)}`; const from = o.from && o.from > oldest ? o.from : oldest; const to = o.to && o.to < today ? o.to : today;
  // Whether a member of 12 to 17 permitted it alone is asked of every consent, or a parent would read what a restricted one is for.
  const all = await openTags('case privacy', () => query<Accounted & { suspended_until: string | null }>(`select d.id, d.number, d.disclosed_at, d.recipient_name, d.recipient_address, d.recipient_state, d.purpose, d.purpose_detail, d.categories, d.description, d.legal_basis, d.basis_detail, d.correction, d.suspended_until::text as suspended_until,
        exists (select 1 from o_consent c where c.agency_id = d.agency_id and c.id = d.consent_id and ${givenAloneSql('c')}) as given_alone
      from o_disclosure d where d.agency_id = $1 and d.member_id = $2 and d.deleted_at is null and ${CURRENT} order by d.disclosed_at desc`, [ctx.agency.id, memberId]));
  const inside = all.filter((d) => { const day = dayIn(ctx.agency.timezone, d.disclosed_at); return day >= from && day <= to; });
  const held = inside.filter((d) => d.suspended_until && d.suspended_until >= today);
  const rows = inside.filter((d) => !held.includes(d)).filter((d) => !o.leaveOut || d.legal_basis === 'none' || !(TPO.includes(d.purpose) || ['member_request', 'release_of_information', 'ascmi_permission', 'treatment_payment_operations', 'ab133'].includes(d.legal_basis)));
  return { rows, from, to, suspended: held.length };
}

export interface EntryDecision { disclosure_id: string; number: string; list: boolean; reason: string | null; by: string; by_name: string; at: string }
/**
 * Entries that the privacy officer decides on before an accounting goes out, each with what there is to weigh.
 * - A disclosure required by law can be a report of suspected abuse. Those reports are confidential and may go only to the people the law names (Welfare and Institutions Code 15633, Penal Code 11167.5),
 *   and the person is not told when that would put them at risk, or when it would tell a personal representative who may be the one responsible (45 CFR 164.512(c)(2)).
 * - Care that a minor can agree to alone: a parent or guardian then has no right to know of it, and may not know (`minor`).
 * - Something sent without a legal basis can be a breach, which has its own decision and its own letter.
 */
export async function entriesToDecide(ctx: Ctx, rows: Accounted[], representative: boolean, minor = false): Promise<Array<Accounted & { why: string }>> {
  const out: Array<Accounted & { why: string }> = [];
  for (const d of rows) {
    if (representative && minor && d.categories?.some((k) => MINOR_ALONE.includes(k as never))) { out.push({ ...d, why: `${MINOR_REASON}. List it only if the representative already agreed to this care.` }); continue; }
    if (d.legal_basis === 'required_by_law') out.push({ ...d, why: `A report of suspected abuse is confidential (Welfare and Institutions Code 15633, Penal Code 11167.5). Leave it out if telling the ${representative ? 'representative, who may be the person responsible,' : 'member'} could put the member at risk (45 CFR 164.512(c)(2)).` });
    if (d.legal_basis === 'none') {
      const [i] = await query<{ number: string; decision: string | null }>(`select number, decision from o_privacy_incident where agency_id = $1 and deleted_at is null and (disclosure_ids ? $2 or what_happened like '%' || $3 || '%') order by created_at desc limit 1`, [ctx.agency.id, d.id, d.number]);
      out.push({ ...d, why: `Sent without a consent or other legal basis. ${i ? `${i.number}: ${i.decision ? 'breach decision made' : 'breach decision not made yet'}.` : 'No privacy incident is linked to this entry.'}` });
    }
  }
  return out;
}

// ---------- Actions ----------

const entryId = z.uuid('Entry is required.').describe('The entry of the disclosure log.');
defineAction({
  name: 'correct_disclosure', title: 'Correct an entry of the disclosure log', effect: 'final', duty: true, permission: ['compliance.manage'],
  description: 'Writes a corrected entry that replaces an earlier one, or marks it as entered in error. The earlier entry stays in the log.',
  input: z.object({
    id: entryId, reason: z.string().trim().min(1, 'Reason is required.').max(2000).describe('What was wrong.'), entered_in_error: z.boolean().optional().describe('The disclosure never took place.'),
    recipient_name: z.string().trim().min(2, 'Recipient is required.').max(250).optional().describe('Who received it.'), recipient_state: z.string().length(2).nullish().describe('The recipient’s state, two letters.'), purpose: z.enum(['care_coordination', 'treatment', 'payment', 'operations', 'member_request', 'legal', 'mistake', 'other']).optional().describe('Why.'), purpose_detail: z.string().max(500).nullish().describe('Purpose details.'),
    categories: z.array(z.enum(disclosureCategories)).min(1, 'Information categories is required.').optional().describe('Kinds of information.'), description: z.string().trim().min(3, 'Description is required.').max(10000).optional().describe('What was shared.'), route: z.string().max(60).nullish().describe('How it was sent, a value of the list share_route.'), disclosed_at: z.iso.datetime({ offset: true }).optional().describe('When it was shared.'),
  }),
  run: async (ctx, { id, ...c }) => { const made = await correctDisclosure(ctx, id, c); return { id: made.id, number: made.number }; },
});
defineAction({
  name: 'suspend_disclosure_accounting', title: 'Exclude a disclosure from the member’s accounting for a time', effect: 'final', duty: true, permission: ['compliance.manage'],
  description: 'For a disclosure to an oversight or law enforcement agency that states that telling the member would impede its work. A spoken request holds for 30 days at most.',
  input: z.object({ id: entryId, asked_by: z.string().trim().min(2, 'Agency and official is required.').max(250).describe('The agency and the official who asked.'), form: z.enum(['written', 'oral'], 'Request is required.').describe('In writing or spoken.'), stated_on: z.iso.date('Request date is required.').describe('The day of the request.'), until: z.iso.date('End date is required.').describe('The last day to leave it out.') }),
  run: async (ctx, { id, ...i }) => { const saved = await suspendAccounting(ctx, id, i); return { id: saved.id, until: i.until }; },
});
