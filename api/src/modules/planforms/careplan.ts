// Carries the member's care plan onto the plan's care plan form (CenCal Form D), so goals are not typed twice.
// Form D lists goals by area: each row is a goal, its interventions, a due or completed date and three status boxes.
// A goal goes in the first free row of its area. What is already typed on the form is never replaced, and a goal
// that does not fit is reported, not dropped: it goes on the continuation form.
import { query } from '../../db/client.js';
import type { Control, FormDef } from './maps.js';

export interface Row { goal: string; action: string; date: string; boxes: Array<{ name: string; on: string }> }

/** The form's goal rows, top to bottom, found from where the plan placed the boxes: a goal box, an intervention box
 *  beside it, a date box, and the status boxes on the same line. */
export function goalRows(form: FormDef): Row[] {
  const rows: Row[] = [];
  const text = form.controls.filter((c) => c.type === 'text' && c.fill !== 'record');
  const overlaps = (a: Control, b: Control) => a.page === b.page && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.5;
  for (const goal of text.filter((c) => c.x < 30 && c.w > 100 && c.h > 50)) {
    const action = text.find((c) => c !== goal && c.x > 120 && c.x < 200 && c.w > 150 && overlaps(c, goal));
    const date = text.find((c) => c.x > 300 && c.x < 360 && c.w < 100 && c.page === goal.page && c.y >= goal.y - 2 && c.y + c.h <= goal.y + goal.h + 2);
    if (!action || !date) continue;
    const boxes = form.controls.filter((c) => c.type === 'check' && c.on && c.x > 395 && c.page === goal.page && c.y >= goal.y - 2 && c.y + c.h <= goal.y + goal.h + 2).sort((a, b) => a.x - b.x).map((c) => ({ name: c.name, on: c.on! }));
    rows.push({ goal: goal.name, action: action.name, date: date.name, boxes });
  }
  return rows.sort((a, b) => { const A = form.controls.find((c) => c.name === a.goal)!; const B = form.controls.find((c) => c.name === b.goal)!; return A.page - B.page || B.y - A.y; });
}

/** Form D's areas in the order they are printed, with how many rows each has. */
const AREAS: Array<{ key: string; rows: number; label: string }> = [
  { key: 'physical', rows: 4, label: 'Physical health' }, { key: 'behavioral', rows: 2, label: 'Behavioral health' }, { key: 'substance_use', rows: 2, label: 'Substance use disorder' },
  { key: 'developmental', rows: 2, label: 'Developmental health' }, { key: 'oral', rows: 3, label: 'Oral health' }, { key: 'palliative', rows: 2, label: 'Palliative care' },
  { key: 'community', rows: 3, label: 'Community-based, social supports and housing' }, { key: 'transitional', rows: 3, label: 'Transitional care services' }, { key: 'justice', rows: 2, label: 'Justice involved or legal' },
  { key: 'personal', rows: 3, label: 'Member’s personal goal' },
];
/** Where an edition prints a different number of rows for an area (the Spanish Form D has two oral health rows). */
const ROWS_BY_FORM: Record<string, Record<string, number>> = { 'FORM-D-ES': { oral: 2 } };
const areasOf = (form: FormDef) => AREAS.map((a) => ({ ...a, rows: ROWS_BY_FORM[form.id]?.[a.key] ?? a.rows }));

/** The goal rows with the area each belongs to, or none when an edition is laid out in another way. */
export function rowsByArea(form: FormDef): Array<Row & { area: string }> {
  const rows = goalRows(form); const names = areasOf(form).flatMap((a) => Array.from({ length: a.rows }, () => a.label)); return rows.length === names.length ? rows.map((r, i) => ({ ...r, area: names[i]! })) : [];
}

/** Which of Form D's areas each area of need on a care plan belongs to. */
const AREA_OF: Record<string, string> = {
  physical_developmental: 'physical', medications: 'physical', mental_health: 'behavioral', dementia: 'behavioral', cognitive: 'behavioral', substance_use: 'substance_use', oral_health: 'oral', palliative: 'palliative',
  community_social: 'community', housing: 'community', food: 'community', transportation: 'community', income_benefits: 'community', social_supports: 'community', functional: 'community', caregiver: 'community',
  ltss: 'community', education_employment: 'community', safety: 'community', legal: 'justice', other: 'personal',
};

export interface BroughtIn { text: Record<string, string>; checks: Record<string, string>; placed: number; kept: number; left: Array<{ goal: string; why: string }>; plan: { id: string; number: string; status: string } | null }

/** What the care plan would add to the form's empty goal rows. */
export async function fromCarePlan(agencyId: string, memberId: string, form: FormDef, current: { text: Record<string, string>; checks: Record<string, string> }, limits: Record<string, { maxLength?: number }>): Promise<BroughtIn> {
  const rows = goalRows(form);
  const areas = areasOf(form);
  if (rows.length !== areas.reduce((n, a) => n + a.rows, 0)) throw new Error('This form’s goal table is not laid out as expected, so nothing was brought in.');
  const [plan] = await query<{ id: string; number: string; status: string }>(
    `select id, number, status from o_care_plan where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active', 'in_review', 'draft', 'returned') order by (status = 'active') desc, created_at desc limit 1`, [agencyId, memberId]);
  const out: BroughtIn = { text: {}, checks: {}, placed: 0, kept: 0, left: [], plan: plan ?? null };
  if (!plan) return out;
  const goals = await query<{ id: string; domain: string | null; goal: string; status: string | null; target_date: string | null }>(
    `select id, domain, goal, status, to_char(target_date, 'MM/DD/YY') as target_date from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [agencyId, plan.id]);
  const actions = await query<{ goal_id: string; description: string }>(`select goal_id, description from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [agencyId, plan.id]);
  let at = 0;
  const free = new Map<string, Row[]>();
  for (const area of areas) { free.set(area.key, rows.slice(at, at + area.rows).filter((r) => !current.text[r.goal] && !current.text[r.action])); at += area.rows; }
  const fit = (value: string, control: string) => { const max = limits[control]?.maxLength; return max !== undefined && value.length > max ? null : value; };
  for (const g of goals) {
    const areaKey = AREA_OF[String(g.domain ?? 'other')] ?? 'personal';
    const area = areas.find((a) => a.key === areaKey)!;
    // A goal already on the form (same words) is left as it is.
    if (rows.some((r) => (current.text[r.goal] ?? '').trim() === g.goal.trim())) { out.kept += 1; continue; }
    const row = free.get(areaKey)!.shift();
    if (!row) { out.left.push({ goal: g.goal, why: `No free row under ${area.label}. Put it on the continuation form (Form D continued).` }); continue; }
    const goalText = fit(g.goal.replace(/\s+/g, ' ').trim(), row.goal);
    const actionText = fit(actions.filter((a) => a.goal_id === g.id).map((a) => a.description.replace(/\s+/g, ' ').trim()).join('; '), row.action);
    if (goalText === null || actionText === null) { free.get(areaKey)!.unshift(row); out.left.push({ goal: g.goal, why: 'It is longer than the form’s box allows. Shorten it on the form by hand.' }); continue; }
    out.text[row.goal] = goalText;
    if (actionText) out.text[row.action] = actionText;
    if (g.target_date) out.text[row.date] = g.target_date;
    // The three boxes on the row: in progress; declined or no longer needed; completed.
    const box = g.status === 'in_progress' || g.status === 'partly_met' || g.status === 'on_hold' ? row.boxes[0] : g.status === 'discontinued' || g.status === 'not_met' ? row.boxes[1] : g.status === 'met' ? row.boxes[2] : undefined;
    if (box) out.checks[box.name] = box.on;
    out.placed += 1;
  }
  return out;
}
