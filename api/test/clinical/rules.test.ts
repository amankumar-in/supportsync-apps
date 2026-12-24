// Clinical rules: note signing, lock and amendment, late entry, co-signature, consent expiry and
// revocation math, the may-share check, referral statuses, care plan comparison. Fictional data.
import { describe, expect, it } from 'vitest';
import {
  addMonths, addYears, ascmiFormFor, ascmiProblems, bmi, bmiCategory, buildAmendment, carePlanProblems, consentExpiry, consentStatus, copyForward, cosignRequirement, defaultClinicalSettings,
  diffCarePlans, hashOf, lateEntry, loopEntryProblems, mayShare, noteAging, noteContentHash, noteIsLocked, referralAging, resolveClinicalSettings, revocationEffective, signDueAt, signingProblems,
  timesOverlap, transitionFollowUp, zonedTime, type AscmiInput, type ConsentFacts, type LoopEntry, type PlanSnapshot, saysNoNeed,
} from '../../src/modules/clinical/rules.js';

const LA = 'America/Los_Angeles';
const settings = defaultClinicalSettings;

describe('settings', () => {
  it('agency values replace defaults one by one', () => {
    const s = resolveClinicalSettings({ clinical: { noteSignDueHours: 48, cosignRoles: ['trainee', 'care_manager'] } });
    expect(s).toMatchObject({ noteSignDueHours: 48, noteLateEntryHours: 24, cosignRoles: ['trainee', 'care_manager'] });
    expect(resolveClinicalSettings(null)).toEqual(defaultClinicalSettings);
  });
});

describe('late entry', () => {
  const note = { service_date: '2026-12-15', start_time: '10:00:00', end_time: '11:00:00' };
  it('turns a local date and time into the right moment, in winter and in summer', () => {
    expect(zonedTime('2026-12-15', '11:00', LA).toISOString()).toBe('2026-12-15T19:00:00.000Z');
    expect(zonedTime('2026-07-15', '11:00', LA).toISOString()).toBe('2026-07-15T18:00:00.000Z');
  });
  it('entered within the agency’s hours is not late', () => {
    expect(lateEntry(note, new Date('2026-12-16T18:59:00Z'), LA, 24)).toMatchObject({ late: false });
    expect(lateEntry(note, new Date('2026-12-16T19:00:00Z'), LA, 24)).toEqual({ late: false, hoursAfter: 24 });
  });
  it('entered after the agency’s hours is late', () => {
    expect(lateEntry(note, new Date('2026-12-16T19:01:00Z'), LA, 24).late).toBe(true);
    expect(lateEntry(note, new Date('2026-12-18T19:00:00Z'), LA, 24)).toEqual({ late: true, hoursAfter: 72 });
  });
  it('follows the agency setting', () => {
    const entered = new Date('2026-12-17T19:00:00Z'); // 48 hours after
    expect(lateEntry(note, entered, LA, 24).late).toBe(true);
    expect(lateEntry(note, entered, LA, 72).late).toBe(false);
  });
  it('with no time recorded, counts from the end of the service day', () => {
    const untimed = { service_date: '2026-12-15' };
    expect(lateEntry(untimed, new Date('2026-12-16T20:00:00Z'), LA, 24).late).toBe(false); // noon the next day
    expect(lateEntry(untimed, new Date('2026-12-17T08:30:00Z'), LA, 24).late).toBe(true);  // past midnight the day after
  });
  it('a note written before the service ends is never late', () => {
    expect(lateEntry(note, new Date('2026-12-15T18:30:00Z'), LA, 24)).toEqual({ late: false, hoursAfter: -0.5 });
  });
});

describe('signing deadline and aging', () => {
  const note = { service_date: '2026-12-15', end_time: '11:00:00' };
  it('is due the agency’s number of hours after the service', () => {
    expect(signDueAt(note, LA, 72).toISOString()).toBe('2026-12-18T19:00:00.000Z');
  });
  it('sorts unsigned notes into aging groups', () => {
    const due = signDueAt(note, LA, 72);
    expect(noteAging(due, new Date('2026-12-16T19:00:00Z')).bucket).toBe('not_due');
    expect(noteAging(due, new Date('2026-12-18T10:00:00Z'))).toMatchObject({ bucket: 'due_soon', hoursLeft: 9 });
    expect(noteAging(due, new Date('2026-12-19T19:00:00Z'))).toMatchObject({ bucket: 'overdue', daysOverdue: 1 });
    expect(noteAging(due, new Date('2026-12-26T19:00:00Z')).bucket).toBe('overdue_7_days');
    expect(noteAging(due, new Date('2027-01-20T19:00:00Z')).bucket).toBe('overdue_30_days');
  });
});

describe('note signing, lock and amendment', () => {
  const draft = { status: 'draft', member_id: 'm1', type: 'care_coordination', service_date: '2026-12-15', narrative: 'Called the clinic with the member.', billable: true, encounter_status: 'completed', contact_method: 'phone', start_time: '10:00', end_time: '10:30' };
  const signer = { id: 'u1', name: 'Casey Zztest', credentials: 'LCSW' };

  it('a complete draft can be signed', () => expect(signingProblems(draft)).toEqual([]));
  it('lists what is missing before signing', () => {
    expect(signingProblems({ status: 'draft' })).toEqual(['Choose the member.', 'Choose the type of note.', 'Enter the date of service.', 'Contact method is required.', 'Write what happened before signing.']);
    expect(signingProblems({ ...draft, narrative: '  ', content: { subjective: 'Feels better' } })).toEqual([]);
  });
  it('a contact that took place has its time: no zero minutes, no equal start and end, and none missing where it is billed', () => {
    const none = { start_time: null, end_time: null };
    expect(signingProblems({ ...draft, start_time: '23:55', end_time: '23:55:00' })).toEqual(['The start and end time are the same. Enter when the contact ended.']);
    expect(signingProblems({ ...draft, ...none, duration_minutes: 0 })).toEqual(['The contact has 0 minutes. Enter the start and end time, or the minutes.']);
    expect(signingProblems({ ...draft, ...none })).toEqual(['A billable service needs its time. Enter the start and end time, or the minutes.']);
    expect(signingProblems({ ...draft, ...none, duration_minutes: 20 })).toEqual([]); expect(signingProblems({ ...draft, ...none, billable: false })).toEqual([]);
  });
  it('a note cannot be signed twice', () => expect(signingProblems({ ...draft, status: 'signed' })).toContain('This note is already signed.'));
  it('a visit that did not happen cannot be billed', () => {
    expect(signingProblems({ ...draft, encounter_status: 'no_show' })).toEqual(['A visit that did not happen cannot be billed. Clear “Billable” or change the outcome.']);
    expect(signingProblems({ ...draft, encounter_status: 'no_show', billable: false })).toEqual([]);
  });
  it('an outreach attempt that reached no one can be signed as billable; other unreached contacts cannot', () => {
    expect(signingProblems({ ...draft, type: 'outreach', encounter_status: 'attempted' })).toEqual([]);
    expect(signingProblems({ ...draft, encounter_status: 'attempted' }, { billableAttempt: true })).toEqual([]);
    expect(signingProblems({ ...draft, encounter_status: 'attempted' })).toEqual(['A contact attempt that reached no one is billable only as an outreach attempt. Use an outreach note, or clear “Billable”.']);
    expect(signingProblems({ ...draft, type: 'outreach', encounter_status: 'no_show' })).toHaveLength(1);
  });
  it('an in-person contact cannot carry a telehealth place of service', () => {
    expect(signingProblems({ ...draft, contact_method: 'in_person', place_of_service: '02' })).toEqual(['The contact was in person, but the place of service is telehealth (02 or 10). Change one of them.']);
    expect(signingProblems({ ...draft, contact_method: 'phone', place_of_service: '02' })).toEqual([]);
  });
  it('signed, amended and waiting-for-co-signature notes are locked; drafts are not', () => {
    expect(['draft', 'pending_cosign', 'signed', 'amended'].map(noteIsLocked)).toEqual([false, true, true, true]);
  });
  it('the signature hash covers the content and nothing else', () => {
    const hash = noteContentHash(draft);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(noteContentHash({ ...draft, status: 'signed', signed_at: '2026-12-15T20:00:00Z', updated_at: 'x', cosigner_id: 'u9' })).toBe(hash);
    expect(noteContentHash({ ...draft, narrative: 'Called the clinic with the member!' })).not.toBe(hash);
    expect(noteContentHash({ ...draft, service_date: '2026-12-16' })).not.toBe(hash);
    expect(noteContentHash({ ...draft, goal_links: [{ goal_id: 'g1' }] })).not.toBe(hash);
  });
  it('the hash is the same however the database returns the values', () => {
    const a = noteContentHash({ ...draft, start_time: '10:00', duration_minutes: 30, content: { b: 1, a: 2 }, units: 2 });
    const b = noteContentHash({ ...draft, start_time: '10:00:00', duration_minutes: '30', content: { a: 2, b: 1 }, units: '2', narrative: draft.narrative });
    expect(a).toBe(b);
    expect(hashOf({ x: undefined, y: '' })).toBe(hashOf({ y: null, x: null }));
  });
  it('an amendment is appended with its reason; the signed text is untouched', () => {
    const signed = { ...draft, status: 'signed', content_hash: noteContentHash(draft) };
    const amendments = buildAmendment(signed, { reason: 'Wrong clinic named', text: 'The clinic was Santa Maria Health Center.' }, signer, new Date('2026-12-16T18:00:00Z'), 'a1');
    expect(amendments).toHaveLength(1);
    expect(amendments[0]).toMatchObject({ id: 'a1', kind: 'amendment', by: 'u1', by_name: 'Casey Zztest', credentials: 'LCSW', reason: 'Wrong clinic named', at: '2026-12-16T18:00:00.000Z' });
    expect(signed.narrative).toBe(draft.narrative);
    expect(noteContentHash(signed)).toBe(signed.content_hash);
  });
  it('later amendments are added after earlier ones and chained to them', () => {
    const signed = { ...draft, status: 'signed', content_hash: 'h0' };
    const first = buildAmendment(signed, { reason: 'Correction', text: 'One' }, signer, new Date('2026-12-16T18:00:00Z'), 'a1');
    const second = buildAmendment({ ...signed, status: 'amended', amendments: first }, { kind: 'addendum', reason: 'More information', text: 'Two' }, signer, new Date('2026-12-17T18:00:00Z'), 'a2');
    expect(second.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(second[0]).toEqual(first[0]);
    expect(second[1]!.kind).toBe('addendum');
    expect(second[1]!.hash).not.toBe(first[0]!.hash);
  });
  it('a draft or a note waiting for co-signature cannot be amended', () => {
    expect(() => buildAmendment(draft, { reason: 'Fix', text: 'x' }, signer, new Date(), 'a')).toThrow('Only a signed note can be amended. Edit the draft instead.');
    expect(() => buildAmendment({ ...draft, status: 'pending_cosign' }, { reason: 'Fix', text: 'x' }, signer, new Date(), 'a')).toThrow(/waiting for a co-signature/);
  });
  it('an amendment needs a reason and text', () => {
    const signed = { ...draft, status: 'signed' };
    expect(() => buildAmendment(signed, { reason: ' ', text: 'x' }, signer, new Date(), 'a')).toThrow('Give the reason for the amendment.');
    expect(() => buildAmendment(signed, { reason: 'Correction', text: '  ' }, signer, new Date(), 'a')).toThrow('Write the amendment.');
  });
});

describe('co-signature', () => {
  it('trainee notes always need one', () => expect(cosignRequirement({ roleKey: 'trainee', noteType: 'outreach' }, settings)).toMatchObject({ required: true }));
  it('other roles do not, unless the agency says so', () => {
    expect(cosignRequirement({ roleKey: 'care_manager', noteType: 'outreach' }, settings)).toEqual({ required: false, reason: null });
    expect(cosignRequirement({ roleKey: 'care_manager', noteType: 'outreach' }, { ...settings, cosignRoles: ['trainee', 'care_manager'] }).required).toBe(true);
    expect(cosignRequirement({ roleKey: 'care_manager', noteType: 'crisis' }, { ...settings, cosignNoteTypes: ['crisis'] }).required).toBe(true);
  });
  it('a person can be marked, or can ask for one', () => {
    expect(cosignRequirement({ roleKey: 'clinician', noteType: null, personFlag: true }, settings).required).toBe(true);
    expect(cosignRequirement({ roleKey: 'clinician', noteType: null, requested: true }, settings).reason).toBe('The author asked for a co-signature.');
  });
});

describe('time overlap and copy-forward', () => {
  const a = { service_date: '2026-12-15', start_time: '10:00:00', end_time: '11:00:00' };
  it('finds overlapping times on the same day', () => {
    expect(timesOverlap(a, { service_date: '2026-12-15', start_time: '10:30:00', end_time: '11:30:00' })).toBe(true);
    expect(timesOverlap(a, { service_date: '2026-12-15', start_time: '10:45:00', duration_minutes: 10 })).toBe(true);
  });
  it('back-to-back, another day, or no time is not an overlap', () => {
    expect(timesOverlap(a, { service_date: '2026-12-15', start_time: '11:00:00', end_time: '12:00:00' })).toBe(false);
    expect(timesOverlap(a, { service_date: '2026-12-16', start_time: '10:30:00', end_time: '11:30:00' })).toBe(false);
    expect(timesOverlap(a, { service_date: '2026-12-15' })).toBe(false);
  });
  it('copy-forward carries only the allowed fields and never the narrative or the signature', () => {
    const previous = { type: 'care_coordination', contact_method: 'phone', narrative: 'Earlier text', plan: 'Call again Friday', status: 'signed', signed_at: 'x', service_date: '2026-12-01', participants: null };
    const { values, copied } = copyForward(previous, settings.copyForwardFields);
    expect(values).toEqual({ type: 'care_coordination', contact_method: 'phone', plan: 'Call again Friday' });
    expect(copied).toEqual(['type', 'contact_method', 'plan']);
    expect(copyForward(previous, ['narrative', 'status', 'signed_at', 'service_date']).copied).toEqual(['narrative']);
  });
});

describe('consent expiry and status', () => {
  const adultDob = '1980-05-01';
  it('ASCMI consent lasts one year from the date signed', () => {
    expect(consentExpiry({ type: 'ascmi_ab133', signed_on: '2026-12-15', date_of_birth: adultDob })).toBe('2027-12-15');
    expect(addYears('2028-02-29', 1)).toBe('2029-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });
  it('sharing is allowed through the day before expiry and refused on the expiry date', () => {
    const c: ConsentFacts = { type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15' };
    expect(consentStatus(c, '2026-12-14')).toBe('not_signed');
    expect(consentStatus(c, '2026-12-15')).toBe('active');
    expect(consentStatus(c, '2027-12-14')).toBe('expiring');
    expect(consentStatus(c, '2027-12-15')).toBe('expired');
  });
  it('is "ending soon" within the reminder window (30 days)', () => {
    const c: ConsentFacts = { type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15' };
    expect(consentStatus(c, '2027-11-14')).toBe('active');
    expect(consentStatus(c, '2027-11-15')).toBe('expiring');
  });
  it('for a minor, ends at the 18th birthday if that comes first', () => {
    expect(consentExpiry({ type: 'ascmi_ab133', signed_on: '2026-12-15', date_of_birth: '2009-06-01' })).toBe('2027-06-01');
    expect(consentExpiry({ type: 'ascmi_ab133', signed_on: '2026-12-15', date_of_birth: '2012-06-01' })).toBe('2027-12-15');
  });
  it('ends when guardianship changes', () => {
    expect(consentExpiry({ type: 'ascmi_ab133', signed_on: '2026-12-15', date_of_birth: '2012-06-01', guardianship_changed_on: '2027-03-01' })).toBe('2027-03-01');
  });
  it('other consents keep the end date they were given, or none', () => {
    expect(consentExpiry({ type: 'release_of_information', signed_on: '2026-12-15', expires_on: '2027-03-31' })).toBe('2027-03-31');
    expect(consentExpiry({ type: 'privacy_notice', signed_on: '2026-12-15' })).toBeNull();
    expect(consentStatus({ type: 'privacy_notice', signed_on: '2026-12-15' }, '2030-01-01')).toBe('active');
  });
  it('a revocation applies from the later of the date signed and the date received', () => {
    expect(revocationEffective('2027-02-01', '2027-02-03')).toBe('2027-02-03');
    expect(revocationEffective('2027-02-03', '2027-02-03')).toBe('2027-02-03');
    expect(revocationEffective('2027-02-01', null)).toBeNull();
    const c: ConsentFacts = { type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', revocation_signed_on: '2027-02-01', revocation_received_on: '2027-02-03' };
    expect(consentStatus(c, '2027-02-02')).toBe('active');
    expect(consentStatus(c, '2027-02-03')).toBe('revoked');
  });
  it('declined, replaced and ended consents report their own status', () => {
    expect(consentStatus({ type: 'services', declined: true }, '2027-01-01')).toBe('declined');
    expect(consentStatus({ type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', superseded_on: '2027-01-10' }, '2027-01-09')).toBe('active');
    expect(consentStatus({ type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', superseded_on: '2027-01-10' }, '2027-01-10')).toBe('superseded');
    expect(consentStatus({ type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', ended_on: '2027-02-01' }, '2027-02-01')).toBe('ended');
  });
});

describe('ASCMI form rules', () => {
  const yesNo = { SUD_PART2: 'Yes', HOUSING: 'No / Does not apply to me' };
  const base: AscmiInput = { type: 'ascmi_ab133', choices: yesNo, contact_choice: 'Text only', contact_phone: '8055550142', signers: ['member'], determined_by: 'u1', method: 'electronic', signed_on: '2026-12-15', date_of_birth: '1980-05-01', criteria: { managed_care: true, bh_services: false, ji_prerelease: false } };
  it('AB 133 form when any condition is true, otherwise Non-AB 133; all three must be answered', () => {
    expect(ascmiFormFor({ managed_care: false, bh_services: true, ji_prerelease: false })).toBe('ascmi_ab133');
    expect(ascmiFormFor({ managed_care: false, bh_services: false, ji_prerelease: false })).toBe('ascmi_non_ab133');
    expect(() => ascmiFormFor({ managed_care: true, bh_services: false })).toThrow('Answer all three questions (Yes or No) before choosing the form.');
  });
  it('a correct record has no problems', () => expect(ascmiProblems(base, { verbalConsentAccepted: false })).toEqual([]));
  it('refuses the wrong form for the member’s situation', () => {
    expect(ascmiProblems({ ...base, type: 'ascmi_non_ab133', choices: { ...yesNo, MENTAL_HEALTH: 'Yes', IDD: 'Yes', HIV: 'Yes', GENETIC: 'Yes' } }, { verbalConsentAccepted: false }).join(' ')).toContain('AB 133 form (DHCS 0303)');
  });
  it('every permission on the form needs an answer, in the form’s own words', () => {
    expect(ascmiProblems({ ...base, choices: { SUD_PART2: 'Yes' } }, { verbalConsentAccepted: false }).join(' ')).toContain('missing: HOUSING');
    expect(ascmiProblems({ ...base, choices: { ...yesNo, HOUSING: 'Maybe' } }, { verbalConsentAccepted: false }).join(' ')).toContain('“Yes” or “No / Does not apply to me”');
    expect(ascmiProblems({ ...base, choices: { ...yesNo, HIV: 'Yes' } }, { verbalConsentAccepted: false })).toContain('HIV is not on this form.');
  });
  it('the Non-AB 133 form has six permissions', () => {
    const six = { SUD_PART2: 'Yes', HOUSING: 'Yes', MENTAL_HEALTH: 'Yes', IDD: 'No / Does not apply to me', HIV: 'Yes', GENETIC: 'No / Does not apply to me' };
    const none = { managed_care: false, bh_services: false, ji_prerelease: false };
    expect(ascmiProblems({ ...base, type: 'ascmi_non_ab133', choices: six, criteria: none }, { verbalConsentAccepted: false })).toEqual([]);
    expect(ascmiProblems({ ...base, type: 'ascmi_non_ab133', choices: yesNo, criteria: none }, { verbalConsentAccepted: false }).length).toBe(4);
  });
  it('Yes to text or phone needs a phone number; other contact choices are refused', () => {
    expect(ascmiProblems({ ...base, contact_phone: '' }, { verbalConsentAccepted: false })).toEqual(['“Yes” to text or phone contact needs a phone number.']);
    expect(ascmiProblems({ ...base, contact_choice: 'No', contact_phone: null }, { verbalConsentAccepted: false })).toEqual([]);
    expect(ascmiProblems({ ...base, contact_choice: 'Email' }, { verbalConsentAccepted: false })).toEqual(['Record the member’s choice about text and phone contact.']);
  });
  it('someone must sign, and the staff member who determined who signs is recorded', () => {
    expect(ascmiProblems({ ...base, signers: [] }, { verbalConsentAccepted: false }).join(' ')).toContain('Record who signed');
    expect(ascmiProblems({ ...base, determined_by: null }, { verbalConsentAccepted: false })).toEqual(['Record the staff member who determined who signs.']);
  });
  it('an adult signs for themself unless a legal representative’s authority is on file', () => {
    expect(ascmiProblems({ ...base, signers: ['representative'] }, { verbalConsentAccepted: false })).toEqual(['An adult signs for themself unless a legal representative’s authority is on file.']);
    expect(ascmiProblems({ ...base, signers: ['representative'], legal_rep_authority: true }, { verbalConsentAccepted: false })).toEqual([]);
  });
  it('under 12, the parent signs and the child signs too only when in treatment', () => {
    const child = { ...base, date_of_birth: '2016-01-10' };
    // The parent alone is saved; the substance use permission is then not in force (minor-rules.ts).
    expect(ascmiProblems({ ...child, signers: ['representative'] }, { verbalConsentAccepted: false })).toEqual([]);
    expect(ascmiProblems({ ...child, signers: ['member'] }, { verbalConsentAccepted: false }).join(' ')).toContain('parent or guardian signs');
    expect(ascmiProblems({ ...child, signers: ['member', 'representative'], sud_treatment: false }, { verbalConsentAccepted: false }).join(' ')).toContain('does not sign');
    expect(ascmiProblems({ ...child, signers: ['member', 'representative'] }, { verbalConsentAccepted: false })).toEqual([]);
    expect(ascmiProblems({ ...child, signers: ['representative'], choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes' } }, { verbalConsentAccepted: false })).toEqual([]);
  });
  it('verbal consent only after the agency records its plans accept it, and never for Part 2', () => {
    expect(ascmiProblems({ ...base, method: 'verbal' }, { verbalConsentAccepted: false }).join(' ')).toContain('only when the member’s health plan has recorded that it accepts it');
    expect(ascmiProblems({ ...base, method: 'verbal' }, { verbalConsentAccepted: true })).toEqual(['Permission to share Part 2 substance use information must be in writing.']);
    expect(ascmiProblems({ ...base, method: 'verbal', choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes' } }, { verbalConsentAccepted: true })).toEqual([]);
    expect(ascmiProblems({ ...base, method: 'stamp' }, { verbalConsentAccepted: false })).toEqual(['Choose how the form was signed.']);
  });
});

describe('may-share check', () => {
  const ab133: ConsentFacts = { id: 'c1', type: 'ascmi_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', choices: { SUD_PART2: 'Yes', HOUSING: 'No / Does not apply to me' } };
  const share = (consents: ConsentFacts[], category: Parameters<typeof mayShare>[1]['category'], on: string, extra: Partial<Parameters<typeof mayShare>[1]> = {}) => mayShare(consents, { category, on, purpose: 'care_coordination', ...extra });
  it('Part 2 information needs a Yes on a form in effect', () => {
    expect(share([ab133], 'sud_part2', '2027-01-10')).toMatchObject({ allowed: true, basis: 'ascmi_permission', consent_id: 'c1' });
    expect(share([], 'sud_part2', '2027-01-10')).toMatchObject({ allowed: false, reason: 'No signed consent (ASCMI form) is on file.', next: 'offer_consent' });
  });
  it('a No is a no', () => expect(share([ab133], 'housing', '2027-01-10')).toMatchObject({ allowed: false, reason: 'The member answered “No / Does not apply to me” for this kind of information.' }));
  it('not before the form is signed, and not on or after the expiry date', () => {
    expect(share([ab133], 'sud_part2', '2026-12-14').allowed).toBe(false);
    expect(share([ab133], 'sud_part2', '2027-12-14').allowed).toBe(true);
    expect(share([ab133], 'sud_part2', '2027-12-15')).toMatchObject({ allowed: false, reason: 'The consent expired on 2027-12-15. A new form is needed.' });
  });
  it('a minor’s consent stops at the 18th birthday', () => {
    const minor: ConsentFacts = { ...ab133, expires_on: consentExpiry({ type: 'ascmi_ab133', signed_on: '2026-12-15', date_of_birth: '2009-06-01' }) };
    expect(share([minor], 'sud_part2', '2027-05-31').allowed).toBe(true);
    expect(share([minor], 'sud_part2', '2027-06-01').allowed).toBe(false);
  });
  it('after a revocation, every permission is refused from the effective date; the day before is still allowed', () => {
    const revoked: ConsentFacts = { ...ab133, revocation_signed_on: '2027-02-01', revocation_received_on: '2027-02-03' };
    expect(share([revoked], 'sud_part2', '2027-02-02').allowed).toBe(true);
    expect(share([revoked], 'sud_part2', '2027-02-03')).toMatchObject({ allowed: false, reason: 'The member took back consent. It stopped applying on 2027-02-03.' });
  });
  it('a new form takes effect the day it is signed and replaces the earlier answers', () => {
    const older: ConsentFacts = { ...ab133, superseded_on: '2027-03-01' };
    const newer: ConsentFacts = { id: 'c2', type: 'ascmi_ab133', signed_on: '2027-03-01', expires_on: '2028-03-01', choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes' } };
    expect(share([older, newer], 'sud_part2', '2027-02-28').allowed).toBe(true);
    expect(share([older, newer], 'sud_part2', '2027-03-01').allowed).toBe(false);
    expect(share([older, newer], 'housing', '2027-03-01')).toMatchObject({ allowed: true, consent_id: 'c2' });
  });
  it('on the AB 133 form, mental health information needs no extra consent; on the Non-AB 133 form it needs a Yes', () => {
    expect(share([ab133], 'mental_health', '2027-01-10')).toMatchObject({ allowed: true, basis: 'ab133' });
    const non: ConsentFacts = { id: 'c3', type: 'ascmi_non_ab133', signed_on: '2026-12-15', expires_on: '2027-12-15', choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'No / Does not apply to me', MENTAL_HEALTH: 'No / Does not apply to me', IDD: 'No / Does not apply to me', HIV: 'Yes', GENETIC: 'No / Does not apply to me' } };
    expect(share([non], 'mental_health', '2027-01-10').allowed).toBe(false);
    expect(share([non], 'hiv', '2027-01-10')).toMatchObject({ allowed: true, basis: 'ascmi_permission' });
    // The form is for care among partners. It never opens records to a lawyer or a court.
    expect(mayShare([non], { category: 'hiv', on: '2027-01-10', purpose: 'legal', recipient_name: 'ZZTEST Law Office' })).toMatchObject({ allowed: false });
    expect(share([non], 'genetic', '2027-01-10').allowed).toBe(false);
  });
  it('general medical information may be shared for care coordination without a separate consent, but not for other purposes', () => {
    expect(share([], 'general_medical', '2027-01-10')).toMatchObject({ allowed: true, basis: 'treatment_payment_operations' });
    expect(share([], 'general_medical', '2027-01-10', { purpose: 'other' }).allowed).toBe(false);
  });
  it('a signed release covers the named recipient and kinds of information only', () => {
    const release: ConsentFacts = { id: 'r1', type: 'release_of_information', signed_on: '2026-12-15', expires_on: '2027-06-30', categories: ['sud_part2'], recipient_name: 'Zztest Recovery Center' };
    expect(share([release], 'sud_part2', '2027-01-10', { recipient_name: 'zztest recovery center ' })).toMatchObject({ allowed: true, basis: 'release_of_information', consent_id: 'r1' });
    expect(share([release], 'sud_part2', '2027-01-10', { recipient_name: 'Another Agency' }).allowed).toBe(false);
    expect(share([release], 'housing', '2027-01-10', { recipient_name: 'Zztest Recovery Center' }).allowed).toBe(false);
    expect(share([release], 'sud_part2', '2027-06-30', { recipient_name: 'Zztest Recovery Center' }).allowed).toBe(false);
  });
  it('housing consent can be switched off where the local privacy notice already covers it', () => {
    expect(share([], 'housing', '2027-01-10', { housing_consent_required: false }).allowed).toBe(true);
    expect(share([], 'housing', '2027-01-10', { housing_consent_required: true }).allowed).toBe(false);
  });
  it('records of a service a minor consented to, and sensitive records going out of state, go to the privacy officer', () => {
    expect(share([ab133], 'minor_consent_service', '2027-01-10')).toMatchObject({ allowed: false, next: 'privacy_review' });
    expect(share([ab133], 'reproductive_health', '2027-01-10', { out_of_state: true })).toMatchObject({ allowed: false, next: 'privacy_review' });
  });
});

describe('closed-loop referral statuses', () => {
  const entry = (status: LoopEntry['status'], on: string): LoopEntry => ({ status, on, by: 'u1', by_name: 'Casey Zztest', recorded_at: `${on}T18:00:00Z` });
  const facts = { today: '2026-12-20', plan_authorized: false };
  it('accepts the five statuses with a date that is not in the future or before the last entry', () => {
    expect(loopEntryProblems([entry('pending', '2026-12-01')], { status: 'accepted', on: '2026-12-05' }, facts)).toEqual({ problems: [], warnings: [] });
    expect(loopEntryProblems([], { status: 'in_progress', on: '2026-12-05' }, facts).problems).toContain('Choose one of the five referral statuses.');
    expect(loopEntryProblems([], { status: 'accepted', on: '2026-12-21' }, facts).problems).toEqual(['The status date cannot be in the future.']);
    expect(loopEntryProblems([entry('accepted', '2026-12-10')], { status: 'outreach_initiated', on: '2026-12-09' }, facts).problems).toEqual(['The status date cannot be earlier than the previous entry (2026-12-10).']);
  });
  it('closing the loop needs a reason from 1 to 6', () => {
    expect(loopEntryProblems([], { status: 'loop_closed', on: '2026-12-10' }, facts).problems).toEqual(['Choose the reason the referral loop closed.']);
    expect(loopEntryProblems([], { status: 'loop_closed', on: '2026-12-10', closure_reason: '1' }, facts).problems).toEqual([]);
  });
  it('“Authorization Denied” only with the plan’s denial recorded', () => {
    expect(loopEntryProblems([], { status: 'loop_closed', on: '2026-12-10', closure_reason: '7' }, facts).problems).toEqual(['“Authorization Denied” can be used only when the plan’s denial is recorded.']);
    expect(loopEntryProblems([], { status: 'loop_closed', on: '2026-12-10', closure_reason: '7' }, { ...facts, plan_authorized: true, authorization_decision_on: '2026-12-09', plan_denied: true }).problems).toEqual([]);
  });
  it('a closed loop takes no more statuses', () => {
    expect(loopEntryProblems([{ ...entry('loop_closed', '2026-12-10'), closure_reason: '1' }], { status: 'accepted', on: '2026-12-11' }, facts).problems).toEqual(['This referral loop is closed. A new need is recorded as a new linked referral.']);
  });
  it('a plan-authorized service takes no status before the plan’s decision', () => {
    expect(loopEntryProblems([], { status: 'accepted', on: '2026-12-10' }, { ...facts, plan_authorized: true }).problems).toEqual(['This service needs the plan’s authorization. Record the plan’s decision before recording a referral status.']);
  });
  it('“Declined” without a reason is saved with a warning', () => {
    expect(loopEntryProblems([], { status: 'declined', on: '2026-12-10' }, facts)).toEqual({ problems: [], warnings: ['No reason was given for “Declined”. The state’s guidance asks for one.'] });
  });
  it('ages referrals in 30/60/90-day groups and flags no update for more than 31 days', () => {
    expect(referralAging('2026-12-01', null, '2026-12-20')).toEqual({ ageDays: 19, bucket: 'under_30', stale: false, daysSinceUpdate: 19 });
    expect(referralAging('2026-11-19', null, '2026-12-20')).toMatchObject({ ageDays: 31, bucket: '30_to_59', stale: false });
    expect(referralAging('2026-11-18', null, '2026-12-20')).toMatchObject({ ageDays: 32, stale: true });
    expect(referralAging('2026-09-01', '2026-12-10', '2026-12-20')).toMatchObject({ bucket: '90_plus', stale: false, daysSinceUpdate: 10 });
    expect(referralAging('2026-10-15', null, '2026-12-20').bucket).toBe('60_to_89');
  });
});

describe('health calculations', () => {
  it('works out body mass index from pounds and inches', () => {
    expect(bmi(150, 65)).toBe(25); expect(bmi(180, 70)).toBe(25.8); expect(bmi(null, 70)).toBeNull(); expect(bmi(150, 0)).toBeNull();
    expect([bmiCategory(17.9), bmiCategory(22), bmiCategory(27), bmiCategory(31)]).toEqual(['Underweight', 'Healthy weight', 'Overweight', 'Obesity']);
    expect(bmiCategory(22, 12)).toBe('Use a growth chart for this age');
  });
  it('tracks follow-up within 7 days of discharge', () => {
    expect(transitionFollowUp({}, '2026-12-20')).toEqual({ due_on: null, status: 'not_discharged', days_left: null });
    expect(transitionFollowUp({ discharge_date: '2026-12-15' }, '2026-12-20')).toEqual({ due_on: '2026-12-22', status: 'due', days_left: 2 });
    expect(transitionFollowUp({ discharge_date: '2026-12-10' }, '2026-12-20')).toMatchObject({ due_on: '2026-12-17', status: 'overdue' });
    expect(transitionFollowUp({ discharge_date: '2026-12-10', follow_up_done_on: '2026-12-17' }, '2026-12-20').status).toBe('done_in_time');
    expect(transitionFollowUp({ discharge_date: '2026-12-10', follow_up_done_on: '2026-12-18' }, '2026-12-20').status).toBe('done_late');
    expect(transitionFollowUp({ discharge_date: '2026-12-10' }, '2026-12-20', 14).status).toBe('due');
  });
});

describe('care plans', () => {
  const goal = (id: string, extra: Record<string, unknown> = {}) => ({ lineage_id: id, domain: 'housing', goal: 'I will have a stable place to live.', status: 'in_progress', progress_pct: 20, target_date: '2027-06-01', core_services: ['coordination'], ...extra });
  const action = (id: string, goalId: string, extra: Record<string, unknown> = {}) => ({ lineage_id: id, goal_lineage_id: goalId, description: 'Complete the housing application.', responsible_type: 'staff', status: 'planned', ...extra });
  const noNeed = Object.fromEntries(['physical_developmental', 'mental_health', 'dementia', 'substance_use', 'ltss', 'oral_health', 'palliative', 'community_social'].map((k) => [k, 'no_need']));
  const v1: PlanSnapshot = { plan: { strengths: 'Motivated', domains: noNeed }, goals: [goal('g1'), goal('g2', { domain: 'food', goal: 'Enough food each month.' })], interventions: [action('a1', 'g1'), action('a2', 'g2')] };

  it('compares two versions by goal and action family', () => {
    const v2: PlanSnapshot = { plan: { strengths: 'Motivated; supportive sister', domains: noNeed }, goals: [goal('g1', { progress_pct: 60, target_date: '2027-08-01' }), goal('g3', { domain: 'transportation', goal: 'Get to appointments.' })], interventions: [action('a1', 'g1', { status: 'done' }), action('a3', 'g3')] };
    const diff = diffCarePlans(v1, v2);
    expect(diff.unchanged).toBe(false);
    expect(diff.plan).toEqual([{ field: 'strengths', from: 'Motivated', to: 'Motivated; supportive sister' }]);
    expect(diff.goals.added.map((g) => g.lineage_id)).toEqual(['g3']); expect(diff.goals.removed.map((g) => g.lineage_id)).toEqual(['g2']);
    expect(diff.goals.changed).toEqual([{ lineage_id: 'g1', title: 'I will have a stable place to live.', changes: [{ field: 'target_date', from: '2027-06-01', to: '2027-08-01' }, { field: 'progress_pct', from: 20, to: 60 }] }]);
    expect(diff.interventions.changed[0]!.changes).toEqual([{ field: 'status', from: 'planned', to: 'done' }]);
    expect(diff.interventions.added.map((a) => a.lineage_id)).toEqual(['a3']); expect(diff.interventions.removed.map((a) => a.lineage_id)).toEqual(['a2']);
  });
  it('identical versions are unchanged', () => expect(diffCarePlans(v1, structuredClone(v1)).unchanged).toBe(true));
  it('knows an area without a need from a goal', () => {
    for (const t of ['No need identified.', 'No needs at this time', 'No dental need', 'There is no memory or thinking need identified', 'No unmet needs were reported.', 'None', 'N/A', 'no_need', 'No need']) expect([t, saysNoNeed(t)]).toEqual([t, true]);
    for (const t of ['Marta no longer needs a walker', 'No longer need help with meals', 'Know what help is needed', 'No falls for 3 months', 'Nora needs a ride', 'Not miss a dose', 'No more emergency visits', '']) expect([t, saysNoNeed(t)]).toEqual([t, false]);
  });
  it('a plan is ready when every goal has an action and every state domain has a goal or “no need identified”', () => {
    expect(carePlanProblems(v1)).toEqual([]);
    expect(carePlanProblems({ ...v1, goals: [] })[0]).toBe('Add at least one goal.');
    expect(carePlanProblems({ ...v1, interventions: [action('a1', 'g1')] })).toEqual(['“Enough food each month.”: add at least one action.']);
    expect(carePlanProblems({ ...v1, goals: [goal('g1', { core_services: [], goal: 'I will have a stable place to live close to my sister and her two children.' }), v1.goals[1]!] })).toEqual(['“I will have a stable place to live close to my sister and…”: choose at least one ECM core service.']);
    expect(carePlanProblems({ ...v1, plan: { domains: { ...noNeed, oral_health: undefined } } })).toEqual(['For each area, add a goal or record “No need identified”: Oral health.']);
  });
});
