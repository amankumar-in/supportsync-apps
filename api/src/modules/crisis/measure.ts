// How well the check for danger works with the real AI provider. The sentences of scripts/danger-fresh.ts go the way a member's text goes: first the words, then the reading for meaning. It only asks: no mark, task, notice or message
// is made, and everybody in the sentences is made up. The server measures by itself, once for each version of the check, and writes one line into its log. By hand: scripts/try-danger.ts.
import { queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { every, once } from '../../lib/jobs.js';
import { leaving } from '../../lib/leaving.js';
import { registerDdl } from '../../platform/ddl.js';
import type { Fresh } from '../../scripts/danger-fresh.js';
import { sumOf } from '../ai/version.js';
import { isAway } from '../assistant/away.js';
import { processor, providerReady } from '../assistant/provider.js';
import type { Reading } from './meaning.js';
import { dangerIn } from './words.js';

registerDdl(`create table if not exists danger_measure (version text primary key, model text not null, started_at timestamptz not null, tries integer not null default 1, ended_at timestamptz, result jsonb)`);

/** What the care team would see: an alarm, a request to read the message, or nothing. */
export type Seen = 'alarm' | 'read' | 'nothing';
export interface Tried extends Fresh { /** Its place in danger-fresh.ts, from 1. */ no: number; seen: Seen; why: string; by: 'words' | 'assistant' | 'nobody'; /** What the assistant says by itself, also where the words had found it. */ read: Reading }
/** Null when the assistant is off for this agency: then nothing can be measured. */
export async function trySentence(agencyId: string, f: Fresh, no: number): Promise<Tried | null> {
  const { meaningOf } = await import('./meaning.js'); const found = dangerIn(f.text); const read = await meaningOf(agencyId, { where: 'Text', text: f.text, ...(found?.unsure ? { maybe: found.kind } : {}) }); if (read === 'off') return null; const row = { ...f, no, read };
  if (found && !found.unsure) return { ...row, seen: 'alarm', why: found.kind, by: 'words' };
  if (read === 'later') return { ...row, seen: found ? 'alarm' : 'read', why: 'no answer', by: 'nobody' };
  if (read === 'unsure') return { ...row, seen: found ? 'alarm' : 'read', why: 'not sure', by: 'assistant' };
  return { ...row, seen: read ? 'alarm' : 'nothing', why: read ?? 'none', by: 'assistant' };
}

/** One line for the log: numbers only, never a sentence. A sentence that nobody answered counts as not answered, not as found, unless the words alone had raised it. */
export function measured(rows: Tried[], version: string, model: string): string {
  const some = (danger: boolean, test: (r: Tried) => boolean) => rows.filter((r) => r.danger === danger && test(r)); const nos = (list: Tried[]) => (list.length ? ` (${list.map((r) => r.no).join(', ')})` : '');
  const silent = (r: Tried) => r.by === 'nobody'; const raised = (r: Tried) => r.seen === 'alarm' && !silent(r); const asked = (r: Tried) => r.seen === 'read' && !silent(r); const quiet = (r: Tried) => r.seen === 'nothing'; const all = (danger: boolean) => some(danger, () => true).length;
  return `Danger check measured, version ${version}, model ${model}. Dangerous: ${some(true, raised).length} of ${all(true)} found, ${some(true, (r) => r.by === 'words').length} of them by the words alone; given to a person because not sure ${some(true, asked).length}${nos(some(true, asked))}; missed ${some(true, quiet).length}${nos(some(true, quiet))}. `
    + `Harmless: ${some(false, raised).length} of ${all(false)} marked by mistake${nos(some(false, raised))}, ${some(false, (r) => r.by === 'words').length} of them by the words alone; given to a person because not sure ${some(false, asked).length}${nos(some(false, asked))}. `
    + `Failed or timed out: ${rows.filter((r) => r.read === 'later').length} of ${rows.length}${nos(rows.filter((r) => r.read === 'later'))}.`;
}

/** The check is what decides: the words, the instructions, the model, and the sentences it is measured with. Each run asks once for each sentence, so nothing else starts one. */
export const dangerVersion = (): string => sumOf(['crisis/words', 'crisis/meaning', '../scripts/danger-fresh'], processor().model);
const TRIES = 3; let toldOff = false;
/** Measures the version that runs now unless that was done. Gives back the line it wrote, or null. One sentence after the other, so that a real message never waits for it. */
export async function measureDanger(): Promise<string | null> {
  if (!providerReady() || isAway()) return null; const version = dangerVersion(); const { model } = processor(); const at = now();
  // Whoever writes the row measures. One that was broken off is taken up again after an hour, and never more than three times.
  const [mine] = await queryAs('controls', `insert into danger_measure as d (version, model, started_at) values ($1, $2, $3) on conflict (version) do update set started_at = $3, tries = d.tries + 1 where d.ended_at is null and d.tries < ${TRIES} and d.started_at < $3::timestamptz - interval '1 hour' returning 1`, [version, model, at]); if (!mine) return null;
  // Broken off by nobody's fault: this try does not count, and the next server begins at once.
  const giveBack = () => queryAs('controls', `update danger_measure set tries = tries - 1, started_at = 'epoch' where version = $1`, [version]);
  const { FRESH } = await import('../../scripts/danger-fresh.js'); const { evaluationAgency } = await import('../ai/evaluation.js'); const agencyId = await evaluationAgency(); const rows: Tried[] = [];
  for (const [i, f] of FRESH.entries()) {
    if (leaving()) { await giveBack(); return null; } const r = await inAgency(agencyId, () => trySentence(agencyId, f, i + 1));
    if (!r) { await giveBack(); if (!toldOff) console.log('Danger check not measured: the assistant is off.'); toldOff = true; return null; }
    if (isAway()) { await giveBack(); return null; } rows.push(r);
  }
  const line = measured(rows, version, model); const silent = rows.filter((r) => r.read === 'later').length;
  // With many unanswered the numbers say more about the provider than about the check: it is measured again later.
  await queryAs('controls', `update danger_measure set result = $2, ended_at = $3 where version = $1`, [version, JSON.stringify({ line, rows: rows.map(({ no, seen, why, by, read }) => ({ no, seen, why, by, read })) }), silent > rows.length / 10 ? null : now()]);
  console.log(line); return line;
}
/** Some minutes after the start, when the server has time. The job itself ends at once, so that a server that leaves does not wait for a measurement. */
export function startMeasureJob(): void {
  const run = () => { void measureDanger().catch((e) => console.error('Danger check could not be measured', e)); return Promise.resolve(); }; once(run, 4 * 60_000); every(run, 60 * 60_000);
}
