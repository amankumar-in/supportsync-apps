// The onboarding project of one agency: its steps, who does them, when they are due and how it is going. SupportSync
// works it in the console; the client works it from their Getting started page, or from a private link before they can
// sign in. Steps the product can see for itself (a BAA on file, staff added, two-factor on) complete on their own.
import { button, hello, mailIn } from '../../messaging/mail.js';
import { randomBytes } from 'node:crypto';
import { query, queryAs, transaction } from '../../../db/client.js';
import { enterAgency, inAgency } from '../../../db/scope.js';
import { DEFAULT_ZONE, addDays, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { queueOutbox } from '../../scheduling/tables.js';
import { addBusinessDays } from '../../workflow/calendar.js';
import { agencySetup } from '../../workflow/store.js';
import { consoleAudit, type Operator } from '../access.js';
import { getSetting, listCells, setSetting } from '../readiness/cells.js';
import { joinSetupSteps, markSetupStep, tickSetupSteps } from './setup-steps.js';
import { legalPack, loadQuestionnaire } from '../readiness/questionnaire.js';
import { platformInfo } from '../tenant-info.js';
import { DEFAULT_TEMPLATE, isOpen, projectHealth, templateProblem, type AutoKey, type Side, type TaskStatus, type TemplateStage } from './template.js';
import { AGENCY_COUNTS, profileLacks } from '../../setup/agency-facts.js';

registerDdl(
  `create table if not exists ob_project (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null unique references agency(id) on delete cascade, status text not null default 'active', started_on date not null, target_on date,
     owner_id text, contact_name text, contact_email text, token text unique, hold_reason text, completed_at timestamptz, created_at timestamptz not null, created_by text)`,
  `create table if not exists ob_task (
     id uuid primary key default gen_random_uuid(), project_id uuid not null references ob_project(id) on delete cascade, key text, stage text not null, stage_position integer not null, position integer not null,
     title text not null, description text, side text not null, link text, auto_key text, required boolean not null default true, assignee_name text, assignee_email text, due_on date,
     status text not null default 'not_started', completed_at timestamptz, completed_by text, automatic boolean not null default false, updated_at timestamptz not null)`,
  `alter table ob_project add column if not exists handover jsonb`,
  `alter table ob_project add column if not exists setup_joined_at timestamptz`,
  `create index if not exists ob_task_project_idx on ob_task (project_id, stage_position, position)`,
  `create table if not exists ob_note (id uuid primary key default gen_random_uuid(), project_id uuid not null references ob_project(id) on delete cascade, task_id uuid references ob_task(id) on delete cascade, at timestamptz not null, by_name text not null, side text not null, internal boolean not null default false, body text not null)`,
  // Plans made before these two steps opened the right page.
  `update ob_task set title = 'Turn on two-step verification for every staff account' where key = 'two_factor' and title = 'Turn on two-factor sign-in for every staff account'`,
  `update ob_task set link = case key when 'staff' then '/workforce/staff' else '/admin/security' end where key in ('staff', 'two_factor') and link = '/setup/teams'`,
  `create table if not exists ob_reminder (task_id uuid not null references ob_task(id) on delete cascade, day date not null, primary key (task_id, day))`,
);

export interface Actor { name: string; side: Side; operator?: Operator }
export interface ProjectRow { id: string; agency_id: string; agency_name: string; settings: Record<string, unknown>; timezone: string | null; status: 'active' | 'on_hold' | 'complete'; started_on: string; target_on: string | null; owner_id: string | null; owner_name: string | null; contact_name: string | null; contact_email: string | null; token: string | null; hold_reason: string | null; completed_at: Date | null }
export interface TaskRow { id: string; project_id: string; key: string | null; stage: string; stage_position: number; position: number; title: string; description: string | null; side: Side; link: string | null; auto_key: AutoKey | null; required: boolean; assignee_name: string | null; assignee_email: string | null; due_on: string | null; status: TaskStatus; completed_at: Date | null; completed_by: string | null; automatic: boolean }

export const getTemplate = () => getSetting<TemplateStage[]>('onboarding_template', DEFAULT_TEMPLATE);
export async function saveTemplate(stages: TemplateStage[], operator: Operator): Promise<void> {
  const problem = templateProblem(stages);
  if (problem) throw badRequest(problem);
  await setSetting('onboarding_template', stages, operator);
  await consoleAudit(operator, { action: 'onboarding.template', area: 'tenants', summary: 'The onboarding template was changed.' });
}

const SELECT = `select p.*, a.name as agency_name, a.settings, a.timezone, u.name as owner_name from ob_project p join agency a on a.id = p.agency_id left join "user" u on u.id = p.owner_id`;
const tasksOf = (projectId: string) => query<TaskRow>(`select * from ob_task where project_id = $1 order by stage_position, position, due_on`, [projectId]);

export async function startProject(input: { agencyId: string; startOn?: string | null; targetOn?: string | null; ownerId?: string | null; contactName?: string | null; contactEmail?: string | null; handover?: unknown }, operator: Operator): Promise<string> {
  const [has] = await query<{ id: string }>(`select id from ob_project where agency_id = $1`, [input.agencyId]);
  if (has) return has.id;
  const template = await getTemplate();
  const { calendar } = await agencySetup(input.agencyId);
  const start = input.startOn || dayIn(DEFAULT_ZONE);
  const last = Math.max(1, ...template.flatMap((s) => s.tasks.map((x) => x.day)));
  // With a go-live date agreed, the steps are spread over the time there is instead of the template's own length.
  if (input.targetOn && input.targetOn < start) throw badRequest('The go-live date cannot be before the start date.');
  const due = (day: number) => {
    if (!input.targetOn || input.targetOn <= start) return addBusinessDays(start, day, calendar);
    const total = Math.round((Date.parse(input.targetOn) - Date.parse(start)) / 86_400_000);
    return addDays(start, Math.max(1, Math.round((total * Math.min(day, goLiveDay)) / goLiveDay)) + Math.max(0, day - goLiveDay));
  };
  const goLiveDay = template.flatMap((s) => s.tasks).find((x) => x.auto === 'production_on')?.day ?? last;
  const id = await transaction(async (q) => {
    const [row] = await q<{ id: string }>(`insert into ob_project (agency_id, started_on, target_on, owner_id, contact_name, contact_email, token, created_at, created_by, handover) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [input.agencyId, start, input.targetOn || addBusinessDays(start, goLiveDay, calendar), input.ownerId ?? operator.user.id, input.contactName ?? null, input.contactEmail ?? null, randomBytes(24).toString('base64url'), now(), operator.user.id, input.handover ? JSON.stringify(input.handover) : null]);
    for (const [si, stage] of template.entries()) for (const [ti, x] of stage.tasks.entries()) {
      await q(`insert into ob_task (project_id, key, stage, stage_position, position, title, description, side, link, auto_key, required, assignee_name, assignee_email, due_on, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [row!.id, x.key, stage.name, si, ti, x.title, x.description ?? null, x.side, x.link ?? null, x.auto ?? null, x.required !== false, x.side === 'client' ? input.contactName ?? null : null, x.side === 'client' ? input.contactEmail ?? null : null, due(x.day), now()]);
    }
    return row!.id;
  });
  await consoleAudit(operator, { action: 'onboarding.start', area: 'tenants', agencyId: input.agencyId, target: id, summary: 'An onboarding project was started.', agencySummary: 'SupportSync started your onboarding project.' });
  return id;
}

// ---------- What the product can see for itself ----------
async function facts(agencyId: string, wanted: Set<AutoKey>): Promise<Set<AutoKey>> {
  const [n] = await query<Record<string, number | null> & { settings: Record<string, unknown> } & Record<'legal_name' | 'npi' | 'tax_id' | 'phone' | 'address', unknown>>(
    `select a.settings, a.legal_name, a.npi, a.tax_id, a.phone, a.address,
       ${AGENCY_COUNTS.sites('a.id')} as site, ${AGENCY_COUNTS.programs('a.id')} as program,
       (select count(*)::int from o_payer_contract where agency_id = a.id and deleted_at is null and terms_confirmed) as contract, (select count(*)::int from o_billing_provider where agency_id = a.id and deleted_at is null and tax_id is not null) as provider,
       ${AGENCY_COUNTS.invited('a.id')} as invited,
       ${AGENCY_COUNTS.administrators('a.id')} as admins,
       ${AGENCY_COUNTS.no_two_factor('a.id')} as no_two_factor,
       ${AGENCY_COUNTS.staff('a.id')} as active,
       (select count(*)::int from mig_project where agency_id = a.id and signed_off_at is not null) as migrated, (select count(*)::int from mig_project where agency_id = a.id and signed_off_at is null and closed_at is null) as moving, (select count(*)::int from pc_cell c where c.agency_id = a.id and c.golive_status = 'approved') as approved, (select count(*)::int from pc_cell c where c.agency_id = a.id and c.production = 'on') as production
      from agency a where a.id = $1`, [agencyId]);
  const out = new Set<AutoKey>();
  if (!n) return out;
  const yes = (key: AutoKey, value: unknown) => { if (value) out.add(key); };
  yes('baa', platformInfo({ settings: n.settings }).baaReference); yes('identity', !profileLacks(n).length); yes('site', n.site); yes('program', n.program); yes('contract', n.contract); yes('billing_provider', n.provider);
  yes('staff', (n.active ?? 0) + (n.invited ?? 0) > 1); yes('admin_joined', n.admins); yes('two_factor', (n.active ?? 0) > 1 && n.no_two_factor === 0); yes('golive_approved', n.approved); yes('production_on', n.production);
  // The imported records count as approved once the four approvals of every open migration are signed. Without a migration a person ticks the step.
  yes('members', n.migrated && !n.moving);
  if (wanted.has('clearance')) {
    const { agencyClearance } = await import('../../workforce/clearance.js'); const c = await agencyClearance(agencyId);
    yes('clearance', c.enforced && c.cleared > 0 && c.blocked.length === 0);
  }
  if (wanted.has('questionnaire')) yes('questionnaire', (await loadQuestionnaire(agencyId)).scorecard.sections.every((s) => s.answered >= s.required));
  if (wanted.has('legal')) yes('legal', (await legalPack(agencyId)).every((x) => x.approval));
  if (wanted.has('plan_level3')) yes('plan_level3', (await listCells(agencyId)).some((c) => c.level >= 3));
  return out;
}

export async function refreshProject(projectId: string, agencyId: string): Promise<void> {
  await tickSetupSteps(projectId, agencyId);
  const open = (await tasksOf(projectId)).filter((x) => x.auto_key && isOpen(x.status));
  if (!open.length) return;
  const known = await facts(agencyId, new Set(open.map((x) => x.auto_key!)));
  const ready = open.filter((x) => known.has(x.auto_key!)).map((x) => x.id);
  if (ready.length) await query(`update ob_task set status = 'done', completed_at = $2, completed_by = null, automatic = true, updated_at = $2 where id = any($1::uuid[]) and status in ('not_started', 'in_progress')`, [ready, now()]);
}

function present(project: ProjectRow, tasks: TaskRow[]) {
  const today = dayIn(project.timezone || DEFAULT_ZONE);
  const counted = tasks.filter((x) => x.status !== 'not_needed');
  const done = counted.filter((x) => x.status === 'done').length;
  const late = tasks.filter((x) => isOpen(x.status) && x.due_on && x.due_on < today);
  const { settings: _settings, token: _token, handover: _handover, ...rest } = project as ProjectRow & { handover?: unknown };
  return { ...rest, kind: platformInfo({ settings: project.settings }).kind, health: projectHealth(tasks, project.target_on, today, project.status === 'complete'), done, total: counted.length, late: late.length, late_client: late.filter((x) => x.side === 'client').length, next: tasks.find((x) => isOpen(x.status)) ?? null, stage: tasks.find((x) => isOpen(x.status))?.stage ?? null, today };
}

export async function listProjects() {
  const projects = await query<ProjectRow>(`${SELECT} order by p.status, p.target_on nulls last`);
  const tasks = await query<TaskRow>(`select * from ob_task where project_id = any($1::uuid[]) order by stage_position, position`, [projects.map((p) => p.id)]);
  return projects.map((p) => present(p, tasks.filter((x) => x.project_id === p.id)));
}

async function find(where: { agencyId?: string; token?: string }): Promise<ProjectRow> {
  const [row] = where.token !== undefined ? (where.token.length >= 20 ? await query<ProjectRow>(`${SELECT} where p.token = $1`, [where.token]) : [])
    : await query<ProjectRow>(`${SELECT} where p.agency_id = $1`, [where.agencyId ?? null]);
  if (!row) throw notFound(where.token !== undefined ? 'This link is no longer valid. Ask SupportSync for a new one. Onboarding project' : 'Onboarding project');
  if (where.token !== undefined) enterAgency(row.agency_id);
  return row;
}

export async function projectView(where: { agencyId?: string; token?: string }, side: Side) {
  const project = await find(where);
  await joinSetupSteps(project.id);
  if (project.status === 'active') await refreshProject(project.id, project.agency_id);
  // The clearance step names what this agency itself requires, as it has it set today.
  const needs = (await (await import('../../workforce/clearance.js')).agencyClearance(project.agency_id)).required;
  await query(`update ob_task set description = $2 where project_id = $1 and auto_key = 'clearance' and description is distinct from $2`, [project.id, `Required here: ${needs.join(', ')}. Change the list under Staff settings.`]);
  const tasks = await tasksOf(project.id);
  // Inside the agency SupportSync's own people are not among its users, so the contact's name is asked for by itself.
  if (!project.owner_name && project.owner_id) project.owner_name = (await queryAs<{ name: string }>('sign-in', `select name from "user" where id = $1`, [project.owner_id]))[0]?.name ?? null;
  const notes = await query<{ id: string; task_id: string | null; at: Date; by_name: string; side: Side; internal: boolean; body: string }>(`select id, task_id, at, by_name, side, internal, body from ob_note where project_id = $1 and ($2 or not internal) order by at desc limit 300`, [project.id, side === 'supportsync']);
  return { project: present(project, tasks), tasks, notes, handover: side === 'supportsync' ? (project as { handover?: unknown }).handover ?? null : null, link: side === 'supportsync' && project.token ? `${publicBaseUrl()}/onboarding/${project.token}` : null };
}
export const projectByToken = (token: string) => find({ token });
export const hasProject = async (agencyId: string) => (await query(`select 1 from ob_project where agency_id = $1 and status <> 'complete'`, [agencyId])).length > 0;

async function logTo(project: ProjectRow, actor: Actor, summary: string): Promise<void> {
  await consoleAudit(actor.operator ?? null, { action: 'onboarding.change', area: 'tenants', agencyId: project.agency_id, target: project.id, summary: actor.operator ? summary : `${actor.name} (client): ${summary}`, agencySummary: actor.operator ? summary : null });
}

export async function changeTask(where: { agencyId?: string; token?: string }, taskId: string, patch: { status?: TaskStatus; assignee_name?: string | null; assignee_email?: string | null; due_on?: string | null; title?: string; description?: string | null }, actor: Actor): Promise<void> {
  const project = await find(where);
  const [task] = await query<TaskRow>(`select * from ob_task where id = $1 and project_id = $2`, [taskId, project.id]);
  if (!task) throw notFound('Step');
  if (actor.side === 'client') {
    if (task.side !== 'client') throw badRequest('SupportSync does this step.');
    if (patch.due_on !== undefined || patch.title !== undefined || patch.description !== undefined || patch.status === 'not_needed') throw badRequest('Ask SupportSync to change the plan.');
    if (patch.status === 'done' && task.auto_key && !['members'].includes(task.auto_key) && !task.auto_key.startsWith('setup:')) throw badRequest('This step completes when the work in the product is done.');
  }
  if (project.status === 'complete') throw badRequest('This onboarding project is complete.');
  const next = { ...task, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as TaskRow;
  if (!next.title.trim()) throw badRequest('Title is required.');
  const finished = next.status === 'done' && task.status !== 'done';
  await query(`update ob_task set status = $2, assignee_name = $3, assignee_email = $4, due_on = $5, title = $6, description = $7, updated_at = $8,
      completed_at = case when $2 = 'done' then coalesce(completed_at, $8) end, completed_by = case when $2 = 'done' then coalesce(completed_by, $9) end, automatic = case when $2 = 'done' then automatic else false end where id = $1`,
    [taskId, next.status, next.assignee_name || null, next.assignee_email || null, next.due_on || null, next.title.trim(), next.description || null, now(), actor.name]);
  if (next.status !== task.status && task.auto_key?.startsWith('setup:')) await markSetupStep(project.agency_id, task.auto_key, next.status === 'done' ? actor.name : null);
  if (next.status !== task.status) await logTo(project, actor, finished ? `Completed "${task.title}".` : `Changed "${task.title}" to ${{ not_started: 'not started', in_progress: 'in progress', done: 'done', not_needed: 'not needed' }[next.status]}.`);
  if (finished && actor.side === 'client') await tellOwner(project, `${project.agency_name}: ${task.title}`, `${actor.name} completed this onboarding step.`);
}

async function tellOwner(project: ProjectRow, title: string, body: string): Promise<void> {
  const { companyAgency } = await import('../sales/company.js');
  const company = await companyAgency();
  if (!company || !project.owner_id) return;
  const { notifyUsers } = await import('../../scheduling/notify.js');
  await notifyUsers(company.id, [project.owner_id], { kind: 'onboarding', title, body, link: `/console/agencies/${project.agency_id}/onboarding` });
}

export async function addTask(agencyId: string, input: { stage: string; title: string; side: Side; due_on?: string | null; assignee_name?: string | null; assignee_email?: string | null; description?: string | null }, actor: Actor): Promise<void> {
  const project = await find({ agencyId });
  const tasks = await tasksOf(project.id);
  const same = tasks.filter((x) => x.stage === input.stage);
  await query(`insert into ob_task (project_id, stage, stage_position, position, title, description, side, assignee_name, assignee_email, due_on, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [project.id, input.stage.trim(), same[0]?.stage_position ?? Math.max(-1, ...tasks.map((x) => x.stage_position)) + 1, Math.max(-1, ...same.map((x) => x.position)) + 1, input.title.trim(), input.description || null, input.side, input.assignee_name || null, input.assignee_email || null, input.due_on || null, now()]);
  await logTo(project, actor, `Added the step "${input.title.trim()}".`);
}
export async function removeTask(agencyId: string, taskId: string, actor: Actor): Promise<void> {
  const project = await find({ agencyId });
  const [gone] = await query<{ title: string }>(`delete from ob_task where id = $1 and project_id = $2 returning title`, [taskId, project.id]);
  if (!gone) throw notFound('Step');
  await logTo(project, actor, `Removed the step "${gone.title}".`);
}

export async function addNote(where: { agencyId?: string; token?: string }, input: { body: string; taskId?: string | null; internal?: boolean }, actor: Actor): Promise<void> {
  const project = await find(where);
  if (!input.body.trim()) throw badRequest('Comment is required.');
  if (input.taskId && !(await query(`select 1 from ob_task where id = $1 and project_id = $2`, [input.taskId, project.id])).length) throw notFound('Step');
  await query(`insert into ob_note (project_id, task_id, at, by_name, side, internal, body) values ($1,$2,$3,$4,$5,$6,$7)`, [project.id, input.taskId ?? null, now(), actor.name, actor.side, actor.side === 'supportsync' && input.internal === true, input.body.trim()]);
  if (actor.side === 'client') await tellOwner(project, `${project.agency_name}: new comment`, input.body.trim().slice(0, 200));
}

export async function changeProject(agencyId: string, input: { status?: 'active' | 'on_hold' | 'complete'; hold_reason?: string | null; target_on?: string | null; owner_id?: string | null; contact_name?: string | null; contact_email?: string | null; shift_days?: number; new_link?: boolean }, actor: Actor & { operator: Operator }): Promise<void> {
  const project = await find({ agencyId });
  const { calendar } = await agencySetup(agencyId);
  if (input.status === 'on_hold' && !input.hold_reason?.trim()) throw badRequest('Reason is required.');
  if (input.status === 'complete') {
    await refreshProject(project.id, agencyId);
    const open = (await tasksOf(project.id)).filter((x) => x.required && isOpen(x.status));
    if (open.length) throw badRequest(`Finish these steps first, or mark them not needed: ${open.map((x) => x.title).join('; ')}.`);
  }
  const target = input.target_on !== undefined ? input.target_on : input.shift_days && project.target_on ? addBusinessDays(project.target_on, input.shift_days, calendar) : project.target_on;
  await query(`update ob_project set status = $2, hold_reason = $3, target_on = $4, owner_id = $5, contact_name = $6, contact_email = $7, token = $8, completed_at = $9 where id = $1`,
    [project.id, input.status ?? project.status, (input.status ?? project.status) === 'on_hold' ? input.hold_reason?.trim() || project.hold_reason : null, target, input.owner_id === undefined ? project.owner_id : input.owner_id, input.contact_name === undefined ? project.contact_name : input.contact_name || null,
      input.contact_email === undefined ? project.contact_email : input.contact_email || null, input.new_link ? randomBytes(24).toString('base64url') : project.token, input.status === 'complete' ? now() : input.status ? null : project.completed_at]);
  if (input.shift_days) for (const x of (await tasksOf(project.id)).filter((y) => isOpen(y.status) && y.due_on)) await query(`update ob_task set due_on = $2, updated_at = $3 where id = $1`, [x.id, addBusinessDays(x.due_on!, input.shift_days, calendar), now()]);
  await logTo(project, actor, input.status === 'complete' ? 'Completed the onboarding project.' : input.status === 'on_hold' ? `Put the onboarding project on hold: ${input.hold_reason!.trim()}` : input.new_link ? 'Made a new onboarding link. The earlier link stopped working.' : 'Changed the onboarding project.');
}

/** Emails the person a step is assigned to, two business days before it is due and then once a week while it is late. */
export async function remindClients(at: Date = now()): Promise<number> {
  const projects = await query<ProjectRow>(`${SELECT} where p.status = 'active' and a.status = 'active'`);
  let sent = 0;
  for (const project of projects) await inAgency(project.agency_id, async () => {
    await refreshProject(project.id, project.agency_id);
    const today = dayIn(project.timezone || DEFAULT_ZONE, at);
    const { calendar } = await agencySetup(project.agency_id);
    const soon = addBusinessDays(today, 2, calendar);
    const due = (await tasksOf(project.id)).filter((x) => x.side === 'client' && isOpen(x.status) && x.due_on && (x.due_on === soon || (x.due_on < today && Math.round((Date.parse(today) - Date.parse(x.due_on)) / 86_400_000) % 7 === 1)));
    const byPerson = new Map<string, TaskRow[]>();
    for (const x of due) {
      const email = x.assignee_email || project.contact_email;
      if (!email || !(await query(`insert into ob_reminder (task_id, day) values ($1,$2) on conflict do nothing returning 1`, [x.id, today])).length) continue;
      byPerson.set(email, [...(byPerson.get(email) ?? []), x]);
    }
    const shown = (d: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
    for (const [email, list] of byPerson) {
      await queueOutbox({ agencyId: project.agency_id, channel: 'email', to: email, kind: 'onboarding', meta: { staff: true }, at,
        subject: list.some((x) => x.due_on! < today) ? 'Your SupportSync setup has steps past due' : 'Your next SupportSync setup steps',
        body: mailIn('en', list.some((x) => x.due_on! < today) ? 'Your setup has steps past due' : 'Your next setup steps', hello((list[0]!.assignee_name || project.contact_name || '').split(' ')[0]), `Here ${list.length === 1 ? 'is the next step' : 'are the next steps'} to set up SupportSync for ${project.agency_name}.`, { kind: 'list', items: list.map((x) => ({ side: `Due ${shown(x.due_on!)}`, text: x.title })) }, button('Open your setup plan', `${publicBaseUrl()}/onboarding/${project.token}`, true)) });
      sent++;
    }
  });
  return sent;
}
