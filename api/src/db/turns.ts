// Several saves that belong together hold one database connection until they are done, and the work inside often asks a question on a second one. When as many such pieces of work
// started at the same moment as there are connections, each held one and waited for another, and the server answered nobody any more (2026-12-24: 40 tasks saved at once).
// So only some of them hold a connection at a time, the rest wait their turn before they take one, and connections are always left over for the questions inside.
// Work inside work has turns of its own, or the outer one would wait for the inner one and the inner one for its turn.
import { AsyncLocalStorage } from 'node:async_hooks';

/** How many may hold a connection at the same time: work that stands alone, work inside it, and so on. */
export const TURNS = [8, 4, 3, 3] as const;
/** All connections: every turn taken, and some for single questions, which never wait for another connection. */
export const CONNECTIONS = TURNS.reduce<number>((a, b) => a + b, 0) + 6;

const depth = new AsyncLocalStorage<number>();
const free = [...TURNS] as number[]; const waiting: Array<Array<() => void>> = TURNS.map(() => []);

/** Waits for a turn. The answer gives it back, once. */
export async function takeTurn(level = Math.min(depth.getStore() ?? 0, TURNS.length - 1)): Promise<() => void> {
  if (free[level]! > 0) free[level]! -= 1; else await new Promise<void>((go) => { waiting[level]!.push(go); });
  let given = false; return () => { if (given) return; given = true; const next = waiting[level]!.shift(); if (next) next(); else free[level]! += 1; };
}
/** Runs work that holds a connection. What it starts itself counts as work inside it. */
export async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const at = depth.getStore() ?? 0; const done = await takeTurn(Math.min(at, TURNS.length - 1));
  try { return await depth.run(at + 1, run); } finally { done(); }
}
