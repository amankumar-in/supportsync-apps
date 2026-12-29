// Which form is a member's comprehensive assessment. Where the member's plan publishes its own assessment form
// (CenCal's Form C for adults, Form H for children and youth), that form is the assessment: one set of questions,
// asked once. Each payer says which it is, so a plan added later brings its own form. An agency may still add its
// own extra questions as a separate form, but not a second copy of the comprehensive assessment.
import { query } from '../../db/client.js';
import { ownAssessmentOn, setupOf, useFor, type PlanSays, type Use } from './assessment-choice.js';
import { formSetFor } from './maps.js';

export interface AssessmentSource { source: 'plan' | 'agency'; planName: string | null; episodeId: string | null; forms: Array<{ id: string; title: string }>; /** The agency's own form is the one asked, but this case was assessed on the plan's: that one counts. */ carried?: boolean; /** One of the two is started or finished. */ begun?: boolean;
  /** Where the agency has our own assessment (release flag own_assessment): what staff may choose between, and what the plan says. */ choice?: { use: Use; says: PlanSays | null; confirmed: { by: string; on: string } | null; plan: { name: string; forms: Array<{ id: string; title: string }> } | null; /** Nothing was started yet, and staff are to choose. */ open: boolean } }

/** An assessment of the agency that is final: signed, and reviewed by a clinician where the form asks for one. */
export const finalOwnSql = (r: string): string => `(${r}.status in ('signed', 'amended') and (${r}.clinician_signs is not true or ${r}.review_status = 'approved'))`;

export async function assessmentSource(agencyId: string, ref: { episodeId?: string | null; memberId?: string | null }): Promise<AssessmentSource> {
  const [episode] = ref.episodeId
    ? await query<{ id: string; payer_id: string | null }>(`select id, payer_id from o_episode where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, ref.episodeId])
    : ref.memberId
      ? await query<{ id: string; payer_id: string | null }>(`select id, payer_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and stage <> 'closed' order by created_at desc limit 1`, [agencyId, ref.memberId])
      : [];
  if (episode && await ownAssessmentOn(agencyId)) return chosenSource(agencyId, episode);
  const none: AssessmentSource = { source: 'agency', planName: null, episodeId: episode?.id ?? null, forms: [] };
  if (!episode?.payer_id) return none;
  const [payer] = await query<Record<string, unknown>>(`select * from o_payer where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, episode.payer_id]);
  if (!payer) return none;
  const set = formSetFor(payer);
  // One signed assessment counts everywhere: the plan's form that was made final counts also where the agency's own is asked, unless the agency's own is signed too.
  if (payer.assessment_source === 'agency_form') {
    if (!(await finalPlanAssessment(agencyId, episode.id))) return none;
    const [own] = await query(`select 1 from o_form_response r join o_episode e on e.agency_id = r.agency_id and e.member_id = r.member_id where r.agency_id = $1 and e.id = $2 and r.deleted_at is null and r.category = 'assessment' and r.status in ('signed', 'amended') and (r.episode_id = e.id or r.episode_id is null) limit 1`, [agencyId, episode.id]);
    if (own) return none;
    // The finished form is the proof of which plan's it is, also where the payer record names no form set.
    return { source: 'plan', planName: set?.plan ?? String(payer.short_name || payer.name), episodeId: episode.id, forms: [], carried: true };
  }
  const forms = (set?.forms ?? []).filter((f) => f.kind === 'assessment').map((f) => ({ id: f.id, title: f.title }));
  // Choosing the plan's form for a payer that publishes none changes nothing: there is no form to use.
  if (!forms.length) return none; const [begun] = await query(`select 1 from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and deleted_at is null and status not in ('superseded', 'cancelled', 'rejected') limit 1`, [agencyId, episode.id]);
  return { source: 'plan', planName: set!.plan, episodeId: episode.id, forms, begun: Boolean(begun) };
}

/** Either assessment may be used. One that is final counts, whichever it is; else the one somebody started; else what the agency chose for this plan. A plan that requires its own form always gets it. */
async function chosenSource(agencyId: string, episode: { id: string; payer_id: string | null }): Promise<AssessmentSource> {
  const [payer] = episode.payer_id ? await query<Record<string, unknown>>(`select * from o_payer where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, episode.payer_id]) : []; const [agency] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  const set = payer ? formSetFor(payer) : null; const forms = (set?.forms ?? []).filter((f) => f.kind === 'assessment').map((f) => ({ id: f.id, title: f.title })); const { use, says, rule } = useFor(setupOf(agency?.settings), payer ?? null);
  const plan = forms.length ? { name: set!.plan, forms } : null; const confirmed = rule.confirmed_by && rule.confirmed_on ? { by: rule.confirmed_by, on: rule.confirmed_on } : null;
  const rows = await query<{ kind: 'plan' | 'agency'; final: boolean; at: Date }>(`select 'plan' as kind, status in ('finalized', 'sent', 'acknowledged') as final, created_at as at from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and deleted_at is null and status not in ('superseded', 'cancelled', 'rejected')
    union all select 'agency', ${finalOwnSql('r')}, r.created_at from o_form_response r join o_episode e on e.agency_id = r.agency_id and e.id = $2 and e.member_id = r.member_id where r.agency_id = $1 and r.category = 'assessment' and r.deleted_at is null and r.practice_mode is not true and r.put_away_at is null and (r.episode_id = e.id or r.episode_id is null) order by at desc`, [agencyId, episode.id]);
  const wanted = plan && (says === 'required' || use === 'plan') ? 'plan' : 'agency'; const required = plan && says === 'required' ? rows.filter((r) => r.kind === 'plan') : rows; const lead = required.find((r) => r.final) ?? required[0]; const source = lead?.kind ?? wanted;
  return { source, planName: source === 'plan' ? plan?.name ?? String(payer?.short_name || payer?.name || 'The health plan') : null, episodeId: episode.id, forms: source === 'plan' ? forms : [], begun: Boolean(lead), ...(source === 'plan' && !plan ? { carried: true } : {}), choice: { use: plan ? (says === 'required' ? 'plan' : use) : 'own', says, confirmed, plan, open: !lead && Boolean(plan) && use === 'ask' && says !== 'required' } };
}

/** The plan's assessment form for this case once a person finalized it, newest first. */
export async function finalPlanAssessment(agencyId: string, episodeId: string): Promise<{ id: string; number: string } | null> {
  const [row] = await query<{ id: string; number: string }>(
    `select id, number from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and status in ('finalized', 'sent', 'acknowledged') and deleted_at is null order by finalized_at desc limit 1`, [agencyId, episodeId]);
  return row ?? null;
}

// Where each area stands on the plan's own assessment form: the box that says no concern, and the text a person wrote about it. Read from the printed
// forms (page and section); a box or text that is not listed says nothing here. Keys are the areas of the agency's own assessment.
type Area = [area: string, none: string | null, text: string[]]; const N = 'No Concerns Noted  No Se Observaron Preocupaciones';
export const ASSESSMENT_AREAS: Record<string, Area[]> = {
  'FORM-C-EN': [['physical', null, ['Text645', 'Text678', 'Text705']], ['medications', 'Check Box706', ['Text707']], ['palliative', null, ['Text712']], ['behavioral', 'Check Box713', ['Text725']], ['substance', 'Check Box726', ['Text727', 'Text728']], ['cognitive', 'Check Box729', ['Text730']], ['safety', 'Check Box731', ['Text732', 'Text733']], ['functional', 'Check Box734', ['Text735', 'Text736']], ['housing', 'Check Box771', ['Text784', 'Text785']], ['income', 'Check Box787', []], ['food', 'Check Box795', ['Text796']], ['social', 'Check Box797', ['Text802']], ['legal', 'Check Box815', []]],
  'FORM-C-ENES': [['physical', null, ['Text928', 'Text988']], ['medications', 'Check Box989', ['Text990']], ['palliative', null, ['Text995']], ['behavioral', 'Check Box996', ['Text1008']], ['substance', 'Check Box1009', ['Text1011']], ['cognitive', 'Check Box1012', ['Text1013']], ['safety', 'Check Box1014', ['Text1015', 'Text1016']], ['functional', 'Check Box1017', ['Text1019']], ['housing', 'Check Box1054', []], ['income', 'Check Box1069', []], ['food', 'Check Box1075', ['Text1076']], ['social', 'Check Box1077', ['Text1082']], ['legal', 'Check Box1095', []]],
  'FORM-H-EN': [['physical', 'Check Box1229', ['Text1228', 'Text1251']], ['medications', 'Check Box1252', ['Text1253']], ['behavioral', 'Check Box1262', ['Text1275']], ['cognitive', 'Check Box1276', ['Text1277']], ['safety', 'Check Box1278', ['Text1279', 'Text1280', 'Text1281']], ['functional', 'Check Box1282', ['Text1283', 'Text1284']], ['housing', 'Check Box1320', ['Text1334', 'Text1335']], ['income', 'Check Box1336', []], ['food', 'Check Box1341', ['Text1342']], ['social', 'Check Box1343', ['Text1356']], ['legal', null, ['Text1369']]],
  'FORM-H-ENES': [['physical', 'Check Box1490', ['4']], ['medications', 'Check Box1514', ['Text1515']], ['behavioral', `${N}_4`, ['COGNITIVE FUNCTION']], ['cognitive', `${N}_5`, ['7']], ['safety', `${N}_6`, []], ['functional', `${N}_7`, ['Text1537']], ['housing', `${N}_11`, []], ['income', `${N}_12`, []], ['food', `${N}_13`, ['ISOLATION']], ['legal', null, ['14']]],
};
/** What a final plan assessment says about each area, in the shape of the agency's own assessment: a need with its words, no need, or nothing. */
export async function planAssessmentAnswers(agencyId: string, id: string): Promise<{ answers: Record<string, string>; number: string; day: Date | null; text: string }> {
  const [f] = await query<{ number: string; form_id: string; entries: { text?: Record<string, string>; checks?: Record<string, string> } | null; finalized_at: Date | null }>(`select number, form_id, entries, finalized_at from o_plan_form where agency_id = $1 and id = $2`, [agencyId, id]);
  const answers: Record<string, string> = {}; const text = f?.entries?.text ?? {}; const checks = f?.entries?.checks ?? {}; const lines: string[] = [];
  for (const [area, none, texts] of ASSESSMENT_AREAS[f?.form_id ?? ''] ?? []) { const said = texts.map((t) => text[t]?.trim()).filter(Boolean).join(' '); if (said) { answers[`${area}_need`] = 'yes'; answers[`${area}_summary`] = said; lines.push(`${area}: ${said}`); } else if (none && checks[none]) answers[`${area}_need`] = 'no'; }
  return { answers, number: f?.number ?? '', day: f?.finalized_at ?? null, text: lines.join('\n') };
}
