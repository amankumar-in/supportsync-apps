// What stands as one line in "Waiting for you": the same work for several members, and several pieces of work of one member.
// Precedents: Linear's grouped issues and Front's bundled conversations: a count on the line, the pieces one press away.
/** `members` is set where the title does not say how many they are. */
export interface Bundle<T> { key: string; title: string; member: string | null; members?: number; items: T[] }
export type Line<T> = T | Bundle<T>;
export const isBundle = <T>(line: Line<T>): line is Bundle<T> => 'items' in (line as object);

interface Piece { key: string; section: string; title: string; who: string | null; row: Record<string, unknown> }

/** The work of a line without its member: "Contact Alma Rivera" and "Contact Walter Greene" are the same work. */
const work = (i: Piece) => `${i.section}:${i.who ? i.title.split(i.who).join('\u0000') : i.title}`;
const memberOf = (i: Piece) => (i.row.member_id ? String(i.row.member_id) : null);

/** One line for several members says what is true of all of them: a count in the shared words ("1 charge on hold") is each member's own,
 *  so it reads "1 charge on hold each" and nobody takes it for the sum. */
const each = (title: string) => (/(^|[\s:(])\d+ [a-z]/.test(title) && !/\beach\b/.test(title) ? `${title} each` : title);

export function bundle<T extends Piece>(rows: T[]): Array<Line<T>> {
  const same = new Map<string, T[]>(); for (const i of rows) if (i.who) same.set(work(i), [...(same.get(work(i)) ?? []), i]);
  // Three members or more with one and the same piece of work.
  const shared = new Map([...same].filter(([, list]) => new Set(list.map(memberOf)).size >= 3));
  const left = rows.filter((i) => !shared.has(work(i)));
  const theirs = new Map<string, T[]>(); for (const i of left) { const m = memberOf(i); if (m && i.who) theirs.set(m, [...(theirs.get(m) ?? []), i]); }
  const done = new Set<string>(); const out: Array<Line<T>> = [];
  for (const i of rows) {
    const list = shared.get(work(i));
    if (list) {
      if (done.has(work(i))) continue; done.add(work(i)); const n = new Set(list.map(memberOf)).size;
      const named = Boolean(i.who && i.title.includes(i.who));
      out.push({ key: `w:${work(i)}`, title: named ? i.title.split(i.who!).join(`${n} members`) : each(i.title), member: null, members: named ? undefined : n, items: list }); continue;
    }
    const m = memberOf(i); const mine = m && i.who ? theirs.get(m)! : null;
    if (!mine || mine.length < 2) { out.push(i); continue; }
    if (done.has(m!)) continue; done.add(m!);
    out.push({ key: `m:${m}`, title: i.title, member: i.who, items: mine });
  }
  return out;
}
