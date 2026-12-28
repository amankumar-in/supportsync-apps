// Words that Operators type into announcements, answers and playbooks. They are read by many people, so nothing in them may name a member: a number that identifies somebody is refused
// before it is saved. The same check as for incidents (operations.ts). Precedent: the data loss rules of Google Workspace, which stop a message with a Social Security number.
import { fieldError } from '../../../lib/errors.js';

const NUMBERS = [/\b\d{3}-?\d{2}-?\d{4}\b/, /\b9\d{7}[A-Z]\b/i];
export function noPerson(field: string, text: string | null | undefined): void { if (text && NUMBERS.some((r) => r.test(text))) throw fieldError(field, 'Take out the number that identifies a person.'); }
/** For what staff of agencies read: an email address belongs in no announcement either. */
export function noPersonOrMail(field: string, text: string | null | undefined): void { noPerson(field, text); if (text && /[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) throw fieldError(field, 'Take out the email address.'); }
/** An address in the app, or a page of an official site. Never a script and never a page without encryption. */
export const isLink = (v: string): boolean => /^\/[a-z0-9/_:.-]*(\?[a-z0-9=&_%.-]*)?$/i.test(v) && !v.startsWith('//') ? true : /^https:\/\//i.test(v) && URL.canParse(v) && !new URL(v).username;
