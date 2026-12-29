// What waits for an Operator, gathered from every part of the console into one list. A part adds its own source here and the list on Today, the count in the
// menu and the morning brief follow by themselves. Precedents: Linear's inbox (one list, one next step each) and Stripe's "Things to do" on its home page.
import { logFailure } from '../../../lib/errors.js';
import { addDays } from '../../../lib/agency-date.js';
import { type Operator, worksOnAgencies } from '../access.js';

/** `now`: this person has to act. `week`: due in the next seven days. `agency`: the agency has to act. `approval`: a second person has to decide. `later`: it has a date further away, such as a package that ends in two months. */
export type WaitingGroup = 'now' | 'week' | 'agency' | 'approval' | 'later';
export interface Waiting {
  /** Stable while the cause is the same, so that the list does not jump. */ key: string; group: WaitingGroup; title: string; /** One line: why it matters, or what happens if nobody acts. Never a member. */ why?: string | null;
  /** The page where it is settled. */ to: string; agencyId?: string | null; agency?: string | null; due?: string | null; since?: Date | string | null; /** Who does it, by name. */ owner?: string | null; /** The user of that person. With it, whoever covers for them sees the item as their own. */ ownerId?: string | null;
  /** Whether that is the person who looks. Worked out from `ownerId` when it is not given: what belongs to nobody is everybody's. */ mine?: boolean; tone?: 'bad' | 'warn' | null; /** About the person's own account, so also shown to an Operator of one agency. */ personal?: boolean;
}
interface Source { /** What this part is called when it cannot be read: "Could not be loaded: Health alerts". */ label?: string; /** The permission that is needed to settle it; `a|b` for either. */ needs?: string; read: (o: Operator) => Promise<Waiting[]> }
const sources = new Map<string, Source>();
/** Called once by each part when its file loads. */
export function addWaiting(key: string, source: Source): void { sources.set(key, source); }

/** An Operator for whom this person covers today (work/team.ts). It gives no permission: it only makes the away person's items their own. */
export interface Covered { id: string; name: string; until: string; /** Permissions of the away person that this one lacks, in words. */ lacks: string[] }
let covered: (o: Operator) => Promise<Covered[]> = async () => [];
export function coversFrom(read: typeof covered): void { covered = read; }
export const coveredBy = (o: Operator): Promise<Covered[]> => covered(o);

export const mayAny = (o: Pick<Operator, 'can'>, needs?: string): boolean => !needs || needs.split('|').some((k) => o.can(k));
/** Where something with a date belongs: past or today is for now, the next seven days are this week. */
export const groupByDay = (due: string, today: string): 'now' | 'week' | 'later' => (due <= today ? 'now' : due <= addDays(today, 7) ? 'week' : 'later');
const RANK: Record<WaitingGroup, number> = { now: 0, approval: 1, week: 2, agency: 3, later: 4 }; const TONE = (w: Waiting) => (w.tone === 'bad' ? 0 : w.tone === 'warn' ? 1 : 2);
export const inOrder = (a: Waiting, b: Waiting): number => RANK[a.group] - RANK[b.group] || TONE(a) - TONE(b) || String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')) || a.title.localeCompare(b.title);

/** Everything that this Operator may settle. A part that cannot be read is named, because a list that silently lacks something looks finished. */
export async function waitingFor(o: Operator): Promise<{ items: Waiting[]; missing: string[]; covers: Covered[] }> {
  const items: Waiting[] = []; const missing: string[] = []; let covers: Covered[] = [];
  try { covers = await covered(o); } catch (e) { logFailure('Reading who covers for whom')(e); missing.push('Cover'); }
  const own = new Set([o.user.id, ...covers.map((c) => c.id)]);
  for (const [key, s] of sources) {
    if (!mayAny(o, s.needs) || (!s.needs && !worksOnAgencies(o))) continue;
    try { items.push(...(await s.read(o)).filter((w) => !o.scopeAgencyId || w.agencyId === o.scopeAgencyId || w.personal).map((w) => ({ ...w, mine: w.ownerId ? own.has(w.ownerId) || w.mine === true : w.mine ?? true }))); }
    catch (e) { logFailure(`Reading what waits (${key})`)(e); missing.push(s.label ?? key.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase())); }
  }
  return { items: items.sort(inOrder), missing, covers };
}
