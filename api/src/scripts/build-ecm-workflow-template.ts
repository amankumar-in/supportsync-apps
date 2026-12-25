// Converts the research dataset of the first agency × CenCal Health × ECM lifecycle (workflow_steps.json,
// 14 phases, 186 steps, 225 arrows) into the "CenCal Health ECM" workflow template the product installs.
//
//   npx tsx src/scripts/build-ecm-workflow-template.ts [path/to/workflow_steps.json]
//
// The dataset is read only. Its words are kept as written (in each step's guidance); the only wording
// changed is the first customer's name in titles and descriptions, which becomes "the agency".
// Everything this script decides beyond the dataset is listed in CONVERSION_NOTES and in each step's
// guidance.conversionNote, so nobody mistakes a SupportSync choice for a rule.
import { readFileSync, writeFileSync } from 'node:fs';
import { makeScrub, namesFromEnv, scrubDeep } from '../modules/workflow/scrub.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Action, Branch, ClockDef, Completion, ConditionGroup, DeadlineRule, EvidenceDef, PhaseDef, SourceLabel, StepDef, WorkflowBody, WorkflowTemplate } from '../modules/workflow/types.js';
import { validateBody, workflowBodySchema } from '../modules/workflow/types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const input = process.argv[2] ?? path.resolve(here, '../../../../research/SupportSync_Workflow_Visual/workflow_steps.json');
const output = path.resolve(here, '../modules/workflow/templates/cencal-ecm.json');

interface RawStep {
  id: string; phase: string; lane: string; sub: number; col: number; shape: string; title: string; goto?: string; role?: string | null; human_signature?: boolean; to_verify?: boolean;
  labels?: string[]; who?: string; what?: string; required?: Array<{ by: string; label: string; text: string }>; platform?: string[]; human?: string[]; inputs?: string[]; outputs?: string[];
  timing?: Array<{ label: string; text: string }>; to_verify_items?: string[]; links?: string[]; best_practice?: string; electronic?: unknown[]; tech?: Record<string, unknown>;
}
interface RawEdge { from: string; to: string; label?: string; kind?: string; mode?: string }
interface Raw {
  meta: Record<string, string>; label_definitions: Record<string, string>; electronic_status: Record<string, string>; lanes: Array<{ id: string; name: string; sub: string }>;
  phases: Array<{ id: string; n: number; title: string; summary: string; lifecycle_items: string[] }>; steps: RawStep[]; edges: RawEdge[];
  sources: Record<string, { publisher: string; title: string; url: string; checked?: string }>; phase_links: Array<[string, string]>;
}

const raw = JSON.parse(readFileSync(input, 'utf8')) as Raw;
const rawById = new Map(raw.steps.map((s) => [s.id, s]));
const phaseN = new Map(raw.phases.map((p) => [p.id, p.n]));

// ---------- Wording ----------

/**
 * The research dataset names the first customer and cites internal documents. A template any agency installs
 * says "the agency" and keeps only public sources. scrubText runs over every string of the finished template.
 */
/** Raised whenever the conversion changes what installed agencies run (installed copies upgrade when it changes). 2: steps wired to records. 3: reviews, renewals, forms and referral facts wired. 4: CenCal outreach rules from its public FAQ. 5: billing steps wired to charge, claim and payment events. 6: intake review is guided (start at b_ident), screening and AB 133 answers recorded, member agreement answered from engagement. 7: the plan's outreach authorization does not count as the services authorization. 8: the eligibility step needs a real check. */
const TEMPLATE_REVISION = 25;
const customerNames = namesFromEnv();
const scrubText = makeScrub(customerNames);
const agencyWords = scrubText;
const scrubAll = <T,>(value: T): T => scrubDeep(value, scrubText, customerNames);

// ---------- Lanes and responsibilities ----------

/** The dataset's lane id for the agency is the customer's short name (lowercase). */
const AGENCY_LANE = (customerNames[0] ?? 'agency').toLowerCase();
const laneKey: Record<string, string> = { dhcs: 'dhcs', cencal: 'plan', [AGENCY_LANE]: 'agency', member: 'member', platform: 'system' };

const roleMap: Record<string, { role: string; also?: string[] }> = {
  'Lead Care Manager': { role: 'lead_care_manager' }, Supervisor: { role: 'supervisor' }, 'Billing Specialist': { role: 'biller' }, 'Named portal user': { role: 'portal_user' },
  'Intake Coordinator': { role: 'intake' }, 'Named user': { role: 'named_user' }, 'Qualified reviewer': { role: 'qualified_reviewer' },
  'Intake Coordinator or Lead Care Manager': { role: 'intake', also: ['lead_care_manager'] }, 'Signer (credentialed staff)': { role: 'signer' },
  'Billing Specialist or Supervisor': { role: 'biller', also: ['supervisor'] }, 'Lead Care Manager and Clinician': { role: 'lead_care_manager', also: ['clinician'] },
  'Designated staff or Clinician': { role: 'clinician' }, 'Supervisor or Clinician': { role: 'supervisor', also: ['clinician'] }, 'Clinician or Supervisor': { role: 'clinician', also: ['supervisor'] },
  'Lead Care Manager (Clinician for clinical work)': { role: 'lead_care_manager', also: ['clinician'] }, 'Lead Care Manager, Clinician or Trainee': { role: 'lead_care_manager', also: ['clinician'] },
  'Note author': { role: 'lead_care_manager' }, 'Hold owner (for example Lead Care Manager)': { role: 'lead_care_manager' }, 'Lead Care Manager (with Clinician)': { role: 'lead_care_manager', also: ['clinician'] },
  'Lead Care Manager and Supervisor': { role: 'lead_care_manager', also: ['supervisor'] },
};

const responsibilities: WorkflowBody['responsibilities'] = [
  { key: 'lead_care_manager', label: 'Lead Care Manager', description: 'The one dedicated care manager on the episode.', resolve: [{ type: 'field', path: 'subject.care_manager_id' }, { type: 'field', path: 'subject.owner_id' }] },
  { key: 'supervisor', label: 'Supervisor', description: 'Assigns, reviews and approves; receives escalations.', resolve: [{ type: 'field', path: 'subject.supervisor_id' }, { type: 'supervisor_of', role: 'lead_care_manager' }, { type: 'agency_role', roleKey: 'supervisor', pick: 'least_loaded' }] },
  { key: 'intake', label: 'Intake Coordinator', description: 'Receives referrals, checks identity and eligibility.', resolve: [{ type: 'agency_role', roleKey: 'intake_coordinator', pick: 'least_loaded' }, { type: 'field', path: 'referral.owner_id' }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'clinician', label: 'Clinician', description: 'Clinical parts of assessment, screening and care plan review.', resolve: [{ type: 'agency_role', roleKey: 'clinician', pick: 'least_loaded' }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'biller', label: 'Billing Specialist', description: 'Builds, checks and sends claims; posts payments.', resolve: [{ type: 'agency_role', roleKey: 'billing_specialist', pick: 'least_loaded' }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'portal_user', label: 'Named portal user', description: 'The individual with their own health plan portal account who sends forms and records the confirmation. No shared logins.', needsSetup: true, resolve: [{ type: 'users', userIds: [] }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'named_user', label: 'Named user', description: 'Records the plan’s decisions from the plan’s own record, with the evidence.', needsSetup: true, resolve: [{ type: 'users', userIds: [] }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'qualified_reviewer', label: 'Qualified reviewer', description: 'Personally attests Population of Focus items. Who qualifies is not defined in the sources; the agency names them.', needsSetup: true, resolve: [{ type: 'users', userIds: [] }, { type: 'responsibility', role: 'supervisor' }] },
  { key: 'signer', label: 'Signer (credentialed staff)', description: 'Signs plan forms in the way the plan accepts. Who must sign is to be confirmed with the plan.', needsSetup: true, resolve: [{ type: 'users', userIds: [] }, { type: 'responsibility', role: 'supervisor' }] },
];

// ---------- Phases ----------

type Mode = PhaseDef['mode'];
const phaseSetup: Record<string, { mode: Mode; entry: string[]; startsWith?: string; startTriggers?: PhaseDef['startTriggers'] }> = {
  p1: { mode: 'once', entry: ['a_inbox'] }, p2: { mode: 'once', entry: ['b_ident'] }, p3: { mode: 'once', entry: ['c_plan'] }, p4: { mode: 'once', entry: ['d_panel'] },
  p5: { mode: 'once', entry: ['e_packet'] }, p6: { mode: 'once', entry: ['f_task'] }, p7: { mode: 'once', entry: ['g_timer'] },
  p8: { mode: 'ongoing', entry: ['h_work'] },
  p9: { mode: 'repeatable', entry: ['i_need'], startTriggers: [{ type: 'record_event', event: { object: 'referral_out', on: 'created' } }] },
  p10: { mode: 'ongoing', entry: ['j_line'], startsWith: 'p8' }, p11: { mode: 'ongoing', entry: ['k_start'], startsWith: 'p8' },
  p12: { mode: 'repeatable', entry: ['l_start'], startTriggers: [{ type: 'date_field', path: 'authorization.end_date', clock: 'authorization_expiry_alert', conditions: { match: 'all', conditions: [{ field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }] } }] },
  p13: { mode: 'repeatable', entry: ['m_start'], startTriggers: [{ type: 'record_event', event: { object: 'transition_event', on: 'created' } }] }, p14: { mode: 'repeatable', entry: ['n_rev'] },
};

// ---------- Edges ----------

const connectors = new Map(raw.steps.filter((s) => s.shape === 'connector').map((s) => [s.id, s]));
const realIds = new Set(raw.steps.filter((s) => s.shape !== 'connector').map((s) => s.id));
interface Edge { from: string; to: string; label?: string; kind: Branch['kind']; added?: boolean }
const edges: Edge[] = [];
const addEdge = (edge: Edge) => { if (!edges.some((e) => e.from === edge.from && e.to === edge.to)) edges.push(edge); };
const kindOf = (from: string, to: string, e: RawEdge): Branch['kind'] => {
  if (e.kind === 'governs') return 'reference';
  if (e.mode === 'back') return 'loop_back';
  return phaseN.get(rawById.get(to)!.phase)! < phaseN.get(rawById.get(from)!.phase)! ? 'loop_back' : 'flow';
};
// Arrows between real steps, and arrows into a "to phase N" connector (which become an arrow to the step the connector names).
for (const e of raw.edges) {
  if (!realIds.has(e.from)) continue;
  const target = realIds.has(e.to) ? e.to : connectors.get(e.to)?.goto;
  if (!target || !realIds.has(target)) throw new Error(`Arrow ${e.from} → ${e.to} leads nowhere`);
  addEdge({ from: e.from, to: target, label: e.label, kind: kindOf(e.from, target, e) });
}
// Revision 10: a member the agency identified (not assigned by the plan) still has to be reached and to agree. The
// dataset sends that path straight to the plan's review; outreach now opens alongside it, so phases 3 and 4 run.
addEdge({ from: 'b_refsend', to: 'c_plan', kind: 'flow', added: true });
// "From phase N" connectors repeat an arrow that already exists, except where the step they lead to has no other way in.
for (const e of raw.edges) {
  const connector = connectors.get(e.from);
  if (!connector?.goto || !realIds.has(e.to)) continue;
  const reachable = edges.some((x) => x.to === e.to && x.kind !== 'reference');
  if (!reachable) addEdge({ from: connector.goto, to: e.to, label: e.label, kind: kindOf(connector.goto, e.to, e) });
}
// A returning member gets a new episode, which starts its own workflow: the arrow is shown, not followed.
for (const e of edges) if (e.from === 'n_end' && e.to === 'a_inbox') e.kind = 'reference';
// Not in the dataset: a hold that is resolved goes back to the check that raised it (the dataset draws only the unresolved path).
addEdge({ from: 'b_hold', to: 'b_elig', label: 'Resolved: check again', kind: 'loop_back', added: true });

const entrySteps = new Set(Object.values(phaseSetup).flatMap((p) => p.entry));
const hasWayIn = (id: string) => edges.some((e) => e.to === id && e.kind !== 'reference');
const informational = new Set(raw.steps.filter((s) => realIds.has(s.id) && s.shape !== 'start' && !entrySteps.has(s.id) && !hasWayIn(s.id)).map((s) => s.id));
for (const e of edges) if (informational.has(e.from) && e.kind !== 'reference') e.kind = 'reference';

// ---------- Clocks ----------

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const unconfirmed = (label: string, text: string) => label === 'TV' || /proposed/i.test(text);

/** Lengths read from the timing text where it states exactly one. Everything else stays text-only (amount null). */
const parsed: Record<string, Partial<ClockDef> & { key: string; name: string }> = {
  'a_std:0': { key: 'member_file_after_authorization', name: 'Plan sends member file tables 1 and 4 after authorization', amount: 10, unit: 'business_days', anchor: { type: 'named', name: 'authorization_decision' }, party: 'plan' },
  'c_clock:0': { key: 'outreach_period', name: 'Outreach period', amount: 6, unit: 'weeks', anchor: { type: 'named', name: 'assignment' } },
  'c_clock:1': { key: 'outreach_attempts', name: 'Outreach attempts before “unable to reach”', amount: 4, unit: 'attempts', anchor: null },
  'd_timer:0': { key: 'consent_expiry', name: 'Consent expires', amount: 12, unit: 'months', anchor: { type: 'step_done', step: 'd_sign' } },
  'd_timer:1': { key: 'consent_expiry_reminder', name: 'Reminder before consent expires', amount: 30, unit: 'calendar_days', direction: 'before', anchor: { type: 'clock', clock: 'consent_expiry' } },
  'e_timer:0': { key: 'authorization_decision_due', name: 'Plan decision due (routine request)', amount: 5, unit: 'working_days', anchor: { type: 'step_done', step: 'e_req' }, party: 'plan' },
  'e_period:0': { key: 'authorization_period_initial', name: 'Initial authorization period', amount: 12, unit: 'months', anchor: { type: 'date_field', path: 'authorization.start_date' }, party: 'plan' },
  'e_period:1': { key: 'outreach_authorization_period', name: 'Outreach authorization period', amount: 6, unit: 'weeks', anchor: { type: 'date_field', path: 'authorization.start_date' }, party: 'plan' },
  'e_period:2': { key: 'authorization_expiry_alert', name: 'Alert before the authorization ends', amount: 30, unit: 'calendar_days', direction: 'before', anchor: { type: 'date_field', path: 'authorization.end_date' }, leadTimes: [30, 14, 7] },
  'f_task:0': { key: 'assessment_due', name: 'Assessment (Form C) due', amount: 30, unit: 'calendar_days', anchor: { type: 'named', name: 'authorization_decision' } },
  'f_task:1': { key: 'assessment_form_h_due', name: 'Assessment (Form H) timing', amount: null, unit: 'calendar_days', anchor: null },
  'g_timer:0': { key: 'care_plan_due', name: 'Care plan (Form D) due', amount: 60, unit: 'calendar_days', anchor: { type: 'named', name: 'authorization_decision' } },
  'i_timer:0': { key: 'referral_loop_stale', name: 'Referral loop is stale', amount: 31, unit: 'calendar_days', anchor: { type: 'step_available' } },
  'j_over:0': { key: 'overpayment_return', name: 'Return an overpayment', amount: 60, unit: 'calendar_days', anchor: { type: 'step_available' } },
  'l_start:0': { key: 'reauthorization_alert', name: 'Alert before the authorization ends (renewal)', amount: 30, unit: 'calendar_days', direction: 'before', anchor: { type: 'date_field', path: 'authorization.end_date' }, leadTimes: [30, 14, 7] },
  'l_start:1': { key: 'reauthorization_lead', name: 'Submit the renewal before expiration', amount: 10, unit: 'calendar_days', direction: 'before', anchor: { type: 'date_field', path: 'authorization.end_date' } },
  'm_ack:0': { key: 'transition_acknowledgment', name: 'Acknowledge a transition alert', amount: null, unit: 'hours', anchor: { type: 'step_available' } },
  'n_notice:0': { key: 'closure_notice', name: 'Send the discontinuation request before services end', amount: 10, unit: 'calendar_days', direction: 'before', anchor: { type: 'date_field', path: 'subject.planned_end_date' } },
};

/** Two timings of one step need names of their own. */
const ownNames: Record<string, string> = {
  a_mif_timing_1: 'Member Information File: at least monthly',
  a_mif_timing_2: 'Member Information File: weekly from CenCal',
  k_start_timing_1: 'Return file and outreach tracker: at least monthly',
  k_start_timing_2: 'Return file and outreach tracker: CenCal’s dates',
};
const clocks: ClockDef[] = [];
for (const step of raw.steps) {
  (step.timing ?? []).forEach((timing, index) => {
    const known = parsed[`${step.id}:${index}`];
    const label = timing.label as SourceLabel;
    clocks.push({
      key: known?.key ?? `${step.id}_timing_${index + 1}`, name: known?.name ?? ownNames[`${step.id}_timing_${index + 1}`] ?? agencyWords(step.title), amount: known?.amount ?? null, unit: known?.unit ?? 'calendar_days', direction: known?.direction ?? 'after',
      anchor: known?.anchor ?? null, label, text: timing.text, sources: step.links ?? [], confirmed: !unconfirmed(label, timing.text), party: known?.party ?? (step.lane === 'cencal' || step.lane === 'dhcs' ? 'plan' : 'agency'),
      step: step.id, ...(known?.leadTimes ? { leadTimes: known.leadTimes } : {}),
    });
  });
}
// The expedited half of "5 working days routine; 72 hours expedited" is its own clock so a step can switch to it.
// Confirmed from CenCal Health's public ECM FAQ (P-CS-ECMFAQ-0125 E, rev. 12/2024), read 20 Dec 2026.
const FAQ = 'CenCal Health ECM FAQ (P-CS-ECMFAQ-0125 E)';
for (const c of clocks) {
  if (c.key === 'outreach_period') Object.assign(c, { confirmed: true, label: 'PLAN', text: `Outreach authorizations run in six-week increments; ask the plan for an extension if more time is needed (${FAQ}, pages 3 and 7).` });
  if (c.key === 'outreach_attempts') Object.assign(c, { amount: 3, confirmed: true, label: 'PLAN', text: `At least three attempts, one of them in person; at least four for homeless or other hard-to-reach members (${FAQ}, page 7).` });
  if (c.key === 'reauthorization_lead') Object.assign(c, { confirmed: true, label: 'PLAN', text: `Submit the reauthorization at least ten days before the current approval ends (${FAQ}, page 3).` });
}
clocks.push({ key: 'authorization_decision_due_expedited', name: 'Plan decision due (expedited request)', amount: 72, unit: 'hours', direction: 'after', anchor: { type: 'step_done', step: 'e_req' }, label: 'LAW', text: '5 working days routine; 72 hours expedited.', sources: rawById.get('e_timer')?.links ?? [], confirmed: true, party: 'plan', step: 'e_timer' });
clocks.push({ key: 'authorization_period_renewal', name: 'Renewal authorization period', amount: 6, unit: 'months', direction: 'after', anchor: { type: 'date_field', path: 'authorization.start_date' }, label: 'LAW', text: '12 months initial; 6 months renewal (DHCS).', sources: rawById.get('e_period')?.links ?? [], confirmed: true, party: 'plan', step: 'e_period' });

// ---------- What completes each step ----------

const all = (...conditions: ConditionGroup['conditions']): ConditionGroup => ({ match: 'all', conditions });
const manual: Completion = { mode: 'manual', allowManual: true };
const auto: Completion = { mode: 'auto' };
const confirmation: EvidenceDef[] = [{ key: 'confirmation', label: 'Confirmation reference, or a note of how it was sent', type: 'text', required: true }];
const signedCopy: EvidenceDef[] = [{ key: 'signed_copy', label: 'Where the signed copy is kept', type: 'text', required: true }];

const PASSABLE = new Set(['b_duprev', 'b_hold', 'c_plan', 'c_attempt', 'c_member', 'c_log', 'c_d1', 'c_d3', 'c_utr', 'c_sup', 'd_crit', 'd_signer', 'e_d1', 'e_reply', 'e_d2', 'f_form', 'f_hold']);

interface Override {
  role?: string; completion?: Completion; evidence?: EvidenceDef[]; deadline?: DeadlineRule; onEnter?: Action[]; onComplete?: Action[]; exclusive?: boolean; clock?: string;
  passable?: boolean; branchWhen?: Record<string, ConditionGroup>; defaultBranch?: string; task?: StepDef['task']; note?: string; ends?: StepDef['ends'];
}

// Revision 9 (independent review, 21 Dec 2026): a step that says something happened completes only when a record shows
// it happened, credited to whoever did it. Steps that only describe what the platform shows stay pass-through.
const ev = (object: string, on: 'created' | 'updated' | 'any', link?: string, conditions?: ConditionGroup): Completion => ({ mode: 'record_event', allowManual: true, event: { object, on, ...(link ? { link } : {}), ...(conditions ? { conditions } : {}) } });
const fv = (...conditions: ConditionGroup['conditions']): Completion => ({ mode: 'field_value', allowManual: true, field: all(...conditions) });
/** Origins of a referral that the plan assigned. */
const FROM_PLAN = ['plan_assignment_file', 'plan_portal'];
const bound: Record<string, Override> = {
  a_recv: { completion: fv({ field: 'referral.origin', op: 'in', value: FROM_PLAN }), note: 'Completes when the referral came from the plan, in its member file or from its portal.' },
  a_conf: { branchWhen: { Yes: all({ field: 'referral.origin', op: 'eq', value: 'plan_assignment_file' }), 'Not yet': all({ field: 'referral.origin', op: 'eq', value: 'plan_portal' }) }, note: 'Answered from how the plan’s referral arrived: in its member file, or entered by hand from its portal.' },
  a_manual: { completion: fv({ field: 'referral.origin', op: 'eq', value: 'plan_portal' }), note: 'Completes when the referral was entered by hand from the plan’s portal.' },
  a_altkey: { completion: fv({ field: 'referral.origin', op: 'is_not_empty' }), note: 'Completes when the referral says where it came from.' },
  a_inbox: { completion: fv({ field: 'referral.owner_id', op: 'is_not_empty' }, { field: 'referral.backup_owner_id', op: 'is_not_empty' }), note: 'Completes when the referral has an owner and a backup owner (they are set on arrival).' },
  a_import: { completion: fv({ field: 'referral.origin', op: 'eq', value: 'plan_assignment_file' }), note: 'Completes when the referral came in the plan’s member file.' },
  a_refrec: { completion: fv({ field: 'referral.id', op: 'is_not_empty' }), note: 'Completes when a referral record is on the case.' },
  b_endx: { ends: 'instance', completion: fv({ field: 'referral.status', op: 'in', value: ['declined', 'duplicate'] }), note: 'Completes when the referral is declined or marked duplicate with its reason.' },
  c_member: { completion: ev('outreach_attempt', 'created'), note: 'Completes when an outreach attempt is logged, reached or not; “Reached?” then reads its outcome.' },
  c_log: { completion: ev('outreach_attempt', 'created'), task: { create: false }, note: 'Completes when the attempt is logged, credited to the person who logged it.' },
  d_ledger: { completion: ev('consent', 'any', 'member', all({ field: 'status', op: 'in', value: ['active', 'expiring'] })), note: 'Completes when the signed ASCMI is on file as an active consent.' },
  d_nosign: { completion: ev('consent', 'any', 'member', all({ field: 'status', op: 'eq', value: 'declined' })), note: 'Completes when the member’s refusal to sign is recorded.' },
  e_den: { completion: fv({ field: 'authorization.status', op: 'eq', value: 'denied' }), note: 'Completes when the authorization is recorded as denied.' },
  j_line: { completion: ev('service_line', 'created'), note: 'Completes when the billable line exists for the service.' },
  j_hold: { completion: ev('service_line', 'any', undefined, all({ field: 'status', op: 'eq', value: 'held' })), note: 'Completes when a charge is held with its reasons.' },
  j_837: { completion: ev('claim', 'any', undefined, all({ field: 'status', op: 'in', value: ['submitted', 'accepted', 'adjudicated', 'closed'] })), note: 'Completes when the claim goes out in a claim file.' },
  j_cc: { completion: ev('claim', 'any', undefined, all({ field: 'status', op: 'in', value: ['accepted', 'rejected', 'adjudicated', 'closed'] })), note: 'Completes when the plan’s acknowledgment (277CA) or decision is recorded.' },
  j_remit: { completion: ev('claim', 'any', undefined, all({ field: 'status', op: 'in', value: ['adjudicated', 'closed'] })), note: 'Completes when the remittance for the claim is posted.' },
  j_end: { ends: 'phase', completion: ev('claim', 'any', undefined, all({ field: 'status', op: 'eq', value: 'closed' })), note: 'Completes when the claim is paid and closed.' },
  n_end: { ends: 'instance', completion: fv({ field: 'subject.stage', op: 'eq', value: 'closed' }), note: 'Completes when the episode is closed.' },
  g_summary: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'care_plan.summary_shared_at', op: 'is_not_empty' }) }, note: 'Completes when the care plan records how the plain-language summary was shared with the member.' },
  h_mem: { completion: manual, note: 'Completes when staff record the member’s part.' },
  m_start: { completion: ev('transition_event', 'created', 'member'), note: 'Completes when a transition is recorded for the member.' },
  n_mem: { completion: fv({ field: 'subject.closure_discussion', op: 'is_not_empty' }), note: 'Completes when the discussion with the member, or why there was none, is recorded on the closing page.' },
  n_rec: { completion: fv({ field: 'subject.closure_plan_response_on', op: 'is_not_empty' }), note: 'Completes when a named person records the plan’s response on the closing page.' },
};

// Where each step's work is done: the step card opens it. {member}, {episode} and {referral} are filled in by the screen.
const OPEN: Record<string, { label: string; path: string }> = {
  b_ident: { label: 'Open the referral', path: '/referrals/{referral}' }, b_dup: { label: 'Open the referral', path: '/referrals/{referral}' }, b_elem: { label: 'Open the referral', path: '/referrals/{referral}' },
  b_pof: { label: 'Open the case', path: '/o/episode/{episode}?edit=1' }, b_assign: { label: 'Assign on the case', path: '/o/episode/{episode}?edit=1' },
  b_elig: { label: 'Check eligibility', path: '/eligibility?member={member}' }, b_eligdec: { label: 'Check eligibility', path: '/eligibility?member={member}' }, b_hold: { label: 'Check eligibility', path: '/eligibility?member={member}' },
  c_plan: { label: 'Open the member', path: '/o/member/{member}' }, c_attempt: { label: 'Log an attempt', path: '/o/member/{member}' }, c_eng: { label: 'Open the case', path: '/o/episode/{episode}?edit=1' }, c_decl: { label: 'Open the case', path: '/o/episode/{episode}?edit=1' },
  d_crit: { label: 'Open consents', path: '/o/member/{member}?group=documents&tab=chart-consents' }, d_signer: { label: 'Open consents', path: '/o/member/{member}?group=documents&tab=chart-consents' }, d_choice: { label: 'Open consents', path: '/o/member/{member}?group=documents&tab=chart-consents' }, d_sign: { label: 'Open consents', path: '/o/member/{member}?group=documents&tab=chart-consents' },
  d_enroll: { label: 'Open the case', path: '/o/member/{member}' }, c_d2: { label: 'Record what the member said', path: '/o/member/{member}?contact=1' }, d_first: { label: 'Write the note', path: '/notes/new?member={member}&episode={episode}' },
  e_req: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, e_d2: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, e_rec: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, e_denrec: { label: 'Open the authorization', path: '/o/member/{member}#authorization' },
  f_assess: { label: 'Open assessments', path: '/o/member/{member}?group=care&tab=chart-assessments' }, f_tool: { label: 'Open assessments', path: '/o/member/{member}?group=care&tab=chart-assessments' }, f_rev: { label: 'Open the review queue', path: '/supervision' },
  g_draft: { label: 'Open the care plan', path: '/o/member/{member}?group=care&tab=chart-care-plan' }, g_summary: { label: 'Open the care plan', path: '/o/member/{member}?group=care&tab=chart-care-plan' }, g_rev: { label: 'Open the review queue', path: '/supervision' },
  h_contact: { label: 'Open the calendar', path: '/calendar' }, h_note: { label: 'Write the note', path: '/notes/new?member={member}&episode={episode}' }, h_sign: { label: 'Open notes', path: '/notes' }, h_co: { label: 'Open the review queue', path: '/supervision' },
  i_create: { label: 'Refer out', path: '/referrals-out?new=1&member={member}' }, i_status: { label: 'Open referrals out', path: '/referrals-out' }, i_close: { label: 'Open referrals out', path: '/referrals-out' },
  j_queue: { label: 'Open charges', path: '/billing/charges?member={member}' }, j_release: { label: 'Open claims', path: '/billing/claims' }, j_submit: { label: 'Open claims', path: '/billing/claims' }, j_fix: { label: 'My billing fixes', path: '/billing/fixes' },
  k_ready: { label: 'Open health plan files', path: '/exchange?tab=send' }, k_send: { label: 'Open health plan files', path: '/exchange?tab=send' },
  l_submit: { label: 'Open authorizations', path: '/o/member/{member}?group=coverage&tab=rel-authorization-member_id' }, m_rec: { label: 'Hospital follow-ups', path: '/clinical/hospital-follow-ups' },
  b_refform: { label: 'Open the plan’s referral form', path: '/plan-forms/for?episode={episode}&kind=referral,screening' }, b_refsend: { label: 'Open the plan’s referral form', path: '/plan-forms/for?episode={episode}&kind=referral,screening' },
  f_sign: { label: 'Open the plan’s assessment form', path: '/plan-forms/for?episode={episode}&kind=assessment' }, f_up: { label: 'Open the plan’s assessment form', path: '/plan-forms/for?episode={episode}&kind=assessment' },
  g_sign: { label: 'Open the plan’s care plan form', path: '/plan-forms/for?episode={episode}&kind=care_plan' }, g_up: { label: 'Open the plan’s care plan form', path: '/plan-forms/for?episode={episode}&kind=care_plan' },
  n_forme: { label: 'Open the plan’s discontinuation form', path: '/plan-forms/for?episode={episode}&kind=discontinuation' }, n_send: { label: 'Open the plan’s discontinuation form', path: '/plan-forms/for?episode={episode}&kind=discontinuation' },
  c_utr: { label: 'Open the contact log', path: '/o/member/{member}?contact=1' }, c_sup: { label: 'Open the review queue', path: '/supervision' },
  e_packet: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, e_d1: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, e_reply: { label: 'Open the authorization', path: '/o/member/{member}#authorization' },
  // Closing is worked on its own page, in order; renewal on the authorization card; a transition on the transitions list.
  n_rev: { label: 'Open the closing page', path: '/closing/{episode}' }, n_dec: { label: 'Open the closing page', path: '/closing/{episode}' }, n_reason: { label: 'Open the closing page', path: '/closing/{episode}' }, n_hand: { label: 'Open the closing page', path: '/closing/{episode}' },
  n_mem: { label: 'Open the closing page', path: '/closing/{episode}' }, n_sup: { label: 'Open the closing page', path: '/closing/{episode}' }, n_notice: { label: 'Open the closing page', path: '/closing/{episode}' }, n_rec: { label: 'Open the closing page', path: '/closing/{episode}' }, n_close: { label: 'Open the closing page', path: '/closing/{episode}' },
  l_check: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, l_list: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, l_grad: { label: 'Open the authorization', path: '/o/member/{member}#authorization' }, l_rec: { label: 'Open the authorization', path: '/o/member/{member}#authorization' },
  m_tasks: { label: 'Open transitions', path: '/clinical/hospital-follow-ups' }, m_dec: { label: 'Open transitions', path: '/clinical/hospital-follow-ups' }, m_esc: { label: 'Open transitions', path: '/clinical/hospital-follow-ups' }, m_care: { label: 'Open transitions', path: '/clinical/hospital-follow-ups' },
};

const overrides: Record<string, Override> = {
  ...bound,
  j_endo: { ends: 'phase' }, k_end: { ends: 'phase' },
  b_dup: { role: 'intake', branchWhen: { Yes: all({ field: 'referral.identity_confirmed_at', op: 'is_not_empty' }) }, note: 'Answered Yes when the referral’s member was confirmed: matched on the Medi-Cal ID in the plan’s file, or chosen or created by a person on the referral (Accept, or “Create or choose the member”).' },
  b_eligdec: { role: 'intake', branchWhen: { Yes: all({ field: 'subject.eligibility_verified_on', op: 'is_not_empty' }, { field: 'member.date_of_birth', op: 'is_not_empty' }) }, note: 'Answered Yes when an active eligibility answer is on the episode and the member’s date of birth is recorded; otherwise a person decides.' },
  b_excl: {
    role: 'intake',
    evidence: [
      { key: 'duplicative', label: 'Does the member already get care management from another program that duplicates ECM?', type: 'yes_no', required: true, saveTo: 'duplicative_program', help: 'Check the eligibility answer and the plan’s file, and ask the member.' },
      { key: 'program', label: 'Which program (if any)', type: 'text', required: false, saveTo: 'duplicative_program_name' },
    ],
    onComplete: [{ type: 'update_fields', values: { exclusion_screened_on: '{{today}}' }, onlyIf: all({ field: 'subject.exclusion_screened_on', op: 'is_empty' }) }],
    completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.exclusion_screened_on', op: 'is_not_empty' }) },
    note: 'A person answers the screening question; the answer is saved on the episode (Intake screening).',
  },
  d_crit: {
    role: 'intake',
    evidence: [
      { key: 'managed_care', label: 'Is the member enrolled in a Medi-Cal managed care plan?', type: 'yes_no', required: true, saveTo: 'ab133_managed_care' },
      { key: 'bh_services', label: 'Is the member receiving behavioral health services under Medi-Cal?', type: 'yes_no', required: true, saveTo: 'ab133_bh_services' },
      { key: 'ji_prerelease', label: 'Is the member involved in the criminal legal system and qualifying for pre-release Medi-Cal benefits?', type: 'yes_no', required: true, saveTo: 'ab133_ji_prerelease' },
    ],
    completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.ab133_managed_care', op: 'is_not_empty' }, { field: 'subject.ab133_bh_services', op: 'is_not_empty' }, { field: 'subject.ab133_ji_prerelease', op: 'is_not_empty' }) },
    note: 'The three answers are saved on the episode and decide the ASCMI form (any Yes: DHCS 0303; all No: DHCS 0309). The consent screen starts from them.',
  },
  c_d2: { branchWhen: { Yes: all({ field: 'subject.engagement_status', op: 'eq', value: 'accepted' }), No: all({ field: 'subject.engagement_status', op: 'in', value: ['declined', 'excluded'] }) }, note: 'Answered from the episode’s engagement status (Enrolled, Declined or Excluded).' },
  b_hold: { role: 'intake', completion: manual, exclusive: true, note: 'Made a step a person answers (resolved or unresolved). The dataset draws only the unresolved path; the "resolved" path back to the eligibility check was added by SupportSync.' },
  b_assign: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.care_manager_id', op: 'is_not_empty' }, { field: 'subject.backup_care_manager_id', op: 'is_not_empty' }) }, onComplete: [{ type: 'update_fields', values: { assigned_on: '{{today}}' }, onlyIf: all({ field: 'subject.assigned_on', op: 'is_empty' }) }], note: 'Completes when the episode has a Lead Care Manager and a backup. The assignment date is filled in if it is empty.' },
  b_src: {
    role: 'intake',
    branchWhen: { Yes: all({ field: 'referral.origin', op: 'eq', value: 'plan_assignment_file' }), No: all({ field: 'referral.origin', op: 'in', value: ['hospital', 'provider', 'community_partner', 'county', 'self_or_family', 'staff_identified'] }) },
    note: 'Answered from where the referral came from when that is clear; otherwise a person answers.',
  },
  b_refsend: { evidence: confirmation, completion: ev('plan_form', 'any', undefined, all({ field: 'form_kind', op: 'eq', value: 'referral' }, { field: 'status', op: 'in', value: ['sent', 'acknowledged'] })), note: 'Completes when the plan’s referral form for this case is recorded as sent. A person who entered it on the plan’s portal instead records the confirmation here.' },
  c_plan: { completion: manual, onEnter: [{ type: 'change_stage', stage: 'outreach', onlyIf: all({ field: 'subject.stage', op: 'eq', value: 'referral' }) }], note: 'Moves the episode to the Outreach stage (scope stage model: a case leaves Referral when eligibility is recorded and a Lead Care Manager is assigned).' },
  c_attempt: { deadline: { clock: 'outreach_period' }, completion: { mode: 'record_event', allowManual: false, event: { object: 'outreach_attempt', on: 'created' } }, note: 'Completes when an outreach attempt is logged for the episode.' },
  c_clock: { clock: 'outreach_period' },
  c_d1: { branchWhen: { Yes: { match: 'any', conditions: [{ field: 'last_outreach.outcome', op: 'in', value: ['reached', 'reached_helper', 'booked'] }, { field: 'subject.engagement_status', op: 'in', value: ['accepted', 'declined', 'excluded'] }] }, No: all({ field: 'last_outreach.outcome', op: 'not_in', value: ['reached', 'reached_helper', 'booked'] }, { field: 'last_outreach.outcome', op: 'is_not_empty' }) }, note: 'Answered from the outcome of the latest outreach attempt.' },
  c_decl: { role: 'lead_care_manager', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.engagement_status', op: 'in', value: ['declined', 'excluded'] }) }, note: 'Completes when the episode’s engagement is Declined, which a "Declined services" outreach outcome sets.' },
  // The consent can be recorded three ways (the consent screen, the state's PDF form, an electronic signature). Each makes the
  // same consent record, and the case carries its result, so these steps read the case and accept any of the three.
  d_signer: { role: 'intake', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.consent_status', op: 'is_not_empty' }) }, note: 'Completes when the consent or the refusal is recorded (the record names who signed), or when a person answers.' },
  d_choice: { role: 'intake', branchWhen: { Yes: all({ field: 'subject.consent_status', op: 'eq', value: 'signed' }), No: all({ field: 'subject.consent_status', op: 'eq', value: 'declined' }) }, note: 'Answered from the member’s consent record: signed, or recorded as not signed.' },
  d_sign: { role: 'intake', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.consent_status', op: 'eq', value: 'signed' }) }, evidence: signedCopy, note: 'Completes when the signed ASCMI is on the member’s consents, whichever way it was recorded. The member signs; the software never signs.' },
  d_timer: { clock: 'consent_expiry' },
  d_first: { completion: { mode: 'record_event', allowManual: true, event: { object: 'note', on: 'any', conditions: all({ field: 'status', op: 'in', value: ['signed', 'amended'] }, { field: 'billable', op: 'eq', value: true }) } }, note: 'Completes when a signed, billable note is on the episode.' },
  d_enroll: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.stage', op: 'eq', value: 'enrolled' }) }, onComplete: [{ type: 'change_stage', stage: 'enrolled', onlyIf: all({ field: 'subject.stage', op: 'in', value: ['referral', 'outreach'] }) }] },
  e_req: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'authorization.status', op: 'in', value: ['submitted', 'pended', 'approved', 'partial', 'denied'] }) }, evidence: confirmation, note: 'Completes when an authorization for the episode is recorded as sent, or when checked off with the confirmation.' },
  e_timer: { clock: 'authorization_decision_due' },
  e_d1: { role: 'named_user' },
  e_d2: {
    role: 'named_user', deadline: { clock: 'authorization_decision_due', variants: [{ when: all({ field: 'referral.urgency', op: 'eq', value: 'expedited' }), clock: 'authorization_decision_due_expedited' }] },
    branchWhen: { Yes: all({ field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }), No: all({ field: 'authorization.status', op: 'eq', value: 'denied' }) },
    note: 'Answered from the status of the authorization record (entered by a named person from the plan’s record). The date shown is the plan’s own deadline to decide.',
  },
  e_denrec: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'authorization.status', op: 'eq', value: 'denied' }) } },
  e_rec: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }, { field: 'authorization.decision_on', op: 'is_not_empty' }) }, note: 'Completes when the authorization record shows the approval and its decision date.' },
  e_clocks: { onEnter: [{ type: 'update_fields', values: { assessment_due: '{{vars.clock.assessment_due}}', care_plan_due: '{{vars.clock.care_plan_due}}' } }], note: 'Writes the assessment and care plan due dates onto the episode when their clocks give a date.' },
  e_period: { clock: 'authorization_period_initial' },
  f_task: { clock: 'assessment_due' },
  f_form: { role: 'lead_care_manager', branchWhen: { Yes: all({ field: 'member.date_of_birth', op: 'is_not_empty' }) }, defaultBranch: 'No', note: 'Treated as verified when a date of birth is on the member record. Change this if the agency verifies age another way.' },
  f_hold: { role: 'lead_care_manager', completion: manual },
  f_sign: { evidence: signedCopy, completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.assessment_done', op: 'is_not_empty' }) }, onComplete: [{ type: 'update_fields', values: { assessment_done: '{{today}}' }, onlyIf: all({ field: 'subject.assessment_done', op: 'is_empty' }) }] },
  f_up: { evidence: confirmation, deadline: { clock: 'assessment_due' }, completion: ev('plan_form', 'any', undefined, all({ field: 'form_kind', op: 'eq', value: 'assessment' }, { field: 'status', op: 'in', value: ['sent', 'acknowledged'] })), note: 'Completes when the plan’s assessment form (Form C or H) for this case is recorded as sent.' },
  g_timer: { clock: 'care_plan_due' },
  g_sign: { evidence: signedCopy, completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.care_plan_done', op: 'is_not_empty' }) }, onComplete: [{ type: 'update_fields', values: { care_plan_done: '{{today}}' }, onlyIf: all({ field: 'subject.care_plan_done', op: 'is_empty' }) }] },
  g_up: { evidence: confirmation, deadline: { clock: 'care_plan_due' }, completion: ev('plan_form', 'any', undefined, all({ field: 'form_kind', op: 'eq', value: 'care_plan' }, { field: 'status', op: 'in', value: ['sent', 'acknowledged'] })), note: 'Completes when the plan’s care plan form (Form D) for this case is recorded as sent.' },
  i_timer: { clock: 'referral_loop_stale' },
  i_end: { ends: 'phase' },
  j_over: { deadline: { clock: 'overpayment_return' } },
  l_start: { clock: 'reauthorization_alert' },
  l_lapse: { completion: { mode: 'timer' }, deadline: { amount: 1, unit: 'calendar_days', direction: 'after', anchor: { type: 'date_field', path: 'authorization.end_date' }, label: 'SS', text: 'The day after the authorization’s end date.', confirmed: true }, note: 'Waits until the day after the authorization ends. It is dropped if the renewal is recorded first.' },
  m_dec: { role: 'lead_care_manager', note: 'The Lead Care Manager answers “Yes” to acknowledge the alert. An unanswered alert is escalated like any overdue step.' },
  n_sup: { completion: { mode: 'manual', allowManual: true, approval: 'episode_closure' }, branchWhen: { Yes: all({ field: 'closure_review.status', op: 'eq', value: 'approved' }), No: all({ field: 'closure_review.status', op: 'eq', value: 'returned' }) }, note: 'Answered when the supervisor decides the closure in the review queue or on the closing page, or when a “Closing an episode” approval request for the episode is decided.' },
  n_notice: { clock: 'closure_notice' },
  n_send: { evidence: confirmation, deadline: { clock: 'closure_notice' }, completion: ev('plan_form', 'any', undefined, all({ field: 'form_kind', op: 'eq', value: 'discontinuation' }, { field: 'status', op: 'in', value: ['sent', 'acknowledged'] })), note: 'Completes when the plan’s discontinuation request (Form E) for this case is recorded as sent.' },
  n_close: { role: 'lead_care_manager', completion: { mode: 'field_value', allowManual: false, field: all({ field: 'subject.stage', op: 'eq', value: 'closed' }) }, task: { create: true, subject: 'Close the episode: choose the reason services ended' }, note: 'Completes when a person closes the episode (the episode needs its reason services ended).' },
  // Wired to the records they describe (the case engine keeps the episode fields current, see modules/casework/engine.ts).
  b_ident: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.member_id', op: 'is_not_empty' }) }, note: 'Completes when the episode is linked to a member record; matching happens when the referral is converted.' },
  b_elig: { completion: { mode: 'field_value', allowManual: false, field: all({ field: 'subject.eligibility_verified_on', op: 'is_not_empty' }) }, note: 'Completes only when an eligibility check comes back active for the member; the check is the dated evidence. It cannot be ticked off by hand (a supervisor can override with a reason).' },
  c_eng: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.engagement_status', op: 'eq', value: 'accepted' }) }, note: 'Completes when the episode’s engagement is Enrolled.' },
  g_draft: { completion: { mode: 'record_event', allowManual: true, event: { object: 'care_plan', on: 'created' } }, note: 'Completes when a care plan is started for the member.' },
  h_contact: { completion: { mode: 'record_event', allowManual: true, event: { object: 'calendar_event', on: 'any', conditions: all({ field: 'status', op: 'eq', value: 'completed' }) } }, note: 'Completes when a visit with the member is marked completed.' },
  h_note: { completion: { mode: 'record_event', allowManual: true, event: { object: 'note', on: 'created' } }, note: 'Completes when a note is started for the contact.' },
  h_sign: { completion: { mode: 'record_event', allowManual: true, event: { object: 'note', on: 'any', conditions: all({ field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }) } }, note: 'Completes when the author signs the note.' },
  h_co: { completion: { mode: 'record_event', allowManual: true, event: { object: 'note', on: 'any', conditions: all({ field: 'cosigned_at', op: 'is_not_empty' }) } }, note: 'Completes when a supervisor co-signs the note.' },
  i_create: { completion: { mode: 'record_event', allowManual: true, event: { object: 'referral_out', on: 'created' } }, note: 'Completes when an outgoing referral is created for the member.' },
  i_close: { completion: { mode: 'record_event', allowManual: true, event: { object: 'referral_out', on: 'any', conditions: all({ field: 'closed_on', op: 'is_not_empty' }) } }, note: 'Completes when the outgoing referral is closed.' },
  m_rec: { completion: { mode: 'record_event', allowManual: true, event: { object: 'transition_event', on: 'created' } }, note: 'Completes when a hospital stay or other transition is recorded for the member.' },
  b_elem: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'referral.person_first_name', op: 'is_not_empty' }, { field: 'referral.person_last_name', op: 'is_not_empty' }, { field: 'referral.person_dob', op: 'is_not_empty' }, { field: 'referral.program_id', op: 'is_not_empty' }, { field: 'referral.received_at', op: 'is_not_empty' }) }, note: 'Completes when the referral has the person’s name and date of birth, the program and the date received.' },
  // The plan's file and the referral only suggest populations. A qualified reviewer ticks what they have ascertained; software never does (CM-R05).
  b_pof: {
    completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.populations_confirmed', op: 'is_not_empty' }) },
    evidence: [
      { key: 'populations', label: 'Populations of focus you have ascertained', type: 'choices', picklist: 'ecm_population', required: true, saveTo: 'populations_confirmed', help: 'Leave out any you have not ascertained.' },
      { key: 'basis', label: 'Evidence', type: 'text', required: true, saveTo: 'populations_evidence' },
    ],
    note: 'Completes when a qualified reviewer records the populations of focus they have ascertained.',
  },
  c_d3: { branchWhen: { Yes: all({ field: 'subject.outreach_minimum_met', op: 'eq', value: true }), 'No: try again': all({ field: 'subject.outreach_minimum_met', op: 'ne', value: true }) }, note: 'Answered from the episode: CenCal asks for at least three attempts with one in person, and at least four for homeless or other hard-to-reach members (CenCal Health ECM FAQ, page 7).' },
  c_utr: { completion: ev('review_item', 'any', undefined, all({ field: 'type', op: 'eq', value: 'unable_to_reach' }, { field: 'status', op: 'in', value: ['pending', 'approved'] })), note: 'Completes when “unable to reach” is proposed to the supervisor from the member’s contact log, with the attempts as evidence.' },
  c_sup: { branchWhen: { Yes: all({ field: 'utr_review.status', op: 'eq', value: 'approved' }), No: all({ field: 'utr_review.status', op: 'in', value: ['returned', 'cancelled'] }) }, note: 'Answered when the supervisor decides the unable-to-reach proposal in the review queue.' },
  f_assess: { completion: ev('review_item', 'any', undefined, all({ field: 'type', op: 'eq', value: 'assessment' }, { field: 'status', op: 'in', value: ['pending', 'approved'] })), note: 'Completes when the assessment is sent to its reviewer. Where the plan has its own assessment form, that form is the assessment; otherwise it is the agency’s own form.' },
  f_tool: { completion: { mode: 'record_event', allowManual: true, event: { object: 'form_response', on: 'any', conditions: all({ field: 'category', op: 'eq', value: 'instrument' }, { field: 'status', op: 'in', value: ['completed', 'signed', 'amended'] }) } }, note: 'Completes when a screening tool is completed for the member.' },
  f_rev: { branchWhen: { Yes: all({ field: 'assessment_review.status', op: 'eq', value: 'approved' }), No: all({ field: 'assessment_review.status', op: 'eq', value: 'returned' }) }, note: 'Answered when the reviewer approves or returns the assessment in the review queue.' },
  g_rev: { branchWhen: { Yes: all({ field: 'care_plan_review.status', op: 'eq', value: 'approved' }), No: all({ field: 'care_plan_review.status', op: 'eq', value: 'returned' }) }, note: 'Answered when clinical oversight approves or returns the care plan in the review queue.' },
  i_ask: { role: 'lead_care_manager', completion: { mode: 'record_event', allowManual: true, event: { object: 'consent', on: 'created' } }, note: 'Completes when the member’s permission is recorded as a consent.' },
  i_status: { completion: { mode: 'record_event', allowManual: true, event: { object: 'referral_out', on: 'updated' } }, note: 'Completes when the outgoing referral’s status is updated.' },
  m_care: { completion: { mode: 'record_event', allowManual: true, event: { object: 'care_plan', on: 'updated' } }, note: 'Completes when the care plan is updated after the transition.' },
  l_rev: { branchWhen: { Yes: all({ field: 'reauth_review.status', op: 'eq', value: 'approved' }), No: all({ field: 'reauth_review.status', op: 'eq', value: 'returned' }) }, note: 'Answered when the supervisor decides the reauthorization packet in the review queue.' },
  l_submit: { evidence: confirmation, deadline: { clock: 'reauthorization_lead' }, completion: { mode: 'field_value', allowManual: true, field: all({ field: 'renewal.status', op: 'in', value: ['submitted', 'pended', 'approved', 'partial', 'denied'] }) }, note: 'Completes when the renewal authorization is recorded as sent, or when checked off with the confirmation.' },
  l_dec: { role: 'named_user', branchWhen: { Yes: all({ field: 'renewal.status', op: 'in', value: ['approved', 'partial'] }), No: all({ field: 'renewal.status', op: 'eq', value: 'denied' }) }, note: 'Answered from the renewal authorization’s status.' },
  l_rec: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'renewal.status', op: 'in', value: ['approved', 'partial'] }, { field: 'renewal.decision_on', op: 'is_not_empty' }) }, note: 'Completes when the renewal authorization shows the approval and its decision date.' },
  n_reason: { completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.closure_reason', op: 'is_not_empty' }) }, onEnter: [{ type: 'change_stage', stage: 'closing', onlyIf: all({ field: 'subject.stage', op: 'not_in', value: ['closing', 'closed'] }) }, { type: 'update_fields', values: { closing_started_on: '{{today}}' }, onlyIf: all({ field: 'subject.closing_started_on', op: 'is_empty' }) }], note: 'Completes when the episode has the reason services ended.' },
  // Billing (see docs/api/billing.md, "Events other modules can listen for").
  j_check: { branchWhen: { Yes: all({ field: 'latest_charge.status', op: 'in', value: ['ready', 'encounter_only', 'on_claim', 'paid', 'denied', 'written_off'] }), No: all({ field: 'latest_charge.status', op: 'eq', value: 'held' }) }, note: 'Answered from the latest charge: ready to bill means the pre-release checks passed; on hold means a check failed.' },
  j_queue: { completion: { mode: 'record_event', allowManual: true, event: { object: 'claim', on: 'created' } }, note: 'Completes when a claim is built for the member.' },
  j_release: { completion: { mode: 'record_event', allowManual: true, event: { object: 'claim', on: 'any', conditions: all({ field: 'status', op: 'in', value: ['approved', 'submitted', 'accepted'] }) } }, note: 'Completes when a claim is approved for release.' },
  j_submit: { completion: { mode: 'record_event', allowManual: true, event: { object: 'claim', on: 'any', conditions: all({ field: 'status', op: 'in', value: ['submitted', 'accepted'] }) } }, note: 'Completes when the claim is submitted (batch sent, or a portal, paper or invoice submission recorded).' },
  j_post: { completion: { mode: 'record_event', allowManual: true, event: { object: 'service_line', on: 'any', conditions: all({ field: 'status', op: 'in', value: ['paid', 'denied', 'written_off'] }) } }, note: 'Completes when a payment posting sets the charge’s result.' },
  j_res: { branchWhen: { Yes: all({ field: 'latest_charge.result', op: 'in', value: ['paid', 'patient_responsibility', 'zero_pay_encounter'] }), No: all({ field: 'latest_charge.result', op: 'in', value: ['denied', 'underpaid', 'overpaid'] }) }, note: 'Answered from the charge’s payer result after posting.' },
  j_res2: { branchWhen: { 'Denied or underpaid': all({ field: 'latest_charge.result', op: 'in', value: ['denied', 'underpaid'] }), Overpaid: all({ field: 'latest_charge.result', op: 'eq', value: 'overpaid' }) }, note: 'Answered from the charge’s payer result.' },
};

const kindOfShape: Record<string, StepDef['kind']> = { action: 'action', decision: 'decision', doc: 'document', timer: 'timer', start: 'milestone', end: 'milestone' };

function defaultCompletion(step: RawStep): Completion {
  if (step.shape === 'decision') return manual;
  if (step.lane === AGENCY_LANE) return step.shape === 'end' ? auto : manual;
  // Plan, state, member and software steps pass straight through unless a person has to record something (set in the overrides).
  return auto;
}

/** Decisions that no agency lane owns still need someone to answer them. */
const decisionOwnerByPhase: Record<string, string> = { p1: 'intake', p2: 'intake', p3: 'lead_care_manager', p4: 'intake', p5: 'named_user', p6: 'lead_care_manager', p7: 'lead_care_manager', p8: 'lead_care_manager', p9: 'lead_care_manager', p10: 'biller', p11: 'supervisor', p12: 'named_user', p13: 'lead_care_manager', p14: 'lead_care_manager' };

const steps: StepDef[] = [];
for (const step of raw.steps) {
  if (step.shape === 'connector') continue;
  const phase = phaseSetup[step.phase]!;
  const override = overrides[step.id] ?? {};
  const mapped = step.role ? roleMap[step.role] : undefined;
  if (step.role && !mapped) throw new Error(`No responsibility for role "${step.role}"`);
  const isInfo = informational.has(step.id);
  const role = override.role ?? mapped?.role ?? (step.shape === 'decision' && !isInfo ? decisionOwnerByPhase[step.phase] : undefined);
  const next: Branch[] = edges.filter((e) => e.from === step.id).map((e) => ({
    to: e.to, ...(e.label ? { label: e.label } : {}), kind: e.kind,
    ...(e.label && override.branchWhen?.[e.label] ? { when: override.branchWhen[e.label] } : {}), ...(e.label && override.defaultBranch === e.label ? { default: true } : {}),
  }));
  const labels = (step.labels ?? []) as SourceLabel[];
  const routine = phase.mode === 'ongoing' && !isInfo;
  const conversionNotes = [override.note, edges.some((e) => e.from === step.id && e.added) ? 'One outcome on this step was added by SupportSync and is not in the research dataset.' : undefined].filter(Boolean);
  const def: StepDef = {
    key: step.id, phase: step.phase, title: agencyWords(step.title), description: agencyWords(step.what ?? ''), kind: kindOfShape[step.shape]!, lane: laneKey[step.lane]!,
    ...(role ? { role } : {}), ...(mapped?.also ? { alsoInvolves: mapped.also } : {}), ...(step.role ? { roleLabel: step.role } : {}),
    ...(isInfo ? { informational: true } : {}), ...(routine ? { routine: true } : {}),
    completion: isInfo ? auto : { ...(override.completion ?? defaultCompletion(step)), ...(override.note && !/^(Made|Moves) /.test(override.note) && (override.completion || /^(Completes|Answered|Decided)/.test(override.note)) ? { note: override.note.split(/(?<=\.)\s/)[0] } : {}) },
    ...(override.evidence ? { evidence: override.evidence } : {}), ...(override.deadline ? { deadline: override.deadline } : {}),
    source: {
      labels, confirmed: !step.to_verify, citations: (step.required ?? []).map((r) => ({ label: r.label as SourceLabel, by: r.by, text: r.text })), sources: step.links ?? [],
      ...(step.best_practice ? { bestPractice: step.best_practice } : {}), ...(step.human_signature ? { humanSignature: true } : {}), ...(step.to_verify_items?.length ? { openItems: step.to_verify_items } : {}),
    },
    next,
    ...(override.onEnter ? { onEnter: override.onEnter } : {}), ...(override.onComplete ? { onComplete: override.onComplete } : {}), ...(override.task ? { task: override.task } : {}),
    ...(override.exclusive ? { exclusive: true } : {}), ...(override.ends ? { ends: override.ends } : step.shape === 'end' ? { ends: 'phase' as const } : {}), ...(override.clock ? { clock: override.clock } : {}),
    guidance: {
      datasetId: step.id, shape: step.shape, datasetLane: step.lane, who: step.who ?? '', originalTitle: step.title, platformDoes: step.platform ?? [], personDoes: step.human ?? [], inputs: step.inputs ?? [], outputs: step.outputs ?? [],
      timing: step.timing ?? [], electronicOptions: step.electronic ?? [], ...(conversionNotes.length ? { conversionNote: conversionNotes.join(' ') } : {}), ...(OPEN[step.id] ? { open: OPEN[step.id] } : {}),
    },
    layout: { col: step.col, row: step.sub },
  };
  steps.push(def);
}

// Moot once later work is on record. Everything else stays open until its own record exists or a person answers it.
for (const def of steps) if (PASSABLE.has(def.key)) def.passable = true;

// What a person's task is called, which records answer a question, and what counts as news for it: decided step by step in ecm-template-decisions.json (since revision 24), which has the last word. `ownArrows`: the answers of this step are ours, because the chart goes from a denial straight to the end.
const decided = JSON.parse(readFileSync(path.resolve(here, 'ecm-template-decisions.json'), 'utf8')) as { context: WorkflowBody['context']; steps: Record<string, Partial<StepDef> & { conversionNote?: string; ownArrows?: boolean; open?: { label: string; path: string } }> };
for (const [key, { conversionNote, ownArrows, open, ...own }] of Object.entries(decided.steps)) {
  const def = steps.find((s) => s.key === key); if (!def) throw new Error(`ecm-template-decisions.json names a step that is gone: ${key}`);
  const arrows = (list: Branch[]) => list.map((b) => `${b.to}:${b.label ?? ''}`).sort().join('|'); if (own.next && !ownArrows && arrows(own.next) !== arrows(def.next)) throw new Error(`The arrows of ${key} changed in the dataset: decide its answers again in ecm-template-decisions.json`);
  Object.assign(def, own); if (conversionNote || open || ownArrows) def.guidance = { ...def.guidance!, ...(conversionNote ? { conversionNote } : {}), ...(open ? { open } : {}), ...(ownArrows ? { shape: 'decision' } : {}) };
}
// An answer written for an arrow that does not exist would never be given, and nobody would notice.
for (const [key, o] of Object.entries(overrides)) for (const label of Object.keys(o.branchWhen ?? {})) if (!decided.steps[key]?.next && !edges.some((e) => e.from === key && e.label === label)) throw new Error(`${key} has no answer called “${label}”`);

const phases: PhaseDef[] = raw.phases.map((p) => ({
  key: p.id, n: p.n, title: agencyWords(p.title), summary: agencyWords(p.summary), mode: phaseSetup[p.id]!.mode, entry: phaseSetup[p.id]!.entry,
  ...(phaseSetup[p.id]!.startsWith ? { startsWith: phaseSetup[p.id]!.startsWith } : {}), ...(phaseSetup[p.id]!.startTriggers ? { startTriggers: phaseSetup[p.id]!.startTriggers } : {}),
  lifecycleItems: p.lifecycle_items, leadsTo: raw.phase_links.filter(([from]) => from === p.id).map(([, to]) => to),
}));

const CONVERSION_NOTES = [
  raw.meta.note ?? '',
  'The workflow is illustrative. It is not confirmed by CenCal Health. Nothing here implies a contract, acceptance, endorsement, connection, enrollment or approval.',
  'Steps and deadlines marked “to verify” are not confirmed. The software shows them as guidance and never presents them as rules.',
  'SupportSync choices made when turning the chart into a running workflow: which steps a person ticks off and which complete from a record; who answers a decision that the chart gives to the plan, the member or the software; phases 8, 10 and 11 run as standing routines; phases 9, 12, 13 and 14 can be started more than once. Each such choice is noted on the step.',
  'People are named for “Named portal user”, “Named user”, “Qualified reviewer” and “Signer” by the agency. Until then that work goes to the supervisor and says so.',
];

const body: WorkflowBody = {
  lanes: [
    { key: 'dhcs', name: 'DHCS', description: raw.lanes.find((l) => l.id === 'dhcs')?.sub, type: 'regulator' },
    { key: 'plan', name: 'CenCal Health', description: raw.lanes.find((l) => l.id === 'cencal')?.sub, type: 'payer' },
    { key: 'agency', name: 'Agency staff', description: agencyWords(raw.lanes.find((l) => l.id === AGENCY_LANE)?.sub ?? ''), type: 'agency' },
    { key: 'member', name: 'Member', description: raw.lanes.find((l) => l.id === 'member')?.sub, type: 'member' },
    { key: 'system', name: 'SupportSync', description: agencyWords(raw.lanes.find((l) => l.id === 'platform')?.sub ?? ''), type: 'system' },
  ],
  responsibilities, phases, steps, clocks,
  anchors: { referral_received: 'referral.received_at', assignment: 'subject.assigned_on', enrollment: 'subject.enrolled_on', authorization_decision: 'authorization.decision_on' },
  context: [
    // The services authorization: a plan's outreach authorization (CenCal's "A" number) is not it.
    { alias: 'authorization', object: 'authorization', linkField: 'episode_id', filters: [{ field: 'type', op: 'ne', value: 'outreach' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'last_outreach', object: 'outreach_attempt', linkField: 'episode_id', sort: { field: 'attempted_at', dir: 'desc' } },
    { alias: 'assessment_review', object: 'review_item', linkField: 'episode_id', filters: [{ field: 'type', op: 'eq', value: 'assessment' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'care_plan', object: 'care_plan', linkField: 'episode_id', sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'care_plan_review', object: 'review_item', linkField: 'episode_id', filters: [{ field: 'type', op: 'eq', value: 'care_plan' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'utr_review', object: 'review_item', linkField: 'episode_id', filters: [{ field: 'type', op: 'eq', value: 'unable_to_reach' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'reauth_review', object: 'review_item', linkField: 'episode_id', filters: [{ field: 'type', op: 'eq', value: 'reauthorization' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'closure_review', object: 'review_item', linkField: 'episode_id', filters: [{ field: 'type', op: 'eq', value: 'closure_request' }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'renewal', object: 'authorization', linkField: 'episode_id', filters: [{ field: 'type', op: 'in', value: ['reauthorization', 'extension'] }], sort: { field: 'created_at', dir: 'desc' } },
    { alias: 'latest_charge', object: 'service_line', linkField: 'episode_id', filters: [{ field: 'status', op: 'ne', value: 'non_billable' }], sort: { field: 'created_at', dir: 'desc' } },
    ...decided.context,
  ],
  start: [
    { when: all({ field: 'subject.stage', op: 'eq', value: 'closed' }), skip: true, note: 'The episode is already closed.' },
    { when: all({ field: 'subject.stage', op: 'eq', value: 'closing' }), step: 'n_reason' },
    { when: all({ field: 'subject.stage', op: 'eq', value: 'enrolled' }, { field: 'subject.care_plan_done', op: 'is_not_empty' }), step: 'h_work' },
    { when: all({ field: 'subject.stage', op: 'eq', value: 'enrolled' }, { field: 'subject.assessment_done', op: 'is_not_empty' }), step: 'g_timer' },
    { when: all({ field: 'subject.stage', op: 'eq', value: 'enrolled' }, { field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }), step: 'f_task' },
    { when: all({ field: 'subject.stage', op: 'eq', value: 'enrolled' }), step: 'e_packet' },
    // Intake review comes first unless it is already on record (screening done and a care manager assigned): a new
    // episode starts at the referral and runs through intake review, where steps the data already satisfies (member
    // linked, eligibility verified, care manager assigned) complete themselves at once.
    { when: all({ field: 'subject.stage', op: 'eq', value: 'outreach' }, { field: 'subject.exclusion_screened_on', op: 'is_not_empty' }, { field: 'subject.care_manager_id', op: 'is_not_empty' }), step: 'c_plan' },
    // The way in follows where the referral came from. Its steps lie before the case, so the referral completes them at once.
    { when: all({ field: 'referral.origin', op: 'in', value: FROM_PLAN }), step: 'a_start' },
    { when: all({ field: 'referral.origin', op: 'is_not_empty' }), step: 'a_alt' },
    { step: 'a_inbox' },
  ],
  sources: raw.sources,
  labelDefinitions: { ...raw.label_definitions, AGENCY: 'Set by the agency.' },
  notes: CONVERSION_NOTES.filter(Boolean),
  meta: { dataset: raw.meta, electronicStatus: raw.electronic_status, counts: { phases: phases.length, steps: steps.length, arrows: edges.length, clocks: clocks.length, informationalSteps: informational.size } },
};

workflowBodySchema.parse(body);
const problems = validateBody(body);
if (new Set(clocks.map((c) => c.name)).size !== clocks.length) problems.push('Two deadlines have the same name.');
if (problems.length) throw new Error(`The converted workflow has problems:\n${problems.join('\n')}`);
if (steps.length !== 186 || phases.length !== 14) throw new Error(`Expected 14 phases and 186 steps, got ${phases.length} and ${steps.length}`);

const template: WorkflowTemplate = {
  key: 'cencal_ecm', name: 'CenCal Health ECM', subject: 'episode', programType: 'ecm', payerName: 'CenCal Health', version: `${raw.meta.dataset_version ?? '1.0'} (${raw.meta.date ?? ''}), revision ${TEMPLATE_REVISION}`, status: 'full',
  description: 'The full Enhanced Care Management lifecycle for CenCal Health, from entry to closure: 14 phases and 186 steps with who does each one, deadlines and their sources. Illustrative, not confirmed by CenCal Health; unconfirmed items are marked.',
  body,
};
writeFileSync(output, `${JSON.stringify(scrubAll(template), null, 1)}\n`);
const count = (predicate: (s: StepDef) => boolean) => steps.filter(predicate).length;
console.log(`Wrote ${path.relative(process.cwd(), output)}: ${phases.length} phases, ${steps.length} steps, ${edges.length} arrows (${edges.filter((e) => e.kind === 'loop_back').length} loop-backs, ${edges.filter((e) => e.kind === 'reference').length} reference), ${clocks.length} clocks (${clocks.filter((c) => !c.confirmed).length} not confirmed), ${count((s) => Boolean(s.informational))} informational, ${count((s) => Boolean(s.routine))} routine, ${count((s) => s.completion.mode === 'manual')} ticked off by a person.`);
