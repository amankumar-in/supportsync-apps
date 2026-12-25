// The way back: a version from before 2026-12-24 opens neither the agencies' keys nor what is encrypted since. This writes everything the way that version reads it, and nothing that was
// saved in between is lost. With the server stopped, run by src/scripts/go-back.ts; docs/setup/encryption-keys.md says when. A later start of the new version encrypts everything again.
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hkdfSync } from 'node:crypto';
import { queryAs } from '../db/client.js';
import { sealLikeBefore } from '../db/keyring.js';
import { ownerPool } from '../db/owner.js';
import { isSealedFile, openFile, matchKey, sealFile, sealValue, tokensIn } from '../db/tags.js';
import { env } from '../env.js';
import { agencyKey, seal } from '../modules/migration/agency-key.js';
import { tableOf } from './ddl.js';
import { agencyFolders, filesOf } from './kept-files.js';
import { allObjects } from './registry.js';
import { changeSealed, columnsThatHold, stagedFiles, type Change } from './replace-keys.js';
import { isText } from './sealed-fields.js';
import { SEALED_TABLES } from './sealed-tables.js';
import { idsBehindKeys, isKey, turnKeys } from '../modules/exchange/keys.js';

/** Columns outside the record types that hold encrypted text since then. Outside calendars and mailboxes sealed their sign-in in another way before: their owners sign in there again. */
const OPENED = ['wf_agency_settings.settings', 'eligibility_message.content', ...Object.entries(SEALED_TABLES).flatMap(([table, c]) => [...c.json ?? [], ...c.text ?? []].map((k) => `${table}.${k}`))];
const PLAN_FILE = Buffer.from('SSPLANFILE1\n');

export interface WentBack { values: number; files: number }
/** Reads with the keys there are, after `moveFilesBack` (files-moved.ts) put every file into the database again. Then it writes as before. The keys of the agency are removed at the end, so that the next start of the new version makes the first one again. */
export async function goBack(agencyId: string): Promise<WentBack> {
  const older = await agencyKey(agencyId); const master = Buffer.from(hkdfSync('sha256', env.BETTER_AUTH_SECRET, 'supportsync', 'agency data keys', 32)); sealLikeBefore();
  const opened = new Set(OPENED); for (const def of allObjects()) for (const f of def.fields) if (f.sealed || (f.apart && isText(f))) opened.add(`${tableOf(def)}.${f.key}`);
  const change: Change = {
    // A record with a sensitive tag was encrypted before, too, and stays so.
    text: (c, stored, tagged) => {
      if (tagged || !opened.has(`${c.table}.${c.column}`)) return tokensIn(stored, (words, of) => sealValue(agencyId, words, of.kind));
      if (c.kind !== 'jsonb') return tokensIn(stored, (words) => words);
      const whole = /^\{"sealed": ?"(\{\{sealed1:[^"]+\}\})"\}$/.exec(stored); return whole ? tokensIn(whole[1]!, (words) => words) : tokensIn(stored, (words) => JSON.stringify(words).slice(1, -1));
    },
    bytes: (c, name, sealed) => {
      const open = openFile(agencyId, name, sealed); if (c.table === 'agency_key') return seal(master, open); if (c.table === 'doc_thumb') return open; if (c.table === 'audit_words') return sealFile(agencyId, name, open); return seal(older, open);
    },
  };
  const columns = await columnsThatHold(); const done: WentBack = { values: 0, files: 0 }; const client = await ownerPool.connect();
  // The earlier version knows a row of a plan's file by the Medi-Cal ID itself.
  const asOwner = async <T>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[]; const ids = new Map([...await idsBehindKeys(asOwner, agencyId)].map((id) => [matchKey(agencyId, 'cin', id), id]));
  try {
    done.values += await turnKeys(asOwner, agencyId, (part) => (isKey(part) ? ids.get(part) ?? null : null));
    for (const table of new Set(columns.map((c) => c.table))) done.values += await changeSealed(client, agencyId, table, columns.filter((c) => c.table === table), change);
  } finally { client.release(); }
  const [, exchange] = agencyFolders(agencyId); const own = agencyFolders(agencyId)[0]!; const inside = (dir: string, file: string) => file.startsWith(`${dir}${path.sep}`);
  const write = async (file: string, data: Buffer) => { const { mode } = await stat(file); await writeFile(`${file}.back.tmp`, data, { mode: mode & 0o777 }); await rename(`${file}.back.tmp`, file); done.files += 1; };
  for await (const file of filesOf(agencyId)) {
    const data = await readFile(file); if (!isSealedFile(data)) continue; const name = path.basename(file); const open = openFile(agencyId, name, data);
    // The document store read encrypted files before, too, so they stay encrypted there.
    await write(file, inside(own, file) ? sealFile(agencyId, name, open) : inside(exchange!, file) ? Buffer.concat([PLAN_FILE, seal(older, open)]) : open);
  }
  for (const f of await stagedFiles(agencyId)) { const data = await readFile(f.file); if (isSealedFile(data)) await write(f.file, seal(older, openFile(agencyId, f.name, data))); }
  await queryAs('keys', `delete from data_key where agency_id = $1`, [agencyId]); return done;
}
