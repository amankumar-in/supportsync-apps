// One time through a playbook: its steps with who does them, until when, and what shows that they were done. Several people work in it at the same time, a step that the server can see
// for itself ticks itself, skipping needs a reason, and what is finished stays as it was. Precedents: Process Street's checklist runs and the incident timelines of PagerDuty.
import { atOnce, query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';
import { noPerson } from './plain-text.js';
import { CHECKS, whatIsDone, type AutoKey } from './playbook-checks.js';
import type { For, PlayStep, Source } from './playbooks-shipped.js';
import { assertOperator, operatorsFor } from './tell-operators.js';
import { addWaiting, coveredBy, groupByDay, mayAny, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_playbook_run (id uuid primary key default gen_random_uuid(), playbook_id uuid not null, playbook_version integer not null, title text not null, "for" text not null, agency_id uuid references agency(id) on delete cascade, user_id text, user_name text, subject text, lead_id text, state text not null default 'open', started_on date not null, started_at timestamptz not null, started_by_name text not null,
     scheduled_for date, ended_at timestamptz, ended_by_name text, stop_reason text)`,
  // Twice the same thing at the same time would split the work; a second case says in `subject` what it is about.
  `create unique index if not exists pc_playbook_run_one on pc_playbook_run (playbook_id, coalesce(agency_id::text, ''), coalesce(user_id, ''), lower(coalesce(subject, ''))) where state = 'open'`,
  `create table if not exists pc_playbook_step (id uuid primary key default gen_random_uuid(), run_id uuid not null references pc_playbook_run(id) on delete cascade, position integer not null, title text not null, how text, goes_to text, auto text, need text, source jsonb, owner_id text, due_on date not null, state text not null default 'open', proof text, skip_reason text, by_itself boolean not null default false, done_at timestamptz, done_by_name text)`,
  `create index if not exists pc_playbook_step_run on pc_playbook_step (run_id, position)`,
  `create table if not exists pc_playbook_note (id uuid primary key default gen_random_uuid(), run_id uuid not null references pc_playbook_run(id) on delete cascade, step_id uuid, text text not null, by_name text not null, at timestamptz not null)`,
);

/** Who works in a run: any Operator who may change something. Somebody who only reads the audit trail may look. */
export const WORKS = 'operations.manage|tenants.manage|readiness.manage|operators.manage|support.request|forms.map|forms.approve';
export function assertWorks(o: Operator): void { if (!mayAny(o, WORKS)) throw forbidden('Your Operator account may look at playbooks but not work in them.'); }
export const today = () => dayIn(DEFAULT_ZONE);
export interface Play { id: string; title: string; for: For; version: number; steps: PlayStep[] }
export interface Start { agencyId: string | null; userId: string | null; subject: string | null; leadId: string | null; startedOn: string; by: string; scheduledFor?: string | null }
export interface Run { id: string; playbook_id: string; playbook_version: number; title: string; for: For; agency_id: string | null; agency: string | null; user_id: string | null; user_name: string | null; subject: string | null; lead_id: string | null; lead: string | null; state: 'open' | 'done' | 'stopped'; started_on: string; started_at: Date; started_by_name: string; scheduled_for: string | null; ended_at: Date | null; ended_by_name: string | null; stop_reason: string | null }
export interface Step { id: string; run_id: string; position: number; title: string; how: string | null; goes_to: string | null; auto: AutoKey | null; need: string | null; source: Source | null; owner_id: string | null; owner: string | null; due_on: string; state: 'open' | 'done' | 'skipped'; proof: string | null; skip_reason: string | null; by_itself: boolean; done_at: Date | null; done_by_name: string | null }
const RUN = `select r.*, r.started_on::text as started_on, r.scheduled_for::text as scheduled_for, a.name as agency, u.name as lead from pc_playbook_run r left join agency a on a.id = r.agency_id left join "user" u on u.id = r.lead_id`;
const STEP = `select s.*, s.due_on::text as due_on, u.name as owner from pc_playbook_step s left join "user" u on u.id = s.owner_id`;

/** The run with its steps, or null when the same one is under way already. */
export async function begin(p: Play, s: Start): Promise<string | null> {
  const at = now(); const [who] = s.userId ? await query<{ name: string }>(`select name from "user" where id = $1`, [s.userId]) : [];
  return atOnce(async () => {
    const [r] = await query<{ id: string }>(`insert into pc_playbook_run (playbook_id, playbook_version, title, "for", agency_id, user_id, user_name, subject, lead_id, started_on, started_at, started_by_name, scheduled_for) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing returning id`, [p.id, p.version, p.title, p.for, s.agencyId, s.userId, who?.name ?? null, s.subject, s.leadId, s.startedOn, at, s.by, s.scheduledFor ?? null]); if (!r) return null;
    for (const [n, x] of p.steps.entries()) await query(`insert into pc_playbook_step (run_id, position, title, how, goes_to, auto, need, source, owner_id, due_on) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [r.id, n + 1, x.title, x.how ?? null, x.to ? x.to.replace(':agency', s.agencyId ?? '') : null, x.auto ?? null, x.proof ?? null, x.source ? JSON.stringify(x.source) : null, s.leadId, addDays(s.startedOn, x.day)]);
    return r.id;
  });
}

/** Ticks what the server can see. Only forward: a fact that goes away later does not take back what was finished. */
export async function lookAgain(r: Run): Promise<void> {
  if (r.state !== 'open') return; const open = (await query<Step>(`${STEP} where s.run_id = $1 and s.state = 'open' and s.auto is not null`, [r.id])).filter((s) => s.auto! in CHECKS); if (!open.length) return;
  const done = await whatIsDone({ agencyId: r.agency_id, userId: r.user_id, since: r.started_at }, open.map((s) => s.auto!)); const ready = open.filter((s) => done.has(s.auto!)).map((s) => s.id);
  if (ready.length) await query(`update pc_playbook_step set state = 'done', by_itself = true, done_at = $2, done_by_name = null where id = any($1::uuid[]) and state = 'open'`, [ready, now()]);
}
/** Hourly, so that Today does not ask for what was done elsewhere. A run that cannot be looked at must not keep the others from it. */
export const lookAtAll = () => across('jobs', async () => { for (const r of await query<Run>(`${RUN} where r.state = 'open'`)) try { await lookAgain(r); } catch (e) { logFailure(`Looking at the playbook run ${r.id}`)(e); } });

const seen = (o: Operator, r: Run) => !o.scopeAgencyId || r.agency_id === o.scopeAgencyId;
export async function loadRun(o: Operator, id: string): Promise<Run> { const [r] = await query<Run>(`${RUN} where r.id = $1`, [id]); if (!r || !seen(o, r)) throw notFound('Playbook run'); return r; }
export async function listRuns(o: Operator) {
  const runs = await query<Run & { total: number; settled: number; late: number; next: string | null; next_due: string | null }>(`select x.*, n.total, n.settled, n.late, f.title as next, f.due_on::text as next_due from (${RUN}) x
    join lateral (select count(*)::int as total, count(*) filter (where state <> 'open')::int as settled, count(*) filter (where state = 'open' and due_on < $1)::int as late from pc_playbook_step where run_id = x.id) n on true left join lateral (select title, due_on from pc_playbook_step where run_id = x.id and state = 'open' order by due_on, position limit 1) f on true
    where ($2::uuid is null or x.agency_id = $2) order by x.state = 'open' desc, f.due_on nulls last, x.started_at desc limit 500`, [today(), o.scopeAgencyId]);
  return runs;
}
export async function runPage(o: Operator, id: string) {
  await lookAgain(await loadRun(o, id)); const run = await loadRun(o, id);
  return { run, today: today(), steps: (await query<Step>(`${STEP} where s.run_id = $1 order by s.position`, [id])).map((s) => ({ ...s, check: s.auto ? CHECKS[s.auto]?.label ?? null : null, late: run.state === 'open' && s.state === 'open' && s.due_on < today() })), notes: await query(`select id, step_id, text, by_name, at from pc_playbook_note where run_id = $1 order by at`, [id]), operators: await operatorsFor(run.agency_id), may: mayAny(o, WORKS) };
}

async function openRun(o: Operator, id: string): Promise<Run> { assertWorks(o); const r = await loadRun(o, id); if (r.state !== 'open') throw conflict('This run has ended and is not changed any more.'); return r; }
const say = (o: Operator, r: Run, action: string, summary: string, reason?: string | null) => consoleAudit(o, { action, area: 'playbooks', agencyId: r.agency_id, target: r.id, summary, reason: reason ?? null });
export type StepChange = { do: 'done'; proof: string | null } | { do: 'skip'; reason: string } | { do: 'reopen' } | { do: 'plan'; owner_id: string | null; due_on: string };
export async function changeStep(o: Operator, runId: string, stepId: string, c: StepChange): Promise<void> {
  const r = await openRun(o, runId); await lookAgain(r); const [s] = await query<Step>(`${STEP} where s.id = $1 and s.run_id = $2`, [stepId, r.id]); if (!s) throw notFound('Step'); const at = now(); let changed: unknown[];
  if (c.do === 'plan') {
    await assertOperator(c.owner_id, r.agency_id); if (s.state !== 'open') throw conflict('This step is finished.'); changed = await query(`update pc_playbook_step set owner_id = $2, due_on = $3 where id = $1 and state = 'open' returning id`, [s.id, c.owner_id, c.due_on]);
    if (changed.length) await say(o, r, 'playbook.step.plan', `Changed who does “${s.title}”, or until when, in “${r.title}”.`);
  } else if (c.do === 'done') {
    noPerson('proof', c.proof); if (s.state !== 'open') throw conflict('Somebody already finished this step.'); if (s.auto) throw conflict(`This step finishes by itself: ${CHECKS[s.auto].label.replace(/^./, (x) => x.toLowerCase())}. That is not so yet.`); if (s.need && !c.proof) throw fieldError('proof', `Write this down: ${s.need.replace(/^./, (x) => x.toLowerCase())}.`);
    changed = await query(`update pc_playbook_step set state = 'done', proof = $2, done_at = $3, done_by_name = $4, by_itself = false where id = $1 and state = 'open' returning id`, [s.id, c.proof, at, o.user.name]); if (changed.length) await say(o, r, 'playbook.step.done', `Finished “${s.title}” in “${r.title}”.`);
  } else if (c.do === 'skip') {
    noPerson('reason', c.reason); if (s.state !== 'open') throw conflict('Somebody already finished this step.'); changed = await query(`update pc_playbook_step set state = 'skipped', skip_reason = $2, done_at = $3, done_by_name = $4 where id = $1 and state = 'open' returning id`, [s.id, c.reason, at, o.user.name]); if (changed.length) await say(o, r, 'playbook.step.skip', `Skipped “${s.title}” in “${r.title}”.`, c.reason);
  } else {
    if (s.state === 'open') return; if (s.by_itself) throw conflict('This step was finished by itself. It is still so.'); changed = await query(`update pc_playbook_step set state = 'open', proof = null, skip_reason = null, done_at = null, done_by_name = null where id = $1 and state <> 'open' returning id`, [s.id]); if (changed.length) await say(o, r, 'playbook.step.reopen', `Opened “${s.title}” again in “${r.title}”.`);
  }
  if (!changed.length) throw conflict('Somebody else just changed this step. Look at it again.');
}
export async function addNote(o: Operator, runId: string, stepId: string | null, text: string): Promise<void> {
  const r = await openRun(o, runId); noPerson('text', text); if (stepId && !(await query(`select 1 from pc_playbook_step where id = $1 and run_id = $2`, [stepId, r.id])).length) throw notFound('Step');
  await query(`insert into pc_playbook_note (run_id, step_id, text, by_name, at) values ($1,$2,$3,$4,$5)`, [r.id, stepId, text, o.user.name, now()]); await say(o, r, 'playbook.note', `Wrote a note in “${r.title}”.`);
}
export async function setLead(o: Operator, runId: string, leadId: string | null): Promise<void> {
  const r = await openRun(o, runId); await assertOperator(leadId, r.agency_id);
  // Steps that belonged to the earlier lead, or to nobody, go along; a step that somebody else took stays theirs.
  await query(`update pc_playbook_step set owner_id = $2 where run_id = $1 and state = 'open' and owner_id is not distinct from $3`, [r.id, leadId, r.lead_id]); await query(`update pc_playbook_run set lead_id = $2 where id = $1`, [r.id, leadId]); await say(o, r, 'playbook.lead', `Changed who leads “${r.title}”.`);
}
export async function endRun(o: Operator, runId: string, how: { finish: true } | { stop: string }): Promise<void> {
  const r = await openRun(o, runId); await lookAgain(r); const stop = 'stop' in how ? how.stop : null; noPerson('reason', stop);
  // Asked in the same step as the change, so that a step that is opened meanwhile keeps the run open.
  const done = await query(`update pc_playbook_run set state = $2, ended_at = $3, ended_by_name = $4, stop_reason = $5 where id = $1 and state = 'open' and ($2 = 'stopped' or not exists (select 1 from pc_playbook_step where run_id = $1 and state = 'open')) returning id`, [r.id, stop ? 'stopped' : 'done', now(), o.user.name, stop]);
  if (!done.length) { const [n] = await query<{ n: number }>(`select count(*)::int as n from pc_playbook_step where run_id = $1 and state = 'open'`, [r.id]); throw conflict(n!.n ? `${count(n!.n, 'step is', 'steps are')} still open. Finish or skip ${n!.n === 1 ? 'it' : 'them'} first.` : 'Somebody already ended this run.'); }
  await say(o, r, stop ? 'playbook.stop' : 'playbook.finish', `${stop ? 'Stopped' : 'Finished'} “${r.title}”.`, stop);
}

addWaiting('playbooks', { label: 'Playbooks', needs: WORKS, read: async (o) => {
  const mine = new Set([o.user.id, ...(await coveredBy(o)).map((c) => c.id)]); const day = today(); const out: Waiting[] = [];
  const rows = await query<Step & { run: string; agency_id: string | null; agency: string | null; subject: string | null; user_name: string | null }>(`select s.*, s.due_on::text as due_on, u.name as owner, r.title as run, r.agency_id, r.subject, r.user_name, a.name as agency from pc_playbook_step s join pc_playbook_run r on r.id = s.run_id left join agency a on a.id = r.agency_id left join "user" u on u.id = s.owner_id where r.state = 'open' and s.state = 'open' and s.due_on <= $1 order by s.due_on, s.position`, [addDays(day, 7)]);
  for (const s of rows) { const late = s.due_on < day; if (!late && !(s.owner_id && mine.has(s.owner_id))) continue; out.push({ key: `playbook:${s.id}`, group: groupByDay(s.due_on, day), title: s.title, why: [s.run, s.user_name, s.subject].filter(Boolean).join(', '), to: `/console/playbooks/runs/${s.run_id}?step=${s.id}`, agencyId: s.agency_id, agency: s.agency, due: s.due_on, owner: s.owner, ownerId: s.owner_id, tone: late ? 'bad' : null }); }
  for (const r of await query<Run>(`${RUN} where r.state = 'open' and not exists (select 1 from pc_playbook_step s where s.run_id = r.id and s.state = 'open')`)) out.push({ key: `playbook:end:${r.id}`, group: 'week', title: `Finish “${r.title}”`, why: 'Every step is settled', to: `/console/playbooks/runs/${r.id}`, agencyId: r.agency_id, agency: r.agency, owner: r.lead, ownerId: r.lead_id });
  return out;
} });
