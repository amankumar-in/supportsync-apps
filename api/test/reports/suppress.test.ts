// Hiding small numbers in reports that leave the agency.
import { describe, expect, it } from 'vitest';
import { MIN_SUPPRESSION_THRESHOLD, protect, type SumLine, suppressGrid, suppressList, suppressionThreshold } from '../../src/modules/reports/suppress.js';

describe('small-number suppression', () => {
  it('hides counts from 1 to 10 and leaves 0 and 11 alone', () => {
    expect(suppressList([0, 1, 10, 11, 250, 3], 11)).toEqual([false, true, true, false, false, true]);
  });
  it('hides one more cell when a single hidden cell could be worked out from the total', () => {
    // 4 is hidden; with the total shown it would be total minus the rest, so the next smallest (12) is hidden too.
    expect(suppressList([40, 4, 12, 30], 11)).toEqual([false, true, true, false]);
  });
  it('prefers hiding a cell with people in it over an empty cell', () => {
    expect(suppressList([0, 4, 25], 11)).toEqual([false, true, true]);
  });
  it('adds one more while the hidden ones add up to fewer than 11, or are all 3 or less', () => {
    expect(suppressList([3, 5, 40], 11)).toEqual([true, true, true]);
    expect(suppressList([3, 3, 3, 3, 40], 11)).toEqual([true, true, true, true, true]);
    expect(suppressList([6, 5, 40], 11)).toEqual([true, true, false]);
  });
  it('leaves a list with nothing small untouched', () => {
    expect(suppressList([11, 20, 0], 11)).toEqual([false, false, false]);
  });
  it('protects rows and columns of a table together', () => {
    const hidden = suppressGrid([
      [5, 20, 30],
      [15, 25, 35],
      [40, 45, 50],
    ], 11);
    // Row 1: 5 is small, so 20 goes too. Column 1 then has one hidden cell (5), so 15 goes; column 2 has one (20), so 25 goes.
    expect(hidden).toEqual([
      [true, true, false],
      [true, true, false],
      [false, false, false],
    ]);
    // Every row and every column now has either no hidden cell or at least two.
    for (const row of hidden) expect([0, 2, 3]).toContain(row.filter(Boolean).length);
    for (let c = 0; c < 3; c += 1) expect([0, 2, 3]).toContain(hidden.filter((row) => row[c]).length);
  });
  it('treats missing cells as not there', () => {
    // The first row has only one cell. The 20 below it goes too, and with it the total of its row, so 30 can stay.
    expect(suppressGrid([[4, null], [20, 30]], 11)).toEqual([[true, false], [true, false]]);
  });
  it('lets the threshold be raised but never lowered below 11', () => {
    expect(MIN_SUPPRESSION_THRESHOLD).toBe(11);
    expect(suppressionThreshold(5)).toBe(11);
    expect(suppressionThreshold(undefined)).toBe(11);
    expect(suppressionThreshold(20)).toBe(20);
    expect(suppressList([15], 20)).toEqual([true]);
  });
});

/** A reader with pen and paper: every sum on the page is an equation, every number left out an unknown. Returns the unknowns that can be worked out. */
function workedOut(people: Map<string, number>, lines: SumLine[], hidden: ReadonlySet<string>): string[] {
  const unknown = [...hidden]; const at = new Map(unknown.map((id, i) => [id, i])); const rows: number[][] = [];
  for (const l of lines) { const row = unknown.map(() => 0); if (at.has(l.parent)) row[at.get(l.parent)!]! -= 1; for (const c of l.children) if (people.has(c) && at.has(c)) row[at.get(c)!]! += 1; if (row.some(Boolean)) rows.push(row); }
  let r = 0;
  for (let c = 0; c < unknown.length && r < rows.length; c += 1) {
    const p = rows.findIndex((row, i) => i >= r && Math.abs(row[c]!) > 1e-9); if (p < 0) continue; [rows[r], rows[p]] = [rows[p]!, rows[r]!]; const lead = rows[r]![c]!; rows[r] = rows[r]!.map((x) => x / lead);
    rows.forEach((row, i) => { if (i !== r && Math.abs(row[c]!) > 1e-9) { const f = row[c]!; rows[i] = row.map((x, k) => x - f * rows[r]![k]!); } }); r += 1;
  }
  return rows.filter((row) => row.filter((x) => Math.abs(x) > 1e-9).length === 1).map((row) => unknown[row.findIndex((x) => Math.abs(x) > 1e-9)]!);
}
/** A table with its totals, up to two levels of rows, from a repeatable random source. */
function table(seed: number): { people: Map<string, number>; lines: SumLine[] } {
  let s = seed * 7919; const next = (n: number) => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  const people = new Map<string, number>(); const lines: SumLine[] = []; const cols = Array.from({ length: 1 + next(4) }, (_, i) => `c${i}`); const groups = Array.from({ length: 1 + next(4) }, (_, i) => `g${i}`); const deep = next(2) === 1;
  const leaves = deep ? groups.flatMap((g) => Array.from({ length: 1 + next(3) }, (_, i) => `${g}/${i}`)) : groups;
  for (const l of leaves) for (const c of cols) { const n = next(3) === 0 ? next(11) : next(4) === 0 ? 0 : next(120); for (const row of new Set([l, l.split('/')[0]!, 'all'])) for (const col of [c, 'sum']) people.set(`${row}|${col}`, (people.get(`${row}|${col}`) ?? 0) + n); }
  for (const c of [...cols, 'sum']) { lines.push({ parent: `all|${c}`, children: groups.map((g) => `${g}|${c}`) }); if (deep) for (const g of groups) lines.push({ parent: `${g}|${c}`, children: leaves.filter((l) => l.startsWith(`${g}/`)).map((l) => `${l}|${c}`) }); }
  for (const r of new Set([...leaves, ...groups, 'all'])) lines.push({ parent: `${r}|sum`, children: cols.map((c) => `${r}|${c}`) });
  return { people, lines };
}
describe('nobody can work a small number out', () => {
  const tries = Array.from({ length: 400 }, (_, i) => table(i + 1));
  const leaks = (rule: (t: ReturnType<typeof table>) => ReadonlySet<string>) => tries.filter((t) => { const hidden = rule(t); const found = workedOut(t.people, t.lines, hidden); return [...t.people].some(([id, n]) => n > 0 && n < 11 && (!hidden.has(id) || found.includes(id))); }).length;
  it('in 400 tables with their totals', () => { expect(leaks((t) => new Set(protect(t.people, t.lines, 11).keys()))).toBe(0); });
  // The same check has to catch a rule that is broken on purpose, or it proves nothing.
  it('notices a rule that hides only the small numbers', () => { expect(leaks((t) => new Set([...t.people].filter(([, n]) => n > 0 && n < 11).map(([id]) => id)))).toBeGreaterThan(50); });
  it('notices a rule that forgets the totals of the rows', () => { expect(leaks((t) => new Set(protect(t.people, t.lines.filter((l) => !l.parent.endsWith('|sum')), 11).keys()))).toBeGreaterThan(20); });
  it('notices a rule that forgets the groups inside a group', () => { expect(leaks((t) => new Set(protect(t.people, t.lines.filter((l) => l.parent.startsWith('all')), 11).keys()))).toBeGreaterThan(20); });
  it('notices a rule that lets a 10 through', () => { expect(leaks((t) => new Set(protect(t.people, t.lines, 10).keys()))).toBeGreaterThan(5); });
});
