// What screens find, what a level-of-care tool recommends and how much risk the agency's own formula counts. Precedent: Epic's social drivers
// findings and its risk scores: the finding waits for a person, the inputs of a score stand beside it, and neither changes a record by itself.
// Social-need codes are ICD-10-CM codes of the Z55 to Z65 range from the national code set that ships with the product. A person picks and confirms one.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, sys, sysCreate, sysUpdate, todayOf, settingsOf } from './common.js';
import { allFields, neutralWords, tr, type FormDefinition, type FormField, type Severity } from './forms-eval.js';
import { codeOn } from './icd10.js';
import { addDays, hashOf } from './rules.js';

export const NEED_DOMAINS = ['food', 'housing', 'transportation', 'utilities', 'safety', 'finance', 'employment', 'education'] as const;
// Where the suggestions come from, read on Dec 23, 2026:
// - The state's priority list: All Plan Letter 21-009 (revised Feb 3, 2022), Collecting Social Determinants of Health Data, 25 codes of the Z55 to Z65 range.
//   The state's site refused an automated read, so the table was read from health plans' own reprints (Feb 2022 and Aug 2026), which agree. No later letter
//   that replaces it was found. Two of its codes are no longer complete codes (Z59.1, Z59.7); the codes under them in the national code set stand for them.
// - The domains: the social risk domains of the Gravity Project (HL7 SDOH Clinical Care guide 3.1.0 draft, 2026), which names food, homelessness,
//   housing instability, inadequate housing, transportation, utility, financial insecurity, material hardship, unemployment, education and health literacy.
// Not confirmed: which code belongs under which of our domains. The letter does not group its codes, and the Gravity code lists were not read; the grouping
// follows the wording of each code. Priority codes about family, isolation, abuse history and incarceration fit no need domain here and are not offered.
export const NEED_CODE_SOURCE = 'State priority codes: All Plan Letter 21-009, revised Feb 3, 2022. Grouping by domain: not confirmed.';
/** Codes a person may choose from for a need of each domain, the state's priority codes first. None is chosen for them; safety has none in this range that fits without a clinical finding. */
export const NEED_CODES: Record<string, string[]> = {
  food: ['Z59.41', 'Z59.48'], housing: ['Z59.00', 'Z59.01', 'Z59.02', 'Z59.10', 'Z59.11', 'Z59.19', 'Z59.3', 'Z59.811', 'Z59.812', 'Z59.819', 'Z59.89'],
  transportation: ['Z59.82'], utilities: ['Z58.6', 'Z59.12', 'Z59.861'], safety: [], finance: ['Z59.71', 'Z59.72', 'Z59.6', 'Z59.869', 'Z59.87'],
  employment: ['Z56.0', 'Z56.9'], education: ['Z55.0', 'Z55.5', 'Z55.6', 'Z55.9'],
};
const PRIORITY = ['Z55.0', 'Z58.6', 'Z59.00', 'Z59.01', 'Z59.02', 'Z59.1', 'Z59.3', 'Z59.41', 'Z59.48', 'Z59.7', 'Z59.811', 'Z59.812', 'Z59.819', 'Z59.89', 'Z60.2', 'Z60.4', 'Z62.819', 'Z63.0', 'Z63.4', 'Z63.5', 'Z63.6', 'Z63.72', 'Z65.1', 'Z65.2', 'Z65.8'];
/** On the state's priority list, or a complete code under one that is no longer complete. */
export const isPriorityCode = (code: string) => PRIORITY.includes(code) || /^Z59\.(1|7)\d$/.test(code);

const openEpisode = async (ctx: Ctx, memberId: string) => (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, memberId]))[0]?.id ?? null;

/** A screen's alert whose flag is need_<domain> is a need. One open need for each domain: a later screen does not pile up another. */
export async function needsFrom(ctx: Ctx, response: RecordRow, alerts: Array<{ flag: string | null; message: string; severity: Severity; restricted?: boolean }>): Promise<number> {
  let made = 0;
  for (const alert of alerts) {
    const domain = /^need_([a-z]+)$/.exec(alert.flag ?? '')?.[1];
    if (!domain || !(NEED_DOMAINS as readonly string[]).includes(domain)) continue;
    const there = await query(`select 1 from o_identified_need where agency_id = $1 and member_id = $2 and domain = $3 and deleted_at is null and (status <> 'dismissed' or response_id = $4)`, [ctx.agency.id, response.member_id, domain, response.id]);
    if (there.length) continue;
    await sysCreate(ctx, 'identified_need', { member_id: response.member_id, episode_id: response.episode_id ?? (await openEpisode(ctx, String(response.member_id))), domain, detail: alert.restricted ? neutralWords(alert.severity, alert.flag, 'en') : alert.message, status: 'identified', response_id: response.id, found_by: `${String(response.form_name)} ${String(response.number)}`, found_on: todayOf(ctx), sensitive: domain === 'safety' || response.sensitive === true });
    made += 1;
  }
  return made;
}

async function need(ctx: Ctx, id: string): Promise<RecordRow> {
  const found = await getRecord(ctx, 'identified_need', id);
  assertCan(ctx, 'form_response.edit');
  return found;
}

defineAction({
  name: 'accept_identified_need', title: 'Accept a need', effect: 'change', permission: ['identified_need.view', 'form_response.edit'], description: 'Accepts a need a screen found.',
  input: z.object({ need_id: z.uuid().describe('The need.') }),
  run: async (ctx, i) => { const n = await need(ctx, i.need_id); await sysUpdate(ctx, 'identified_need', n.id, { status: 'accepted', decided_by: ctx.user.id, decided_on: todayOf(ctx), dismiss_reason: null }); return { id: n.id }; },
});
defineAction({
  name: 'edit_identified_need', title: 'Edit a need', effect: 'change', permission: ['identified_need.view', 'form_response.edit'], description: 'Changes the domain or the details of a need a screen found.',
  input: z.object({ need_id: z.uuid().describe('The need.'), domain: z.enum(NEED_DOMAINS).describe('The domain.'), detail: z.string().trim().min(3, 'Details is required.').max(1000).describe('The need in words.') }),
  run: async (ctx, i) => { const n = await need(ctx, i.need_id); if (n.diagnosis_id && i.domain !== n.domain) throw badRequest('A code is confirmed for this need. Its domain stays.'); await sysUpdate(ctx, 'identified_need', n.id, { domain: i.domain, detail: i.detail }, 'Need edited'); return { id: n.id }; },
});
defineAction({
  name: 'dismiss_identified_need', title: 'Dismiss a need', effect: 'change', permission: ['identified_need.view', 'form_response.edit'], description: 'Dismisses a need a screen found, with the reason.',
  input: z.object({ need_id: z.uuid().describe('The need.'), reason: z.string().trim().min(3, 'Reason is required.').max(1000).describe('Why it is not a need.') }),
  run: async (ctx, i) => { const n = await need(ctx, i.need_id); await sysUpdate(ctx, 'identified_need', n.id, { status: 'dismissed', decided_by: ctx.user.id, decided_on: todayOf(ctx), dismiss_reason: i.reason }, i.reason); return { id: n.id }; },
});
defineAction({
  name: 'confirm_need_code', title: 'Add a social-need code to the problem list', effect: 'final', permission: ['identified_need.view', 'diagnosis.create'], description: 'Adds the ICD-10 social-need code the person chose to the member’s problem list.',
  input: z.object({ need_id: z.uuid().describe('The need.'), code: z.string().trim().toUpperCase().regex(/^Z(5[5-9]|6[0-5])(\.\d{1,4})?$/, 'Choose a code from Z55 to Z65.').describe('The ICD-10 code, from Z55 to Z65.') }),
  run: async (ctx, i) => {
    const n = await need(ctx, i.need_id);
    if (n.status === 'dismissed') throw badRequest('This need was dismissed.');
    if (n.diagnosis_id) throw badRequest('A code is already confirmed for this need.');
    const found = await codeOn(i.code, todayOf(ctx));
    if (!found?.billable) throw fieldError('code', 'That is not a complete ICD-10 code for today.');
    const d = await createRecord(ctx, 'diagnosis', { member_id: n.member_id, episode_id: n.episode_id ?? null, kind: 'social_need', code: found.code, description: found.description, status: 'active', diagnosed_on: todayOf(ctx) }, { decided: true });
    await sysUpdate(ctx, 'identified_need', n.id, { status: 'accepted', code: found.code, code_confirmed_by: ctx.user.id, diagnosis_id: d.id, decided_by: n.decided_by ?? ctx.user.id, decided_on: n.decided_on ?? todayOf(ctx) });
    return { id: n.id, diagnosisId: d.id };
  },
});

/** The codes that may be offered for a domain, with the description of the code set and whether the state lists it as a priority. */
export async function needCodes(ctx: Ctx): Promise<Record<string, Array<{ code: string; description: string; priority: boolean }>>> {
  assertCan(ctx, 'identified_need.view');
  const out: Record<string, Array<{ code: string; description: string; priority: boolean }>> = {};
  for (const [domain, codes] of Object.entries(NEED_CODES)) out[domain] = (await Promise.all(codes.map((code) => codeOn(code, todayOf(ctx))))).flatMap((c) => (c?.billable ? [{ code: c.code, description: c.description, priority: isPriorityCode(c.code) }] : [])).sort((a, b) => Number(b.priority) - Number(a.priority));
  return out;
}

// ----- Level of care -----
/** What a level-of-care tool recommends: the named range of its first score. Kept at completion, so a later edition of the tool changes nothing. */
export function recommendedLevel(isLevelTool: boolean, scoreBand: unknown, outcome: unknown): { recommended: string } | null {
  const level = String(scoreBand ?? outcome ?? '').trim();
  return isLevelTool && level ? { recommended: level } : null;
}
defineAction({
  name: 'record_level_of_care', title: 'Record the level of care', effect: 'change', permission: ['notes.sign'],
  description: 'Records the level of care a clinician chooses after a level-of-care tool. A level other than the recommended one needs a reason; both are kept.',
  input: z.object({ response_id: z.uuid().describe('The completed level-of-care tool.'), level: z.string().trim().min(1, 'Level of care is required.').max(200).describe('The level the clinician chooses.'), reason: z.string().trim().max(2000).optional().describe('Why it differs from the recommended level.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'form_response', i.response_id);
    const held = r.level_of_care as { recommended?: string } | null;
    if (!held?.recommended || r.status === 'draft') throw badRequest('This form has no recommended level of care.');
    if (!ctx.membership.credentials) throw forbidden('A clinician records the level of care. Your staff record has no credentials.');
    if (i.level !== held.recommended && !(i.reason ?? '').trim()) throw fieldError('reason', 'Reason is required when the level differs from the recommended one.');
    await sysUpdate(ctx, 'form_response', r.id, sys({ level_of_care: { recommended: held.recommended, chosen: i.level, reason: i.level === held.recommended ? null : i.reason, at: todayOf(ctx), by: ctx.user.id, by_name: `${ctx.user.name}, ${ctx.membership.credentials}` } }), `Level of care: ${i.level}`);
    await closeTask(ctx, `form_response:${r.id}:level_of_care`);
    return { id: r.id };
  },
});

// ----- Risk level -----
export interface RiskInput { label: string; kind: 'ed_visits' | 'admissions' | 'flag' | 'answer'; match?: string | null; points: number }
export interface RiskFormula { inputs: RiskInput[]; levels: Array<{ label: string; min: number }> }
export interface RiskValue { level: string; total: number; inputs: Array<{ label: string; value: number; points: number }>; formula: string }

/** What screening setup chooses from, by name: the roles, the tools, the questions of each published form that have a fixed set of answers, and the flags those forms raise.
 *  A formula keeps the flag, or `form.question=answer`, as before; this only lets a person pick them. */
export async function screeningChoices(ctx: Ctx) {
  assertCan(ctx, 'setup.customize');
  const roles = await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]);
  const published = await query<{ key: string; name: string; category: string; definition: FormDefinition | null }>(
    `select f.key, f.name, f.category, (select v.definition from o_form_version v where v.agency_id = f.agency_id and v.form_id = f.id and v.deleted_at is null order by v.version desc limit 1) as definition
       from o_form_definition f where f.agency_id = $1 and f.deleted_at is null and f.status = 'published' and f.category <> 'note_template' order by f.name`, [ctx.agency.id]);
  const answersOf = (f: FormField): Array<{ value: string; label: string }> => {
    if (f.type === 'yes_no') return [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
    if (f.type === 'single_choice' || f.type === 'dropdown') return (f.options ?? []).map((o) => ({ value: String(o.value), label: tr(o.label, 'en') }));
    const s = f.type === 'scale' ? f.scale ?? { min: 0, max: 10 } : null;
    return s && !(s.step && s.step !== 1) && s.max - s.min <= 20 ? Array.from({ length: s.max - s.min + 1 }, (_, i) => ({ value: String(s.min + i), label: String(s.min + i) })) : [];
  };
  const flags = new Map<string, { flag: string; label: string; forms: string[] }>();
  const forms = published.flatMap((f) => {
    if (!f.definition?.pages) return [];
    for (const a of f.definition.alerts ?? []) {
      if (!a.flag) continue;
      const held = flags.get(a.flag) ?? { flag: a.flag, label: tr(a.message, 'en'), forms: [] };
      if (!held.forms.includes(f.name)) held.forms.push(f.name);
      flags.set(a.flag, held);
    }
    const questions = allFields(f.definition).flatMap((q) => { const options = /^[a-z0-9_]+$/.test(q.key) ? answersOf(q) : []; return options.length ? [{ key: q.key, label: `${q.number ? `${q.number}. ` : ''}${tr(q.label, 'en')}`, options }] : []; });
    return questions.length ? [{ key: f.key, name: f.name, questions }] : [];
  });
  return { roles, instruments: published.filter((f) => f.category === 'instrument' || f.category === 'assessment').map(({ key, name }) => ({ key, name })), forms, flags: [...flags.values()] };
}

export const formulaWords = (f: RiskFormula) => `Points = ${f.inputs.map((i) => `${i.label} (${i.kind === 'ed_visits' || i.kind === 'admissions' ? `${i.points} each in 12 months` : i.points})`).join(' + ')}. ${[...f.levels].sort((a, b) => a.min - b.min).map((l) => `${l.label} from ${l.min}`).join(', ')}.`;

/** What the agency's own formula makes of the record today. Null while the agency has written none. */
export async function riskNow(ctx: Ctx, memberId: string): Promise<RiskValue | null> {
  const f = settingsOf(ctx).riskFormula;
  if (!f?.inputs.length || !f.levels.length) return null;
  const since = addDays(todayOf(ctx), -365);
  const stays = async (types: string[]) => Number((await query<{ n: number }>(`select count(*)::int as n from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and type = any($3::text[]) and coalesce(admit_date, discharge_date) >= $4::date`, [ctx.agency.id, memberId, types, since]))[0]!.n);
  // The latest completed answers of each form: an old positive answer does not outlive a newer negative one.
  const latest = await query<{ form_key: string; flags: string[] | null; answers: Record<string, unknown> | null }>(`select distinct on (form_key) form_key, flags, answers from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and status <> 'draft' and practice_mode is not true order by form_key, completed_at desc nulls last`, [ctx.agency.id, memberId]);
  const inputs: RiskValue['inputs'] = [];
  for (const input of f.inputs) {
    let value = 0;
    if (input.kind === 'ed_visits') value = await stays(['ed_visit']);
    else if (input.kind === 'admissions') value = await stays(['hospital_admission', 'psychiatric_admission']);
    else if (input.kind === 'flag') value = latest.some((r) => (r.flags ?? []).includes(String(input.match))) ? 1 : 0;
    else { const m = /^([a-z0-9_]+)\.([a-z0-9_]+)=(.*)$/.exec(String(input.match ?? '')); value = m && latest.some((r) => r.form_key === m[1] && String(r.answers?.[m[2]!] ?? '') === m[3]) ? 1 : 0; }
    inputs.push({ label: input.label, value, points: value * input.points });
  }
  const total = inputs.reduce((n, i) => n + i.points, 0);
  const level = [...f.levels].sort((a, b) => b.min - a.min).find((l) => total >= l.min)?.label ?? 'No level';
  return { level, total, inputs, formula: formulaWords(f) };
}

/** Keeps a new entry in the history when the value or what it came from has changed. It changes nothing else on the member or the case. */
export async function recordRisk(ctx: Ctx, memberId: string): Promise<RiskValue | null> {
  const value = await riskNow(ctx, memberId);
  if (!value) return null;
  const [last] = await query<{ level: string; total: number; inputs: unknown; formula: string }>(`select level, total, inputs, formula from o_risk_level where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, memberId]);
  if (!last || hashOf({ l: last.level, t: Number(last.total), i: last.inputs, f: last.formula }) !== hashOf({ l: value.level, t: value.total, i: value.inputs, f: value.formula })) {
    await sysCreate(ctx, 'risk_level', { member_id: memberId, level: value.level, total: value.total, inputs: value.inputs, formula: value.formula, computed_on: todayOf(ctx), computed_by: ctx.user.id.startsWith('system') ? null : ctx.user.id });
  }
  return value;
}

export async function riskView(ctx: Ctx, memberId: string) {
  assertCan(ctx, 'risk_level.view');
  await getRecord(ctx, 'member', memberId);
  const current = await recordRisk(ctx, memberId);
  const history = await query<Record<string, unknown>>(`select h.id, h.level, h.total, h.inputs, h.formula, to_char(h.computed_on, 'YYYY-MM-DD') as computed_on, u.name as computed_by from o_risk_level h left join "user" u on u.id = h.computed_by where h.agency_id = $1 and h.member_id = $2 and h.deleted_at is null order by h.created_at desc limit 50`, [ctx.agency.id, memberId]);
  return { configured: Boolean(current), current, history };
}

onRecordEvent(async ({ type, ctx, object, record }) => {
  if (type === 'deleted' || !record.member_id) return;
  if ((object === 'form_response' && record.status !== 'draft') || object === 'transition_event') await recordRisk(ctx, String(record.member_id));
});
