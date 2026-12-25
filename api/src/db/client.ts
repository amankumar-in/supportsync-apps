import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { readsWhileAsking } from '../lib/ask-first.js';
import { HttpError } from '../lib/errors.js';
import { env } from '../env.js';
import { SYSTEM_ROLE, appUrl } from './accounts.js';
import { ownerPool } from './owner.js';
import * as schema from './schema/index.js';
import { across, operatorOf, scopeNow, tagsOf, type Scope, type Way } from './scope.js';
import { filesOutOf } from './files.js';
import { openAnswers, sealingKey } from './tags.js';

// Dates stay as "YYYY-MM-DD" text (no time zone shifts), numbers come back as numbers.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1700, (value) => Number(value));
pg.types.setTypeParser(20, (value) => Number(value));
openAnswers();

/** Teaches a new connection the words that travel with every question, before anybody gets it. A connection that cannot learn them is not used. */
async function prepareConnection(client: pg.ClientBase): Promise<void> {
  await client.query(`prepare ss_scope(text, text, text, text, text, text, text) as select set_config('role', $1, true), set_config('app.agency', $2, true), set_config('app.tags', $3, true), set_config('app.tag_key', $4, true), set_config('app.operator', $5, true), set_config('app.user', $6, true), set_config('statement_timeout', $7, true), set_config('jit', 'off', true)`);
  await new Promise<void>((resolve, reject) => { client.query(new PreparedSteps((error) => { if (error) reject(error); else resolve(); }) as unknown as pg.Submittable); });
}
const POOL = { connectionString: appUrl(), max: env.DATABASE_POOL, onConnect: prepareConnection,
  // A connection that cannot be had is an error after a while, never a wait without end, and one that was left with work open is taken back by the database.
  connectionTimeoutMillis: 30_000, idle_in_transaction_session_timeout: 10 * 60_000 };
/** The application account: it owns no table, and the database shows it only the agency that `query` names (db/isolation.ts). */
export const pool = new pg.Pool(POOL);
/** For what is written beside a transaction, whatever becomes of it (`outside`), and for signing in within one. Work here never asks the pool above, so the two cannot wait for each other. */
const sidePool = new pg.Pool({ ...POOL, max: 3, allowExitOnIdle: true });
const endPool = pool.end.bind(pool) as () => Promise<void>;
pool.end = (async () => { await Promise.all([endPool(), sidePool.ending ? undefined : sidePool.end()]); }) as typeof pool.end;

/**
 * An open transaction, or a step of one. Everything asked while it runs goes over its one connection: what a hook, a listener or another module asks on the way
 * sees the changes so far, is kept or taken back with them, and never waits for a second connection. Ten saves that each held one connection and asked for
 * another stopped the whole server (2026-12-24).
 */
interface Work {
  client: pg.PoolClient; side: boolean; parent: Work | null; root: Work;
  /** False for work that is kept, true inside a rehearsal. */ trial: boolean;
  state: 'open' | 'kept' | 'undone';
  /** One connection answers one question at a time (kept by the root). */ line: Promise<unknown>;
  /** Steps of one transaction follow each other. */ steps: Promise<unknown>;
  /** The step that runs now, and whether something outside it wrote meanwhile: then it cannot be taken back alone. */ step: Work | null; mixed: boolean;
  /** Kept by the root: when it is over, and what follows then. */ over: Promise<unknown>; after: Array<{ run: () => unknown; always: boolean }>;
}
const work = new AsyncLocalStorage<Work | 'beside'>();
/** The transaction this work belongs to. What a transaction started and did not wait for goes on by itself once it is kept, and stops when it was taken back. */
function current(): Work | null {
  let at = work.getStore(); if (!at || at === 'beside') return null;
  for (let w: Work | null = at; w; w = w.parent) if (w.state === 'undone') throw new Error('The transaction this work belongs to was taken back.');
  while (at.state === 'kept') { if (!at.parent) return null; at = at.parent; }
  return at;
}
/** The same for a question: what goes on by itself first waits until the changes it follows are really there. */
const present = async (): Promise<Work | null> => { const at = current(); const was = work.getStore(); if (!at && was && was !== 'beside') { await was.root.over; return current(); } return at; };
const beside = () => { const at = work.getStore(); return at === 'beside' || (at?.side ?? false); };
/** No transaction is open around this work, so what it reads is what everybody else reads. */
export const alone = (): boolean => { const at = work.getStore(); return !at || at === 'beside'; };
export const rehearsing = () => { const at = work.getStore(); return at !== undefined && at !== 'beside' && at.trial; };

/**
 * How long the database may work on one question before it stops it. Without a limit a question that never ends kept its connection and its memory until the
 * machine had none left, and every page behind it waited (2026-12-24). What a person waits for gets the short limit, work without a person (jobs, start-up) the
 * long one, a script that somebody runs by hand none. `timeLimit` gives work that is known to take longer its own, such as a report.
 */
const limit = new AsyncLocalStorage<number>();
export const timeLimit = <T>(seconds: number, run: () => T): T => limit.run(Math.max(0, Math.trunc(seconds * 1000)), run);
const limitOf = (scope: Scope): string => String(limit.getStore() ?? (scope.request || scope.trace ? env.DATABASE_REQUEST_SECONDS * 1000 : scope.way === 'script' || scope.way === 'test' ? 0 : env.DATABASE_WORK_SECONDS * 1000));
/** The database stopped a question at its time limit (57014 is also what a canceled question answers). */
export const tookTooLong = (error: unknown): boolean => (error as { code?: string } | null)?.code === '57014';
/** A question whose text alone is this long takes the database more time and memory to plan than to answer. Each shape is named once, so that it gets rebuilt. */
const LONG_TEXT = 24_000; const namedLong = new Set<string>();
function nameLong(text: string): void {
  const shape = `${text.length >> 11}:${text.slice(0, 80)}`; if (namedLong.has(shape) || namedLong.size > 200) return; namedLong.add(shape);
  console.warn('A very long question to the database', { characters: text.length, questions: (text.match(/\bselect\b/g) ?? []).length, starts: text.slice(0, 120).replace(/\s+/g, ' '), from: new Error().stack?.split('\n').slice(4, 9).map((l) => l.trim()).join(' < ') });
}

interface Wire { bind(m: { portal: string; statement: string; values: string[] }): void; execute(m: { portal: string; rows: number }): void; parse(m: { name: string; text: string; types: number[] }): void; sync(): void }
const step = (c: Wire, statement: string, values: string[] = []) => { c.bind({ portal: '', statement, values }); c.execute({ portal: '', rows: 0 }); };
interface Parts { prepare(c: Wire): void; _getRows(c: Wire, rows?: number): void; handleDataRow(m: unknown): void; handleCommandComplete(m: unknown, c: Wire): void }
const Base = pg.Query as unknown as new (config: { text: string; values: unknown[]; queryMode: 'extended' }, done: (error: Error | null, result: pg.QueryResult) => void) => Parts;
/** Names the agency and asks the question in one message. The database treats both as one transaction, so the name is gone with the answer and
 *  can never stay on the connection for the next person, and nothing is added to the time on the way. */
class ScopedQuery extends Base {
  private before: number; private answered = false;
  constructor(config: { text: string; values: unknown[]; rowMode?: 'array'; types?: unknown }, private readonly scope: [role: string, agency: string, tags: string, key: string, operator: string, user: string, limit: string], private readonly alone: boolean, done: (error: Error | null, result: pg.QueryResult) => void) { super({ ...config, queryMode: 'extended' }, done); this.before = alone ? 2 : 1; }
  override prepare(c: Wire) { step(c, 'ss_scope', this.scope); if (this.alone) step(c, 'ss_save'); super.prepare(c); }
  // Inside a transaction each question is a step of its own, so that one that fails and is answered for (`catch`) does not spoil the rest.
  override _getRows(c: Wire) { c.execute({ portal: '', rows: 0 }); if (this.alone) step(c, 'ss_free'); c.sync(); }
  // The first answers are the ones to the naming and to the step, the last one to its end.
  override handleDataRow(m: unknown) { if (!this.before) super.handleDataRow(m); }
  override handleCommandComplete(m: unknown, c: Wire) { if (this.before) this.before -= 1; else if (!this.answered) { this.answered = true; super.handleCommandComplete(m, c); } }
}
/** Tells a new connection the words of a step once, so that they travel with a question and cost no time of their own. */
class PreparedSteps extends Base {
  constructor(done: (error: Error | null) => void) { super({ text: 'steps', values: [], queryMode: 'extended' }, done); }
  override prepare(c: Wire) { c.parse({ name: 'ss_save', text: 'savepoint ss_step', types: [] }); c.parse({ name: 'ss_free', text: 'release savepoint ss_step', types: [] }); c.sync(); }
}

type Client = Pick<pg.PoolClient, 'query'>;
function scoped(): Scope {
  const scope = scopeNow();
  if (!scope || (!scope.agency && !scope.way && !scope.owner)) throw new Error('This work names no agency, so the database would show it nothing. Use requireMember, inAgency or a named way (db/scope.ts).');
  return scope;
}
/** Very long questions take turns, one at a time: each one takes the database much memory to plan, and several at once ran a small database out of it (2026-12-25).
 *  The turn is taken with a connection already in hand, so the one whose turn it is waits for nothing of ours. */
let longLine: Promise<unknown> = Promise.resolve();
function inLongTurn<T>(run: () => Promise<T>): Promise<T> { const next = longLine.then(run); longLine = next.catch(() => undefined); return next; }
/** One question on one connection, as the agency or the named way of the work that asks. */
function ask(client: Client, scope: Scope, text: string, params: unknown[], more: { rowMode?: 'array'; types?: unknown; alone?: boolean } = {}): Promise<pg.QueryResult> {
  const from = new Error(); const tags = tagsOf(scope); const { alone = false, ...form } = more; const long = text.length > LONG_TEXT; if (long) nameLong(text);
  const send = () => new Promise<pg.QueryResult>((resolve, reject) => {
    // A picture or another file inside a value goes to the file store, whoever writes it (db/files.ts).
    client.query(new ScopedQuery({ text, values: params.map((v) => filesOutOf(scope.agency, v)), ...form }, [scope.agency || scope.way === 'shared-data' ? 'none' : SYSTEM_ROLE, scope.agency ?? '', tags, tags && scope.agency ? sealingKey(scope.agency) : '', operatorOf(scope), scope.user ?? '', limitOf(scope)], alone, (error, result) => {
      if (!error) return resolve(result);
      if (tookTooLong(error)) console.error('A question to the database was stopped at its time limit', { characters: text.length, starts: text.slice(0, 120).replace(/\s+/g, ' ') });
      error.stack = `${error.message}\n${from.stack?.split('\n').slice(2).join('\n') ?? ''}`; reject(error);
    }) as unknown as pg.Submittable);
  });
  return long ? inLongTurn(send) : send();
}

const busy = (): never => { console.error('No database connection came free in time', { all: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, transactions: turns.taken, before: turns.waiting.length }); throw new HttpError(503, 'busy', 'SupportSync is busy right now. Try again in a moment.'); };
/** A connection of the pool. When none comes free in time the person is told to try again, and nothing was begun. */
async function take(from: pg.Pool): Promise<pg.PoolClient> { try { return await from.connect(); } catch (error) { if (/timeout exceeded when trying to connect/i.test((error as Error).message)) return busy(); throw error; } }
/** Transactions wait their turn before they take a connection, so that some are always left for single questions: pages go on answering while many saves run. */
const turns = { taken: 0, waiting: [] as Array<() => void> };
const TURNS = () => Math.max(1, (pool.options.max ?? 10) - 4);
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (turns.taken < TURNS()) turns.taken += 1;
  else await new Promise<void>((resolve, reject) => {
    const go = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { turns.waiting.splice(turns.waiting.indexOf(go), 1); try { busy(); } catch (error) { reject(error as Error); } }, pool.options.connectionTimeoutMillis ?? 30_000);
    turns.waiting.push(go);
  });
  // The turn goes straight to the next one, so nobody comes in between.
  try { return await run(); } finally { const next = turns.waiting.shift(); if (next) next(); else turns.taken -= 1; }
}

/** The pool of the sign-in library (auth/auth.ts): people, sessions and second steps, which work inside an agency cannot reach. */
class SignInPool {
  async query(config: { text: string; rowMode?: 'array'; types?: unknown }, params?: unknown[]) { const client = await this.connect(); try { return await client.query(config, params); } finally { client.release(); } }
  async connect() {
    // Within a transaction it asks beside it, so that the transaction never waits for the pool it stands in.
    const client = await take(current() || beside() ? sidePool : pool);
    const query = async (config: { text: string; rowMode?: 'array'; types?: unknown }, params: unknown[] = []) => { readsWhileAsking(config.text); return /^\s*(begin|commit|rollback|savepoint|release)\b/i.test(config.text) ? client.query(config.text) : ask(client, { agency: null, way: 'sign-in' }, config.text, params, config); };
    return { query, release: () => client.release() };
  }
}
export const db = drizzle(new SignInPool() as unknown as pg.Pool, { schema, casing: 'snake_case' });

const lost = () => undefined;
async function connected<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await take(beside() ? sidePool : pool); client.on('error', lost);
  try { return await run(client); } finally { client.off('error', lost); client.release(); }
}
function inLine<T>(at: Work, run: () => Promise<T>): Promise<T> { const next = at.root.line.then(run); at.root.line = next.catch(() => undefined); return next; }
function askIn(at: Work, scope: Scope, text: string, params: unknown[]): Promise<pg.QueryResult> {
  return inLine(at, async () => {
    try {
      const result = await ask(at.client, scope, text, params, { alone: true });
      if (result.command !== 'SELECT') for (let s = at.step; s; s = s.step) s.mixed = true;
      return result;
    } catch (error) { await at.client.query('rollback to savepoint ss_step; release savepoint ss_step').catch(() => undefined); throw error; }
  });
}

/** Plain SQL with parameters, for the record engine. */
export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (/^\s*(begin|commit|rollback|savepoint|release)\b/i.test(text)) throw new Error('A step that may be taken back is `transaction`, also inside another one; `query` takes no words of a transaction.');
  readsWhileAsking(text); const scope = scoped(); if (scope.owner && !params.length && scope.leaveOut && await scope.leaveOut(text)) return [];
  if (scope.owner) return (await ownerPool.query(text, params.map((v) => filesOutOf(scope.agency, v)))).rows as T[];
  const at = await present(); return (await (at ? askIn(at, scope, text, params) : connected((client) => ask(client, scope, text, params)))).rows as T[];
}

/** One question by a named way, in work that otherwise belongs to an agency: a person's sessions, a switch that holds for all agencies. */
export const queryAs = <T = Record<string, unknown>>(way: Way, text: string, params: unknown[] = []): Promise<T[]> => across(way, () => query<T>(text, params));

/** Several questions and saves that belong together: all of them are kept, or none. Everything asked inside belongs to it, with `q` or with `query`. Inside another transaction it is one step of it. */
export async function transaction<T>(run: (q: typeof query) => Promise<T>): Promise<T> { const at = await present(); return at ? stepOf(at, () => run(query)) : begin(() => run(query), false); }
export const atOnce = <T>(run: () => Promise<T>): Promise<T> => transaction(run);
/** A rehearsal: everything inside it sees its own changes, and is taken back at the end. Records of its result must be written after it, or with `outside`. */
export async function rehearse<T>(run: () => Promise<T>): Promise<T> { if (rehearsing()) throw new Error('A rehearsal is already running'); const at = await present(); return at ? stepOf(at, run, () => false, true) : begin(run, true); }
/** One step of a rehearsal. Unless its result is worth keeping for the next steps it is taken back at once, which also frees the rows it locked. */
export async function rehearseStep<T>(run: () => Promise<T>, keep: (result: T) => boolean): Promise<T> { const at = current(); if (!at || !rehearsing()) throw new Error('Not in a rehearsal'); return stepOf(at, run, keep); }
/** A write that is kept whatever becomes of the transaction or rehearsal around it, such as the progress of a trial run. It does not see what is not kept yet; for a log line see `afterwards`. */
export const outside = <T>(run: () => Promise<T>): Promise<T> => work.run('beside', run);

/** The same agency and way as now, and no longer inside the transaction. */
const later = (at: Work, run: () => unknown) => { const here = AsyncLocalStorage.snapshot(); return () => here(() => (at.side ? work.run('beside', run) : work.exit(run))); };

/** Does this when the transaction around it is over, whichever way it ended, or now when there is none: a cache that is read again, a refusal that stays in the log although the step was taken back. */
export async function afterwards(run: () => unknown): Promise<void> { const at = current(); if (at) at.root.after.push({ run: later(at, run), always: true }); else await run(); }
/** Forgets something remembered now and once more when the transaction around it is over: until then others read, and remember, what was there before. */
export function forget(run: () => unknown): void { run(); const at = work.getStore(); if (at && at !== 'beside' && at.root.state === 'open') at.root.after.push({ run, always: true }); }
/** Does this once the changes are kept, or now when no transaction is open: telling open windows, starting work that reads them. Changes that are taken back tell nobody. */
export async function whenKept(run: () => unknown): Promise<void> { const at = current(); if (at) at.root.after.push({ run: later(at, run), always: false }); else await run(); }

let steps = 0;
const newWork = (client: pg.PoolClient, parent: Work | null, trial: boolean, side: boolean): Work => {
  const at = { client, side, parent, trial, state: 'open', line: Promise.resolve(), steps: Promise.resolve(), step: null, mixed: false, over: Promise.resolve(), after: [] } as unknown as Work; at.root = parent?.root ?? at; return at;
};
async function begin<T>(run: () => Promise<T>, trial: boolean): Promise<T> {
  const side = beside(); let after: Work['after'] = []; let kept = false;
  const held = (work: () => Promise<T>) => (side ? work() : inTurn(work));
  try {
    return await held(() => connected(async (client) => {
      const at = newWork(client, null, trial, side); after = at.after;
      const end = async (text: 'commit' | 'rollback') => { await at.steps; await inLine(at, () => client.query(text)); };
      try {
        await client.query('begin'); const result = await work.run(at, run);
        if (at.mixed && !trial) throw new Error('A step of this transaction was taken back while something beside it was saved.');
        at.state = trial ? 'undone' : 'kept'; at.over = end(trial ? 'rollback' : 'commit'); await at.over; kept = !trial; return result;
      } catch (error) { at.state = 'undone'; await end('rollback').catch(() => undefined); throw error; }
    }));
  } finally {
    // Outside the transaction and after its connection was given back.
    for (const f of after) if (kept || f.always) try { await f.run(); } catch (error) { console.error('Work after a transaction failed', error); }
  }
}
function stepOf<T>(parent: Work, run: () => Promise<T>, keep: (result: T) => boolean = () => true, trial = parent.trial): Promise<T> {
  const next = parent.steps.then(async () => {
    const at = newWork(parent.client, parent, trial, parent.side); const name = `ss_${++steps}`; const say = (text: string) => inLine(at, () => at.client.query(text));
    // What was saved beside a step that is taken back would be lost without a word, so then nothing is kept.
    const undo = async () => { at.state = 'undone'; await at.steps; await say(`rollback to savepoint ${name}; release savepoint ${name}`); if (at.mixed) parent.root.mixed = true; };
    await say(`savepoint ${name}`); parent.step = at;
    try {
      let result: T; try { result = await work.run(at, run); } catch (error) { await undo(); throw error; }
      if (keep(result)) { at.state = 'kept'; await at.steps; await say(`release savepoint ${name}`); } else await undo();
      return result;
    } finally { parent.step = null; }
  });
  parent.steps = next.catch(() => undefined); return next;
}

/** A connection of its own for the locks of background work (db/locks.ts): it stands in no pool, so work that runs for minutes takes nobody's place. */
export async function lockConnection(onLost: () => void): Promise<pg.Client> { const client = new pg.Client({ connectionString: POOL.connectionString }); client.on('error', onLost); await client.connect(); return client; }
