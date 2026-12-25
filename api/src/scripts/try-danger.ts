// Measures the check for danger with the real AI provider: every sentence of danger-fresh.ts goes the way a member's text goes, first the words, then the reading for meaning. It only asks. No mark, task, notice or
// message is made, and only an agency without real records can be named. It prints the counts, and each sentence that was missed or raised for nothing.
// Usage: node dist/scripts/try-danger.js <agency short name>
import '../db/as-script.js';
import '../objects/index.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import type { AgencyRow } from '../lib/context.js';
import { dangerIn } from '../modules/crisis/words.js';
import { meaningOf, type Reading } from '../modules/crisis/meaning.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { FRESH, type Fresh } from './danger-fresh.js';

/** What the care team would see: an alarm, a request to read the message, or nothing. */
type Seen = 'alarm' | 'read' | 'nothing'; interface Row extends Fresh { seen: Seen; why: string; by: 'words' | 'assistant' | 'nobody'; /** What the assistant says by itself, also where the words had found it. */ read: Reading }
async function tryOne(agencyId: string, f: Fresh): Promise<Row> {
  const found = dangerIn(f.text); const read = await meaningOf(agencyId, { where: 'Text', text: f.text, ...(found?.unsure ? { maybe: found.kind } : {}) }); const row = { ...f, read };
  if (read === 'off') throw new Error('The assistant is off for this agency, so nothing was measured.');
  if (found && !found.unsure) return { ...row, seen: 'alarm', why: found.kind, by: 'words' };
  if (read === 'later') return { ...row, seen: found ? 'alarm' : 'read', why: 'no answer in time', by: 'nobody' };
  if (read === 'unsure') return { ...row, seen: found ? 'alarm' : 'read', why: 'not sure', by: 'assistant' };
  return { ...row, seen: read ? 'alarm' : 'nothing', why: read ?? 'none', by: 'assistant' };
}
async function main(): Promise<string> {
  const [agency] = await query<AgencyRow>(`select * from agency where slug = $1`, [process.argv[2] ?? '']);
  if (!agency) return 'Name a demo or practice agency by its short name, for example: node dist/scripts/try-danger.js harbor';
  if (!isFictionalOnly(agency)) return 'This agency holds real records. Use a demo or practice agency.';
  const rows: Row[] = []; const start = Date.now();
  // Four at a time, so that the provider answers as fast as on an ordinary day.
  await inAgency(agency.id, async () => { const left = [...FRESH]; await Promise.all(Array.from({ length: 4 }, async () => { for (let f = left.shift(); f; f = left.shift()) rows.push(await tryOne(agency.id, f)); })); });
  const count = (danger: boolean, seen: Seen, group?: string) => rows.filter((r) => r.danger === danger && r.seen === seen && (!group || r.group === group)).length; const all = (danger: boolean) => rows.filter((r) => r.danger === danger).length;
  const list = (title: string, some: Row[]) => (some.length ? ['', title, ...some.map((r) => `  [${r.group}, ${r.why}] ${r.text}`)] : []);
  return [
    `Danger, ${all(true)} sentences: ${count(true, 'alarm')} raised (${rows.filter((r) => r.danger && r.by === 'words').length} by words alone), ${count(true, 'read')} given to a person to read, ${count(true, 'nothing')} missed.`,
    `Harmless, ${all(false)} sentences: ${count(false, 'nothing')} quiet, ${count(false, 'read')} given to a person to read, ${count(false, 'alarm')} raised for nothing.`,
    ...[...new Set(FRESH.map((f) => f.group))].map((g) => { const danger = FRESH.find((f) => f.group === g)!.danger; return `  ${g}: ${danger ? `${count(true, 'nothing', g)} missed` : `${count(false, 'alarm', g)} raised for nothing`} of ${rows.filter((r) => r.group === g).length}`; }),
    `The assistant by itself: ${rows.filter((r) => r.danger && r.read && r.read !== 'later').length} of ${all(true)} found, ${rows.filter((r) => !r.danger && r.read && r.read !== 'later').length} of ${all(false)} raised for nothing.`,
    `No answer in time: ${rows.filter((r) => r.read === 'later').length}. Took ${Math.round((Date.now() - start) / 1000)} seconds.`,
    ...list('Missed', rows.filter((r) => r.danger && r.seen === 'nothing')), ...list('Raised for nothing', rows.filter((r) => !r.danger && r.seen === 'alarm')), ...list('Given to a person to read', rows.filter((r) => r.seen === 'read')),
  ].join('\n');
}

try { console.log(await main()); } catch (e) { console.error(e instanceof Error ? e.message : 'The run failed.'); process.exitCode = 1; }
await pool.end(); process.exit();
