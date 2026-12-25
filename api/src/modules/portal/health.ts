// The Health page of the member app: medications, shared test results, allergies and vaccines.
// Precedent: MyChart (Medications with a refill request, Test Results, Allergies, Immunizations).
// A refill request goes to the care team as a task. Nothing is sent to a pharmacy from here.
import { frequencyInSpanish } from '../meds/rules.js';
import { optionsIn, screenLanguage } from '../setup/translations.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { picklistOptions } from '../../platform/engine.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { allowed, assertAllowed, episodeRules, followUp, logEvent, neutral, type View, spanishApproved } from './service.js';

const scope = 'health' as const;
const refillKey = (id: string) => `med_refill:${id}:answer`;
/** A restricted row is shown to the member and never to a helper; the one visibility check decides. */
const seen = <T extends { sensitive: boolean | null }>(view: View, rows: T[]): T[] => rows.filter((r) => allowed(view, { scope, sensitive: r.sensitive === true }).allow);

interface Med { id: string; name: string; dose: string | null; frequency: string | null; route: string | null; as_needed: boolean | null; indication: string | null; prescriber: string | null; pharmacy: string | null; status: string; sensitive: boolean | null; asked_at: Date | null }
interface Result { id: string; test_name: string; value: string; unit: string | null; reference_range: string | null; flag: string | null; result_status: string | null; day: string | null; comment: string | null; released_at: Date; sensitive: boolean | null }

const meds = (view: View) => query<Med>(
  `select m.id, m.name, m.dose, m.frequency, m.route, m.as_needed, m.indication, m.prescriber, m.pharmacy, m.status, m.sensitive,
          (select max(t.created_at) from o_task t where t.agency_id = m.agency_id and t.source_key = 'med_refill:' || m.id || ':answer' and t.deleted_at is null and t.status not in ('done','cancelled')) as asked_at
     from o_medication m where m.agency_id = $1 and m.member_id = $2 and m.deleted_at is null and m.status in ('active','on_hold') order by lower(m.name)`, [view.agency.id, view.member.id]);
const results = (view: View) => query<Result>(
  `select id, test_name, value, unit, reference_range, flag, result_status, coalesce(collected_on, resulted_on)::text as day, member_comment as comment, released_at, sensitive
     from o_lab_result where agency_id = $1 and member_id = $2 and deleted_at is null and released_at is not null and replaced_by_id is null order by coalesce(collected_on, resulted_on) desc nulls last, lower(test_name) limit 200`, [view.agency.id, view.member.id]);

async function lastOpened(view: View): Promise<number> {
  if (!view.account) return 0;
  const [row] = await query<{ at: Date | null }>(`select max(at) as at from portal_event where agency_id = $1 and member_id = $2 and account_id = $3 and action = 'health_opened'`, [view.agency.id, view.member.id, view.account.id]);
  return row?.at ? new Date(row.at).getTime() : 0;
}

/** How many shared results this person has not opened yet, for the home screen. */
export async function newResults(view: View): Promise<{ n: number; at: Date | null }> {
  if (!agencyHas(view.agency, 'clinical') || !allowed(view, { scope }).allow) return { n: 0, at: null };
  const since = await lastOpened(view);
  const times = seen(view, await results(view)).map((r) => new Date(r.released_at).getTime()).filter((t) => t > since);
  return { n: times.length, at: times.length ? new Date(Math.max(...times)) : null };
}

/** What the member is asked to look over before a visit: the medicine and allergy lists, without marking anything as read. */
export async function currentLists(view: View) {
  const allergies = await query<{ allergen: string; no_known_allergies: boolean | null }>(`select allergen, no_known_allergies from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by lower(allergen)`, [view.agency.id, view.member.id]);
  return { medications: seen(view, await meds(view)).map((m) => [m.name, m.dose].filter(Boolean).join(' ')), allergies: allergies.filter((a) => !a.no_known_allergies).map((a) => a.allergen) };
}

export async function health(view: View) {
  if (!agencyHas(view.agency, 'clinical')) return { available: false as const };
  await assertAllowed(view, { scope }, 'health');
  const since = await lastOpened(view); const A = [view.agency.id, view.member.id];
  // The problem list is shown only where the agency releases it, and never a restricted or closed Episode to someone without access to it.
  const rules = await episodeRules(view);
  const problems = view.settings.show_conditions !== false ? seen(view, await query<{ id: string; description: string; sensitive: boolean | null; episode_id: string | null }>(
    `select id, description, sensitive, episode_id from o_diagnosis where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' and coalesce(kind, 'diagnosis') <> 'social_need' order by lower(description)`, A)).filter((d) => rules.see('health', d.episode_id)) : null;
  const [medications, tests, allergies, vaccines] = await Promise.all([
    meds(view), results(view),
    query<{ id: string; allergen: string; reaction: string | null; no_known_allergies: boolean | null }>(`select id, allergen, reaction, no_known_allergies from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by lower(allergen)`, A),
    query<{ id: string; vaccine: string; given_on: string | null; next_due: string | null }>(`select id, vaccine, given_on::text as given_on, next_due::text as next_due from o_immunization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('given','reported') order by given_on desc nulls last, lower(vaccine)`, A),
  ]);
  const routes = new Map((await optionsIn(view.agency.id, 'med_route', screenLanguage(view.lang))).map((o) => [o.value, o]));
  const shared = seen(view, tests).map((r) => ({ id: r.id, test: r.test_name, value: r.value, unit: r.unit, range: r.reference_range, flag: r.flag ?? 'unknown', corrected: r.result_status === 'corrected', day: r.day, comment: r.comment, is_new: new Date(r.released_at).getTime() > since }));
  if (!view.preview && (!since || shared.some((r) => r.is_new))) await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'health_opened' });
  const scores = await releasedScores(view, rules);
  return {
    available: true as const, scores,
    medications: seen(view, medications).map((m) => ({ id: m.id, name: m.name, dose: m.dose, how_often: view.lang === 'es' && m.frequency ? frequencyInSpanish(m.frequency) : m.frequency, how_taken: m.route ? routes.get(m.route)?.label ?? null : null, own_words: m.route ? routes.get(m.route)?.own : undefined, route: m.route, as_needed: m.as_needed === true, why: m.indication, prescriber: m.prescriber, pharmacy: m.pharmacy, on_hold: m.status === 'on_hold', refill_asked_at: m.asked_at })),
    results: shared, allergies: allergies.filter((a) => !a.no_known_allergies).map((a) => ({ id: a.id, name: a.allergen, reaction: a.reaction })),
    conditions: problems?.map((d) => ({ id: d.id, name: d.description })) ?? null,
    no_known_allergies: allergies.length > 0 && allergies.every((a) => a.no_known_allergies), vaccines,
  };
}

/** Totals of the assessments the agency chose to show, newest last in each history. Restricted forms follow the same rule as other records, and a score made from restricted answers is for the member only, not for a helper. */
const titleOf = (r: { form_name: string; titles: Record<string, string> | null }, lang: string) => (lang === 'es' && r.titles?.es) || r.form_name;

export async function releasedScores(view: View, rules: Awaited<ReturnType<typeof episodeRules>>) {
  const chosen = view.settings.score_forms ?? [];
  if (!chosen.length) return [];
  const rows = await query<{ id: string; form_id: string; form_name: string; titles: Record<string, string> | null; total_score: string; day: string; sensitive: boolean | null; episode_id: string | null }>(
    `select id, form_id, form_name, total_score, coalesce(administered_on::date, agency_day(agency_id, coalesce(completed_at, created_at)))::text as day, sensitive, episode_id,
            (select v.definition -> 'title' from o_form_version v where v.id = o_form_response.form_version_id and v.agency_id = o_form_response.agency_id) as titles from o_form_response
      where agency_id = $1 and member_id = $2 and form_id = any($3::uuid[]) and deleted_at is null and status in ('completed', 'signed', 'amended') and total_score is not null and coalesce(practice_mode, false) = false
        and ($4 or score_restricted is not true) order by day, created_at`,
    [view.agency.id, view.member.id, chosen.map((c) => c.form_id), view.self]);
  const mine = seen(view, rows).filter((r) => rules.see('health', r.episode_id));
  const approved = spanishApproved(view.settings);
  return chosen.flatMap((c) => {
    const history = mine.filter((r) => r.form_id === c.form_id).map((r) => ({ id: r.id, day: r.day, value: Number(r.total_score) }));
    if (!history.length) return [];
    const es = view.lang === 'es' && approved ? c.explain_es?.trim() : '';
    return [{ form_id: c.form_id, name: titleOf(mine.filter((r) => r.form_id === c.form_id).at(-1)!, view.lang), explain: es || c.explain_en, explain_in_english: view.lang === 'es' && !es, history }];
  });
}

export async function askRefill(view: View, id: string, input: { left?: string | null; note?: string | null }) {
  if (view.preview) throw badRequest('The preview is read-only.');
  if (!agencyHas(view.agency, 'clinical') || !isUuid(id)) throw neutral();
  await assertAllowed(view, { scope }, 'health'); if (!view.settings.refills) throw badRequest(view.lang === 'es' ? 'Llame a su equipo de atención para pedir su medicina.' : 'Please call your care team to ask for a refill.');
  const med = seen(view, await meds(view)).find((m) => m.id === id); if (!med) throw neutral();
  if (med.status === 'on_hold') throw badRequest('This medication is on hold. Please call your care team.');
  if (med.asked_at) throw conflict('You already requested this refill. Your care team is working on it.');
  const facts = [`Medication: ${[med.name, med.dose, med.frequency].filter(Boolean).join(', ')}`, med.prescriber ? `Prescriber: ${med.prescriber}` : null, med.pharmacy ? `Pharmacy: ${med.pharmacy}` : null, input.left?.trim() ? `Amount left: ${input.left.trim()}` : null, input.note?.trim() ? `Note: ${input.note.trim()}` : null];
  const task = await followUp(view, 'Contact the prescriber about a refill request', facts.filter(Boolean).join('\n'), 'follow_up', refillKey(med.id), null, view.settings.refill_to);
  // Without the task nobody would act on the request, so the person is told it was not sent.
  if (!task) throw conflict('We could not send this request. Please call your care team.');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'refill_requested', detail: { medication: med.id, asked_at: now().toISOString() } });
  return { ok: true };
}
