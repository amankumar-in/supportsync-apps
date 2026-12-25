// What the member's own answers say about a need, for the care plan. The question "Is there a need in this area?" is one answer of many: somebody who sleeps in a car or thinks of suicide has a need
// also where that box says No. Goals are offered from it (plan-start.ts), an area with such an answer is not "No need" without a reason, and the approver sees both (careplans.ts).
// Precedent: Epic's care plan from a completed assessment, which lists the finding beside the problem it supports and asks for a reason where a clinician dismisses it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { readsAnswers } from './forms.js';

type Row = Record<string, any>;
/** One answer that shows a need. `area` is the part of the assessment; `crisis` asks for a safety plan and not only for care. */
export interface Evidence { area: string; words: string; crisis?: boolean; /** The answer itself is restricted. */ restricted?: boolean; /** The questions a restricted line is read from. */ fields?: string[] }
export interface Finding { area: string; crisis?: boolean; label: string; quote: string | null; path: string | null }

const yes = (v: unknown) => v === true || v === 'yes'; const no = (v: unknown) => v === false || v === 'no'; const has = (v: unknown, item: string) => Array.isArray(v) && v.includes(item);
/** Pure: what the answers of the comprehensive assessment show by themselves. An answer that can go either way, such as staying with others, is not read as a need. */
export function evidenceIn(a: Row): Evidence[] {
  const rows: Array<[boolean, Evidence]> = [
    [yes(a.suicide_thoughts), { area: 'behavioral', words: 'Thoughts of suicide or self-harm in the past month', crisis: true, restricted: true, fields: ['suicide_thoughts'] }],
    [yes(a.mh_hospital_past_year), { area: 'behavioral', words: 'Psychiatric hospital stay or crisis visit in the past year' }],
    [yes(a.overdose_history), { area: 'substance', words: 'An overdose', restricted: true, fields: ['overdose_history'] }],
    [a.housing_situation === 'shelter', { area: 'housing', words: 'Lives in a shelter' }],
    [a.housing_situation === 'outside_in_a_vehicle_or_a_place_not_meant_for_living', { area: 'housing', words: 'Lives outside, in a vehicle or a place not meant for living' }],
    [a.housing_situation === 'own_or_rent_at_risk_of_losing_it', { area: 'housing', words: 'At risk of losing the home' }],
    [['often', 'sometimes'].includes(String(a.food_worry)), { area: 'food', words: `Worried food would run out: ${String(a.food_worry)}` }],
    [yes(a.missed_care) || has(a.transport_means, 'no_reliable_way'), { area: 'transportation', words: yes(a.missed_care) ? 'Missed care for lack of a ride' : 'No reliable way to get around' }],
    [yes(a.benefits_help), { area: 'income', words: 'Needs help with benefits' }], [yes(a.utilities_trouble), { area: 'income', words: 'Trouble paying utilities' }],
    [yes(a.medication_trouble), { area: 'medications', words: 'Trouble getting or taking medications' }], [yes(a.dental_trouble), { area: 'oral', words: 'Trouble with teeth, gums, dentures, eating or chewing' }],
    [yes(a.memory_concerns), { area: 'cognitive', words: 'Concerns about memory, confusion or decision-making' }], [yes(a.serious_illness), { area: 'palliative', words: 'A serious or life-limiting illness' }],
    [no(a.feels_safe), { area: 'safety', words: 'Does not feel safe at home', restricted: true, fields: ['feels_safe'] }], [yes(a.abuse_concern) || yes(a.ltss_6a) || yes(a.ltss_6b), { area: 'safety', words: 'Concern about abuse, neglect or exploitation', restricted: true, fields: ['abuse_concern', 'ltss_6a', 'ltss_6b'] }],
  ];
  return rows.filter(([on]) => on).map(([, e]) => e);
}

/** What the flags of a screening say, and the area each belongs to. A flag of a form an agency made itself counts when it has one of these names. */
const FLAGS: Record<string, { area: string; words: string; crisis?: boolean }> = {
  suicide_risk: { area: 'behavioral', words: 'Suicide risk', crisis: true }, suicide_risk_low: { area: 'behavioral', words: 'Suicide risk', crisis: true }, harm_to_others_risk: { area: 'behavioral', words: 'Risk of harm to others', crisis: true },
  depression_screen_positive: { area: 'behavioral', words: 'Positive depression screen' }, perinatal_depression_screen_positive: { area: 'behavioral', words: 'Positive perinatal depression screen' }, anxiety_screen_positive: { area: 'behavioral', words: 'Positive anxiety screen' },
  alcohol_screen_positive: { area: 'substance', words: 'Positive alcohol screen' }, drug_screen_positive: { area: 'substance', words: 'Positive drug screen' }, substance_screen_positive: { area: 'substance', words: 'Positive substance use screen' },
  primary_care_gap: { area: 'physical', words: 'Gap in primary care' }, ltss_follow_up: { area: 'functional', words: 'Possible need for long-term services' }, safety_concern: { area: 'safety', words: 'Safety concern' }, need_safety: { area: 'safety', words: 'Safety need' },
  need_housing: { area: 'housing', words: 'Housing need' }, need_food: { area: 'food', words: 'Food need' }, need_transportation: { area: 'transportation', words: 'Transportation need' }, need_utilities: { area: 'income', words: 'Utilities need' },
  need_finance: { area: 'income', words: 'Financial need' }, need_employment: { area: 'income', words: 'Employment need' }, need_education: { area: 'income', words: 'Education need' },
};
const usDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The newest completed answers of each form, and the needs its flags name. A later screening takes the place of the earlier one, and a need that somebody dismissed with a reason is not found again.
 *  Whoever may not read the answers learns that there is something, and not what. */
export async function screeningFindings(ctx: Ctx, memberId: string): Promise<Finding[]> {
  const rows = await query<{ id: string; form_name: string; flags: string[] | null; day: string | null; at: string | null; dropped: string[] | null }>(
    `select distinct on (r.form_key) r.id, r.form_name, r.flags, r.administered_on::text as day, r.completed_at::text as at, (select array_agg(n.domain) from o_identified_need n where n.agency_id = r.agency_id and n.response_id = r.id and n.status = 'dismissed' and n.deleted_at is null) as dropped
       from o_form_response r where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status in ('completed', 'signed', 'amended') and r.practice_mode is not true order by r.form_key, r.completed_at desc nulls last, r.created_at desc`, [ctx.agency.id, memberId]);
  const reads = readsAnswers(ctx);
  return rows.flatMap((r) => (r.flags ?? []).flatMap((flag) => {
    const f = FLAGS[flag]; if (!f || (r.dropped ?? []).includes(flag.replace(/^need_/, ''))) return [];
    const day = r.day?.slice(0, 10) ?? (r.at ? dayIn(ctx.agency.timezone, new Date(r.at)) : null);
    return [{ area: f.area, crisis: f.crisis, label: `${r.form_name}${day ? ` of ${usDay(day)}` : ''}`, quote: reads ? f.words : null, path: `/forms/responses/${r.id}` }];
  }));
}
