// Whether an answer is about the member it was asked for, and how the payer's details differ from the record.
import type { Parsed271 } from './parse271.js';
import type { Proposal } from './reviews.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const plain = (v: unknown) => str(v).toUpperCase().replace(/[^A-Z0-9]+/g, '');

/** The member's name, birth date and ID as the payer has them, where they differ from the record. Never applied by itself. */
export function identityDifferences(member: Row, coverage: Row | null, sent: string, parsed: Parsed271): Proposal[] {
  const person = parsed.patient === 'dependent' && parsed.dependent ? parsed.dependent : parsed.subscriber; if (!person) return [];
  const out: Proposal[] = []; const add = (key: string, on: Proposal['on'], field: string, label: string, from: string, to: string) => { if (to && plain(from) !== plain(to)) out.push({ key, on, field, label, from: from || null, to, state: 'open' }); };
  add('last_name', 'member', 'last_name', 'Last name', str(member.last_name), str(person.lastName)); add('first_name', 'member', 'first_name', 'First name', str(member.first_name), str(person.firstName));
  if (person.dateOfBirth && day(member.date_of_birth) !== person.dateOfBirth) out.push({ key: 'date_of_birth', on: 'member', field: 'date_of_birth', label: 'Date of birth', from: day(member.date_of_birth), to: person.dateOfBirth, state: 'open' });
  if (parsed.patient === 'subscriber' && coverage && person.memberId) add('member_number', 'coverage', 'member_number_text', 'Member ID', str(coverage.member_number_text) || sent, person.memberId);
  return out;
}
/** An answer that is not about the question: another trace number, or another person altogether. */
export function belongsTo(sentTrace: string, traces: string[], differences: Proposal[]): boolean {
  if (traces.length && !traces.includes(sentTrace)) return false;
  const differs = new Set(differences.map((d) => d.key)); return !(differs.has('member_number') && (differs.has('date_of_birth') || differs.has('last_name')));
}
