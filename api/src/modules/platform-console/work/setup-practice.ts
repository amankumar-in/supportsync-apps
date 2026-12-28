// A practice run before go-live: walks the way of a case from the referral to the claim through the settings of one agency and says for each step whether it is ready, and who settles what is missing.
// It reads settings and counts only, makes no record and sends nothing. Precedents: Epic's build validation before go-live and Stripe's account readiness checklist.
import { query } from '../../../db/client.js';
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { agencyClearance } from '../../workforce/clearance.js';
import { AGENCY_COUNTS } from '../../setup/agency-facts.js';
import { projectView } from '../onboarding/projects.js';
import { isOpen } from '../onboarding/template.js';
import { setupCells } from '../readiness/plan-terms.js';
import { loadQuestionnaire } from '../readiness/questionnaire.js';
import { loadAgency, platformInfo } from '../tenant-info.js';
import { draftOf } from './setup-run.js';
import { OTHER_STEPS, ROLE_NAMES, rolesFor } from './setup-plan.js';

export interface Check { key: string; group: string; label: string; ready: boolean; text: string; who: 'agency' | 'supportsync'; /** Where SupportSync settles it, in the console. */ to: string | null; /** Where the agency settles it, in its own app. */ path: string | null }
export interface PracticeRun { ran: string; live: boolean; /** Where the pages of the agency's own app begin. */ app: string; checks: Check[]; ready: number; missing: number }

export async function practiceRun(agencyId: string): Promise<PracticeRun> {
  const agency = await loadAgency(agencyId); const info = platformInfo(agency); if (info.company) throw badRequest('This is SupportSync’s own workspace.');
  const ran = dayIn(agency.timezone || DEFAULT_ZONE, now()); const [on] = await query(`select 1 from pc_cell where agency_id = $1 and production = 'on' limit 1`, [agencyId]);
  if (on) return { ran, live: true, app: publicBaseUrl(), checks: [], ready: 0, missing: 0 };
  const programs = await query<{ id: string; name: string; type: string | null; workflows: number; forms: number; templates: number; note_rules: number; codes: number; contracts: number; confirmed: number }>(
    `select p.id, p.name, p.type,
       (select count(*)::int from wf_definition w where w.agency_id = p.agency_id and w.status = 'active' and w.published_version is not null and w.subject_object = 'episode' and w.program_id = p.id) as workflows,
       (select count(*)::int from o_form_definition f where f.agency_id = p.agency_id and f.deleted_at is null and f.status = 'published' and (f.program_id is null or f.program_id = p.id)) as forms,
       (select count(*)::int from o_care_plan_set s where s.agency_id = p.agency_id and s.deleted_at is null and s.status = 'active' and (s.program_type is null or s.program_type = p.type)) as templates,
       (select count(*)::int from o_note_type_rule n where n.agency_id = p.agency_id and n.deleted_at is null and n.active is not false and (n.program_id is null or n.program_id = p.id)) as note_rules,
       (select count(*)::int from o_service_code c where c.agency_id = p.agency_id and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.program_type is null or c.program_type = p.type)) as codes,
       (select count(*)::int from o_payer_contract c where c.agency_id = p.agency_id and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.program_id is null or c.program_id = p.id)) as contracts,
       (select count(*)::int from o_payer_contract c where c.agency_id = p.agency_id and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.program_id is null or c.program_id = p.id) and c.terms_confirmed) as confirmed
     from o_program p where p.agency_id = $1 and p.deleted_at is null and coalesce(p.status, 'active') = 'active' order by p.name`, [agencyId]);
  const [n] = await query<{ sites: number; providers: number; letters: number; consents: number; approved: number }>(
    `select ${AGENCY_COUNTS.sites('a.id')} as sites, (select count(*)::int from o_billing_provider b where b.agency_id = a.id and b.deleted_at is null) as providers,
       (select count(*)::int from o_document_template t where t.agency_id = a.id and t.deleted_at is null and t.kind = 'letter' and t.status = 'active') as letters,
       (select count(*)::int from o_document_template t where t.agency_id = a.id and t.deleted_at is null and t.consent_type is not null) as consents,
       (select count(distinct x.form_key)::int from consent_text x where x.agency_id = a.id and x.approved_at is not null) as approved from agency a where a.id = $1`, [agencyId]);
  const checks: Check[] = []; const say = (c: Omit<Check, 'to' | 'path'> & { to?: string | null; path?: string | null }) => checks.push({ ...c, to: c.to ?? null, path: c.path ?? null }); const tab = (t: string) => `/console/agencies/${agencyId}?tab=${t}`;
  if (!programs.length) say({ key: 'program', group: 'Agency', label: 'Programs', ready: false, text: 'No program', who: 'supportsync', to: tab('setup'), path: '/o/program' });

  // The agency as a whole.
  const setup = await draftOf(agencyId); const paying = await query(`select 1 from o_payer_contract where agency_id = $1 and deleted_at is null limit 1`, [agencyId]); const bills = setup?.answers.billing ? setup.answers.billing === 'agency' : paying.length > 0; const noBilling = setup?.answers.billing === 'nobody';
  const held = await query<{ role: string; n: number }>(`select k as role, count(*)::int as n from membership m join "user" u on u.id = m.user_id cross join lateral unnest(held_role_keys(m.agency_id, m.user_id)) k where m.agency_id = $1 and m.status = 'active' and u.email not like '%@system.supportsync.invalid' group by k`, [agencyId]);
  for (const r of rolesFor(programs.flatMap((p) => (p.type ? [p.type] : [])), bills)) { const has = held.find((h) => h.role === r.role)?.n ?? 0; say({ key: `role:${r.role}`, group: 'People', label: ROLE_NAMES[r.role]!, ready: has > 0, text: has ? count(has, 'person', 'people') : 'Nobody has this role', who: 'agency', path: '/workforce/staff' }); }
  const c = await agencyClearance(agencyId); say({ key: 'clearance', group: 'People', label: 'Staff clearance', ready: c.enforced && !c.blocked.length, text: !c.enforced ? 'Turned off' : c.blocked.length ? `${count(c.blocked.length, 'person', 'people')} not cleared` : `On, ${count(c.cleared, 'person', 'people')} cleared`, who: 'agency', path: '/workforce/settings' });
  say({ key: 'site', group: 'Agency', label: 'Site', ready: n!.sites > 0, text: n!.sites ? count(n!.sites, 'site') : 'No site', who: 'agency', path: '/o/site' });
  say({ key: 'letters', group: 'Agency', label: 'Letters', ready: n!.letters > 0, text: n!.letters ? count(n!.letters, 'letter') : 'No letter in use', who: 'agency', path: '/documents/templates' });
  // The drafts are there from the first day. A real agency uses them only once its lawyer approved them.
  const approvalNeeded = info.kind === 'production'; say({ key: 'consents', group: 'Agency', label: 'Consent forms', ready: n!.consents > 0 && (!approvalNeeded || n!.approved > 0), text: !n!.consents ? 'No consent form' : approvalNeeded ? `${n!.approved} of ${n!.consents} approved` : count(n!.consents, 'form'), who: 'agency', to: tab('legal'), path: '/admin/consent-forms' });
  if (!noBilling) say({ key: 'provider', group: 'Agency', label: 'Billing provider', ready: n!.providers > 0, text: n!.providers ? 'Entered' : 'Not entered', who: 'agency', path: '/o/billing_provider' });
  if (info.kind === 'production') { const { scorecard } = await loadQuestionnaire(agencyId); const open = scorecard.blockers.length; say({ key: 'questionnaire', group: 'Agency', label: 'Questionnaire', ready: scorecard.readyForGoLiveReview, text: open ? `${count(open, 'question')} open before go-live` : 'Complete', who: 'agency', to: tab('questionnaire'), path: '/readiness' }); }

  // Each program, in the order of the work.
  for (const p of programs) {
    const at = (key: string, label: string, ready: boolean, text: string, who: Check['who'], path: string, to?: string) => say({ key: `${p.id}:${key}`, group: p.name, label, ready, text, who, path, ...(to ? { to } : {}) });
    at('workflow', 'Workflow', p.workflows > 0, p.workflows ? count(p.workflows, 'workflow') : 'No published workflow for this program', 'supportsync', '/setup/workflows', tab('setup'));
    at('forms', 'Forms', p.forms > 0, p.forms ? count(p.forms, 'published form') : 'No published form', 'agency', '/forms');
    at('care_plan', 'Care plan template', p.templates > 0, p.templates ? count(p.templates, 'published template') : 'No published template', 'agency', '/care-plans/templates');
    at('notes', 'Note rules', true, p.note_rules ? count(p.note_rules, 'own rule') : 'Standard rules', 'agency', '/notes/settings');
    if (!noBilling) { at('codes', 'Service codes', p.codes > 0, p.codes ? count(p.codes, 'code') : 'No code for this program', 'agency', '/o/service_code'); at('contract', 'Payer contract', p.confirmed > 0, p.confirmed ? `${p.confirmed} confirmed` : p.contracts ? 'Terms not confirmed' : 'No contract', 'agency', '/o/payer_contract'); }
  }
  // Each health plan with each program: the readiness page already knows the next step, so it is asked and not worked out again.
  for (const cell of await setupCells(agencyId)) say({ key: `cell:${cell.id}`, group: 'Health plans', label: `${cell.planName}, ${cell.programName}`, ready: !cell.next, text: cell.next ? `${cell.next.text}${cell.openRules ? `. ${count(cell.openRules, 'rule')} not confirmed` : ''}` : 'Ready', who: cell.next?.who ?? 'agency', to: tab('plans'), path: cell.next?.path ?? '/readiness' });
  return { ran, live: false, app: publicBaseUrl(), checks, ready: checks.filter((x) => x.ready).length, missing: checks.filter((x) => !x.ready).length };
}

export interface OpenItem { title: string; due: string | null; late: boolean; path: string | null; /** A health plan or a lawyer has to answer first. */ outside: boolean }
/** What waits for the agency, and the same as plain text for a mail. The agency sees it itself on its Getting started page. */
export async function waitingOnAgency(agencyId: string): Promise<{ items: OpenItem[]; text: string; page: string }> {
  const agency = await loadAgency(agencyId); const today = dayIn(agency.timezone || DEFAULT_ZONE, now()); const [has] = await query(`select 1 from ob_project where agency_id = $1 and status <> 'complete'`, [agencyId]); let items: OpenItem[];
  if (has) items = (await projectView({ agencyId }, 'supportsync')).tasks.filter((t) => t.side === 'client' && isOpen(t.status)).map((t) => ({ title: t.title, due: t.due_on, late: Boolean(t.due_on && t.due_on < today), path: t.link?.startsWith('/') ? t.link : null, outside: OTHER_STEPS.includes(t.key ?? '') })).sort((a, b) => String(a.due ?? '9999').localeCompare(String(b.due ?? '9999')));
  else items = (await practiceRun(agencyId)).checks.filter((x) => !x.ready && x.who === 'agency').map((x) => ({ title: `${x.group}: ${x.label}. ${x.text}`, due: null, late: false, path: x.path, outside: false }));
  const page = `${publicBaseUrl()}/getting-started`; const one = (x: OpenItem) => `- ${x.title}${x.due ? `, ${x.late ? 'was due' : 'due'} ${usDay(x.due)}` : ''}${x.outside ? ' (another office has to answer)' : ''}`;
  return { items, page, text: items.length ? [`Open for ${agency.name} on ${usDay(today)}`, '', ...items.map(one), '', ...(has ? [`Your setup page: ${page}`] : [])].join('\n').trim() : `Nothing is open for ${agency.name}.` };
}
