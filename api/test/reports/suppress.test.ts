// Hiding small numbers in reports that leave the agency.
import { describe, expect, it } from 'vitest';
import { MIN_SUPPRESSION_THRESHOLD, suppressGrid, suppressList, suppressionThreshold } from '../../src/modules/reports/suppress.js';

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
  it('does not add a cell when two are already hidden', () => {
    expect(suppressList([3, 5, 40], 11)).toEqual([true, true, false]);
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
    // The first row has only one cell, so nothing in that row can be worked out; the column and the second row still need a partner.
    expect(suppressGrid([[4, null], [20, 30]], 11)).toEqual([[true, false], [true, true]]);
  });
  it('lets the threshold be raised but never lowered below 11', () => {
    expect(MIN_SUPPRESSION_THRESHOLD).toBe(11);
    expect(suppressionThreshold(5)).toBe(11);
    expect(suppressionThreshold(undefined)).toBe(11);
    expect(suppressionThreshold(20)).toBe(20);
    expect(suppressList([15], 20)).toEqual([true]);
  });
});
