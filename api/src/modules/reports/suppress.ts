// The one rule for small numbers. Every report, dashboard or list whose readers may not see the people behind a number asks here.
//
// Source: DHCS Data De-Identification Guidelines, version 2.2 (December 2022), pages 15, 19 to 20 and 40 to 41, and the CalHHS edition, section 4.4.
//   - A number derived from 1 to 10 people is not shown. Zero is shown: something that did not happen points to nobody.
//   - A rate, average or amount that rests on a number not shown is not shown either.
//   - When a total stands beside it, more numbers are left out until nobody can subtract their way back: at least two in each row and column,
//     and one more while the ones left out add up to fewer than 11 or are all 3 or less.
//   - The reader is not told which numbers were small and which were left out with them. Only the agency's own log says so.
// The threshold may be raised, never lowered.

export const MIN_SUPPRESSION_THRESHOLD = 11;
export const SUPPRESSION_SOURCE = 'DHCS Data De-Identification Guidelines, version 2.2, December 2022';
/** The words under every table with numbers left out (the guidelines, page 41). */
export const NOT_SHOWN = 'Not shown';
export const NOT_SHOWN_NOTE = 'Values are not shown to protect confidentiality of the individuals summarized in the data.';

export function suppressionThreshold(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > MIN_SUPPRESSION_THRESHOLD ? Math.min(n, 1000) : MIN_SUPPRESSION_THRESHOLD;
}

export const isSmall = (count: number | null | undefined, threshold: number) => typeof count === 'number' && count > 0 && count < threshold;

export type Reason = 'small' | 'with_small' | 'derived' | 'differencing';
/** One sum a reader can do: the parent is the total of its children. `open` when some children are not on the page, so that nothing can be subtracted. */
export interface SumLine { parent: string; children: string[]; open?: boolean }

/**
 * Which numbers are not shown. `people` has the people behind each number; `unsafe` adds numbers that are too telling for another reason
 * (39 of 40 accepted says that one was not).
 */
export function protect(people: Map<string, number>, lines: SumLine[], threshold: number, unsafe: ReadonlySet<string> = new Set()): Map<string, Reason> {
  const hidden = new Map<string, Reason>();
  for (const [id, n] of people) if (isSmall(n, threshold) || unsafe.has(id)) hidden.set(id, 'small');
  const size = (id: string) => people.get(id) ?? 0;
  const closed = lines.filter((l) => !l.open).map((l) => ({ parent: l.parent, children: l.children.filter((c) => people.has(c)) })).filter((l) => l.children.length && people.has(l.parent));
  const smallestShown = (ids: string[]) => ids.filter((id) => !hidden.has(id) && size(id) > 0).sort((a, b) => size(a) - size(b))[0];
  for (let changed = true; changed;) {
    changed = false;
    for (const { parent, children } of closed) {
      const out = children.filter((c) => hidden.has(c)); let more: string | undefined;
      if (hidden.has(parent)) { if (!out.length) more = smallestShown(children); }
      else if (out.length && (out.length < 2 || out.reduce((s, c) => s + size(c), 0) < threshold || out.every((c) => size(c) <= 3))) more = smallestShown(children) ?? parent;
      if (more) { hidden.set(more, 'with_small'); changed = true; }
    }
  }
  return hidden;
}

/** The rule for a table `counts[row][column]` that is shown with its totals; null means the cell does not exist. */
export function suppressGrid(counts: Array<Array<number | null>>, threshold: number): boolean[][] {
  const columns = Math.max(0, ...counts.map((row) => row.length)); const people = new Map<string, number>(); const lines: SumLine[] = [];
  const add = (id: string, n: number) => people.set(id, (people.get(id) ?? 0) + n);
  counts.forEach((row, r) => row.forEach((n, c) => { if (n === null || n === undefined) return; add(`${r}:${c}`, n); add(`${r}:t`, n); add(`t:${c}`, n); add('t:t', n); }));
  const rows = counts.map((_, r) => r); const cols = Array.from({ length: columns }, (_, c) => c);
  if (columns > 1) for (const r of [...rows, 't']) lines.push({ parent: `${r}:t`, children: cols.map((c) => `${r}:${c}`) });
  for (const c of columns > 1 ? [...cols, 't'] : cols) lines.push({ parent: `t:${c}`, children: rows.map((r) => `${r}:${c}`) });
  const hidden = protect(people, lines, threshold);
  return counts.map((row, r) => row.map((_, c) => hidden.has(`${r}:${c}`)));
}

/** The same rule for a plain list of groups with one total. */
export const suppressList = (counts: Array<number | null>, threshold: number): boolean[] => suppressGrid(counts.map((value) => [value]), threshold).map((row) => row[0]!);
