// The DHCS ECM referral elements (research CM-011): what a referral must carry before it is accepted.
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { RecordRow } from '../../platform/types.js';
import { isEcmSql } from '../casework/program-rules.js';

/** Under 18 today. The program is California's, so the day is California's. */
export function isMinor(dob: unknown, today = dayIn('America/Los_Angeles', now())): boolean {
  const born = /^(\d{4})(-\d{2}-\d{2})/.exec(String(dob ?? ''));
  return Boolean(born) && `${Number(born![1]) + 18}${born![2]}` > today;
}

/** The DHCS ECM referral elements a person must have before a decision; each says where on the form it goes. */
export const ELEMENTS: Array<{ key: string; label: string; section: string; ecmOnly?: boolean; test: (r: RecordRow) => boolean }> = [
  { key: 'person_first_name', label: 'Member first name', section: 'member', test: (r) => Boolean(r.person_first_name) },
  { key: 'person_last_name', label: 'Member last name', section: 'member', test: (r) => Boolean(r.person_last_name) },
  { key: 'person_dob', label: 'Date of birth', section: 'member', test: (r) => Boolean(r.person_dob) },
  { key: 'person_cin', label: 'Medi-Cal ID (CIN)', section: 'member', test: (r) => Boolean(r.person_cin) },
  { key: 'person_phone', label: 'Phone or address to reach the member', section: 'member', test: (r) => Boolean(r.person_phone || r.person_address) },
  { key: 'person_language', label: 'Preferred language', section: 'member', test: (r) => Boolean(r.person_language) },
  { key: 'referrer_name', label: 'Referred by', section: 'source', test: (r) => Boolean(r.referrer_name || r.source_organization_id || r.source_contact_id || r.origin === 'plan_assignment_file') },
  { key: 'referrer_phone', label: 'Referrer contact details', section: 'source', test: (r) => Boolean(r.referrer_phone || r.referrer_email || r.source_contact_id || r.origin === 'plan_assignment_file') },
  // Member, family, plan and file referrals have no referring organization or relationship to record.
  { key: 'arrived_by', label: 'Received via', section: 'source', test: (r) => Boolean(r.arrived_by) || r.origin === 'plan_assignment_file' },
  { key: 'referral_type', label: 'Referral type', section: 'source', test: (r) => Boolean(r.referral_type) },
  { key: 'payer_id', label: 'Health plan', section: 'source', test: (r) => Boolean(r.payer_id) },
  { key: 'referrer_relationship', label: 'Referrer’s relationship to the member', section: 'source', test: (r) => Boolean(r.referrer_relationship || r.referrer_kind) || ['plan_assignment_file', 'self_or_family', 'staff_identified'].includes(String(r.origin)) },
  { key: 'source_organization_id', label: 'Referring organization', section: 'source', test: (r) => Boolean(r.source_organization_id) || ['plan_assignment_file', 'self_or_family', 'staff_identified'].includes(String(r.origin)) },
  { key: 'referral_date', label: 'Referral date', section: 'source', test: (r) => Boolean(r.referral_date) },
  // A Population of Focus is a question of ECM: a referral for housing help or another program is not asked for one.
  { key: 'populations', label: 'Population of Focus', section: 'eligibility', ecmOnly: true, test: (r) => Array.isArray(r.populations) && r.populations.length > 0 },
  { key: 'member_aware', label: 'Member aware of referral', section: 'eligibility', test: (r) => r.member_aware === 'yes' || r.origin === 'plan_assignment_file' },
  // Research flow d_signer: for a minor a person records who may consent before the case opens.
  { key: 'guardian_consent', label: 'Guardian consent (member is under 18)', section: 'member', test: (r) => !isMinor(r.person_dob) || Boolean(r.guardian_consent) },
];
/** What the referral still lacks. `ecm` says whether its program is ECM (`ecmReferral`, `ecmPrograms`); a referral without a program is asked everything. */
export const missingElements = (r: RecordRow, ecm = true) => ELEMENTS.filter((e) => (ecm || !e.ecmOnly) && !e.test(r)).map(({ key, label, section }) => ({ key, label, section }));
type Ask = <T>(sql: string, values: unknown[]) => Promise<T[]>;
/** The programs among these that are not ECM. */
export async function otherPrograms(ask: Ask, agencyId: string, ids: unknown[]): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (!wanted.length) return new Set();
  const rows = await ask<{ id: string }>(`select p.id from o_program p where p.agency_id = $1 and p.id = any($2::uuid[]) and p.type is not null and not ${isEcmSql('p')}`, [agencyId, wanted]);
  return new Set(rows.map((x) => x.id));
}
/** Whether this referral is asked the ECM questions: yes unless its program is another kind. */
export const ecmReferral = async (ask: Ask, agencyId: string, r: RecordRow): Promise<boolean> => !(await otherPrograms(ask, agencyId, [r.program_id])).has(String(r.program_id));

