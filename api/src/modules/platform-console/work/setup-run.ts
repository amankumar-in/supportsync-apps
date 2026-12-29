// The drafts of the guided setup and the work after "Set up agency": one agency for one draft, part by part, each part with its own state, so that a failure is seen, can be tried again and never
// leaves an agency half made without saying so. A hold that ends with the server keeps two people, or two servers, from doing it at once. Precedents: Terraform (plan, then apply, then carry on) and Stripe's idempotent requests.
import { every } from '../../../lib/jobs.js';
import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { query } from '../../../db/client.js';
import { operatorWork } from '../../../db/scope.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, forbidden, HttpError, logFailure, needs, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';
import { getTemplate, projectView } from '../onboarding/projects.js';
import { cellsFromSelections } from '../readiness/scorecard.js';
import { openCell } from '../readiness/cells.js';
import { saveAnswer, setSelectedPlans } from '../readiness/questionnaire.js';
import { planById, PLANS, programByKey, STAFF_SIZE_OPTIONS } from '../registry.js';
import { papersOf, papersProblem } from '../support-access.js';
import { secondStepLacks } from '../two-step.js';
import { listPackages } from '../tenants/packages.js';
import { getRequest } from '../tenants/requests.js';
import { saleFacts } from '../tenants/sale-facts.js';
import { provisionAgency } from '../tenants/provision.js';
import { starterProgram } from '../../programs/starter-catalog.js';
import { counties } from './profile-places.js';
import { answersShape, buildPlan, EXTRA_STEPS, IMPORT_STEPS, NO_ANSWERS, openQuestions, RECORDS_TODAY, slugFrom, WHO_BILLS, type Answers, type ProfileRule, type SetSuggestion, type SetupPlan } from './setup-plan.js';

registerDdl(
  // `making_id` is written the moment the agency exists, `agency_id` when it is complete. Between the two a stop leaves half an agency, which the next run takes away first.
  `create table if not exists pc_setup_draft (id uuid primary key default gen_random_uuid(), state text not null default 'draft', step integer not null default 0, answers jsonb not null default '{}', left_out text[] not null default '{}', version integer not null default 1,
     plan jsonb, parts jsonb not null default '[]', agency_id uuid references agency(id) on delete cascade, making_id uuid, held_by uuid, held_until timestamptz, created_by text, created_by_name text not null, created_at timestamptz not null, updated_by_name text not null, updated_at timestamptz not null,
     started_by_name text, started_at timestamptz, finished_at timestamptz)`,
  `alter table pc_setup_draft add column if not exists request_id uuid`,
  `create index if not exists pc_setup_draft_state_idx on pc_setup_draft (state, updated_at desc)`,
  `create unique index if not exists pc_setup_draft_agency_idx on pc_setup_draft (agency_id) where agency_id is not null`,
);

export type PartState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed';
export interface Part { key: string; title: string; state: PartState; /** What was done, or why not. */ text: string | null; /** Single things that were left out, with the reason. */ skipped: Array<{ label: string; reason: string }>; at: string | null }
export type DraftState = 'draft' | 'running' | 'partly' | 'done' | 'dropped';
export interface Draft { id: string; state: DraftState; step: number; answers: Answers; left_out: string[]; version: number; plan: SetupPlan | null; parts: Part[]; agency_id: string | null; /** The request of a won sale that this setup answers. */ request_id: string | null; making_id: string | null; created_by: string | null; created_by_name: string; created_at: Date; updated_by_name: string; updated_at: Date; started_by_name: string | null; started_at: Date | null; finished_at: Date | null }

/** Drafts are about agencies that do not exist yet, so an Operator of one agency has nothing to do with them. */
export const notScoped = (o: Operator): void => { if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); };
const read = (r: Draft): Draft => ({ ...r, answers: { ...NO_ANSWERS, ...r.answers } });
export async function getDraft(id: string): Promise<Draft> { const [r] = await query<Draft>(`select * from pc_setup_draft where id::text = $1`, [id]); if (!r) throw notFound('Setup'); return read(r); }
export const draftOf = async (agencyId: string): Promise<Draft | null> => { const [r] = await query<Draft>(`select * from pc_setup_draft where agency_id = $1`, [agencyId]); return r ? read(r) : null; };
/** Everything that is not finished. What is finished is read on the agency's own page. */
export const openDrafts = async (): Promise<Draft[]> => (await query<Draft>(`select * from pc_setup_draft where state in ('draft', 'running', 'partly') order by updated_at desc limit 200`)).map(read);

/** What a won sale agreed, as answers. Only what is on file and on the lists of the setup; the rest stays a question. */
async function answersOfSale(requestId: string): Promise<Record<string, unknown>> {
  const r = await getRequest(requestId); if (r.status !== 'open' || r.kind !== 'agency' || !r.opportunity_id) throw badRequest('This request is already closed.');
  const f = await saleFacts(r.opportunity_id); const c = r.custom ?? {}; const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const plans = list(c.c_health_plans).map((v) => v.toLowerCase()); const programs = list(c.c_programs); const staff = String(c.c_staff_count ?? ''); const today = dayIn(DEFAULT_ZONE, now());
  return {
    name: (r.organization ?? r.opportunity_name)?.slice(0, 120), real: 'real', adminName: r.contact_name?.slice(0, 120), adminEmail: r.contact_email?.slice(0, 200), orderReference: f?.orderReference, baaReference: f?.baaReference,
    startOn: f?.goLiveOn && f.goLiveOn > today ? f.goLiveOn : null, staff: STAFF_SIZE_OPTIONS.includes(staff) ? staff : null, system: String(c.c_current_system ?? '').slice(0, 200),
    counties: counties().map((x) => x.key).filter((k) => list(c.c_counties).includes(k)), plans: PLANS.map((p) => p.id).filter((id) => plans.includes(id.toLowerCase()) || f?.cells.some((x) => x.planId === id)),
    programs: [...new Set(programs.flatMap((p) => SOLD[p] ?? []))],
  };
}
/** The programs of the sales list that come ready with SupportSync. "County contracts" and "Something else" name none. */
const SOLD: Record<string, string> = { ecm: 'ecm', community_supports: 'cs', chw: 'chw', doula: 'doula', behavioral_health: 'bh', ccm: 'ccm', transitional_care: 'tcs', field_medicine: 'street', foster_care: 'foster' };

export async function startDraft(o: Operator, given: unknown, requestId?: string | null): Promise<Draft> {
  // One setup for one sale: whoever comes second goes on with the one that is open.
  if (requestId) { const [open] = await query<Draft>(`select * from pc_setup_draft where request_id = $1 and state in ('draft', 'running', 'partly') order by updated_at desc limit 1`, [requestId]); if (open) return read(open); }
  const answers = answersShape.parse(requestId ? await answersOfSale(requestId) : given ?? {});
  const [r] = await query<Draft>(`insert into pc_setup_draft (answers, created_by, created_by_name, created_at, updated_by_name, updated_at, request_id) values ($1,$2,$3,$4,$3,$4,$5) returning *`, [JSON.stringify(answers), o.user.id, o.user.name, now(), requestId ?? null]);
  await consoleAudit(o, { action: 'setup.start', area: 'tenants', target: r!.id, summary: `Started the setup of ${answers.name ? `“${answers.name}”` : 'an agency without a name yet'}.` }); return read(r!);
}
/** Several Operators may work on one draft. Whoever saves on an older version is told, so that nobody's answers disappear. */
export async function saveDraft(id: string, o: Operator, i: { version: number; step: number; answers: unknown; leftOut: string[] }): Promise<Draft> {
  const answers = answersShape.parse(i.answers);
  const [r] = await query<Draft>(`update pc_setup_draft set answers = $3, step = $4, left_out = $5, version = version + 1, updated_by_name = $6, updated_at = $7 where id::text = $1 and version = $2 and state = 'draft' returning *`, [id, i.version, JSON.stringify(answers), i.step, i.leftOut, o.user.name, now()]);
  if (r) return read(r);
  const d = await getDraft(id); if (d.state !== 'draft') throw conflict(d.state === 'dropped' ? 'This draft was deleted.' : 'The agency is being set up already.'); throw conflict(`${d.updated_by_name} changed this draft a moment ago. Load the page again.`);
}
export async function dropDraft(id: string, o: Operator): Promise<void> {
  const d = await getDraft(id); const [gone] = await query(`update pc_setup_draft set state = 'dropped', updated_by_name = $2, updated_at = $3 where id = $1 and state = 'draft' returning id`, [d.id, o.user.name, now()]); if (!gone) throw conflict('Only a draft can be deleted.');
  await consoleAudit(o, { action: 'setup.drop', area: 'tenants', target: d.id, summary: `Deleted the draft ${d.answers.name ? `“${d.answers.name}”` : 'without a name'}.` });
}

// ---------- What the plan is made from ----------
interface PackStudio { suggestSets?: (a: { kinds: string[]; programs: string[]; plans: string[]; counties: string[] }) => Promise<SetSuggestion[]>; installSet?: (o: Operator, key: string, agencyId: string) => Promise<{ applied: number; skipped: Array<{ label: string; reason: string }>; installs: string[] }> }
interface PlanProfiles { profileRules?: (planKey: string, programs: string[]) => Promise<ProfileRule[]>; adoptProfile?: (o: Operator, agencyId: string, planKey: string, only?: string[]) => Promise<{ set: number; kept: number; notConfirmed: number }> }
/** Two parts of the console that this one uses when they are there. A stand-in is given in tests. */
export const helpers: { studio: () => Promise<PackStudio>; profiles: () => Promise<PlanProfiles> } = { studio: async () => (await import('./pack-studio.js')) as unknown as PackStudio, profiles: async () => (await import('./plan-profiles.js')) as unknown as PlanProfiles };

export async function planFor(answers: Answers, leftOut: string[]): Promise<SetupPlan> {
  const { ensureStarterPacks } = await import('../packs/store.js'); await ensureStarterPacks(); const studio = await helpers.studio(); const known = await helpers.profiles(); const places = [...answers.plans, ...answers.counties];
  const [packages, template, starters, sets, rules] = await Promise.all([
    listPackages(), getTemplate(), query<{ key: string; packId: string; name: string; version: number }>(`select p.key, p.id as "packId", p.name, max(v.version)::int as version from pc_pack p join pc_pack_version v on v.pack_id = p.id where p.kind = 'starter' and not p.archived group by p.id, p.key, p.name`),
    studio.suggestSets && answers.programs.length ? studio.suggestSets({ kinds: answers.kinds, programs: answers.programs, plans: answers.plans, counties: answers.counties }) : null,
    known.profileRules && answers.programs.length ? Promise.all(places.map(async (k) => [k, await known.profileRules!(k, answers.programs)] as const)) : null,
  ]);
  return buildPlan(answers, { today: dayIn(DEFAULT_ZONE, now()), packages, sets, starters, profiles: rules && Object.fromEntries(rules), template }, leftOut);
}
/** Health plans that the library names for a county, by the forms it holds for that county. The registry itself does not say where a plan works. */
export async function plansByCounty(): Promise<Record<string, string[]>> {
  const rows = await query<{ plan_id: string; for_counties: string[] }>(`select distinct plan_id, for_counties from pf_template where status = 'active' and plan_id is not null and jsonb_typeof(for_counties) = 'array'`); const out: Record<string, string[]> = {};
  for (const c of counties()) { const plans = [...new Set(rows.filter((r) => planById(r.plan_id) && r.for_counties.some((x) => [c.key, c.short.toLowerCase(), c.name.toLowerCase()].includes(String(x).toLowerCase()))).map((r) => r.plan_id))]; if (plans.length) out[c.key] = plans.sort(); }
  return out;
}

// ---------- Doing it ----------
/** What a real agency needs of the Operator before one is made, the same as for the long form (tenants/http.ts). */
export async function mayMakeReal(o: Operator, request: FastifyRequest): Promise<void> {
  const lacks = await secondStepLacks(o.user.id, request.staff?.sessionId, true); if (lacks) throw new HttpError(403, 'two_step_needed', lacks);
  const papers = papersProblem(await papersOf(o.user.id), dayIn(DEFAULT_ZONE, now())); if (papers) throw needs(papers, { to: '/console/operators', label: 'Open Operators' });
}
export interface FirstSignIn { inviteUrl: string | null; inviteCode: string | null; onboardingUrl: string | null }
type Outcome = { state: 'done' | 'skipped'; text: string; skipped?: Part['skipped'] };

const partsOf = (p: SetupPlan): Part[] => { const blank = { state: 'waiting' as const, text: null, skipped: [], at: null }; const steps = p.lines.filter((l) => l.group === 'steps'); const kept = steps.filter((l) => !l.out);
  const one = p.lines.filter((l) => l.group !== 'steps').map((l): Part => ({ key: l.key, title: l.key === 'agency' ? 'Agency, package and administrator' : l.title, ...blank, ...(l.out ? { state: 'skipped', text: 'Taken out of the plan' } : {}) })); const answers = one.filter((x) => x.key === 'answers');
  return [...one.filter((x) => x.key !== 'answers'), ...(steps.length ? [{ key: 'steps', title: 'Onboarding steps', ...blank, ...(kept.length ? {} : { state: 'skipped' as const, text: 'Taken out of the plan' }), skipped: steps.filter((l) => l.out).map((l) => ({ label: l.title, reason: 'Taken out of the plan' })) }] : []), ...answers]; };

/** Half an agency: it was made, but the work stopped before it was complete. Nobody could have used it: the entry that says "created" is written last. */
async function clearHalf(d: Draft): Promise<string | null> {
  if (!d.making_id) return null; const [there] = await query<{ id: string }>(`select id from agency where id = $1`, [d.making_id]); if (!there) return null;
  if ((await query(`select 1 from pc_audit where agency_id = $1 and action = 'tenant.create' limit 1`, [d.making_id])).length) return d.making_id;
  await query(`delete from agency where id = $1`, [d.making_id]); return null;
}
async function freeSlug(name: string): Promise<string> { const base = slugFrom(name); const taken = new Set((await query<{ slug: string }>(`select slug from agency where slug = $1 or slug like $1 || '-%'`, [base])).map((r) => r.slug)); let slug = base; for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`; return slug; }

async function makeAgency(d: Draft, p: SetupPlan, o: Operator): Promise<{ id: string; signIn: FirstSignIn | null; text: string; /** Why the fictional records are missing. */ without?: string }> {
  const half = await clearHalf(d); if (half) return { id: half, signIn: null, text: 'Made before the work was interrupted. If the administrator did not get the enrollment code, send a new invitation.' };
  const a = d.answers; const real = a.real === 'real';
  const examples = p.lines.some((l) => l.key === 'examples' && !l.out); let without: string | undefined;
  const make = async (demoRecords: boolean) => provisionAgency({ name: a.name!, slug: await freeSlug(a.name!), kind: real ? 'production' : 'demo', packageKey: p.package.key, orderReference: real ? a.orderReference : null, baaReference: real ? a.baaReference : null, admin: a.adminName && a.adminEmail ? { name: a.adminName, email: a.adminEmail } : null,
    endsOn: real ? null : a.endsOn, demoRecords, onboarding: real, requestId: real ? d.request_id : null, targetOn: real ? a.startOn : null, onMade: async (id) => { await query(`update pc_setup_draft set making_id = $2 where id = $1`, [d.id, id]); } }, o);
  // The records are made with the agency or not at all: a failed attempt takes its agency along, so the second one starts clean and loses only the records.
  const made = !examples ? await make(false) : await make(true).catch((e: unknown) => { logFailure('Fictional records of a demo')(e); without = `They could not be made${e instanceof HttpError ? `: ${e.message}` : '.'} “Reset demo data” on the agency’s Overview tries it again.`; return make(false); });
  return { id: made.id, signIn: { inviteUrl: made.inviteUrl, inviteCode: made.inviteCode, onboardingUrl: made.onboardingUrl }, ...(without ? { without } : {}), text: `${p.package.name}${a.adminName ? `, invitation to ${a.adminName}` : ''}` };
}

/** Puts the steps of this kind of agency into its onboarding plan. A step that is there already, by its key, is left as it is. */
async function addSteps(agencyId: string, p: SetupPlan): Promise<Outcome> {
  await projectView({ agencyId }, 'supportsync'); const [project] = await query<{ id: string }>(`select id from ob_project where agency_id = $1`, [agencyId]); if (!project) throw badRequest('This agency has no onboarding plan.');
  const has = await query<{ key: string | null; stage: string; stage_position: number; position: number }>(`select key, stage, stage_position, position from ob_task where project_id = $1 order by stage_position, position`, [project.id]); const [who] = await query<{ contact_name: string | null; contact_email: string | null }>(`select contact_name, contact_email from ob_project where id = $1`, [project.id]);
  let added = 0; let place = 200;
  for (const l of p.lines.filter((x) => x.group === 'steps' && !x.out && x.key.startsWith('step:'))) {
    const x = EXTRA_STEPS.find((e) => e.key === l.key.slice(5)); if (!x || has.some((t) => t.key === x.key)) continue; const at = has.find((t) => t.key === x.beside) ?? has[0]; if (!at) throw badRequest('The onboarding plan has no steps.'); const mine = x.side === 'client';
    await query(`insert into ob_task (project_id, key, stage, stage_position, position, title, side, link, assignee_name, assignee_email, due_on, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [project.id, x.key, at.stage, at.stage_position, place++, x.title, x.side, x.link ?? null, mine ? who!.contact_name : null, mine ? who!.contact_email : null, l.due ?? null, now()]); added++;
  }
  let off = 0; if (p.lines.some((l) => l.key === 'noimport' && !l.out)) off = (await query(`update ob_task set status = 'not_needed', updated_at = $3 where project_id = $1 and key = any($2) and status = 'not_started' returning id`, [project.id, IMPORT_STEPS, now()])).length;
  return { state: 'done', text: [`${count(added, 'step')} added`, ...(off ? [`${count(off, 'import step')} not needed`] : [])].join(', ') };
}
/** What the Operator was told already is not asked of the agency again. An answer that the agency gave itself stays. */
async function fillAnswers(agencyId: string, a: Answers, p: SetupPlan, o: Operator): Promise<Outcome> {
  const who = { id: o.user.id, name: o.user.name, via: 'operator' as const, actor: o }; const given = new Set((await query<{ question_id: string }>(`select distinct question_id from pc_answer where agency_id = $1`, [agencyId])).map((r) => r.question_id)); const skipped: Part['skipped'] = []; let n = 0;
  if (a.plans.length) await setSelectedPlans(agencyId, a.plans, who);
  // Answering this question opens every plan with every program. Where the plan holds fewer, the agency answers it.
  const programs = a.programs.map((t) => p.cells.find((c) => programByKey(c.program)?.recordType === t)?.program).filter((x): x is string => Boolean(x)); const all = cellsFromSelections(a.plans, programs); const same = programs.length === a.programs.length && all.length === p.cells.length;
  const said: Array<[string, string, unknown]> = [['Q02', 'Counties', counties().filter((c) => a.counties.includes(c.key)).map((c) => c.short)], ['Q26', 'Current system', a.system ?? (a.records ? RECORDS_TODAY.find((r) => r.value === a.records)!.label : null)], ['Q27', 'Number of members', a.members], ['Q24', 'Who bills', a.billing && a.billing !== 'undecided' ? WHO_BILLS.find((w) => w.value === a.billing)!.label : null], ['Q09', 'Programs', same ? programs : null]];
  for (const [id, label, value] of said) {
    if (value === null || (Array.isArray(value) && !value.length)) { if (id === 'Q09') skipped.push({ label, reason: 'Not every program goes with every health plan here, so the agency answers this' }); continue; }
    if (given.has(id)) { skipped.push({ label, reason: 'Already answered' }); continue; }
    await saveAnswer(agencyId, id, value, who); n++;
  }
  return { state: 'done', text: `${count(n, 'answer')} filled in`, skipped };
}
async function doPart(key: string, agencyId: string, d: Draft, p: SetupPlan, o: Operator): Promise<Outcome> {
  const [kind, id = '', program = ''] = key.split(':');
  if (kind === 'set') { const s = await helpers.studio(); if (!s.installSet) throw badRequest('Starter sets are not available now.'); const r = await s.installSet(o, key.slice(4), agencyId); return { state: 'done', text: `${count(r.applied, 'item')} installed${r.skipped.length ? `, ${r.skipped.length} left out` : ''}`, skipped: r.skipped }; }
  if (kind === 'pack') { // A part may be tried again weeks later: what the agency made its own by then stays, as with a starter set.
    const { installPlanned, packAt, staysOut } = await import('./pack-plan.js'); const p_ = await packAt(id); const { plan, result: r } = await installPlanned(o, agencyId, p_.pack, p_.version); if (!r.ok) throw badRequest(r.message ?? 'The pack could not be installed.'); const skipped = [...staysOut(plan.items), ...(r.skipped ?? []).map((x) => ({ label: x.label, reason: x.reason }))]; return { state: 'done', text: `${count(r.applied ?? 0, 'item')} installed${skipped.length ? `, ${skipped.length} left out` : ''}`, skipped }; }
  if (kind === 'cell') { const r = await openCell({ agencyId, planId: id, program, operator: o }); return { state: 'done', text: r.created ? 'Added' : 'Was there already' }; }
  if (kind === 'rules') { const s = await helpers.profiles(); if (!s.adoptProfile) throw badRequest('Plan profiles are not available now.'); const r = await s.adoptProfile(o, agencyId, id); return { state: 'done', text: [`${count(r.set, 'rule')} set`, ...(r.kept ? [`${r.kept} kept as the agency has them`] : []), `${r.notConfirmed} not confirmed`].join(', ') }; }
  if (kind === 'examples') { const [r] = await operatorWork('figures', () => query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null`, [agencyId])); return r!.n ? { state: 'done', text: count(r!.n, 'fictional member') } : { state: 'skipped', text: 'The agency was made without them' }; }
  if (kind === 'steps') return addSteps(agencyId, p);
  if (kind === 'answers') return fillAnswers(agencyId, d.answers, p, o);
  throw badRequest('SupportSync no longer knows this part.');
}

const saveParts = (id: string, parts: Part[]) => query(`update pc_setup_draft set parts = $2, updated_at = $3 where id = $1`, [id, JSON.stringify(parts), now()]);
const HOLD_MS = 30_000;
/** Runs the work while nobody else does, on any server. The draft is held for half a minute and the hold is renewed while the work goes on, so a server that stops lets go of it by itself. */
async function alone<T>(id: string, work: (stillMine: () => void) => Promise<T>): Promise<T> {
  const mark = randomUUID(); let lost = false; const until = () => new Date(now().getTime() + HOLD_MS);
  if (!(await query(`update pc_setup_draft set held_by = $2, held_until = $3 where id::text = $1 and (held_until is null or held_until < $4) returning id`, [id, mark, until(), now()])).length) { await getDraft(id); throw conflict('This agency is being set up now.'); }
  const renew = every(() => query(`update pc_setup_draft set held_until = $3 where id::text = $1 and held_by = $2 returning id`, [id, mark, until()]).then((r) => { if (!r.length) lost = true; }, logFailure('setup hold')), HOLD_MS / 6);
  try { return await work(() => { if (lost) throw conflict('The connection was interrupted. Continue the setup.'); }); }
  finally { renew.stop(); await query(`update pc_setup_draft set held_by = null, held_until = null where id::text = $1 and held_by = $2`, [id, mark]).catch(logFailure('setup hold')); }
}

/** Sets the agency up, or goes on where the last run stopped. Pressed twice it makes one agency: the second press gets the first one's agency. */
export async function runSetup(id: string, given: Operator, request: FastifyRequest, i: { version?: number; again?: boolean }): Promise<{ draft: Draft; signIn: FirstSignIn | null }> {
  return alone(id, async (stillMine) => {
    let d = await getDraft(id); if (d.state === 'dropped') throw conflict('This draft was deleted.'); if (d.state === 'done' || (d.agency_id && !i.again)) return { draft: d, signIn: null };
    const today = dayIn(DEFAULT_ZONE, now()); const fresh = !d.agency_id;
    if (d.answers.real === 'real') await mayMakeReal(given, request);
    // Changes to a real agency name the order they follow (support-access.ts).
    const o: Operator = d.answers.real === 'real' && !given.reference && d.answers.orderReference ? { ...given, reference: d.answers.orderReference.slice(0, 120) } : given;
    if (d.state === 'draft') {
      if (i.version !== undefined && i.version !== d.version) throw conflict(`${d.updated_by_name} changed this draft a moment ago. Load the page again.`);
      const open = openQuestions(d.answers, today); if (open.length) throw badRequest(open.map((x) => x.text).join(' '));
      // The plan is kept as it was confirmed, so that a later try does the same work and the receipt says what was agreed.
      const plan = await planFor(d.answers, d.left_out); if (!plan.package.key) throw badRequest('No package is in use. Add one under Packages.');
      await query(`update pc_setup_draft set state = 'running', plan = $2, parts = $3, started_by_name = $4, started_at = $5, updated_by_name = $4, updated_at = $5 where id = $1`, [d.id, JSON.stringify(plan), JSON.stringify(partsOf(plan)), o.user.name, now()]);
    } else await query(`update pc_setup_draft set state = 'running', updated_by_name = $2, updated_at = $3 where id = $1`, [d.id, o.user.name, now()]);
    d = await getDraft(id); const plan = d.plan!; const parts = d.parts; let signIn: FirstSignIn | null = null; let agencyId = d.agency_id;
    for (const part of parts) {
      if (part.state === 'done' || part.state === 'skipped') continue; stillMine(); if (part.key !== 'agency' && !agencyId) break;
      part.state = 'running'; part.at = now().toISOString(); await saveParts(d.id, parts);
      try {
        if (part.key === 'agency') {
          const made = await makeAgency(d, plan, o); agencyId = made.id; signIn = made.signIn; const records = parts.find((x) => x.key === 'examples'); if (made.without && records) Object.assign(records, { state: 'skipped', text: made.without, at: now().toISOString() }); Object.assign(part, { state: 'done', text: made.text, at: now().toISOString() });
          await query(`update pc_setup_draft set agency_id = $2, making_id = null, parts = $3, updated_at = $4 where id = $1`, [d.id, agencyId, JSON.stringify(parts), now()]); continue;
        }
        const r = await doPart(part.key, agencyId!, d, plan, o); const before = part.key === 'steps' ? part.skipped : []; Object.assign(part, { state: r.state, text: r.text, skipped: [...before, ...(r.skipped ?? []).filter((x) => !before.some((b) => b.label === x.label))].slice(0, 100) });
      } catch (e) { if (!(e instanceof HttpError)) logFailure(`Setting up an agency (${part.key})`)(e); Object.assign(part, { state: 'failed', text: e instanceof HttpError ? e.message : 'It could not be done. Try again.' }); }
      part.at = now().toISOString(); await saveParts(d.id, parts);
    }
    const failed = parts.filter((x) => x.state === 'failed'); const whole = parts.every((x) => x.state === 'done' || x.state === 'skipped');
    // Without an agency there is nothing to repair: the draft opens again, with the reason, and can be corrected.
    if (!agencyId) { const why = failed[0]?.text ?? 'The agency could not be made.'; await query(`update pc_setup_draft set state = 'draft', plan = null, parts = '[]', making_id = null, updated_at = $2 where id = $1`, [d.id, now()]); await consoleAudit(o, { action: 'setup.failed', area: 'tenants', target: d.id, summary: `The setup of “${d.answers.name}” failed. Nothing was made. ${why}` }); throw badRequest(`Nothing was set up. ${why}`); }
    await query(`update pc_setup_draft set state = $2, finished_at = $3, updated_at = $4 where id = $1`, [d.id, whole ? 'done' : 'partly', whole ? now() : null, now()]); d = await getDraft(id);
    await consoleAudit(o, { action: whole ? 'setup.done' : 'setup.partly', area: 'tenants', agencyId, target: d.id, summary: whole ? `Set up “${d.answers.name}” with the guided setup.` : `Set up “${d.answers.name}” with the guided setup. Open: ${parts.filter((x) => x.state !== 'done' && x.state !== 'skipped').map((x) => x.title).join(', ')}.`, after: { parts: parts.map((x) => ({ part: x.title, state: x.state, text: x.text })) }, ...(whole || fresh ? { agencySummary: plainReceipt(d) } : {}) });
    return { draft: d, signIn };
  });
}
/** The receipt in the words of the agency's own change history. */
function plainReceipt(d: Draft): string {
  const p = d.plan!; const did = d.parts.filter((x) => x.state === 'done'); const names = (kind: string) => did.filter((x) => x.key.startsWith(kind)).map((x) => x.title); const open = d.parts.filter((x) => x.state === 'failed' || x.state === 'waiting').map((x) => x.title); const packs = [...names('set:'), ...names('pack:')]; const unsure = p.lines.filter((l) => l.group === 'rules' && !l.out).reduce((n, l) => n + (l.notConfirmed?.length ?? 0), 0);
  return [`SupportSync set up your agency: ${d.answers.programs.map((t) => starterProgram(t)!.name).join(', ')}.`, ...(packs.length ? [`Installed: ${packs.join(', ')}.`] : []), ...(names('cell:').length ? [`Health plans: ${[...new Set(p.cells.map((c) => planById(c.planId)!.shortName))].join(', ')}.`] : []), ...(unsure ? [`${count(unsure, 'rule')} of health plans or counties ${unsure === 1 ? 'is' : 'are'} not confirmed yet.`] : []), ...(open.length ? [`Still open: ${open.join(', ')}.`] : [])].join(' ');
}
/** A part that cannot or need not be done here is closed with a reason, so that the setup can be finished. */
export async function skipPart(agencyId: string, key: string, reason: string, o: Operator): Promise<void> {
  const d = await draftOf(agencyId); if (!d) throw notFound('Setup');
  await alone(d.id, async () => {
    const now_ = await getDraft(d.id); const part = now_.parts.find((x) => x.key === key); if (!part || part.key === 'agency') throw notFound('Part'); if (part.state === 'done' || part.state === 'skipped') throw conflict('This part is closed already.');
    Object.assign(part, { state: 'skipped', text: reason, at: now().toISOString() }); const whole = now_.parts.every((x) => x.state === 'done' || x.state === 'skipped');
    await query(`update pc_setup_draft set parts = $2, state = $3, finished_at = $4, updated_by_name = $5, updated_at = $6 where id = $1`, [d.id, JSON.stringify(now_.parts), whole ? 'done' : 'partly', whole ? now() : null, o.user.name, now()]);
    await consoleAudit(o, { action: 'setup.skip', area: 'tenants', agencyId, target: d.id, summary: `Left out of the setup: ${part.title}.`, reason, agencySummary: `SupportSync left this out of the setup: ${part.title}.` });
  });
}
