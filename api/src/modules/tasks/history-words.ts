// What the product itself did to a task, in plain words. The audit trail keeps each line as it was written; only what the task shows is reworded, so old lines read the same way as new ones.
const PLAIN: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^Escalated: told (.+), the (backup|supervisor)$/, (m) => `${m[1]}, the ${m[2]}, was told that this is late`],
  [/^Escalated: no one to tell$/, () => 'This is late, and there was nobody to tell'],
  [/^Escalated: told (.+)$/, (m) => `${m[1]} ${m[1]!.includes(' and ') ? 'were' : 'was'} told that this is late`],
  [/^Not escalated: no (backup|supervisor) to notify$/, (m) => `This is late, and there was no ${m[1]} to tell`],
];
/** A line of a task's history: a reworded one carries no name before it. */
export function plainHistory<T extends { summary?: string | null; user_name?: string | null }>(entry: T): T {
  for (const [shape, words] of PLAIN) { const m = entry.summary ? shape.exec(entry.summary) : null; if (m) return { ...entry, user_name: '', summary: words(m) }; }
  return entry;
}
