// The keys at work: read at start, read again every few minutes, given to a new agency, renewed once a year and replaced after a leak. What a key is and how it is kept: db/keyring.ts.
import { query, queryAs } from '../db/client.js';
import { across, openTags } from '../db/scope.js';
import { giveKey, keyAges, KEYS_DDL, loadKeys, NOBODY, SHARED_KEY_DDL, NoKey, renewKeys } from '../db/keyring.js';
import { onOneServer } from '../db/locks.js';
import { tokensIn } from '../db/tags.js';
import { every, once } from '../lib/jobs.js';
import { registerDdl } from './ddl.js';
import { sealOldFiles } from './kept-files.js';

registerDdl(KEYS_DDL, SHARED_KEY_DDL);
const ask = <T>(text: string, params: unknown[] = []) => queryAs<T>('keys', text, params);
/** Before the server answers anybody. A missing or wrong key stops the start with its reason; nothing is changed or lost. */
export async function prepareKeys(): Promise<{ agencies: number; rewrapped: number }> {
  const done = await loadKeys(ask); if (done.first.length) await tryFirstKeys(done.first); return done;
}
/** An agency from before the keys were kept gets the one that sealed its records until now. When it does not open them, the server was given another key than before: the start stops, and no wrong key is kept. */
async function tryFirstKeys(agencies: string[]): Promise<void> {
  const columns = await ask<{ table: string; columns: string[] }>(`select c.relname as table, array_agg(a.attname::text) filter (where a.atttypid = 'text'::regtype and a.attgenerated = '') as columns from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') and c.relname like 'o\\_%' group by 1 having bool_or(a.attname = 'agency_id') and bool_or(a.atttypid = 'text'::regtype and a.attgenerated = '')`);
  await across('start-up', () => openTags('tagging', async () => {
    for (const { table, columns: names } of columns) {
      const name = (n: string) => `"${n.replace(/"/g, '""')}"`;
      const rows = await query<{ agency_id: string; raw: Buffer }>(`select distinct on (agency_id) agency_id, convert_to(concat_ws(' ', ${names.map(name).join(', ')}), 'UTF8') as raw from ${name(table)} where agency_id = any($1) and (${names.map((n) => `${name(n)} like '{{sealed1:%'`).join(' or ')})`, [agencies]);
      for (const r of rows) try { tokensIn(r.raw.toString('utf8'), () => null); } catch {
        await ask(`delete from data_key where agency_id = any($1) and version = 0 and reason = 'first'`, [agencies]); if (agencies.includes(NOBODY)) await ask(`delete from shared_key`); throw new NoKey('SENSITIVE_RECORDS_KEY is not the one that sealed the records of this database until now, so the server does not start. Nothing is lost or changed. Put the former key back, or, to change it, set the new key as SENSITIVE_RECORDS_KEY and the former one as SENSITIVE_RECORDS_KEY_OLD.');
      }
    }
  }));
}
export const keyForNewAgency = (agencyId: string) => giveKey(ask, agencyId);
export const agesOfKeys = async () => (await keyAges(ask))[0]!;
export const renewDueKeys = () => renewKeys(ask);

let started = false;
/** Every five minutes the keys that another server made; each hour the ones that are a year old, and files that still lie there in the clear. */
export function startKeyJobs(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): void {
  if (started) return; started = true; let n = 0;
  const round = async () => {
    await prepareKeys(); if (n++ % 12) return;
    await onOneServer('keys', async () => { const made = await renewDueKeys(); if (made) log.info({ agencies: made }, 'New yearly keys were made'); const sealed = await across('jobs', () => sealOldFiles()); if (sealed) { n = 0; log.info({ files: sealed }, 'Older files were sealed'); } });
  };
  const safely = () => round().catch((err: Error) => log.error({ err }, 'The keys could not be read again')); every(safely, 5 * 60_000); once(safely, 60_000);
}
