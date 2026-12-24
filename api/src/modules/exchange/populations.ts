// The state's sixteen population of focus flags of a case, each Yes, No or not recorded (DHCS member file and return file).
// "Not recorded" is never read as No: the return file stops there until somebody records it, or a person with the right decides, by name, what is sent.
import { levelsOf } from './keys.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { checkRow, draftFile, planOfFile, saveCounts, type StoredRow } from './outbound.js';
import { getSettings, logEvent } from './settings.js';
import { isEcmType } from '../casework/program-rules.js';
import { plain } from './values.js';
import { todayOf } from '../clinical/common.js';

export const UNKNOWN_FLAG = 'population_not_recorded';
export type Answer = 'yes' | 'no';
export interface Flag { column: string; age: 'adult' | 'child'; label: string }
export const FLAGS: Flag[] = [
  ['10', 'Experiencing homelessness, without children or youth living with them'], ['11', 'Homeless families'], ['12', 'At risk for avoidable hospital or emergency department use'], ['13', 'Serious mental health or substance use disorder needs'],
  ['14', 'Transitioning from incarceration'], ['15', 'Living in the community and at risk for long-term care'], ['16', 'Nursing facility resident transitioning to the community'], ['17', 'Birth equity'],
  ['18', 'Unaccompanied children or youth experiencing homelessness'], ['19', 'Homeless families'], ['20', 'At risk for avoidable hospital or emergency department use'], ['21', 'Serious mental health or substance use disorder needs'],
  ['22', 'In CCS or the CCS Whole Child Model with needs beyond the CCS condition'], ['23', 'Involved in child welfare'], ['24', 'Transitioning from incarceration'], ['25', 'Birth equity'],
].map(([n, label]) => ({ column: `ECM_RTF.T5.${n}`, age: Number(n) < 18 ? 'adult' : 'child', label: label! }));
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' && value.startsWith('{') ? value.slice(1, -1).split(',').filter(Boolean) : []);
type Stored = Record<string, Answer>;
const stored = (value: unknown): Stored => (value && typeof value === 'object' ? value as Stored : {});
/** Two cases in one row: one Yes is Yes, and No only when no case says otherwise. */
export const joinFlags = (all: unknown[]): Stored => all.map(stored).reduce((out, f) => ({ ...out, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === 'yes' || out[k] === 'yes' ? 'yes' : 'no'])) }), {} as Stored);
/** Each flag's answer; missing means not recorded. A population confirmed on the case is Yes. A flag of the other age group is No, because the member's age says so. */
export function flagsOf(episode: Record<string, unknown>, age: number | null, map: Record<string, string>): Record<string, Answer | undefined> {
  const said = stored(episode.population_flags); const confirmed = new Set(list(episode.populations_confirmed).map((p) => map[p]).filter(Boolean));
  return Object.fromEntries(FLAGS.map((f) => [f.column, age !== null && (age < 21) !== (f.age === 'child') ? 'no' : confirmed.has(f.column) ? 'yes' : said[f.column]]));
}
const yearsOld = (dob: unknown, today: string): number | null => { const d = plain(dob); return /^\d{4}-/.test(d) ? Number(today.slice(0, 4)) - Number(d.slice(0, 4)) - (today.slice(5) < d.slice(5) ? 1 : 0) : null; };
async function facts(ctx: Ctx, episodeId: string) {
  const e = await getRecord(ctx, 'episode', episodeId); const m = await getRecord(ctx, 'member', String(e.member_id)); const age = yearsOld(m.date_of_birth, todayOf(ctx)); const group: Flag['age'] = age !== null && age < 21 ? 'child' : 'adult';
  const map = (await getSettings(ctx.agency.id)).crosswalks.populationToRtf[group] as Record<string, string>; return { e, group, map, answers: flagsOf(e, age, map) };
}
defineAction({
  name: 'show_population_flags', title: 'Show the state reporting flags', effect: 'read', permission: ['episode.view'], description: 'Shows, for a case, which of the state’s population of focus flags are Yes, No or not recorded.',
  input: z.object({ episode_id: z.uuid().describe('The case.') }),
  run: async (ctx, i) => { const { e, group, map, answers } = await facts(ctx, i.episode_id); const confirmed = new Set(list(e.populations_confirmed).map((p) => map[p])); const program = e.program_id ? await getRecord(ctx, 'program', String(e.program_id), { system: true, audit: false }) : null; return { applies: isEcmType(program?.type as string | undefined), group, flags: FLAGS.filter((f) => f.age === group).map((f) => ({ key: f.column, label: f.label, answer: answers[f.column] ?? null, confirmed: confirmed.has(f.column) })) }; },
});
defineAction({
  name: 'set_population_flags', title: 'Record the state reporting flags', effect: 'change', permission: ['episode.edit'], description: 'Records for a case whether each of the state’s population of focus flags is Yes, No or not known. Yes for a population of the case’s own list also confirms it there and needs evidence.',
  input: z.object({ episode_id: z.uuid().describe('The case.'), flags: z.record(z.string(), z.enum(['yes', 'no', 'unknown'])).describe('The answer per flag key.'), evidence: z.string().trim().max(2000).nullish().describe('What a Yes rests on.') }),
  run: async (ctx, i) => {
    const { e, group, map } = await facts(ctx, i.episode_id); const confirmed = new Set(list(e.populations_confirmed)); const said = { ...stored(e.population_flags) };
    for (const [column, answer] of Object.entries(i.flags)) {
      if (!FLAGS.some((f) => f.column === column && f.age === group)) throw badRequest('This flag is for the other age group.');
      const own = Object.entries(map).find(([, c]) => c === column)?.[0]; if (own) { if (answer === 'yes') confirmed.add(own); else confirmed.delete(own); }
      if (answer === 'unknown') delete said[column]; else said[column] = answer;
    }
    const evidence = i.evidence?.trim(); if (Object.values(i.flags).includes('yes') && !evidence && !String(e.populations_evidence ?? '').trim()) throw fieldError('evidence', 'Evidence is required for a Yes.');
    // The list of the case keeps its own rule: who may confirm, and with what evidence.
    if ([...confirmed].sort().join() !== list(e.populations_confirmed).sort().join() || (evidence && evidence !== e.populations_evidence)) await updateRecord(ctx, 'episode', e.id, { populations_confirmed: [...confirmed], ...(evidence ? { populations_evidence: evidence } : {}) });
    await updateRecord(ctx, 'episode', e.id, { population_flags: said }, { system: true }); return { saved: true };
  },
});
defineAction({
  name: 'decide_unknown_flags', title: 'Decide what unrecorded populations are sent as', effect: 'final', permission: ['plan_files.manage'], description: 'For populations of focus nobody recorded, decides with a reason what this one return file says. The cases themselves stay unrecorded.',
  input: z.object({ file_id: z.uuid().describe('The return file being prepared.'), send_as: z.enum(['0', 'NA'], { error: 'Choose what is sent.' }).describe('0 for No, NA for not applicable.'), reason: z.string().trim().min(5, 'Reason is required.').max(500).describe('Why the file goes without the answers.') }),
  run: async (ctx, i) => {
    const file = await draftFile(ctx, i.file_id, ['draft'], 'changed'); if (file.kind !== 'ECM_RTF') throw badRequest('Only the ECM return file has these populations.'); let rows = 0; const plan = await planOfFile(ctx, file);
    for (const row of await query<StoredRow>(`select * from exchange_file_row where agency_id = $1 and file_id = $2`, [ctx.agency.id, file.id])) {
      const open = FLAGS.filter((f) => !row.values[f.column] && !row.overrides?.[f.column]); if (!open.length) continue;
      const mark = { value: i.send_as, reason: i.reason, by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), fingerprint: UNKNOWN_FLAG }; const overrides = { ...row.overrides, ...Object.fromEntries(open.map((f) => [f.column, mark])) };
      const problems = checkRow('ECM_RTF', { values: row.values, overrides, hints: row.result?.hints ?? {}, notes: row.result?.notes ?? [], links: row.links ?? [] }, String(file.schema_version), plan); await query(`update exchange_file_row set overrides = $2, problems = $3, levels = $4 where id = $1`, [row.id, sealedJson(ctx.agency.id, overrides), sealedJson(ctx.agency.id, problems), levelsOf(problems)]); rows += 1;
    }
    if (!rows) throw conflict('Every population is recorded in this file.'); await logEvent(ctx, file.id, 'unknown_flags_decided', `Populations not recorded go out as ${i.send_as === '0' ? 'No' : 'Not applicable'} on ${count(rows, 'row')}. Reason: ${i.reason}`, { sendAs: i.send_as }); await saveCounts(ctx, file.id); return { rows };
  },
});
