// The decisions behind the exclusion checks and the credential lookups, without a database or a screen. The server asks here before it saves anything.
import { SOURCES, type Match, type Source } from './lists.js';

const has = (s: unknown): s is string => typeof s === 'string' && s.trim() !== '';
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5);

// ---------- Exclusion checks ----------
export type SavedResult = 'no_match' | 'possible_match' | 'confirmed_match' | 'not_a_match' | 'could_not_check';
export interface SavedCheck { list: Source; result: SavedResult; proofId: string | null; checkedAt: string; reviewedBy?: string | null; note?: string | null }

/** One saved check passes only with proof. "Not the same person" also needs who decided it and why. */
export const checkPasses = (c: SavedCheck | undefined): boolean => Boolean(c && has(c.proofId) && (c.result === 'no_match' || (c.result === 'not_a_match' && has(c.reviewedBy) && has(c.note))));
export type HiringStatus = 'clear' | 'on_hold' | 'blocked' | 'not_finished';
/** Pass every saved check of the person, old and new. A newer "no match" never lifts a hold: only a decision on the check that caused it does. */
export function hiringStatus(checks: SavedCheck[], lists: Source[] = SOURCES): HiringStatus {
  if (checks.some((c) => c.result === 'confirmed_match')) return 'blocked';
  if (checks.some((c) => c.result === 'possible_match')) return 'on_hold';
  const newest = (l: Source) => checks.filter((c) => c.list === l && c.result !== 'could_not_check').sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt))[0];
  return lists.every((l) => checkPasses(newest(l))) ? 'clear' : 'not_finished';
}

/** OIG's own site can confirm who somebody is, so its page is asked for unless every birth date differs. SAM.gov and Medi-Cal cannot, so there a reason is enough unless a birth date is the same. */
export const needsPage = (list: Source, m: Array<Pick<Match, 'birthDate'>>): boolean => !m.length || m.some((x) => x.birthDate === 'same') || (list === 'oig' && !m.every((x) => x.birthDate === 'different'));
/** The reason to refuse a decision on a match, or null when it can be saved. */
export function whyNotReview(check: { list: Source; personId: string; result: SavedResult }, d: { result: string; note: string; reviewerId: string; canManage: boolean; isDirector: boolean; matches: Array<Pick<Match, 'birthDate'>>; pages: number }): string | null {
  if (!d.canManage) return 'You need the credentialing permission to review a possible match.';
  if (d.reviewerId === check.personId) return 'You can’t review a possible match on your own name. Another staff member must review it.';
  if (d.result !== 'not_a_match' && d.result !== 'confirmed_match') return 'Choose a result.';
  const correcting = check.result === 'confirmed_match' && d.result === 'not_a_match';
  if (correcting && !d.isDirector) return 'Only the director or administrator can correct this.';
  if (!correcting && check.result !== 'possible_match') return 'This match was already settled.';
  if (!has(d.note)) return 'Reason is required.';
  if (needsPage(check.list, d.matches) && !d.pages) return 'Add the page that shows the answer.';
  return null;
}
/** The reason to refuse a result that a person looked up on the official site, or null. */
export function whyNotHandCheck(d: { list: Source; result: string; personId: string; checkerId: string; names: number; pages: number }): string | null {
  if (d.list === 'medical') return 'Medi-Cal has no search page. Its list has to be loaded instead.';
  if (d.checkerId === d.personId) return 'You can’t check your own name. Another staff member must do it.';
  if (d.result !== 'no_match' && d.result !== 'possible_match') return 'Choose what the page said.';
  const need = d.result === 'no_match' ? Math.max(1, d.names) : 1; if (d.pages >= need) return null;
  return need > 1 ? `Add ${need} pages, one for each name.` : 'Add the screenshot or PDF first.';
}
/** After a recheck: whether HR has to look again. `settled` holds the codes of the records that HR already said are somebody else. A new or changed record, or one with the same birth date, always goes to HR. */
export const needsReview = (matches: Array<Pick<Match, 'birthDate'>>, codes: string[], settled: Set<string>): boolean => matches.some((m, i) => m.birthDate === 'same' || !settled.has(codes[i]!));

// ---------- Licenses and certifications ----------
export type Answer = 'current' | 'expired' | 'discipline' | 'not_found';
export type LookupState = 'done' | 'current' | 'on_file' | 'expired' | 'hr_review' | 'not_found' | 'missing_evidence';
export interface LookupItem { kind: 'lookup' | 'upload' | 'date'; numberLabel?: string | null; expires: boolean; hasDiscipline: boolean; pagesNeeded: number; askName: boolean }
export interface LookupSaved { answer?: string | null; number?: string | null; expires?: string | null; done?: string | null; name?: string | null; pages: number }
/** What a saved credential amounts to, or why it cannot be saved. */
export function credentialCheck(item: LookupItem, v: LookupSaved, who: { today: string; checkerId: string; personId: string }): { error: string; field?: string } | { state: LookupState } {
  const no = (error: string, field?: string) => ({ error, field });
  if (who.checkerId === who.personId) return no('You can’t check your own credential. Another staff member must do it.');
  if (item.kind === 'date') { if (v.pages) return no('Only the date is kept here. No file.'); if (!has(v.done)) return no('Date is required.', 'done'); return days(who.today, v.done) > 0 ? no('That date hasn’t happened yet.', 'done') : { state: 'done' }; }
  if (item.askName && !has(v.name)) return no('Name is required.', 'name');
  if (item.kind === 'lookup') {
    if (!has(v.answer) || !['current', 'expired', 'not_found', ...(item.hasDiscipline ? ['discipline'] : [])].includes(v.answer)) return no('Choose what the page said.', 'answer');
    if (v.answer === 'current' && !has(v.number)) return no(`${item.numberLabel ?? 'Number'} is required.`, 'number');
    if (v.answer === 'current' && item.expires && !has(v.expires)) return no('Expiration date is required.', 'expires');
  }
  if (has(v.expires) && days(who.today, v.expires) < 0 && !['expired', 'not_found', 'discipline'].includes(v.answer ?? '')) return no('That date has passed.', 'expires');
  if (v.answer === 'expired') return { state: 'expired' };
  if (v.answer === 'discipline') return { state: 'hr_review' };
  if (v.answer === 'not_found') return { state: 'not_found' };
  if (v.pages < item.pagesNeeded) return { state: 'missing_evidence' };
  return { state: item.kind === 'lookup' ? 'current' : 'on_file' };
}

// ---------- The key of SAM.gov ----------
/** SAM.gov takes a key back after 90 days. */
export const KEY_DAYS = 90; export const KEY_REPLACE_AFTER = 75;
/** On day 75, then every 3 days until it is replaced. */
export const keyReminderDue = (made: string, today: string): boolean => { const n = days(made, today); return n >= KEY_REPLACE_AFTER && (n - KEY_REPLACE_AFTER) % 3 === 0; };
/** 60 days before the account ends, then every week. */
export const accountReminderDue = (ends: string, today: string): boolean => { const left = days(today, ends); return left <= 60 && (60 - left) % 7 === 0; };
