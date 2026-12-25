// The two rules of progress: what counts as watched, and what counts as finished. No database here, so that they can be checked alone.
export type Range = [number, number];

/** Puts overlapping and touching pieces of playing time together, cut to the length of the video. */
export function merge(ranges: Range[], length: number): Range[] {
  const sorted = ranges.map(([a, b]): Range => [Math.max(0, a), Math.min(length, b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const [a, b] of sorted) { const last = out.at(-1); if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}
export const played = (ranges: Range[]): number => ranges.reduce((sum, [a, b]) => sum + b - a, 0);
/** Watched is 90 percent of actual playing time, so dragging to the end does not count. */
export const isWatched = (ranges: Range[], length: number): boolean => length > 0 && played(ranges) >= length * 0.9;

export interface Question { q: Record<string, string>; a: Array<{ ok?: number | boolean; t: Record<string, string>; why?: Record<string, string> }> }
/** Every question needs its right answer. */
export const grade = (questions: Question[], answers: number[]) => {
  const results = questions.map((question, i) => { const picked = question.a[answers[i] ?? -1]; return { right: Boolean(picked?.ok), why: picked?.why ?? null }; });
  return { passed: results.length === questions.length && results.every((r) => r.right), results };
};
