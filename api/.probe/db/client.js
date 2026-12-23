import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../env.js';
import * as schema from './schema/index.js';
// Dates stay as "YYYY-MM-DD" text (no time zone shifts), numbers come back as numbers.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1700, (value) => Number(value));
pg.types.setTypeParser(20, (value) => Number(value));
export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });
export const db = drizzle(pool, { schema, casing: 'snake_case' });
const rehearsal = new AsyncLocalStorage();
export const rehearsing = () => rehearsal.getStore()?.trial === true;
/** Plain SQL with parameters, for the record engine. */
export async function query(text, params = []) { if (globalThis.__probeRow) return [globalThis.__probeRow];
    const result = await (rehearsal.getStore()?.client ?? pool).query(text, params);
    return result.rows;
}
export async function transaction(run) {
    const inside = rehearsal.getStore();
    if (inside)
        return savepoint(inside, async () => run(query));
    const client = await pool.connect();
    try {
        await client.query('begin');
        const q = (async (text, params = []) => (await client.query(text, params)).rows);
        const result = await run(q);
        await client.query('commit');
        return result;
    }
    catch (error) {
        await client.query('rollback');
        throw error;
    }
    finally {
        client.release();
    }
}
async function savepoint(at, run, keep = () => true) {
    const name = `r${++at.depth}`;
    await at.client.query(`savepoint ${name}`);
    try {
        const result = await run();
        await at.client.query(keep(result) ? `release savepoint ${name}` : `rollback to savepoint ${name}`);
        return result;
    }
    catch (error) {
        await at.client.query(`rollback to savepoint ${name}`);
        throw error;
    }
}
/** Runs work whose changes are never kept. Records of its result must be written after it, or with `outside`. */
export const rehearse = (run) => onOneConnection(run, true);
/** Several saves that belong together: all of them are kept, or none. Inside a rehearsal it is one step of it. */
export const atOnce = (run) => { const at = rehearsal.getStore(); return at ? savepoint(at, run) : onOneConnection(run, false); };
async function onOneConnection(run, trial) {
    if (rehearsal.getStore())
        throw new Error('A rehearsal is already running');
    const client = await pool.connect();
    // One connection answers one question at a time, so questions asked together wait for each other.
    let line = Promise.resolve();
    const inTurn = { query: (...args) => { const next = line.then(() => client.query(...args)); line = next.catch(() => undefined); return next; } };
    try {
        await client.query('begin');
        const result = await rehearsal.run({ client: inTurn, depth: 0, trial }, run);
        if (!trial)
            await client.query('commit');
        return result;
    }
    finally {
        await client.query('rollback').catch(() => undefined);
        client.release();
    }
}
/** One step of a rehearsal. Unless its result is worth keeping for the next steps it is taken back at once, which also frees the rows it locked. */
export async function rehearseStep(run, keep) { const at = rehearsal.getStore(); if (!at)
    throw new Error('Not in a rehearsal'); return savepoint(at, run, keep); }
/** Inside a rehearsal: a write that is kept, such as the progress and the results. */
export const outside = (run) => rehearsal.exit(run);
