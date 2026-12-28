// What waits for an Operator, gathered from every part of the console into one list. A part adds its own source here and the list on Today, the count in the
// menu and the morning brief follow by themselves. Precedents: Linear's inbox (one list, one next step each) and Stripe's "Things to do" on its home page.
import { logFailure } from '../../../lib/errors.js';
import type { Operator } from '../access.js';

/** `now`: this person has to act. `week`: due in the next seven days. `agency`: the agency has to act. `approval`: a second person has to decide. */
export type WaitingGroup = 'now' | 'week' | 'agency' | 'approval';
export interface Waiting {
  /** Stable while the cause is the same, so that the list does not jump. */ key: string; group: WaitingGroup; title: string; /** One line: why it matters, or what happens if nobody acts. Never a member. */ why?: string | null;
  /** The page where it is settled. */ to: string; agencyId?: string | null; agency?: string | null; due?: string | null; since?: Date | string | null; /** Who does it, by name. */ owner?: string | null; /** Whether that is the person who looks. */ mine?: boolean; tone?: 'bad' | 'warn' | null;
}
interface Source { /** The permission that is needed to settle it; `a|b` for either. */ needs?: string; read: (o: Operator) => Promise<Waiting[]> }
const sources = new Map<string, Source>();
/** Called once by each part when its file loads. */
export function addWaiting(key: string, source: Source): void { sources.set(key, source); }

export const mayAny = (o: Pick<Operator, 'can'>, needs?: string): boolean => !needs || needs.split('|').some((k) => o.can(k));
const RANK: Record<WaitingGroup, number> = { now: 0, approval: 1, week: 2, agency: 3 }; const TONE = (w: Waiting) => (w.tone === 'bad' ? 0 : w.tone === 'warn' ? 1 : 2);
export const inOrder = (a: Waiting, b: Waiting): number => RANK[a.group] - RANK[b.group] || TONE(a) - TONE(b) || String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')) || a.title.localeCompare(b.title);

/** Everything that this Operator may settle. A part that cannot be read is named, because a list that silently lacks something looks finished. */
export async function waitingFor(o: Operator): Promise<{ items: Waiting[]; missing: string[] }> {
  const items: Waiting[] = []; const missing: string[] = [];
  for (const [key, s] of sources) {
    if (!mayAny(o, s.needs)) continue;
    try { items.push(...(await s.read(o)).filter((w) => !o.scopeAgencyId || w.agencyId === o.scopeAgencyId)); } catch (e) { logFailure(`Reading what waits (${key})`)(e); missing.push(key); }
  }
  return { items: items.sort(inOrder), missing };
}
