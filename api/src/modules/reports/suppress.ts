// Small-number suppression for reports that leave the agency.
//
// A cell that counts between 1 and (threshold - 1) people is hidden, because a very small group can
// point to one person. Hiding one cell is not enough when a total is shown next to it (the hidden
// number is the total minus the rest), so a second cell in the same row or column is hidden too.
//
// The product scope sets the threshold at 11 and says it may be raised but never lowered; the scope
// also marks the figure "to verify with counsel", so the setting is shown to agencies as not confirmed.

export const MIN_SUPPRESSION_THRESHOLD = 11;

export function suppressionThreshold(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > MIN_SUPPRESSION_THRESHOLD ? Math.min(n, 1000) : MIN_SUPPRESSION_THRESHOLD;
}

export const isSmall = (count: number | null | undefined, threshold: number) => typeof count === 'number' && count > 0 && count < threshold;

/**
 * Which cells of a table of counts must be hidden. `counts[row][column]`; null means the cell does
 * not exist. Rows and columns are assumed to be shown with their totals.
 */
export function suppressGrid(counts: Array<Array<number | null>>, threshold: number): boolean[][] {
  const hidden = counts.map((row) => row.map((value) => isSmall(value, threshold)));
  const columns = Math.max(0, ...counts.map((row) => row.length));

  const hideOneMore = (cells: Array<[number, number]>): boolean => {
    const present = cells.filter(([r, c]) => counts[r]?.[c] !== null && counts[r]?.[c] !== undefined);
    if (present.length < 2) return false;
    const hiddenCells = present.filter(([r, c]) => hidden[r]![c]);
    if (hiddenCells.length !== 1) return false;
    // Hide the smallest remaining cell; a cell with people in it is preferred over an empty one.
    const open = present.filter(([r, c]) => !hidden[r]![c]).sort((a, b) => {
      const va = counts[a[0]]![a[1]]!;
      const vb = counts[b[0]]![b[1]]!;
      return Number(va === 0) - Number(vb === 0) || va - vb;
    });
    const pick = open[0];
    if (!pick) return false;
    hidden[pick[0]]![pick[1]] = true;
    return true;
  };

  for (let pass = 0; pass < 50; pass += 1) {
    let changed = false;
    if (columns > 1) for (let r = 0; r < counts.length; r += 1) changed = hideOneMore(counts[r]!.map((_, c) => [r, c] as [number, number])) || changed;
    for (let c = 0; c < columns; c += 1) changed = hideOneMore(counts.map((_, r) => [r, c] as [number, number])) || changed;
    if (!changed) break;
  }
  return hidden;
}

/** The same rule for a plain list of groups with one total. */
export function suppressList(counts: Array<number | null>, threshold: number): boolean[] {
  return suppressGrid(counts.map((value) => [value]), threshold).map((row) => row[0]!);
}
