// From the answers of the guided setup to a plan of everything that is set up: package, packs, health plans, rules, onboarding steps with their dates, and who has to be there. No database here,
// so the same answers always give the same plan and every line can say why it is in it. Precedents: Rocketlane's conditional templates and Stripe Atlas (a few questions, then the work is done for you).
import { z } from 'zod';
import { addDays } from '../../../lib/agency-date.js';
import { count, usDay } from '../../../lib/words.js';
import { counties } from './profile-places.js';
import { STARTER_PROGRAMS, starterProgram } from '../../programs/starter-catalog.js';
import { catalogEntry } from '../entitlements.js';
import type { Side, TemplateStage } from '../onboarding/template.js';
import { planById, PLANS, PROGRAMS, programByKey, STAFF_SIZE_OPTIONS } from '../registry.js';

export const AGENCY_KINDS = [
  { value: 'care_management', label: 'Care management' }, { value: 'foster_family', label: 'Foster family agency' }, { value: 'behavioral_health', label: 'Behavioral health' },
  { value: 'county', label: 'County' }, { value: 'hub', label: 'Hub that serves other agencies' },
] as const;
type AgencyKind = (typeof AGENCY_KINDS)[number]['value'];
export const RECORDS_TODAY = [{ value: 'system', label: 'Another system' }, { value: 'spreadsheets', label: 'Spreadsheets' }, { value: 'paper', label: 'Paper' }, { value: 'nothing', label: 'Nothing to move' }] as const;
export const WHO_BILLS = [{ value: 'agency', label: 'The agency itself' }, { value: 'company', label: 'A billing company' }, { value: 'nobody', label: 'No billing' }, { value: 'undecided', label: 'Not decided' }] as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const words = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const list = <T extends string>(allowed: readonly T[], what: string) => z.array(z.string().max(60)).max(80).default([]).transform((v, c) => { const bad = v.find((x) => !(allowed as readonly string[]).includes(x)); if (bad) { c.addIssue({ code: 'custom', message: `"${bad}" is not ${what}.` }); return z.NEVER; } return allowed.filter((x) => v.includes(x)); });
/** Everything that is asked. A draft may lack any of it; `openQuestions` says what is still missing. */
export const answersShape = z.object({
  name: words(120), real: z.enum(['real', 'demo']).nullish().transform((v) => v ?? null), kinds: list(AGENCY_KINDS.map((k) => k.value), 'a kind of agency'), counties: list(counties().map((c) => c.key), 'a county of California'),
  programs: list(STARTER_PROGRAMS.map((p) => p.type), 'a program that comes ready with SupportSync'), plans: list(PLANS.map((p) => p.id), 'a health plan in the plan list'), billing: z.enum(['agency', 'company', 'nobody', 'undecided']).nullish().transform((v) => v ?? null),
  staff: z.string().refine((v) => STAFF_SIZE_OPTIONS.includes(v), 'Select the number of staff from the list.').nullish().transform((v) => v ?? null), members: z.number().int().min(0).max(1_000_000).nullish().transform((v) => v ?? null),
  records: z.enum(['system', 'spreadsheets', 'paper', 'nothing']).nullish().transform((v) => v ?? null), system: words(200), adminName: words(120), adminEmail: words(200),
  startOn: day.nullish().transform((v) => v ?? null), orderReference: words(200), baaReference: words(200), endsOn: day.nullish().transform((v) => v ?? null), examples: z.boolean().nullish().transform((v) => v ?? true),
});
export type Answers = z.output<typeof answersShape>;
export const NO_ANSWERS: Answers = answersShape.parse({});

export interface OpenQuestion { field: keyof Answers; step: number; text: string }
/** What has to be answered before anything is made. The numbers are the steps on the page. */
export function openQuestions(a: Answers, today: string): OpenQuestion[] {
  const out: OpenQuestion[] = []; const ask = (wrong: unknown, field: keyof Answers, step: number, text: string) => { if (wrong) out.push({ field, step, text }); };
  ask((a.name ?? '').length < 2, 'name', 0, 'Agency name is required.'); ask(!a.real, 'real', 0, 'Select whether it is a real agency or a demo.'); ask(!a.kinds.length, 'kinds', 0, 'Kind of agency is required.'); ask(!a.counties.length, 'counties', 0, 'Counties are required.');
  ask(!a.programs.length, 'programs', 1, 'Programs are required.'); ask(!a.billing, 'billing', 1, 'Who bills is required.'); ask(!a.staff, 'staff', 2, 'Number of staff is required.'); ask(!a.records, 'records', 2, 'Records today is required.');
  const mail = a.adminEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.adminEmail);
  if (a.real === 'real') {
    ask(!a.adminName, 'adminName', 2, 'Administrator name is required.'); ask(!mail, 'adminEmail', 2, a.adminEmail ? 'Enter a valid email address.' : 'Email is required.');
    ask(!a.startOn, 'startOn', 3, 'Start date is required.'); ask(a.startOn && a.startOn <= today, 'startOn', 3, 'The start date must be in the future.'); ask(!a.orderReference, 'orderReference', 3, 'Signed order reference is required.');
  }
  if (a.real === 'demo') {
    ask(!a.endsOn, 'endsOn', 3, 'Demo ends is required.'); ask(a.endsOn && a.endsOn <= today, 'endsOn', 3, 'The end date must be in the future.');
    ask(a.adminName && !a.adminEmail, 'adminEmail', 2, 'Email is required.'); ask(a.adminEmail && !a.adminName, 'adminName', 2, 'Administrator name is required.'); ask(a.adminEmail && !mail, 'adminEmail', 2, 'Enter a valid email address.');
  }
  return out;
}

// ---------- Steps that belong to a kind of agency, beside the steps that every agency has ----------
export type Party = 'agency' | 'supportsync' | 'other';
interface Extra { key: string; title: string; side: Side; /** The step of the standard plan it stands beside: the same stage and the same day. */ beside: string; link?: string; /** Who really has to move: a health plan, a county or a lawyer, although the agency asks for it. */ other?: boolean; kinds?: AgencyKind[]; programs?: string[]; needsPlans?: boolean; when?: (a: Answers) => boolean; why?: string }
const CARE = ['ecm', 'cs', 'reentry'];
export const EXTRA_STEPS: Extra[] = [
  { key: 'x_insurance', title: 'Enter the dates of the agency’s insurance', side: 'client', beside: 'identity', why: 'Every agency' },
  { key: 'x_backup_admin', title: 'Name a backup administrator', side: 'client', beside: 'staff', link: '/workforce/staff', why: 'Every agency' },
  { key: 'x_services_by_county', title: 'List the populations and services in each county', side: 'client', beside: 'program', programs: CARE },
  { key: 'x_vetting', title: 'Get each health plan’s confirmation of enrollment or vetting', side: 'client', beside: 'contract', other: true, programs: CARE, needsPlans: true },
  { key: 'x_lead_care_managers', title: 'Name the lead care managers', side: 'client', beside: 'staff', link: '/workforce/staff', programs: ['ecm', 'reentry'] },
  { key: 'x_file_test', title: 'Test the member files with each health plan', side: 'supportsync', beside: 'forms', programs: CARE, needsPlans: true },
  { key: 'x_claim_route', title: 'Choose the claim or invoice route for each health plan', side: 'client', beside: 'billing_provider', needsPlans: true, when: (a) => a.billing !== 'nobody' && a.programs.some((p) => CARE.includes(p)) },
  { key: 'x_referrals', title: 'Set up referrals and closed-loop replies', side: 'supportsync', beside: 'workflow', programs: CARE },
  { key: 'x_county_contract', title: 'Enter the county contracts', side: 'client', beside: 'contract', kinds: ['foster_family', 'behavioral_health', 'county'], programs: ['foster', 'bh', 'capts'] },
  { key: 'x_ffa_license', title: 'Enter the license, its sites and capacity', side: 'client', beside: 'site', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_program', title: 'Add the program statement and plan of operation', side: 'client', beside: 'program', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_accreditation', title: 'Enter the accreditation date', side: 'client', beside: 'site', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_administrator', title: 'Add the certificate of the foster agency’s administrator', side: 'client', beside: 'staff', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_workers', title: 'Enter the number of social workers and supervisors', side: 'client', beside: 'staff', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_homes', title: 'Add the resource families and their approval dates', side: 'client', beside: 'data_decision', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_incidents', title: 'Enter where incidents are reported for each county', side: 'client', beside: 'workflow', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_guardian', title: 'Confirm who has access to Guardian', side: 'client', beside: 'clearance', other: true, kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_rates', title: 'Add the rate letters', side: 'client', beside: 'contract', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_ffa_ipcans', title: 'Name the staff certified for IP-CANS', side: 'client', beside: 'clearance', kinds: ['foster_family'], programs: ['foster'] },
  { key: 'x_bh_sites', title: 'Add the certification of each site', side: 'client', beside: 'site', kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_services', title: 'List the services and their codes', side: 'client', beside: 'program', kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_staff', title: 'Enter the NPI and taxonomy of clinical staff', side: 'client', beside: 'staff', kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_supervisors', title: 'Name the clinical supervisors', side: 'client', beside: 'staff', kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_part2', title: 'Have the lawyer decide whether 42 CFR Part 2 applies', side: 'client', beside: 'legal', other: true, kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_county_system', title: 'Name the county’s record system', side: 'client', beside: 'data_decision', kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'x_bh_claim', title: 'Send a test claim', side: 'supportsync', beside: 'enrollment', when: (a) => a.billing !== 'nobody' && (a.kinds.includes('behavioral_health') || a.programs.includes('bh')) },
  { key: 'x_county_reports', title: 'Agree on the reports that the county needs', side: 'client', beside: 'workflow', other: true, kinds: ['county'], programs: ['capts'] },
  { key: 'x_hub_delegation', title: 'Add the written delegation from each health plan', side: 'client', beside: 'contract', other: true, kinds: ['hub'] },
  { key: 'x_hub_partners', title: 'List the partner agencies', side: 'client', beside: 'site', kinds: ['hub'] },
  { key: 'x_hub_checks', title: 'Agree with the partners who checks what', side: 'client', beside: 'workflow', kinds: ['hub'] },
  { key: 'x_hub_apart', title: 'Set up separate data for each partner agency', side: 'supportsync', beside: 'data_decision', kinds: ['hub'] },
  { key: 'x_biller', title: 'Invite the billing company with its own sign-ins', side: 'client', beside: 'staff', link: '/workforce/staff', when: (a) => a.billing === 'company', why: 'A billing company bills' },
  { key: 'x_who_bills', title: 'Decide who bills', side: 'client', beside: 'billing_provider', when: (a) => a.billing === 'undecided', why: 'Who bills is not decided' },
];
/** The steps of the standard plan that another office has to settle: a lawyer or a health plan. */
export const OTHER_STEPS = ['legal', 'plan_level3', 'enrollment', ...EXTRA_STEPS.filter((x) => x.other).map((x) => x.key)];
/** What is left out when there is nothing to move from an older system. */
export const IMPORT_STEPS = ['data_decision', 'import_test', 'import_signoff'];
/** Counted between today and the start date the way the onboarding plan spreads its own steps (onboarding/projects.ts), so that both show the same day. */
export function dueOn(template: TemplateStage[], from: string, start: string, stepDay: number): string {
  const steps = template.flatMap((s) => s.tasks); const live = steps.find((x) => x.auto === 'production_on')?.day ?? Math.max(1, ...steps.map((x) => x.day)); const total = Math.round((Date.parse(start) - Date.parse(from)) / 86_400_000);
  return addDays(from, Math.max(1, Math.round((total * Math.min(stepDay, live)) / live)) + Math.max(0, stepDay - live));
}

// ---------- Roles ----------
export const ROLE_NAMES: Record<string, string> = { agency_admin: 'Agency Admin', supervisor: 'Supervisor', care_manager: 'Care Manager', intake_coordinator: 'Intake Coordinator', clinician: 'Clinician', billing_specialist: 'Billing Specialist', privacy_officer: 'Privacy Officer' };
/** The roles that need at least one person before the work of these programs can run from the referral to the claim. */
export function rolesFor(programs: string[], agencyBills: boolean): Array<{ role: string; why: string }> {
  const names = (types: string[]) => types.filter((t) => programs.includes(t)).map((t) => starterProgram(t)?.name ?? t).join(', '); const care = programs.filter((p) => p !== 'bh'); const clinical = names(['bh', 'street']);
  return [{ role: 'agency_admin', why: 'Runs the setup' }, { role: 'privacy_officer', why: 'Approves access to restricted records' }, { role: 'supervisor', why: 'Approves care plans and signs beside others' }, { role: 'intake_coordinator', why: 'Receives referrals' },
    ...(care.length ? [{ role: 'care_manager', why: names(care) }] : []), ...(clinical ? [{ role: 'clinician', why: clinical }] : []), ...(agencyBills ? [{ role: 'billing_specialist', why: 'The agency bills itself' }] : [])];
}

// ---------- The plan ----------
export interface SetSuggestion { key: string; name: string; why: string; layers: Array<{ packId: string; name: string; version: number }> }
export interface ProfileRule { ruleKey: string; programType: string; label: string; value: string; confirmed: boolean; source: string | null }
export interface PlanSources { today: string; packages: Array<{ key: string; name: string; modules: string[]; active: boolean }>; /** Null: starter sets are not there yet, so the starter packs are used one by one. */ sets: SetSuggestion[] | null; starters: Array<{ key: string; packId: string; name: string; version: number }>; /** By plan. Null: nothing is kept about plans yet. */ profiles: Record<string, ProfileRule[]> | null; template: TemplateStage[] }
export type LineGroup = 'package' | 'sets' | 'plans' | 'rules' | 'steps' | 'answers';
export interface PlanLine { key: string; group: LineGroup; title: string; why: string; /** Taken out by the Operator. */ out: boolean; mayLeave: boolean; due?: string | null; who?: Party; /** Single things behind the line, for whoever wants to look. */ parts?: string[]; notConfirmed?: string[] }
export interface SetupPlan { package: { key: string; name: string; missing: string[] }; lines: PlanLine[]; roles: Array<{ role: string; name: string; why: string }>; left: Array<{ who: Party; title: string; due: string | null }>; notes: string[]; startOn: string | null; startsFrom: string; cells: Array<{ planId: string; program: string }> }

/** What every agency works with, and what single answers add. Safety, export and Spanish are always there. */
const modulesFor = (a: Answers): string[] => [...new Set(['clinical', 'scheduling', 'documents', 'workflow', 'messaging', 'reports', 'workforce', ...(a.plans.length ? ['eligibility', 'exchange'] : []), ...(a.billing === 'agency' || a.billing === 'company' ? ['billing'] : []), ...(a.programs.includes('foster') || a.kinds.includes('foster_family') ? ['foster'] : []), ...(a.kinds.includes('hub') || a.programs.some((p) => CARE.includes(p)) ? ['crm'] : [])])];
/** The smallest package that holds everything. Where none does, the one that lacks least, and what it lacks is said. */
export function packageFor(a: Answers, packages: PlanSources['packages']): SetupPlan['package'] {
  const need = modulesFor(a); const lacks = (p: PlanSources['packages'][number]) => need.filter((m) => !p.modules.includes(m)); const [best] = packages.filter((p) => p.active).sort((x, y) => lacks(x).length - lacks(y).length || x.modules.length - y.modules.length || x.name.localeCompare(y.name));
  return best ? { key: best.key, name: best.name, missing: lacks(best).map((m) => catalogEntry(m)?.name ?? m) } : { key: '', name: '', missing: need.map((m) => catalogEntry(m)?.name ?? m) };
}
/** Programs that a county pays for are not set up with a health plan. */
const COUNTY_PAYS = ['foster', 'capts'];
const cellKeyOf = (type: string) => PROGRAMS.find((p) => p.recordType === type)?.key ?? null;
const joined = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function buildPlan(a: Answers, s: PlanSources, leftOut: string[] = []): SetupPlan {
  const lines: PlanLine[] = []; const notes: string[] = []; const real = a.real === 'real'; const programs = a.programs.map((t) => starterProgram(t)!).filter(Boolean); const line = (l: Omit<PlanLine, 'out'>) => { const x = { ...l, out: l.mayLeave && leftOut.includes(l.key) }; lines.push(x); return x; };
  const pack = packageFor(a, s.packages); const kindNames = AGENCY_KINDS.filter((k) => a.kinds.includes(k.value)).map((k) => k.label);
  line({ key: 'agency', group: 'package', title: pack.name || 'No package', why: 'The smallest package that holds what the answers need', mayLeave: false, parts: a.adminName ? [`Invitation to ${a.adminName} as Agency Admin`] : [] });
  if (a.real === 'demo' && a.examples) line({ key: 'examples', group: 'package', title: 'Fictional members, referrals and appointments', why: 'So that every page of the demo has something to show', mayLeave: true });
  if (!pack.key) notes.push('No package is in use. Add one under Packages.'); else if (pack.missing.length) notes.push(`No package holds everything. ${pack.name} lacks ${joined(pack.missing)}.`);

  // Packs. A program that a starter set already brings is not brought a second time.
  const inSet = new Set<string>();
  for (const set of s.sets ?? []) { const l = line({ key: `set:${set.key}`, group: 'sets', title: set.name, why: set.why, mayLeave: true, parts: set.layers.map((x) => `${x.name}, version ${x.version}`) }); if (!l.out) for (const x of set.layers) inSet.add(x.packId); }
  const single = [...programs.map((p) => ({ why: `Program: ${p.name}`, key: p.type === 'cs' ? 'starter_community_supports' : `starter_${p.type}` })), ...(modulesFor(a).includes('crm') ? [{ key: 'starter_crm', why: 'For referral partners and leads. Its rules start turned off' }] : [])];
  for (const p of single) { const has = s.starters.find((x) => x.key === p.key); if (!has) { notes.push(`${p.why.split('.')[0]}: no starter pack is in the library.`); continue; } if (inSet.has(has.packId)) continue; line({ key: `pack:${has.key}`, group: 'sets', title: has.name, why: p.why, mayLeave: true, parts: [`Version ${has.version}`] }); }

  // Health plans, one line for each plan with each program that a health plan pays for.
  const cells: SetupPlan['cells'] = []; const paid = programs.filter((p) => !COUNTY_PAYS.includes(p.type) && cellKeyOf(p.type));
  for (const id of a.plans) for (const p of paid) { const program = cellKeyOf(p.type)!; if (!line({ key: `cell:${id}:${program}`, group: 'plans', title: `${planById(id)!.shortName}, ${programByKey(program)!.name}`, why: 'Payer, program and readiness check. Nothing is sent', mayLeave: true }).out) cells.push({ planId: id, program }); }
  if (a.plans.length && !paid.length) notes.push('A county pays for these programs, so no health plan is set up with them.');
  if (!a.plans.length && paid.length) notes.push('No health plan is selected. Health plans can be added later.');

  // Rules: only from what is on file about the plan, and about the county for what a county pays for. What nobody confirmed is taken over as not confirmed, never as a rule.
  const ruled = [...a.plans.map((id) => ({ key: id, name: planById(id)!.shortName, types: paid.filter((p) => cells.some((c) => c.planId === id && c.program === cellKeyOf(p.type))).map((p) => p.type) })), ...counties().filter((c) => a.counties.includes(c.key)).map((c) => ({ key: c.key, name: c.name, types: a.programs.filter((t) => [...COUNTY_PAYS, 'bh'].includes(t)) }))].filter((x) => x.types.length);
  for (const place of ruled) {
    const rules = (s.profiles?.[place.key] ?? []).filter((r) => place.types.includes(r.programType)); if (!rules.length) { if (planById(place.key)) notes.push(`${place.name}: no rules on file. They stay “Not confirmed”.`); continue; }
    const sure = rules.filter((r) => r.confirmed); const open = rules.filter((r) => !r.confirmed); const named = (r: ProfileRule) => (place.types.length > 1 ? `${starterProgram(r.programType)?.name ?? r.programType}: ${r.label}` : r.label);
    line({ key: `rules:${place.key}`, group: 'rules', title: `Rules of ${place.name}`, why: `${sure.length} confirmed, ${open.length} not confirmed`, mayLeave: true, parts: sure.map((r) => `${named(r)}: ${r.value}${r.source ? ` (${r.source})` : ''}`), notConfirmed: open.map(named) });
  }

  // Onboarding steps. The template already asks for some of them: the same key or the same words is the same step.
  const steps = s.template.flatMap((g) => g.tasks); const from = s.today; const start = a.startOn; const dueFor = (n: number) => (start && start > from ? dueOn(s.template, from, start, n) : null);
  const left: SetupPlan['left'] = []; const nothing = a.records === 'nothing';
  if (real) {
    const known = new Set(steps.flatMap((x) => [x.key, plain(x.title)]));
    for (const x of EXTRA_STEPS) {
      const kinds = AGENCY_KINDS.filter((k) => x.kinds?.includes(k.value) && a.kinds.includes(k.value)).map((k) => k.label); const progs = programs.filter((p) => x.programs?.includes(p.type)).map((p) => p.name); const every = !x.kinds && !x.programs && !x.when;
      if (!(every || x.when?.(a) || kinds.length || progs.length) || (x.needsPlans && !cells.length) || known.has(x.key) || known.has(plain(x.title))) continue; known.add(x.key).add(plain(x.title));
      const beside = steps.find((t) => t.key === x.beside); const due = dueFor(beside?.day ?? 10); const who: Party = x.other ? 'other' : x.side === 'client' ? 'agency' : 'supportsync';
      const l = line({ key: `step:${x.key}`, group: 'steps', title: x.title, why: x.why ?? (joined([...new Set([...kinds, ...progs])]) || joined(kindNames)), mayLeave: true, due, who }); if (!l.out) left.push({ who, title: x.title, due });
    }
    if (nothing && steps.some((x) => IMPORT_STEPS.includes(x.key))) line({ key: 'noimport', group: 'steps', title: 'Mark the import steps as not needed', why: 'Nothing to move', mayLeave: true, parts: steps.filter((x) => IMPORT_STEPS.includes(x.key)).map((x) => x.title) });
    const skip = lines.some((l) => l.key === 'noimport' && !l.out) ? IMPORT_STEPS : [];
    for (const x of steps) if (x.required !== false && !skip.includes(x.key)) left.push({ who: OTHER_STEPS.includes(x.key) ? 'other' : x.side === 'client' ? 'agency' : 'supportsync', title: x.title, due: dueFor(x.day) });
    left.sort((p, q) => String(p.due ?? '9999').localeCompare(String(q.due ?? '9999')) || p.title.localeCompare(q.title));
    line({ key: 'answers', group: 'answers', title: 'Fill in the onboarding questionnaire', why: 'So that nobody asks twice', mayLeave: true, parts: ['Counties', ...(a.records ? ['Current system'] : []), ...(a.members !== null ? ['Number of members'] : []), ...(a.billing && a.billing !== 'undecided' ? ['Who bills'] : []), 'Health plans and programs'] });
    const normal = steps.find((x) => x.auto === 'production_on')?.day; const days = start ? Math.round((Date.parse(start) - Date.parse(from)) / 86_400_000) : null;
    // The template counts working days: five of them make a week.
    if (normal && days !== null && days < Math.ceil((normal * 7) / 5)) notes.push(`${usDay(start!)} is ${count(days, 'day')} away. The onboarding plan is made for ${count(normal, 'working day')}.`);
  } else notes.push('A demo gets no onboarding steps and stays a demo.');
  if (real && !a.baaReference) notes.push('No business associate agreement is on file. Until then the agency holds fictional records only.');
  return { package: pack, lines, roles: rolesFor(a.programs, a.billing === 'agency').map((r) => ({ ...r, name: ROLE_NAMES[r.role]! })), left, notes, startOn: start, startsFrom: from, cells };
}
/** The web address name of an agency, from its name. */
export const slugFrom = (name: string): string => { const s = name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 52).replace(/-+$/, ''); return s.length >= 4 ? s : `agency-${s || 'new'}`; };
