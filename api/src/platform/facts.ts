// A fact has one source. Where a record keeps a copy of it (a case keeps the day of the last contact, an authorization the units used), because a workflow waits for it or a long list sorts by it,
// the copy is described here once: how it is worked out, and which records it follows. No other code writes it. It is worked out again after every change of those records, at the start of the
// server for what is on file already, and every night for what arrived without telling anybody (an import, a script). Precedent: the rollup summary fields of Salesforce.
// test/journey/single-source.db.test.ts refuses a second writer.
import { createHash } from 'node:crypto';
import { query } from '../db/client.js';
import { onOneServer } from '../db/locks.js';
import { inAgency, openTags } from '../db/scope.js';
import { startMark } from '../db/start-mark.js';
import type { Ctx } from '../lib/context.js';
import { logFailure } from '../lib/errors.js';
import { every } from '../lib/jobs.js';
import { handKept, onRecordEvent, tellListeners, updateRecord, type RecordEvent } from './engine.js';
import type { RecordRow } from './types.js';

export interface Change { ctx: Ctx; record: RecordRow; changes: Record<string, { from: unknown; to: unknown }>; type: 'created' | 'updated' | 'deleted' | 'restored' }
type Ids = Array<string | null | undefined> | Promise<Array<string | null | undefined>>;
export interface Copy {
  /** What the copies are, for the log and the history of the record. */ key: string; reason: string;
  /** The record type that keeps them. */ object: string;
  /** Field by field: the SQL that works it out, for the alias of the record's own row. */ sets?: Record<string, (row: string) => string>;
  /** Fields that SQL cannot work out: rules that lie in code. */ work?: (ctx: Ctx, row: RecordRow) => Promise<Record<string, unknown>>; workSets?: string[];
  /** What has to stand on the record before the copies of an agency are worked out for the first time, such as a date that a person put there. While it fails, nothing of that agency is worked out again, whoever asks. */ first?: (agencyId: string) => Promise<void>;
  /** Only these rows follow. A closed case keeps what it had. */ when?: (row: string) => string;
  /** People and other steps set these fields too; this only puts right what the followed records rule out. */ rule?: boolean;
  /** A person may set the date themself: what they put stands in the field named here, and is one of the sources. */ byHand?: Record<string, string>;
  /** Which rows to work out again when a record of another type changes. */ follows: Record<string, (change: Change) => Ids>;
}

const copies = new Map<string, Copy>();
export function defineCopy(copy: Copy): void { if (copies.has(copy.key)) throw new Error(`Copy "${copy.key}" is described twice`); copies.set(copy.key, copy); if (copy.byHand) handKept.set(copy.object, { ...handKept.get(copy.object), ...copy.byHand }); followFacts(); }
export const allCopies = (): Copy[] => [...copies.values()];
/** What a link pointed to before and after the change. */
export const both = (c: Change, field: string): Array<string | null> => [c.record[field] as string | null, (c.changes[field]?.from ?? null) as string | null];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Works the copies out again and saves those that differ. Without IDs it goes through all rows of the agency. Answers how many rows moved. */
export async function settle(ctx: Ctx, key: string, ids?: Array<string | null | undefined>, options: { quiet?: boolean; hold?: RecordEvent[] } = {}): Promise<number> {
  const copy = copies.get(key); if (!copy) throw new Error(`No copy is called "${key}"`);
  const list = ids ? [...new Set(ids.filter((x): x is string => Boolean(x)))] : null; if (list && !list.length) return 0;
  await copy.first?.(ctx.agency.id);
  // A copy counts every record, also one that this person may not open: it is a day or a number and says nothing of what stands behind it.
  return openTags('follow-up', async () => {
    const where = `t.agency_id = $1 and t.deleted_at is null and ($2::uuid[] is null or t.id = any($2::uuid[]))${copy.when ? ` and (${copy.when('t')})` : ''}`; const patches = new Map<string, Record<string, unknown>>();
    const sets = Object.entries(copy.sets ?? {});
    if (sets.length) {
      const rows = await query<{ id: string; was: Record<string, unknown>; now: Record<string, unknown> }>(
        `select w.id, w.was, w.now from (select t.id, jsonb_build_object(${sets.map(([f]) => `'${f}', t.${f}`).join(', ')}) as was, jsonb_build_object(${sets.map(([f, sql]) => `'${f}', ${sql('t')}`).join(', ')}) as now from o_${copy.object} t where ${where}) w where w.was <> w.now`, [ctx.agency.id, list]);
      for (const r of rows) patches.set(r.id, Object.fromEntries(sets.filter(([f]) => !same(r.was[f], r.now[f])).map(([f]) => [f, r.now[f]])));
    }
    if (copy.work) for (const row of await query<RecordRow>(`select t.* from o_${copy.object} t where ${where}`, [ctx.agency.id, list])) {
      const now = await copy.work(ctx, row); const moved = Object.fromEntries(Object.entries(now).filter(([k, v]) => !same(row[k], v))); if (Object.keys(moved).length) patches.set(row.id, { ...patches.get(row.id), ...moved });
    }
    // Without the record's own rules: they are for what somebody decides (a closing reason, a date put by hand), and nothing is decided here.
    for (const [id, patch] of patches) await updateRecord(ctx, copy.object, id, patch, { system: true, skipHooks: true, settled: true, reason: copy.reason, ...options });
    return patches.size;
  });
}

let listening = false;
/** Begins with the first copy, before the listeners of the modules, so that they already read the new values. They hear of what somebody did first (an outreach attempt), and only then of the values that followed
 *  (the attempts counted on the case): a workflow that heard it the other way round would take the step for passed. */
function followFacts(): void {
  if (listening) return; listening = true;
  onRecordEvent(async (event) => {
    if (event.settled) return undefined; const hold: RecordEvent[] = []; const heard = [event];
    // A value that followed may itself be followed by others. A chain that does not end is a fault in the copies.
    for (let i = 0; i < heard.length && i < 50; i++) {
      for (const copy of copies.values()) {
        const ids = copy.follows[heard[i]!.object]; if (!ids) continue;
        await Promise.resolve(ids(heard[i]!)).then((found) => settle(event.ctx, copy.key, found, { hold })).catch(logFailure(`Working out ${copy.key} after a change`));
      }
      heard.push(...hold.slice(heard.length - 1));
    }
    return hold.length ? () => tellListeners(hold) : undefined;
  });
}

/** Everything of one agency, after an import and once at each start and each night. It is about what happened before, so nobody gets a task or a message for it. */
export async function settleAgency(ctx: Ctx, keys = [...copies.keys()]): Promise<number> { let moved = 0; for (const key of keys) moved += await settle(ctx, key, undefined, { quiet: true }); return moved; }
const described = () => createHash('sha256').update(JSON.stringify([...copies.values()].map((c) => [c.key, c.object, Object.entries(c.sets ?? {}).map(([f, sql]) => [f, sql('t')]), c.when?.('t'), String(c.work), String(c.first)]))).digest('hex').slice(0, 20);
/** Whether this release describes a copy in another way than the last complete round. Then the copies are worked out before anybody reads them. */
export const factsChanged = async (): Promise<boolean> => (await startMark('kept_facts')) !== described();
export async function settleEverywhere(): Promise<number> {
  const { systemCtx } = await import('../modules/workflow/store.js'); let moved = 0; const failed: unknown[] = [];
  for (const a of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(a.id, async () => { moved += await settleAgency(await systemCtx(a.id)); }).catch((error: unknown) => { failed.push(error); });
  if (failed.length) throw failed[0]; if (await factsChanged()) await startMark('kept_facts', described()); return moved;
}
export const startFactsJob = () => every(() => onOneServer('kept facts', async () => { await settleEverywhere(); }).catch(logFailure('Working out the kept facts again')), 24 * 3_600_000);
