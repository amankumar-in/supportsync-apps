// The Population of Focus checklist and the other programs on a referral (research CM-012 and CM-022; DHCS Referral Standards, August 2024, tables 3A to 4G
// and T5). Precedent: Salesforce Health Cloud's assessment with an evaluated result. The wording is the state's, read from the plan form library. A tick is a
// person's: software, imports and the assistant never make one. Blank means "not ascertained", never "no".
// Each version of the criteria is a set with its source (MEMB-122). The set for a referral is the program's rule for the plan; ticks already made keep their own.
// The September 2026 Policy Guide set stands in criteria-sep-2026.json: it is "Not loaded" until the wording is in the file and a person has checked it.
import { isTrainee } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';
import { assistantScope } from '../assistant/scope.js';
import { closeTask, createTask } from '../clinical/common.js';
import library from '../planforms/library/elements.json' with { type: 'json' };
import september from './criteria-sep-2026.json' with { type: 'json' };
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { ruleFor } from '../programs/rules.js';

export const CRITERIA_VERSION = 'DHCS ECM Referral Standards, August 2024';

/** Table: its Population of Focus, its title, and what has to be ticked: every part needs one of its items (a group letter stands for its numbered items). */
type Table = { table: string; population: string; title: string; needs: string[][]; rule: string };
const TABLES: Table[] = [
  { table: '3A', population: 'homeless_adult', title: 'Homelessness', needs: [['A'], ['B']], rule: 'A and B' },
  { table: '3B', population: 'avoidable_utilization', title: 'Avoidable hospital or emergency room use', needs: [['A', 'B']], rule: 'A or B' },
  { table: '3C', population: 'smi_sud_adult', title: 'Serious mental health or substance use needs', needs: [['A'], ['B'], ['C']], rule: 'At least one from each of A, B, and C' },
  { table: '3D', population: 'justice_adult', title: 'Transitioning from incarceration', needs: [['A'], ['B']], rule: 'A and one of B' },
  { table: '3E', population: 'ltc_risk', title: 'At risk of long-term care institutionalization', needs: [['A'], ['B'], ['C']], rule: 'At least one from each of A, B, and C' },
  { table: '3F', population: 'nf_transition', title: 'Leaving a nursing facility', needs: [['A'], ['B'], ['C']], rule: 'A, B and C' },
  { table: '3G', population: 'birth_equity', title: 'Birth equity', needs: [['A'], ['B']], rule: 'A and B' },
  { table: '4A', population: 'homeless_child', title: 'Homelessness', needs: [['A', 'B']], rule: 'A or B' },
  { table: '4B', population: 'avoidable_utilization', title: 'Avoidable hospital or emergency room use', needs: [['A', 'B']], rule: 'A or B' },
  { table: '4C', population: 'smi_sud_child', title: 'Serious mental health or substance use needs', needs: [['A']], rule: 'one of A' },
  { table: '4D', population: 'justice_child', title: 'Leaving a youth correctional setting', needs: [['A']], rule: 'A' },
  { table: '4E', population: 'ccs', title: 'CCS or CCS Whole Child Model', needs: [['A'], ['B']], rule: 'A and B' },
  { table: '4F', population: 'child_welfare', title: 'Child welfare', needs: [['A', 'B', 'C', 'D', 'E']], rule: 'one of A to E' },
  { table: '4G', population: 'birth_equity', title: 'Birth equity', needs: [['A'], ['B']], rule: 'A and B' },
];

const ELEMENTS = library.elements as Array<{ id: string; table: string; kind: string; label: string }>;
// The plan's own criteria (3B.C, 4B.C) are shown only where a plan's are confirmed, and no plan's are; items with no printed words belong to the next version.
const ITEMS = ELEMENTS.filter((e) => TABLES.some((t) => t.table === e.table) && e.label && !/^\[/.test(e.label));
const OTHER = ELEMENTS.filter((e) => e.table === 'T5');
const code = (id: string) => id.slice(id.indexOf('.') + 1);

export interface CriteriaSet { key: string; version: string; source: string; loaded: boolean; tables: Table[]; items: typeof ELEMENTS }
const later = september as unknown as { key: string; version: string; source: string; reviewed: string | null; tables: Table[]; items: typeof ELEMENTS };
export const CRITERIA_SETS: CriteriaSet[] = [
  { key: 'aug_2024', version: CRITERIA_VERSION, source: 'DHCS ECM Referral Standards, August 2024', loaded: true, tables: TABLES, items: ITEMS },
  // Loaded once the file holds the state's wording and names who checked it against the PDF.
  { ...later, loaded: later.tables.length > 0 && later.items.length > 0 && Boolean(later.reviewed) },
];

export interface Tick { by: string; byName: string; at: string; version: string; note?: string | null }
interface Decision extends Tick { decision: 'meets' | 'does_not_meet'; reason: string }
export type Outcome = 'meets' | 'not_ascertained' | 'needs_review' | 'does_not_meet';

/** What the ticks show for one table. A part of the rule with nothing ticked beside a ticked one is for a person to look at, never a "no". */
export function outcomeOf(table: string, ticks: Record<string, unknown>, tables: Table[] = TABLES): Exclude<Outcome, 'does_not_meet'> {
  const t = tables.find((x) => x.table === table)!;
  const has = (letter: string) => Object.keys(ticks).some((id) => id.startsWith(`${table}.`) && new RegExp(`^${letter}\\d*$`).test(code(id)));
  const parts = t.needs.map((letters) => letters.some(has));
  return parts.every(Boolean) ? 'meets' : parts.some(Boolean) ? 'needs_review' : 'not_ascertained';
}

function ageOn(dob: string, on: string): number {
  return Number(on.slice(0, 4)) - Number(dob.slice(0, 4)) - (on.slice(5) < dob.slice(5) ? 1 : 0);
}

const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10);
const mapOf = <T>(v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, T>;

/** The set a referral is worked under: the one its ticks were made with, else the program's rule for the plan. */
export async function criteriaSetFor(ctx: Ctx, r: RecordRow): Promise<CriteriaSet> {
  const made = Object.values(mapOf<Tick>(r.criteria_ticks))[0]?.version;
  const chosen = made ? CRITERIA_SETS.find((s) => s.version === made) : undefined;
  if (chosen) return chosen;
  const rule = await ruleFor(query, ctx.agency.id, r, 'criteria_set', agencyToday(ctx));
  return CRITERIA_SETS.find((s) => s.loaded && s.key === rule?.value) ?? CRITERIA_SETS[0]!;
}
const checklist = async (ctx: Ctx, r: RecordRow) => checklistOf(ctx, r, await criteriaSetFor(ctx, r));

export function checklistOf(ctx: Ctx, r: RecordRow, set: CriteriaSet = CRITERIA_SETS[0]!) {
  const ticks = mapOf<Tick>(r.criteria_ticks); const decisions = mapOf<Decision>(r.criteria_decisions); const answers = mapOf<string>(r.other_program_answers);
  const usedDate = day(r.referral_date) || dayIn(ctx.agency.timezone, new Date(r.received_at as string));
  const age = r.person_dob ? ageOn(day(r.person_dob), usedDate) : null;
  const adult = age !== null && age >= 21;
  const tables = age === null ? [] : set.tables.filter((t) => t.table.startsWith(adult ? '3' : '4')).map((t) => ({
    table: t.table, title: t.title, rule: t.rule, population: t.population,
    result: (decisions[t.table]?.decision ?? outcomeOf(t.table, ticks, set.tables)) as Outcome, decision: decisions[t.table] ?? null,
    items: (set.key === 'aug_2024' ? ELEMENTS : set.items).filter((e) => e.table === t.table && (e.kind === 'group' || set.items.includes(e))).map((e) => ({ id: e.id, label: e.label, heading: e.kind === 'group', sub: /\d$/.test(code(e.id)), tick: ticks[e.id] ?? null })),
  }));
  return {
    version: set.version, notLoaded: CRITERIA_SETS.filter((x) => !x.loaded).map((x) => x.version), age, dateUsed: usedDate, ageGroup: age === null ? null : adult ? 'adult' : 'child', locked: (r.criteria_locked as { byName: string; at: string } | null) ?? null,
    may: ctx.can('plan_form.attest') && !isTrainee(ctx), tables,
    otherPrograms: OTHER.map((e) => ({ id: e.id, label: e.label.replace('Individuals for Individuals', 'Individuals'), answer: (answers[e.id] ?? null) as 'yes' | 'no' | 'unsure' | null })),
    reviews: Array.isArray(r.criteria_history) ? (r.criteria_history as unknown[]).length : 0,
  };
}

const referralId = z.uuid('Referral is required.').describe('The referral.');

/** The referral, for a person who may mark it. The assistant never does, whatever it is asked. */
async function forTick(ctx: Ctx, id: string): Promise<RecordRow> {
  if (assistantScope()) throw forbidden('A person must check this. Open the referral and check it there.');
  if (isTrainee(ctx)) throw forbidden('A trainee cannot mark the eligibility checklist.');
  const r = await getRecord(ctx, 'referral', id);
  if (r.criteria_locked) throw conflict('This checklist is locked. Start a new review to change it.');
  return r;
}

const stamp = (ctx: Ctx, version: string) => ({ by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), version });
const save = (ctx: Ctx, id: string, patch: Record<string, unknown>, reason: string) => updateRecord(ctx, 'referral', id, patch, { system: true, reason });

/** Every population whose table is met, kept for lists and reports. */
const met = (ticks: Record<string, unknown>, decisions: Record<string, Decision>, tables: Table[]) =>
  [...new Set(tables.filter((t) => (decisions[t.table]?.decision ?? outcomeOf(t.table, ticks, tables)) === 'meets').map((t) => t.population))];

defineAction({
  name: 'get_referral_checklist', title: 'Read a referral’s eligibility checklist', effect: 'read', permission: ['referral.view'],
  description: 'The Population of Focus tables for the member’s age with what is ticked and the result of each, and the answers about other programs.',
  input: z.object({ referral_id: referralId }),
  run: async (ctx, i) => checklist(ctx, await getRecord(ctx, 'referral', i.referral_id)),
});

defineAction({
  name: 'tick_referral_criterion', title: 'Check an eligibility criterion', effect: 'change', permission: ['referral.edit', 'plan_form.attest'],
  description: 'Ticks or unticks one item of the Population of Focus checklist in your own name. Only a person does this.',
  input: z.object({ referral_id: referralId, item: z.string().describe('Item ID such as 3A.A.'), ticked: z.boolean().describe('True ticks it, false leaves it blank.'), note: z.string().max(500).optional().describe('Evidence for the tick.') }),
  run: async (ctx, i) => {
    const r = await forTick(ctx, i.referral_id);
    const set = await criteriaSetFor(ctx, r); const check = checklistOf(ctx, r, set);
    if (check.age === null) throw badRequest('Enter the date of birth first. It determines which criteria apply.');
    if (!check.tables.some((t) => t.items.some((x) => x.id === i.item && !x.heading))) throw badRequest('That item is not on this member’s checklist.');
    const ticks = { ...mapOf<Tick>(r.criteria_ticks) };
    if (i.ticked) ticks[i.item] = { ...stamp(ctx, set.version), note: i.note?.trim() || ticks[i.item]?.note || null }; else delete ticks[i.item];
    // A decision was about the ticks as they stood; it is made again when they change.
    const decisions = { ...mapOf<Decision>(r.criteria_decisions) }; delete decisions[i.item.slice(0, i.item.indexOf('.'))];
    const saved = await save(ctx, r.id, { criteria_ticks: ticks, criteria_decisions: decisions, populations_met: met(ticks, decisions, set.tables) }, `Eligibility item ${i.item} ${i.ticked ? 'ticked' : 'cleared'}`);
    return checklist(ctx, saved);
  },
});

defineAction({
  name: 'decide_referral_population', title: 'Review a population of focus', effect: 'final', permission: ['referral.edit', 'plan_form.attest'],
  description: 'Records your decision and reason for a Population of Focus whose ticks do not settle it.',
  input: z.object({ referral_id: referralId, table: z.string().describe('Table such as 3C.'), decision: z.enum(['meets', 'does_not_meet']).describe('Your decision.'), reason: z.string().max(1000).describe('Why.') }),
  run: async (ctx, i) => {
    const r = await forTick(ctx, i.referral_id);
    const set = await criteriaSetFor(ctx, r);
    if (!checklistOf(ctx, r, set).tables.some((t) => t.table === i.table && t.result !== 'meets' && t.result !== 'not_ascertained')) throw badRequest('Only a population that needs review is decided manually.');
    if (!i.reason.trim()) throw badRequest('Reason is required.');
    const decisions = { ...mapOf<Decision>(r.criteria_decisions), [i.table]: { ...stamp(ctx, set.version), decision: i.decision, reason: i.reason.trim() } };
    return checklist(ctx, await save(ctx, r.id, { criteria_decisions: decisions, populations_met: met(mapOf(r.criteria_ticks), decisions, set.tables) }, `Population ${i.table} decided`));
  },
});

defineAction({
  name: 'lock_referral_checklist', title: 'Lock the eligibility checklist', effect: 'final', permission: ['referral.edit', 'plan_form.attest'],
  description: 'Locks the checklist in your name. It is then changed only by starting a new dated review.',
  input: z.object({ referral_id: referralId }),
  run: async (ctx, i) => {
    const r = await forTick(ctx, i.referral_id);
    return checklist(ctx, await save(ctx, r.id, { criteria_locked: { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), version: (await criteriaSetFor(ctx, r)).version } }, 'Eligibility checklist locked'));
  },
});

defineAction({
  name: 'start_referral_review', title: 'Start a new eligibility review', effect: 'change', permission: ['referral.edit', 'plan_form.attest'],
  description: 'Keeps the locked checklist as it was and opens a new one that starts from the same ticks.',
  input: z.object({ referral_id: referralId }),
  run: async (ctx, i) => {
    if (assistantScope()) throw forbidden('A staff member must start a new review.');
    const r = await getRecord(ctx, 'referral', i.referral_id);
    if (!r.criteria_locked) throw badRequest('The checklist is not locked.');
    const history = [...(Array.isArray(r.criteria_history) ? r.criteria_history : []), { locked: r.criteria_locked, ticks: r.criteria_ticks ?? {}, decisions: r.criteria_decisions ?? {} }];
    return checklist(ctx, await save(ctx, r.id, { criteria_history: history, criteria_locked: null }, 'New eligibility review started'));
  },
});

defineAction({
  name: 'ask_second_eligibility_review', title: 'Ask for a second review', effect: 'change', permission: ['referral.edit'],
  description: 'Gives a colleague a task to review this referral’s eligibility checklist.',
  input: z.object({ referral_id: referralId, user_id: z.uuid('Choose who reviews.').describe('The colleague.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'referral', i.referral_id);
    if (i.user_id === ctx.user.id) throw badRequest('Choose someone other than yourself.');
    await createTask(ctx, { subject: 'Review the eligibility checklist of the referral', short: 'Review the checklist', lines: [['Referral', String(r.number)]], assignee_id: i.user_id, due_date: dayIn(ctx.agency.timezone, now()), source: 'intake', source_key: `referral:${r.id}:second-review`, links: { referral_id: r.id } });
    return { asked: true };
  },
});

defineAction({
  name: 'answer_other_program', title: 'Record whether a member is in another program', effect: 'change', permission: ['referral.edit'],
  description: 'Records Yes, No or Unsure for one of the other programs on the state’s referral list. A Yes asks someone to confirm with the plan; it never changes eligibility.',
  input: z.object({ referral_id: referralId, program: z.string().describe('Item ID such as T5.B.'), answer: z.enum(['yes', 'no', 'unsure']).nullable().describe('The answer, or null to clear it.') }),
  run: async (ctx, i) => {
    const program = OTHER.find((e) => e.id === i.program);
    if (!program) throw badRequest('That program is not on the list.');
    const r = await getRecord(ctx, 'referral', i.referral_id);
    const answers = { ...mapOf<string>(r.other_program_answers) };
    if (i.answer) answers[i.program] = i.answer; else delete answers[i.program];
    const saved = await save(ctx, r.id, { other_program_answers: answers }, `Other program ${program.label}: ${i.answer ?? 'cleared'}`);
    const key = `referral:${r.id}:overlap:${i.program}`;
    if (i.answer === 'yes') await createTask(ctx, { subject: `Ask the plan whether ECM can go together with ${program.label.replace('Individuals for Individuals', 'Individuals')}`, short: 'Ask about both programs', assignee_id: (r.owner_id as string) ?? ctx.user.id, due_date: dayIn(ctx.agency.timezone, now()), source: 'intake', source_key: key, links: { referral_id: r.id } });
    else await closeTask(ctx, key);
    return checklist(ctx, saved);
  },
});

// A referral without a date of birth cannot be checked; its owner is asked to find it (once).
onRecordEvent(async (e) => {
  if (e.object !== 'referral' || !['new', 'in_review', 'pending_info'].includes(String(e.record.status))) return;
  const key = `referral:${e.record.id}:dob`;
  if (e.record.person_dob) await closeTask(e.ctx, key);
  // A linked member's birth date is on the member; a referral from the system's own work has nobody to ask yet.
  else if (e.type === 'created' && e.record.direction !== 'out' && !e.record.member_id && e.record.owner_id && !e.ctx.user.id.startsWith('system')) await createTask(e.ctx, { subject: 'Find the date of birth for the referral', short: 'Find the date of birth', lines: [['Referral', String(e.record.number)]], assignee_id: (e.record.owner_id as string) ?? null, source: 'intake', source_key: key, links: { referral_id: e.record.id } });
});
