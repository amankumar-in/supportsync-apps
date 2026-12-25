// Where each entry sits on the calendar. Pure functions, no React: tested in layout.test.ts.
//
// Timed entries in a column: entries that overlap form a cluster; inside a cluster each entry takes
// the first free lane, and then widens to the right over lanes that stay free for its whole length
// (the way Google Calendar lays out a busy morning). Nothing is ever fully hidden behind another.
//
// Banner rows (all-day and multi-day entries) and month weeks: each entry takes the first row that
// is free on every day it covers.

export interface Span { start: number; end: number }

export interface Placed<T> {
  item: T;
  /** Lane index inside the cluster, and how many lanes the cluster has. */
  lane: number;
  lanes: number;
  /** How many lanes the entry spans after widening. */
  spanLanes: number;
  /** Left edge and width in thousandths of the column. */
  left: number;
  width: number;
}

/**
 * Lays out timed entries in one column. `span` gives each entry's start and end in minutes from the
 * column's midnight (end exclusive). Very short entries are treated as at least `minLength` minutes
 * long so their titles stay readable and they do not sit on top of the next entry.
 */
export interface Overflow<T> { start: number; end: number; items: T[] }

/**
 * Like layoutColumn, but when a cluster needs more than maxLanes side by side, only the first
 * maxLanes - 1 lanes are drawn and the rest are gathered into an overflow ("+N") for that cluster,
 * so entries never shrink to unreadable slivers.
 */
export function layoutColumnCapped<T>(items: T[], span: (item: T) => Span, maxLanes: number, minLength = 20): { placed: Array<Placed<T>>; overflow: Array<Overflow<T>> } {
  const all = layoutColumn(items, span, minLength);
  const placed: Array<Placed<T>> = [];
  const groups = new Map<string, Overflow<T>>();
  // Lanes are numbered per cluster; group by the cluster's lane count and overlap to find each cluster.
  const clusters: Array<{ start: number; end: number; members: Array<Placed<T>> }> = [];
  for (const p of all) {
    const s = span(p.item); const end = Math.max(s.end, s.start + minLength);
    const c = clusters.find((x) => x.start < end && s.start < x.end && x.members[0]!.lanes === p.lanes);
    if (c) { c.members.push(p); c.start = Math.min(c.start, s.start); c.end = Math.max(c.end, end); } else clusters.push({ start: s.start, end, members: [p] });
  }
  for (const c of clusters) {
    const lanes = c.members[0]!.lanes;
    if (lanes <= maxLanes) { placed.push(...c.members); continue; }
    const keep = Math.max(1, maxLanes - 1);
    const width = 1000 / maxLanes;
    for (const p of c.members) {
      if (p.lane < keep) placed.push({ ...p, lanes: maxLanes, spanLanes: 1, left: Math.round(p.lane * width), width: Math.round(width) });
      else {
        const key = `${c.start}-${c.end}`;
        const g = groups.get(key) ?? { start: c.start, end: c.end, items: [] };
        g.items.push(p.item); groups.set(key, g);
      }
    }
  }
  return { placed, overflow: [...groups.values()] };
}

export function layoutColumn<T>(items: T[], span: (item: T) => Span, minLength = 20): Array<Placed<T>> {
  const rows = items
    .map((item) => { const s = span(item); return { item, start: s.start, end: Math.max(s.end, s.start + minLength) }; })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Array<Placed<T>> = [];
  let cluster: typeof rows = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const laneEnds: number[] = [];
    const laneOf = new Map<(typeof rows)[number], number>();
    for (const row of cluster) {
      let lane = laneEnds.findIndex((end) => end <= row.start);
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(row.end); } else laneEnds[lane] = row.end;
      laneOf.set(row, lane);
    }
    const lanes = laneEnds.length;
    for (const row of cluster) {
      const lane = laneOf.get(row)!;
      // Widen to the right while no other entry in the cluster uses that lane during this entry's time.
      let spanLanes = 1;
      for (let next = lane + 1; next < lanes; next++) {
        const blocked = cluster.some((other) => other !== row && laneOf.get(other) === next && other.start < row.end && row.start < other.end);
        if (blocked) break;
        spanLanes++;
      }
      const left = Math.round((lane / lanes) * 1000);
      // Like Google Calendar, an entry that is not the last in its row overlaps its right neighbour a
      // little so that titles get more room; the neighbour is drawn above it.
      const rawWidth = (spanLanes / lanes) * 1000;
      // Side by side, never on top: the words of one entry end where the next one begins.
      const width = Math.round(rawWidth);
      out.push({ item: row.item, lane, lanes, spanLanes, left, width });
    }
    cluster = [];
  };
  for (const row of rows) {
    if (row.start >= clusterEnd) { flush(); clusterEnd = -Infinity; }
    cluster.push(row);
    clusterEnd = Math.max(clusterEnd, row.end);
  }
  flush();
  return out;
}

export interface Banner<T> { item: T; first: number; last: number; row: number; startsBefore: boolean; endsAfter: boolean }

/**
 * Packs entries that cover whole days into rows. `range` gives each entry's first and last day as
 * indexes into the visible days (they may fall outside 0..days-1; they are clipped and flagged).
 */
export function packBanners<T>(items: T[], range: (item: T) => { first: number; last: number }, days: number, order?: (a: T, b: T) => number): Array<Banner<T>> {
  const rows: boolean[][] = [];
  const sorted = items
    .map((item) => ({ item, ...range(item) }))
    .filter((r) => r.last >= 0 && r.first <= days - 1)
    .sort((a, b) => a.first - b.first || (b.last - b.first) - (a.last - a.first) || (order ? order(a.item, b.item) : 0));
  const out: Array<Banner<T>> = [];
  for (const r of sorted) {
    const first = Math.max(0, r.first); const last = Math.min(days - 1, r.last);
    let row = 0;
    for (; ; row++) {
      rows[row] ??= Array.from({ length: days }, () => false);
      let free = true;
      for (let d = first; d <= last; d++) if (rows[row]![d]) { free = false; break; }
      if (free) break;
    }
    for (let d = first; d <= last; d++) rows[row]![d] = true;
    out.push({ item: r.item, first, last, row, startsBefore: r.first < 0, endsAfter: r.last > days - 1 });
  }
  return out;
}

/**
 * For a month week with room for `maxRows` rows: which banners are shown and how many entries are
 * hidden on each day (shown as "+N more"). When something is hidden the last row is given to the
 * "+N more" link.
 */
export function visibleBanners<T>(banners: Array<Banner<T>>, days: number, maxRows: number): { shown: Array<Banner<T>>; hidden: number[] } {
  const perDay = Array.from({ length: days }, () => 0);
  for (const b of banners) for (let d = b.first; d <= b.last; d++) perDay[d]!++;
  const needsMore = perDay.some((count) => count > maxRows);
  const limit = needsMore ? Math.max(0, maxRows - 1) : maxRows;
  const shown = banners.filter((b) => b.row < limit);
  const hidden = Array.from({ length: days }, () => 0);
  for (const b of banners) if (b.row >= limit) for (let d = b.first; d <= b.last; d++) hidden[d]!++;
  return { shown, hidden };
}

/** Rounds minutes to the nearest step (15 minutes by default). */
export const snap = (minutes: number, step = 15) => Math.round(minutes / step) * step;
/** Rounds down to the step. */
export const snapDown = (minutes: number, step = 15) => Math.floor(minutes / step) * step;
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
