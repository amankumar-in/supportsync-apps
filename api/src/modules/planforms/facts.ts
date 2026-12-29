// What a plan form may be prefilled with. A control is prefilled only from a record a person has verified; a fact that
// is missing, unverified or in conflict stays blank and is listed with where to fix it. Nothing is inferred.
import { finishedSql, currentSql } from '../eligibility/latest.js';
import { isEcmSql, isEcmType } from '../casework/program-rules.js';
import { powerProblem } from '../documents/who-signs.js';
import { contactProblem } from '../portal/access.js';
import { CONFIDENTIAL_ADDRESS_WHY, memberReach, SAFETY_HOLD_WHY } from '../members/contact-use.js';
import { agencyDay, agencyToday } from '../../lib/agency-date.js';
import { count, usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { agencyPicklists, getRecord, validNpi } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { planService } from '../programs/services-list.js';
import { openCoverage, resolveCoverage } from '../billing/lines.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import { programName } from './library/fields.js';
import { freshLibrary } from './library/store.js';
import { formSetFor, formSetsFor, type FormDef, type FormSet } from './maps.js';

export interface Fix { label: string; path: string }
/** value: what the record holds. ok: it may be printed. why: the reason it may not. conflict: two records disagree. */
export interface Fact { value: string | boolean | null; ok: boolean; why?: string; fix?: Fix; conflict?: boolean; /** Where a value that may be printed was verified: by the payer, by the product's own check, or by a named person. */ basis?: Basis }
export interface Basis { type: 'payer' | 'checked' | 'person'; source: string; by: string | null; on: string | null }
/** Another record says something else about the member. It never changes a box: a person decides whether the member's record is wrong. */
export interface Suggestion { path: string; label: string; now: string; value: string; from: string; /** Whether it can be taken over into the member's record here. */ take: boolean; fix?: Fix }

export interface Subject {
  member: RecordRow | null; referral: RecordRow | null; episode: RecordRow | null; payer: RecordRow | null; authorization: RecordRow | null;
  set: FormSet | null; sets: FormSet[]; /** The type of the case's program, as forms name it: every kind of ECM is ecm. */ program: string | null; today: string; referralDate: string; age: number | null; /** County of the member, else of the coverage. */ county: string | null; /** The one service the case or referral is for. */ service: string | null;
  identity: { ok: boolean; why: string; fix?: Fix; basis?: Basis };
  suggestions: Suggestion[];
  facts: Record<string, Fact>;
  /** Why no parent, guardian or caregiver can be named, and who it would be. */ helper?: { name: string | null; why: string } | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
const day = (v: unknown): string | null => { const s = str(v); return s ? s.slice(0, 10) : null; };
const first = async <T = Row>(sql: string, params: unknown[]) => (await query<T>(sql, params))[0] ?? null;

export function ageOn(dob: string, on: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [y, m, d] = on.split('-').map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** How a verified value is written on the form. Returns the text, or the reason it cannot be written. */
export function transform(kind: string, value: unknown, checkCin = true): { text: string; problem?: string } {
  if (value === null || value === undefined || value === '') return { text: '', problem: 'missing' };
  const s = String(value).replace(/\s+/g, ' ').trim();
  switch (kind) {
    case 'text': case 'as entered': return { text: s };
    case 'mmddyyyy': { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? { text: `${m[2]}/${m[3]}/${m[1]}` } : { text: '', problem: 'is not a date' }; }
    case 'cin9': return !checkCin ? { text: s.toUpperCase() } : /^[0-9A-Za-z]{9}$/.test(s) ? { text: s.toUpperCase() } : { text: '', problem: 'must be 9 letters and digits' };
    case 'phone': { const d = s.replace(/\D/g, '').replace(/^1(\d{10})$/, '$1'); return d.length === 10 ? { text: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` } : { text: '', problem: 'must have 10 digits' }; }
    case 'zip5': return /^\d{5}(-\d{4})?$/.test(s) ? { text: s.slice(0, 5) } : { text: '', problem: 'must be a 5-digit ZIP code' };
    case 'email': return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? { text: s } : { text: '', problem: 'is not an email address' };
    case 'npi10': return validNpi(s) ? { text: s } : { text: '', problem: 'is not a valid 10-digit NPI' };
    case 'wauth': return /^W\d{7}$/.test(s) ? { text: s } : { text: '', problem: 'must be the plan’s service authorization number: W and 7 digits' };
    case 'int': return Number.isFinite(Number(value)) ? { text: String(Math.trunc(Number(value))) } : { text: '', problem: 'is not a number' };
    default: return { text: s };
  }
}

export async function loadSubject(ctx: Ctx, ref: { memberId?: string | null; referralId?: string | null; episodeId?: string | null }): Promise<Subject> {
  const A = ctx.agency.id;
  // Opening each record through the engine applies the person's own access to it.
  let referral = ref.referralId ? await getRecord(ctx, 'referral', ref.referralId) : null;
  let episode = ref.episodeId ? await getRecord(ctx, 'episode', ref.episodeId) : null;
  const memberId = ref.memberId ?? str(episode?.member_id) ?? str(referral?.member_id);
  const member = memberId ? await getRecord(ctx, 'member', memberId) : null;
  if (!episode && referral?.episode_id) episode = await first<RecordRow>(`select * from o_episode where id = $1 and agency_id = $2 and deleted_at is null`, [referral.episode_id, A]);
  if (!episode && member && !referral) {
    episode = await first<RecordRow>(
      `select e.* from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and ${isEcmSql('p')} order by (e.stage = 'closed'), e.created_at desc limit 1`, [A, member.id]);
  }
  // A member opened on their own: their latest referral into ECM says which plan and which referrer.
  if (!referral && !episode && member) {
    referral = await first<RecordRow>(
      `select r.* from o_referral r join o_program p on p.id = r.program_id where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and coalesce(r.direction, 'in') <> 'out' and ${isEcmSql('p')}
        order by r.received_at desc limit 1`, [A, member.id]);
  }
  if (!referral && episode?.referral_id) referral = await first<RecordRow>(`select * from o_referral where id = $1 and agency_id = $2 and deleted_at is null`, [episode.referral_id, A]);

  const today = agencyToday(ctx);
  let payerId = str(episode?.payer_id) ?? str(referral?.payer_id);
  if (!payerId && member) payerId = str((await resolveCoverage(ctx, String(member.id), today))?.payer_id);
  const payer = payerId ? await first<RecordRow>(`select * from o_payer where id = $1 and agency_id = $2`, [payerId, A]) : null;
  await freshLibrary(); const planId = payer ? await planOfPayer(ctx.agency, String(payer.id)) : null;
  const set = formSetFor(payer as Row | null, planId);
  const programId = str(episode?.program_id) ?? str(referral?.program_id); const program = programId ? (await first<{ type: string | null }>(`select type from o_program where id = $1 and agency_id = $2`, [programId, A]))?.type ?? null : null; // Care management after a release from custody is ECM too, on the same forms (casework/program-rules.ts).
  const formProgram = isEcmType(program) ? 'ecm' : program;

  const authorization = member && payer ? await first<RecordRow>(
    `select * from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(type, 'initial') <> 'outreach' and status in ('approved', 'partial')
       and ($4::uuid is null or episode_id = $4 or (episode_id is null and not exists (select 1 from o_episode x where x.agency_id = $1 and x.member_id = $2 and x.id <> $4 and x.deleted_at is null and x.program_id is distinct from $5)))
     order by coalesce(decision_on, start_date, agency_day(agency_id, created_at)) desc limit 1`, [A, member.id, payer.id, episode?.id ?? null, programId]) : null;

  // Identity is verified by an active eligibility answer from this payer, or by a person confirming it on the referral.
  const recheck = Number(payer?.eligibility_recheck_days) > 0 ? Number(payer!.eligibility_recheck_days) : 30;
  const check = member && payer ? await first<{ active: boolean | null; run_at: Date }>(
    `select active, run_at from o_eligibility_check c where agency_id = $1 and member_id = $2 and payer_id = $3 and ${finishedSql('c')} order by ${currentSql('c')} limit 1`, [A, member.id, payer.id]) : null;
  const eligFix: Fix | undefined = member ? { label: 'Check eligibility', path: `/o/member/${member.id}?tab=coverage&add=check` } : referral ? { label: 'Open the referral', path: `/referrals/${referral.id}` } : undefined;
  let identity: Subject['identity'];
  if (check?.active === true && now().getTime() - new Date(check.run_at).getTime() <= recheck * 86_400_000) identity = { ok: true, why: `Verified by the eligibility check of ${usDays(agencyDay(ctx, check.run_at) ?? '')}.`, basis: { type: 'payer', source: 'Eligibility check', by: null, on: agencyDay(ctx, check.run_at) } };
  else if (referral?.identity_confirmed_at) identity = { ok: true, why: `Confirmed on the referral on ${usDays(agencyDay(ctx, referral.identity_confirmed_at) ?? '')}${referral.identity_confirmed_how ? ` (${String(referral.identity_confirmed_how)})` : ''}.`, basis: { type: 'checked', source: 'Referral', by: str(referral.identity_confirmed_how), on: agencyDay(ctx, referral.identity_confirmed_at) } };
  else if (check?.active === true) identity = { ok: false, why: `Coverage was last checked on ${usDays(agencyDay(ctx, check.run_at) ?? '')}, more than ${count(recheck, 'day')} ago.`, fix: eligFix };
  else if (check) identity = { ok: false, why: `The latest eligibility check (${usDays(agencyDay(ctx, check.run_at) ?? '')}) did not show active coverage with ${String(payer?.name ?? 'this payer')}.`, fix: eligFix };
  else identity = { ok: false, why: 'The member’s identity has not been verified: no eligibility answer is on file and no one has confirmed the match on the referral.', fix: eligFix };

  const referralDate = day(referral?.referral_date) ?? agencyDay(ctx, referral?.received_at) ?? today;
  const dob = day(member?.date_of_birth) ?? day(referral?.person_dob);
  const subject: Subject = { member, referral, episode, payer, authorization, set, sets: formSetsFor(payer as Row | null, planId), program: formProgram, today, referralDate, age: dob ? ageOn(dob, referralDate) : null, identity, suggestions: [], facts: {},
    county: str(member?.county) ?? (member ? str((await resolveCoverage(ctx, String(member.id), today))?.county) : null), service: str(episode?.service_key) ?? str(referral?.service_key) };
  subject.facts = await facts(ctx, subject);
  return subject;
}

async function facts(ctx: Ctx, s: Subject): Promise<Record<string, Fact>> {
  const A = ctx.agency.id;
  const { member, referral, episode, payer, authorization } = s;
  const out: Record<string, Fact> = {};
  const memberFix: Fix | undefined = member ? { label: 'Open the member', path: `/o/member/${member.id}?edit=1` } : referral ? { label: 'Open the referral', path: `/referrals/${referral.id}?edit=1` } : undefined;
  const referralFix: Fix | undefined = referral ? { label: 'Open the referral', path: `/referrals/${referral.id}?edit=1` } : undefined;
  const labels = new Map<string, Map<string, string>>((await agencyPicklists(A)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
  const label = (list: string, value: unknown) => (value ? labels.get(list)?.get(String(value)) ?? String(value) : null);

  // A member fact: from the member record, or from the referral while no member is linked. Needs verified identity.
  const m = (path: string, value: unknown, extra?: { blocked?: string; conflictWith?: unknown }) => {
    const v = str(value);
    if (extra?.blocked) { out[path] = { value: null, ok: false, why: extra.blocked }; return; }
    if (v && extra?.conflictWith && str(extra.conflictWith) && str(extra.conflictWith) !== v) {
      out[path] = { value: v, ok: false, conflict: true, why: `The member record says ${v} and the referral says ${str(extra.conflictWith)}. Decide which is right and correct the other.`, fix: memberFix };
      return;
    }
    out[path] = !v ? { value: null, ok: false, why: 'Not recorded.', fix: memberFix } : s.identity.ok ? { value: v, ok: true, basis: s.identity.basis } : { value: v, ok: false, why: s.identity.why, fix: s.identity.fix };
  };
  const person: Row = (member as Row | null) ?? {};
  const dob = day(member?.date_of_birth) ?? day(referral?.person_dob);
  m('member.first', member?.first_name ?? referral?.person_first_name);
  m('member.last', member?.last_name ?? referral?.person_last_name);
  m('member.middle', member?.middle_name);
  const full = [str(member?.first_name ?? referral?.person_first_name), str(member?.last_name ?? referral?.person_last_name)];
  m('member.full_name', full[0] && full[1] ? `${full[0]} ${full[1]}` : null);
  m('member.cin', member?.cin ?? referral?.person_cin, { conflictWith: member?.cin ? referral?.person_cin?.toString().toUpperCase() === String(member.cin).toUpperCase() ? null : referral?.person_cin : null });
  // The member's number at this plan stands on the member or on the coverage with this plan: Key facts shows the one of the coverage, so the form takes it too.
  const covered = !str(person.plan_member_id) && member && payer ? await openCoverage(ctx, String(member.id), String(payer.id), s.today) : null;
  m('member.plan_member_id', str(person.plan_member_id) ?? covered?.member_number_text);
  m('member.dob', dob, { conflictWith: member?.date_of_birth ? day(referral?.person_dob) : null });
  m('member.age_at_referral', s.age === null ? null : String(s.age));
  const reach = memberReach(person, 'plan_file'); const unsafe = person.safety_hold ? SAFETY_HOLD_WHY : undefined;
  m('member.phone', member?.phone ?? referral?.person_phone, { blocked: reach.phoneWhy });
  m('member.language', label('language', member?.spoken_language ?? referral?.person_language));
  const pcpOrg = person.pcp_organization_id ? await first<{ name: string; phone: string | null }>(`select name, phone from o_organization where id = $1 and agency_id = $2`, [person.pcp_organization_id, A]) : null;
  m('member.pcp_name', person.pcp_name ?? pcpOrg?.name);
  m('member.pcp_clinic', pcpOrg?.name);
  m('member.pcp_phone', pcpOrg?.phone);
  const hidden = unsafe ?? (person.confidential_address ? CONFIDENTIAL_ADDRESS_WHY : undefined);
  const noFixed = person.no_fixed_address === true;
  m('member.address.line', noFixed ? null : [str(person.street), str(person.unit)].filter(Boolean).join(' ') || (member ? null : referral?.person_address), { blocked: hidden });
  // Forms with a box of its own for the unit and the state. A referral keeps the address as one line.
  m('member.address.street', noFixed ? null : person.street ?? (member ? null : referral?.person_address), { blocked: hidden });
  m('member.address.unit', noFixed ? null : person.unit, { blocked: hidden });
  m('member.address.state', noFixed ? null : person.state, { blocked: hidden });
  m('member.address.city', noFixed ? null : person.city, { blocked: hidden });
  m('member.address.full', noFixed ? null : [[str(person.street), str(person.unit)].filter(Boolean).join(' '), str(person.city), [str(person.state), str(person.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null, { blocked: hidden });
  m('member.address.zip', noFixed ? null : person.zip, { blocked: hidden });
  out['member.address.no_fixed_address'] = member ? { value: noFixed, ok: s.identity.ok, why: s.identity.ok ? undefined : s.identity.why } : { value: null, ok: false, why: 'Not recorded.' };
  m('member.address.frequent_location', noFixed ? person.location_notes : null, { blocked: hidden });
  m('member.email', person.email, { blocked: unsafe ?? (person.email && person.ok_email !== true ? 'The member has not agreed to contact by email, so the email address is not printed.' : undefined) });
  const prefers = str(person.preferred_contact);
  out['member.best_contact_method'] = { value: prefers === 'email' ? 'email' : prefers && ['phone_call', 'text_message'].includes(prefers) ? 'phone' : null, ok: Boolean(prefers) && s.identity.ok, why: prefers ? s.identity.why : 'Not recorded.' };
  m('member.best_contact_time', person.best_time);

  // Who may be named beside the member (MEMB-065). A representative needs authority to act that a person has checked and that is in force; whether they use the member website
  // does not matter. Where a form asks for a caregiver, the primary family contact with permission to discuss the care may stand there as well.
  const helpers = member ? await query<Row>(
    `select c.*, row_to_json(l) as linked from o_member_contact c left join o_member l on l.id = c.linked_member_id and l.agency_id = c.agency_id and l.deleted_at is null
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and (c.is_guardian = true or c.may_sign = true or (c.is_primary_contact = true and c.may_discuss = true))
      order by (c.authority_verified_on is null), c.is_guardian desc nulls last, c.is_primary_contact desc nulls last, c.created_at`, [A, member.id]) : [];
  const helperFix: Fix | undefined = member ? { label: 'Open family and helpers', path: `/o/member/${member.id}?tab=relationships` } : undefined;
  const nobody = member?.is_minor_consent === true ? 'The member agreed to this care alone, so no parent or guardian is named.' : member?.safety_hold === true ? SAFETY_HOLD_WHY : null;
  const personName = (c: Row) => `${String(c.first_name ?? '')} ${String(c.last_name ?? '')}`.trim();
  const over = (c: Row): string | null => {
    const ended = contactProblem({ id: String(c.id), member_id: String(c.member_id), is_guardian: c.is_guardian === true, may_discuss: c.may_discuss === true, may_schedule: c.may_schedule === true, may_receive_messages: c.may_receive_messages === true, may_sign: c.may_sign === true, valid_from: day(c.valid_from), valid_until: day(c.valid_until), revoked_on: day(c.revoked_on), deleted: false }, s.today);
    return !ended ? null : ended === 'grant_not_started' ? `${personName(c) || 'This person'}’s authority has not started yet.` : `${personName(c) || 'This person'}’s authority has ended.`;
  };
  const noLegal = (c: Row): string | null => {
    const who = personName(c) || 'This person';
    if (c.is_guardian !== true && c.may_sign !== true) return `${who} has no authority to act for the member on record.`;
    if (!c.authority_verified_on) return `${who}’s authority to act for the member has not been checked.`;
    if (s.age !== null && s.age >= 18 && ['parent', 'foster_parent', 'other_relative', 'friend'].includes(String(c.relationship ?? '')) && c.is_guardian !== true) return 'The member is an adult: a parent or caregiver needs documented legal authority.';
    // A power of attorney for money only names nobody for care.
    const paper = s.age !== null && s.age >= 18 ? powerProblem(c.authority_basis as string | null, c.authority_covers as string | null) : null;
    if (paper) return paper;
    return over(c);
  };
  const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
  /** Their phone and email, unless they are protected: as a member of their own, or because it is the member's own protected number or address. */
  const reachOf = (c: Row) => {
    const own = c.linked as Row | null; const ownWhy = own ? memberReach(own, 'print').phoneWhy : undefined;
    const phone = str(c.phone); const phoneWhy = !phone ? undefined : ownWhy ?? (member && digits(phone) && [member.phone, member.phone_alt].some((p) => digits(p) === digits(phone)) ? memberReach(member, 'print').phoneWhy : undefined);
    const email = str(c.email); const emailWhy = !email ? undefined : own?.safety_hold === true ? SAFETY_HOLD_WHY : member && str(member.email)?.toLowerCase() === email.toLowerCase() && member.ok_email !== true ? 'This is the member’s own email address, and the member has not agreed to contact by email.' : undefined;
    return { phone: phoneWhy ? null : phone, phoneWhy, email: emailWhy ? null : email, emailWhy };
  };
  const place = (path: 'representative' | 'caregiver', who: Row | undefined, why: string | null) => {
    const put = (key: string, value: string | null, blocked?: string) => { const reason = why ?? blocked; out[`${path}.${key}`] = !reason && value ? { value, ok: true } : { value: null, ok: false, ...(reason ? { why: reason, fix: helperFix } : {}) }; };
    const reach = who ? reachOf(who) : null;
    put('name', who ? personName(who) || null : null); put('relationship', label('relationship', who?.relationship)); put('phone', reach?.phone ?? null, reach?.phoneWhy); put('email', reach?.email ?? null, reach?.emailWhy);
  };
  const legal = nobody ? undefined : helpers.find((c) => !noLegal(c)); const caregiver = nobody ? undefined : legal ?? helpers.find((c) => c.is_primary_contact === true && c.may_discuss === true && !over(c));
  const claimed = helpers.find((c) => c.is_guardian === true || c.may_sign === true); const missing = nobody ?? (claimed ? noLegal(claimed) : s.age !== null && s.age < 18 ? 'No parent or guardian with checked authority is on the member’s record.' : null);
  place('representative', legal, legal ? null : missing); place('caregiver', caregiver, caregiver ? null : missing);
  s.helper = legal || !missing ? null : { name: claimed && !nobody ? personName(claimed) : null, why: missing };

  // The referral, as the referrer wrote it.
  const r = (path: string, value: unknown, required = false) => {
    const v = typeof value === 'boolean' ? value : str(value);
    out[path] = v === null ? { value: null, ok: false, ...(required ? { why: 'Not recorded on the referral.', fix: referralFix } : {}) } : { value: v, ok: true };
  };
  if (referral) {
    const org = referral.source_organization_id ? await first<{ name: string; npi: string | null; phone: string | null }>(`select name, npi, phone from o_organization where id = $1 and agency_id = $2`, [referral.source_organization_id, A]) : null;
    const contact = referral.source_contact_id ? await first<{ first_name: string | null; last_name: string | null; job_title: string | null; phone: string | null; email: string | null }>(
      `select first_name, last_name, job_title, phone, email from o_contact where id = $1 and agency_id = $2`, [referral.source_contact_id, A]) : null;
    r('referral.date', day(referral.referral_date) ?? agencyDay(ctx, referral.received_at), true);
    // The record keeps who the referrer is to the member; the state's form has three boxes, and a relative or the member goes under its Other.
    const kind = str(referral.referrer_kind) ?? ({ 'medical provider': 'medical', 'social services provider': 'social', 'member/family': 'family', other: 'other' } as Record<string, string>)[String(referral.referrer_relationship ?? '').trim().toLowerCase()] ?? null;
    r('referrer.relationship', kind === 'family' ? 'other' : kind);
    r('referral.type', referral.urgency, true); r('referral.member_agrees', ['yes', 'no'].includes(String(referral.member_agrees)) ? referral.member_agrees : null, true); r('referral.member_agreed_on', day(referral.member_agreed_on));
    r('referral.comments', [str(referral.reason), str(referral.needs)].filter(Boolean).join(' ') || null);
    r('referrer.org', org?.name, true);
    r('referrer.npi', org?.npi);
    r('referrer.name', referral.referrer_name ?? (contact ? `${contact.first_name ?? ''} ${contact.last_name ?? ''}`.trim() : null), true);
    r('referrer.title', contact?.job_title);
    r('referrer.phone', referral.referrer_phone ?? contact?.phone ?? org?.phone, true);
    r('referrer.email', referral.referrer_email ?? contact?.email, true);
  }

  // The plan's authorization number, from the approved authorization.
  const authFix: Fix | undefined = member ? { label: 'Open authorizations', path: `/o/member/${member.id}?group=coverage&tab=rel-authorization-member_id` } : undefined;
  out['authorization.service_auth'] = authorization?.plan_reference ? { value: String(authorization.plan_reference), ok: true, fix: authFix } : { value: null, ok: false, why: authorization ? 'The approved authorization has no payer reference number.' : 'No approved authorization is on file.', fix: authFix };

  if (member) {
    const digitsOf = (v: string) => v.replace(/\D/g, '').slice(-10); const plain = (v: string) => v.normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase();
    const cov = payer ? await first<Row>(`select subscriber_name, subscriber_phone, subscriber_address from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(subscriber_relationship, 'self') = 'self' order by updated_at desc limit 1`, [A, member.id, payer.id]) : null;
    const line = [str(person.street), str(person.unit), str(person.city), str(person.state), str(person.zip)].filter(Boolean).join(' ');
    const other = (path: string, name: string, have: string | null, said: Array<[unknown, string]>, o: { shut?: boolean; phone?: boolean; take?: boolean } = {}) => {
      if (o.shut || !have) return; const same = o.phone ? digitsOf : plain;
      for (const [v, from] of said) { const value = str(v); if (value && !same(have).includes(same(value)) && !same(value).includes(same(have)) && !s.suggestions.some((x) => x.path === path && same(x.value) === same(value))) s.suggestions.push({ path, label: name, now: have, value, from, take: o.take === true, fix: memberFix }); }
    };
    other('member.full_name', 'Name', full[0] && full[1] ? `${full[0]} ${full[1]}` : null, [[[str(referral?.person_first_name), str(referral?.person_last_name)].filter(Boolean).join(' ') || null, 'the referral'], [cov?.subscriber_name, 'the coverage']]);
    other('member.phone', 'Phone', str(member.phone), [[referral?.person_phone, 'the referral'], [cov?.subscriber_phone, 'the coverage']], { shut: Boolean(reach.phoneWhy), phone: true, take: true });
    other('member.address.full', 'Address', noFixed ? null : line || null, [[referral?.person_address, 'the referral'], [cov?.subscriber_address, 'the coverage']], { shut: Boolean(hidden) });
    other('member.language', 'Language', str(label('language', member.spoken_language)), [[label('language', referral?.person_language), 'the referral']]);
  }

  // The agency and the lead care manager.
  out['ecm_org.name'] = { value: ctx.agency.legal_name ?? ctx.agency.name, ok: true };
  out['ecm_org.npi'] = ctx.agency.npi ? { value: ctx.agency.npi, ok: true } : { value: null, ok: false };
  out['ecm_org.phone'] = ctx.agency.phone ? { value: ctx.agency.phone, ok: true } : { value: null, ok: false, why: 'The agency’s phone number is not set.', fix: { label: 'Open agency settings', path: '/setup/agency' } };
  const lcmId = str(episode?.care_manager_id) ?? str(member?.care_manager_id);
  const lcm = lcmId ? await first<{ name: string; email: string; work_phone: string | null; work_email: string | null }>(
    `select u.name, u.email, sp.work_phone, sp.work_email from "user" u left join o_staff_profile sp on sp.user_id = u.id and sp.agency_id = $2 and sp.deleted_at is null where u.id = $1`, [lcmId, A]) : null;
  const lcmFix: Fix | undefined = episode ? { label: 'Assign on the case', path: `/o/episode/${episode.id}?edit=1` } : memberFix;
  const none = { value: null, ok: false, why: 'No lead care manager is assigned yet.', fix: lcmFix };
  out['ecm_org.lcm_name'] = lcm ? { value: lcm.name, ok: true } : none;
  out['ecm_org.lcm_phone'] = lcm ? (lcm.work_phone ? { value: lcm.work_phone, ok: true } : { value: null, ok: false, why: `${lcm.name} has no work phone on their staff profile.`, fix: { label: 'Open staff', path: '/workforce/staff' } }) : none;
  out['ecm_org.lcm_email'] = lcm ? { value: lcm.work_email ?? lcm.email, ok: true } : none;
  out['payer.verified_name'] = payer ? (s.identity.ok ? { value: String(payer.name), ok: true } : { value: String(payer.name), ok: false, why: s.identity.why, fix: s.identity.fix }) : { value: null, ok: false, why: 'No payer is on the case.' };
  return out;
}

/** Whether the 9-character check of the CIN belongs on this plan's forms. CenCal Health's forms ask for it; for another plan it is a setting of the payer, off until the plan confirms it. */
export const checksCin = (s: Pick<Subject, 'payer' | 'set'>): boolean => (typeof s.payer?.form_cin_check === 'boolean' ? s.payer.form_cin_check : !s.payer || s.set?.planId === 'P06' || s.set === null);

/** The three AB 133 answers recorded on the case, or null until all three are answered. */
export function ab133Criteria(s: Subject): { managed_care: boolean; bh_services: boolean; ji_prerelease: boolean } | null {
  const e = s.episode;
  if (!e || [e.ab133_managed_care, e.ab133_bh_services, e.ab133_ji_prerelease].some((v) => typeof v !== 'boolean')) return null;
  return { managed_care: e.ab133_managed_care === true, bh_services: e.ab133_bh_services === true, ji_prerelease: e.ab133_ji_prerelease === true };
}

/** The one program a form is for, or null when it is for all. The plan's set says it for a form that does not. */
export function formProgram(form: FormDef, owner: FormSet): string | null { const p = form.program ?? (owner.statewide || owner.key === 'state' ? null : owner.program); return p === 'any' ? null : p ?? null; }
/** Why the edition is not the one for this person, referrer, county, service or product line, or null when it is. `unknown`: the fact that decides is not recorded, which is never read as a match. */
export function misfit(s: Subject, form: FormDef): { why: string; unknown: boolean } | null {
  const no = (why: string) => ({ why, unknown: false }); const open = (why: string) => ({ why, unknown: true }); const w = form.when;
  if (form.age) {
    if (s.age === null) return open('The date of birth is not recorded, so the adult and child forms cannot be told apart.');
    const [lo, hi] = form.age; if (s.age < lo || s.age > hi) return no(`This form covers ages ${lo}${hi >= 200 ? ' and over' : ` to ${hi}`}. The member was ${s.age} at referral.`);
  }
  if (w?.referrer) {
    const said = str(s.referral?.referrer_contracted); if (said !== 'yes' && said !== 'no') return open('Record on the referral whether the referrer has a contract with the health plan. The plan has a form for each.');
    if ((said === 'yes') !== (w.referrer === 'contracted')) return no(w.referrer === 'contracted' ? 'This form is for referrers under contract with the plan.' : 'This form is for referrers without a contract with the plan.');
  }
  if (w?.counties?.length) {
    const name = (v: string) => getPicklist('county_ca')?.options.find((o) => o.value === v)?.label ?? v; if (!s.county) return open('The member’s county is not recorded. The plan has a form of its own for some counties.');
    if (!w.counties.includes(s.county)) return no(`This form is for ${w.counties.map(name).join(', ')}.`);
  }
  if (w?.service) { if (!s.service) return open('The service is not recorded. The plan has a form for each service.'); if (w.service !== s.service) return no(`This form is for ${planService(w.service)?.label ?? 'another service'}.`); }
  if (w?.product) { const type = str(s.payer?.type); if (!type) return open('The type of the health plan is not recorded on the payer.'); if (type !== w.product) return no('This form is for another product of the plan.'); }
  return null;
}
/** A Community Supports referral goes to the plan only with the member's recorded yes. No answer is no yes (PROG-135). */
export function noAgreement(s: Subject, form: FormDef): string | null {
  if (form.kind !== 'referral' || s.program !== 'cs') return null; const said = str(s.referral?.member_agrees);
  return said === 'yes' ? null : said === 'no' ? 'The member did not agree to this referral.' : 'The member’s answer to the referral is not recorded.';
}
/** Why this form cannot be made for this case, or null when it can. */
export function refusal(s: Subject, form: FormDef): string | null {
  if (!s.payer) return 'No payer is on this case, so the plan’s forms do not apply yet.';
  const owner = s.sets.find((set) => set.forms.some((f) => f.id === form.id));
  const plan = owner?.plan ?? s.set?.plan ?? 'the plan';
  if (!owner) return `This form does not apply to ${String(s.payer.name)}.`;
  const forProgram = formProgram(form, owner);
  if (forProgram && s.program && forProgram !== s.program) return `This form is for ${programName(forProgram)}. The case is in ${programName(s.program)}.`;
  if (form.kind === 'consent' && !s.member) return 'Link the referral to a member first.';
  if (form.kind === 'consent' && form.consentType) {
    // Which ASCMI form is used follows from the three AB 133 answers on the case, once they are recorded.
    const criteria = ab133Criteria(s);
    if (criteria) {
      const right = criteria.managed_care || criteria.bh_services || criteria.ji_prerelease ? 'ascmi_ab133' : 'ascmi_non_ab133';
      if (form.consentType !== right) return right === 'ascmi_ab133' ? 'This member meets an AB 133 condition, so the AB 133 form (DHCS 0303) is the one to use.' : 'This member meets none of the AB 133 conditions, so the Non-AB 133 form (DHCS 0309) is the one to use.';
    }
  }
  const other = misfit(s, form); if (other) return other.why;
  if (form.kind !== 'referral' && form.kind !== 'screening' && !s.member) return 'Link the referral to a member first.';
  if (form.needsAuth && !s.authorization) return `This form needs ${plan}’s approved service authorization, and none is on file.`;
  return null;
}
