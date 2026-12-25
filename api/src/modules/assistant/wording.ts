// How the assistant's steps and answers read on screen: what was done, in the past tense, and no long dashes.
const ODD: Record<string, string> = { get: 'Read', list: 'Read', open: 'Read', find: 'Looked for', search: 'Searched', look: 'Looked', read: 'Read', run: 'Ran', make: 'Made', send: 'Sent', take: 'Took', give: 'Gave', set: 'Set', put: 'Put', undo: 'Undid', begin: 'Began', choose: 'Chose', withdraw: 'Withdrew', write: 'Wrote', bring: 'Brought', pay: 'Paid', split: 'Split', build: 'Built', rebuild: 'Rebuilt', override: 'Overrode', tell: 'Told', say: 'Said', hold: 'Held', leave: 'Left', ask: 'Asked', submit: 'Submitted', stop: 'Stopped', plan: 'Planned', tag: 'Tagged', drop: 'Dropped', refer: 'Referred', ship: 'Shipped', reset: 'Reset', rewrite: 'Rewrote', draw: 'Drew', keep: 'Kept', let: 'Let', hide: 'Hid', resend: 'Resent', do: 'Did', log: 'Logged', skip: 'Skipped', scan: 'Scanned', pin: 'Pinned', unpin: 'Unpinned', map: 'Mapped', transfer: 'Transferred', overwrite: 'Overwrote', hand: 'Handed', show: 'Showed', bill: 'Billed' };
/** Verbs of our steps that simply take -ed. A title that starts with anything else (“Words behind a result”) is a thing to look at, not a command: a test names every title that fits neither. */
const REGULAR = new Set('unapprove require sync name code forward arrange color deny call draft select roll postpone black edit grant note sort accept acknowledge add allow amend answer apply approve assign attach audit block book cancel change charge check claim clear clock close co-sign collect combine comment compare complete confirm connect convert copy correct count create deactivate decide decline delete deliver describe detach discard disconnect dismiss download duplicate end enter exclude explain export extend file fill finalize finish follow hire import install invite issue join limit link load lock mark match merge mention move offer order pause place post prepare preview print propose publish react reactivate reassign rebill receive recheck record reject release remind remove rename reopen reorder replace report request reschedule resolve restore resume retire retry return reverse review revoke save schedule share sign start store suggest summarize suspend switch tick transcribe try turn type unblock unlock unmatch update upload use verify view void waive warn watch test text archive snooze star calculate propose rate rank reply reveal refresh register assemble generate translate certify enroll remember renew respond'.split(' '));
/** “See whether coverage is verified” is not “Seed”: the word after it says what was done. */
const SEE = /^see (whether|if)\b/i;
/** "Fill in a plan form" is a command; the list of steps says "Filled in a plan form". */
export function past(title: string): string {
  if (SEE.test(title)) return title.replace(SEE, 'Checked $1'); if (/^see\b/i.test(title)) return title.replace(/^see\b/i, 'Looked at');
  const m = /^([A-Za-z]+(?:-[a-z]+)*)(.*)$/s.exec(title); if (!m) return title; const w = m[1]!.toLowerCase(); if (/ed$/.test(w) && !['need', 'feed'].includes(w)) return title;
  if (!ODD[w] && !REGULAR.has(w)) return `Looked at ${/^[A-Z][a-z]/.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title}`;
  const done = ODD[w] ?? (/e$/.test(w) ? `${w}d` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ied` : `${w}ed`); return done[0]!.toUpperCase() + done.slice(1) + m[2]!;
}
/** A step that did not work, so that it never reads as done: “Tried to send a message”. */
export function tried(title: string): string {
  const w = /^[A-Za-z]+(?:-[a-z]+)*/.exec(title)?.[0]?.toLowerCase() ?? ''; const small = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);
  if (SEE.test(title) || /^see\b/i.test(title) || (!ODD[w] && !REGULAR.has(w))) return `Tried to ${small(past(title)).replace(/^looked at\b/, 'look at').replace(/^checked\b/, 'check')}`;
  return ODD[w] === 'Read' ? `Tried to read${title.slice(w.length)}` : `Tried to ${small(title)}`;
}
/** The owner wants no long dashes in what the assistant writes. */
export const noDash = (s: string): string => s.replace(/(\d)\s*—\s*(\d)/g, '$1 to $2').replace(/\s*—\s*/g, ', ').replace(/, ([,.;:?!])/g, '$1');
/** Words that say a person's gender. Without pronouns on the record they are a guess. */
export const GENDERED = /\b(she|her|hers|herself|he|him|his|himself|mr|mrs|ms|miss)\b/i;
export const noDashes = <T>(v: T): T => (typeof v === 'string' ? noDash(v) as T : Array.isArray(v) ? v.map(noDashes) as T : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noDashes(x)])) as T : v);
