import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { SYSTEM_ROLE, appUrl } from './accounts.js';
import { HttpError } from '../lib/errors.js';
import { ownerPool } from './owner.js';
import * as schema from './schema/index.js';
import { across, operatorOf, scopeNow, tagsOf, type Scope, type Way } from './scope.js';
import { openAnswers, sealingKey } from './tags.js';
import { CONNECTIONS, inTurn, takeTurn } from './turns.js';

// Dates stay as "YYYY-MM-DD" text (no time zone shifts), numbers come back as numbers.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1700, (value) => Number(value));
pg.types.setTypeParser(20, (value) => Number(value));
openAnswers();

/** The application account: it owns no table, and the database shows it only the agency that `query` names (db/isolation.ts). */
// A connection that cannot be had is an error after a while, never a wait without end, and one that was left with work open is taken back by the database.
export const pool = new pg.Pool({ connectionString: appUrl(), max: CONNECTIONS, connectionTimeoutMillis: 30_000, idle_in_transaction_session_timeout: 10 * 60_000 });
pool.on('connect', (client) => { client.query(`prepare ss_scope(text, text, text, text, text, text) as select set_config('role', $1, true), set_config('app.agency', $2, true), set_config('app.tags', $3, true), set_config('app.tag_key', $4, true), set_config('app.operator', $5, true), set_config('app.user', $6, true)`).catch((error: unknown) => console.error('A database connection could not be prepared', error)); });

/** A connection of the pool. When none comes free in time the person is told to try again; work that had begun is taken back with its transaction. */
async function connection(): Promise<pg.PoolClient> {
  try { return await pool.connect(); }
  catch (error) { if (!/timeout exceeded when trying to connect/i.test((error as Error).message)) throw error; console.error('No database connection came free in time', { all: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }); throw new HttpError(503, 'busy', 'SupportSync is busy right now. Try again in a moment.'); }
}

/** A rehearsal: everything inside it runs on one connection, sees its own changes, and is taken back at the end. */
interface Rehearsal { client: Client; ask: (scope: Scope, text: string, params: unknown[]) => Promise<pg.QueryResult>; depth: number; /** False for work that is kept: see atOnce. */ trial: boolean }
const rehearsal = new AsyncLocalStorage<Rehearsal>();
export const rehearsing = () => rehearsal.getStore()?.trial === true;

interface Wire { bind(m: { portal: string; statement: string; values: string[] }): void; execute(m: { portal: string; rows: number }): void }
interface Parts { prepare(c: Wire): void; handleDataRow(m: unknown): void; handleCommandComplete(m: unknown, c: Wire): void }
const Base = pg.Query as unknown as new (config: { text: string; values: unknown[]; queryMode: 'extended' }, done: (error: Error | null, result: pg.QueryResult) => void) => Parts;
/** Names the agency and asks the question in one message. The database treats both as one transaction, so the name is gone with the answer and
 *  can never stay on the connection for the next person, and nothing is added to the time on the way. */
class ScopedQuery extends Base {
  private named = false;
  constructor(config: { text: string; values: unknown[]; rowMode?: 'array'; types?: unknown }, private readonly scope: [role: string, agency: string, tags: string, key: string, operator: string, user: string], done: (error: Error | null, result: pg.QueryResult) => void) { super({ ...config, queryMode: 'extended' }, done); }
  override prepare(c: Wire) { c.bind({ portal: '', statement: 'ss_scope', values: this.scope }); c.execute({ portal: '', rows: 0 }); super.prepare(c); }
  // The first answer is the one to the naming.
  override handleDataRow(m: unknown) { if (this.named) super.handleDataRow(m); }
  override handleCommandComplete(m: unknown, c: Wire) { if (this.named) super.handleCommandComplete(m, c); else this.named = true; }
}

type Client = Pick<pg.PoolClient, 'query'>;
function scoped(): Scope {
  const scope = scopeNow();
  if (!scope || (!scope.agency && !scope.way && !scope.owner)) throw new Error('This work names no agency, so the database would show it nothing. Use requireMember, inAgency or a named way (db/scope.ts).');
  return scope;
}
/** One question on one connection, as the agency or the named way of the work that asks. */
function ask(client: Client, scope: Scope, text: string, params: unknown[], more: { rowMode?: 'array'; types?: unknown } = {}): Promise<pg.QueryResult> {
  const from = new Error(); const tags = tagsOf(scope);
  return new Promise((resolve, reject) => {
    client.query(new ScopedQuery({ text, values: params, ...more }, [scope.agency ? 'none' : SYSTEM_ROLE, scope.agency ?? '', tags, tags && scope.agency ? sealingKey(scope.agency) : '', operatorOf(scope), scope.user ?? ''], (error, result) => {
      if (!error) return resolve(result);
      error.stack = `${error.message}\n${from.stack?.split('\n').slice(2).join('\n') ?? ''}`; reject(error);
    }) as unknown as pg.Submittable);
  });
}

/** The pool of the sign-in library (auth/auth.ts): people, sessions and second steps, which work inside an agency cannot reach. */
class SignInPool {
  async query(config: { text: string; rowMode?: 'array'; types?: unknown }, params?: unknown[]) { const client = await this.take(); try { return await client.query(config, params); } finally { client.release(); } }
  /** For several questions that belong together. */
  async connect() { const done = await takeTurn(); try { const c = await this.take(); return { query: c.query, release: () => { c.release(); done(); } }; } catch (error) { done(); throw error; } }
  private async take() {
    const client = await connection();
    const query = (config: { text: string; rowMode?: 'array'; types?: unknown }, params: unknown[] = []) => /^\s*(begin|commit|rollback|savepoint|release)\b/i.test(config.text) ? client.query(config.text) : ask(client, { agency: null, way: 'sign-in' }, config.text, params, config);
    return { query, release: () => client.release() };
  }
}
export const db = drizzle(new SignInPool() as unknown as pg.Pool, { schema, casing: 'snake_case' });

/** Plain SQL with parameters, for the record engine. */
export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const scope = scoped(); const inside = rehearsal.getStore();
  if (scope.owner) return (await ownerPool.query(text, params)).rows as T[];
  if (inside) return (await inside.ask(scope, text, params)).rows as T[];
  const client = await connection(); const lost = () => undefined;
  client.on('error', lost);
  try { return (await ask(client, scope, text, params)).rows as T[]; } finally { client.off('error', lost); client.release(); }
}

/** One question by a named way, in work that otherwise belongs to an agency: a person's sessions, a switch that holds for all agencies. */
export const queryAs = <T = Record<string, unknown>>(way: Way, text: string, params: unknown[] = []): Promise<T[]> => across(way, () => query<T>(text, params));

export async function transaction<T>(run: (q: typeof query) => Promise<T>): Promise<T> {
  const inside = rehearsal.getStore();
  if (inside) return savepoint(inside, async () => run(query));
  return inTurn(() => together(run));
}
async function together<T>(run: (q: typeof query) => Promise<T>): Promise<T> {
  const client = await connection();
  try {
    await client.query('begin');
    const q = (async (text: string, params: unknown[] = []) => (await ask(client, scoped(), text, params)).rows) as typeof query;
    const result = await run(q);
    await client.query('commit');
    return result;
  } catch (error) {
    // A connection that was lost has nothing to take back; the first error is the one to tell.
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function savepoint<T>(at: Rehearsal, run: () => Promise<T>, keep: (result: T) => boolean = () => true): Promise<T> {
  const name = `r${++at.depth}`;
  await at.client.query(`savepoint ${name}`);
  try { const result = await run(); await at.client.query(keep(result) ? `release savepoint ${name}` : `rollback to savepoint ${name}`); return result; }
  catch (error) { await at.client.query(`rollback to savepoint ${name}`); throw error; }
}
/** Runs work whose changes are never kept. Records of its result must be written after it, or with `outside`. */
export const rehearse = <T>(run: () => Promise<T>): Promise<T> => onOneConnection(run, true);
/** Several saves that belong together: all of them are kept, or none. Inside a rehearsal it is one step of it. */
export const atOnce = <T>(run: () => Promise<T>): Promise<T> => { const at = rehearsal.getStore(); return at ? savepoint(at, run) : onOneConnection(run, false); };
async function onOneConnection<T>(run: () => Promise<T>, trial: boolean): Promise<T> {
  if (rehearsal.getStore()) throw new Error('A rehearsal is already running');
  return inTurn(() => onOne(run, trial));
}
async function onOne<T>(run: () => Promise<T>, trial: boolean): Promise<T> {
  const client = await connection();
  // One connection answers one question at a time, so questions asked together wait for each other.
  let line: Promise<unknown> = Promise.resolve();
  const turn = <R>(run: () => Promise<R>): Promise<R> => { const next = line.then(run); line = next.catch(() => undefined); return next; };
  const inTurn = { query: (text: string) => turn(() => client.query(text)) } as unknown as Client;
  try { await client.query('begin'); const result = await rehearsal.run({ client: inTurn, ask: (scope, text, params) => turn(() => ask(client, scope, text, params)), depth: 0, trial }, run); if (!trial) await client.query('commit'); return result; }
  finally { await client.query('rollback').catch(() => undefined); client.release(); }
}
/** One step of a rehearsal. Unless its result is worth keeping for the next steps it is taken back at once, which also frees the rows it locked. */
export async function rehearseStep<T>(run: () => Promise<T>, keep: (result: T) => boolean): Promise<T> { const at = rehearsal.getStore(); if (!at) throw new Error('Not in a rehearsal'); return savepoint(at, run, keep); }
/** Inside a rehearsal: a write that is kept, such as the progress and the results. */
export const outside = <T>(run: () => Promise<T>): Promise<T> => rehearsal.exit(run);
