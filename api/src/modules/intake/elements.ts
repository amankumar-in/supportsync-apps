// The DHCS ECM referral elements (research CM-011): what a referral must carry before it is accepted.
import type { RecordRow } from '../../platform/types.js';

/** The DHCS ECM referral elements a person must have before a decision; each says where on the form it goes. */
export const ELEMENTS: Array<{ key: string; label: string; section: string; test: (r: RecordRow) => boolean }> = [
  { key: 'person_first_name', label: 'Member first name', section: 'member', test: (r) => Boolean(r.person_first_name) },
  { key: 'person_last_name', label: 'Member last name', section: 'member', test: (r) => Boolean(r.person_last_name) },
  { key: 'person_dob', label: 'Date of birth', section: 'member', test: (r) => Boolean(r.person_dob) },
  { key: 'person_cin', label: 'Medi-Cal ID (CIN)', section: 'member', test: (r) => Boolean(r.person_cin) },
  { key: 'person_phone', label: 'Phone or address to reach the member', section: 'member', test: (r) => Boolean(r.person_phone || r.person_address) },
  { key: 'person_language', label: 'Preferred language', section: 'member', test: (r) => Boolean(r.person_language) },
  { key: 'referrer_name', label: 'Who referred', section: 'source', test: (r) => Boolean(r.referrer_name || r.source_organization_id || r.source_contact_id || r.origin === 'plan_assignment_file') },
  { key: 'referrer_phone', label: 'How to reach the referrer', section: 'source', test: (r) => Boolean(r.referrer_phone || r.referrer_email || r.source_contact_id || r.origin === 'plan_assignment_file') },
  { key: 'referral_date', label: 'Date on the referral', section: 'source', test: (r) => Boolean(r.referral_date) },
  { key: 'populations', label: 'Population of Focus', section: 'eligibility', test: (r) => Array.isArray(r.populations) && r.populations.length > 0 },
  { key: 'member_aware', label: 'Member knows about the referral', section: 'eligibility', test: (r) => r.member_aware === 'yes' || r.origin === 'plan_assignment_file' },
];
export const missingElements = (r: RecordRow) => ELEMENTS.filter((e) => !e.test(r)).map(({ key, label, section }) => ({ key, label, section }));

