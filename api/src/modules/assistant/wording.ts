// How the assistant's steps and answers read on screen: what was done, in the past tense, and no long dashes.
const ODD: Record<string, string> = { get: 'Read', list: 'Read', open: 'Read', find: 'Looked for', search: 'Searched', look: 'Looked', read: 'Read', run: 'Ran', make: 'Made', send: 'Sent', take: 'Took', give: 'Gave', set: 'Set', put: 'Put', undo: 'Undid', begin: 'Began', choose: 'Chose', withdraw: 'Withdrew', write: 'Wrote', bring: 'Brought', pay: 'Paid', split: 'Split', build: 'Built', rebuild: 'Rebuilt', override: 'Overrode', tell: 'Told', say: 'Said', hold: 'Held', leave: 'Left', ask: 'Asked', submit: 'Submitted', stop: 'Stopped', plan: 'Planned', tag: 'Tagged', drop: 'Dropped', refer: 'Referred', ship: 'Shipped', reset: 'Reset', begin_: 'Began' };
/** "Fill in a plan form" is a command; the list of steps says "Filled in a plan form". */
export function past(title: string): string {
  const m = /^([A-Za-z]+)(.*)$/s.exec(title); if (!m) return title; const w = m[1]!.toLowerCase(); if (/ed$/.test(w) && !['need', 'feed'].includes(w)) return title;
  const done = ODD[w] ?? (/e$/.test(w) ? `${w}d` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ied` : `${w}ed`); return done[0]!.toUpperCase() + done.slice(1) + m[2]!;
}
/** The owner wants no long dashes in what the assistant writes. */
export const noDash = (s: string): string => s.replace(/(\d)\s*—\s*(\d)/g, '$1 to $2').replace(/\s*—\s*/g, ', ').replace(/, ([,.;:?!])/g, '$1');
/** Words that say a person's gender. Without pronouns on the record they are a guess. */
export const GENDERED = /\b(she|her|hers|herself|he|him|his|himself|mr|mrs|ms|miss)\b/i;
export const noDashes = <T>(v: T): T => (typeof v === 'string' ? noDash(v) as T : Array.isArray(v) ? v.map(noDashes) as T : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noDashes(x)])) as T : v);
