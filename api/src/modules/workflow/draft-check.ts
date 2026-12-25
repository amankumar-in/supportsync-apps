// From a draft to a version in use (PROG-030). A draft is first run on made-up cases: the real engine walks every path of it inside a
// rehearsal, which is taken back at the end, so no case, task, message or person is touched. Then a named second person reads what
// changed and the result of the test, and their approval puts it in use. Precedent: ServiceNow's flow test and change approval.
import { z } from 'zod';
import { query, rehearse } from '../../db/client.js';
import { count } from '../../lib/words.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { getObject } from '../../platform/registry.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { dateInZone } from './calendar.js';
import { evaluate } from './conditions.js';
import { compareInWords, type PartChange } from './describe.js';
import { getDefinition, getVersion, problemsOf, publishDraft, type VersionRow } from './definitions.js';
import { actorOf, insertStepRows, systemActor, userNames, withInstance, type DefinitionRow, type InstanceRow, type Run, type StepRow } from './runtime.js';
import { agencyPeople, systemCtx } from './store.js';
import type { ActionResult } from './actions.js';
import type { Branch, StepDef, WorkflowBody } from './types.js';

registerDdl(
  `create table if not exists wf_draft_test (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, definition_id uuid not null, version_id uuid not null, body_hash text not null, passed boolean not null, result jsonb not null, run_at timestamptz not null, run_by text not null, run_by_name text not null)`,
  `create index if not exists wf_draft_test_idx on wf_draft_test (agency_id, version_id, run_at desc)`,
  `create table if not exists wf_draft_approval (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, definition_id uuid not null, version_id uuid not null, version int not null, body_hash text not null, status text not null default 'waiting', note text, asked_by text not null, asked_by_name text not null, asked_at timestamptz not null, approver_id text not null, approver_name text not null, decided_at timestamptz, comment text)`,
  `create unique index if not exists wf_draft_approval_one_idx on wf_draft_approval (version_id) where status = 'waiting'`,
);

// ---------- The test ----------

export interface TestedStep { key: string; title: string; phase: string; round: number; owner: string | null; responsible: string | null; /** The software looked for a person and found nobody. */ nobody: boolean; due: string | null; dueConfirmed: boolean; outcome: string | null; waited: string | null; actions: string[] }
export interface TestedCase { name: string; steps: TestedStep[]; end: string }
export interface DraftTest { cases: TestedCase[]; problems: string[]; notes: string[]; steps: number; reached: number }

const MOST_CASES = 60; const MOST_STEPS = 1200;
const edge = (from: string, b: Branch) => `${from}>${b.to}>${b.label ?? ''}>${b.kind}`;

/** A made-up record with what the workflow reads: today on its dates, a person in each place where the workflow looks for one. */
async function madeUp(ctx: Ctx, definition: DefinitionRow, body: WorkflowBody): Promise<{ id: string; memberId: string | null }> {
  const how = { system: true, quiet: true, incomplete: true, skipHooks: true }; const object = getObject(definition.subject_object); if (!object) throw badRequest('The record type of this workflow no longer exists.');
  const today = dateInZone(now(), ctx.agency.timezone); const people = await agencyPeople(ctx.agency.id); const text = JSON.stringify(body); const values: Record<string, unknown> = {};
  const member = object.key === 'member' || object.fields.some((f) => f.key === 'member_id' && f.ref === 'member') ? await createRecord(ctx, 'member', { first_name: 'Made-up', last_name: 'Case', date_of_birth: '1980-01-01', status: 'active' }, how) : null;
  for (const f of object.fields) {
    const read = text.includes(`subject.${f.key}"`) || text.includes(`record.${f.key}"`) || text.includes(`"${f.key}"`); if (!read) continue;
    if (f.type === 'date') values[f.key] = today; else if (f.type === 'datetime') values[f.key] = now().toISOString();
    else if (f.type === 'user') values[f.key] = ((f.roles ?? []).map((r) => people.find((p) => p.role_keys.includes(r))).find(Boolean) ?? people[0])?.user_id ?? null;
  }
  // The record's own owner is no field of the list, but every record has one.
  if (/(subject|record)\.owner_id"/.test(text)) values.owner_id ??= people[0]?.user_id ?? null;
  if (object.key === 'member') return { id: member!.id, memberId: member!.id };
  if (member) values.member_id = member.id; const has = (key: string) => object.fields.some((f) => f.key === key);
  if (definition.program_id && has('program_id')) values.program_id = definition.program_id; if (definition.payer_id && has('payer_id')) values.payer_id = definition.payer_id;
  return { id: (await createRecord(ctx, object.key, values, how)).id, memberId: member?.id ?? null };
}

/** Whether a path that no case took yet lies somewhere behind this step. */
function leadsToNew(body: WorkflowBody, from: string, walked: Set<string>): boolean {
  const steps = new Map(body.steps.map((s) => [s.key, s])); const seen = new Set<string>(); const todo = [from];
  while (todo.length) {
    const key = todo.pop()!; if (seen.has(key)) continue; seen.add(key);
    for (const b of steps.get(key)?.next ?? []) if (b.kind !== 'reference') { if (!walked.has(edge(key, b))) return true; todo.push(b.to); }
  }
  return false;
}

/** Which way the case goes from a step: a decision takes an answer that no case took yet; other steps go on along every open path. */
async function wayOn(run: Run, row: StepRow, def: StepDef, walked: Set<string>, turns: Map<string, number>): Promise<Branch[]> {
  const live = def.next.filter((b) => b.kind !== 'reference'); if (!live.length) return [];
  const fresh = (b: Branch) => !walked.has(edge(def.key, b)); const again = (b: Branch) => b.kind === 'loop_back' && (turns.get(edge(def.key, b)) ?? 0) >= 1;
  if (def.kind === 'decision' || def.exclusive) return [live.find((b) => fresh(b) && !again(b)) ?? live.find((b) => !again(b) && leadsToNew(run.body, b.to, walked)) ?? live.find((b) => b.kind === 'flow' && b.default) ?? live.find((b) => b.kind === 'flow') ?? live.find((b) => !again(b)) ?? live[0]!];
  const { scope, options } = await run.context();
  return live.filter((b) => !again(b) && (fresh(b) || (b.kind === 'flow' && evaluate(b.when, scope, options))));
}

async function walkCase(ctx: Ctx, definition: DefinitionRow, version: VersionRow, name: string, start: string | undefined, walked: Set<string>, seen: Set<string>, problems: Set<string>): Promise<TestedCase | null> {
  const subject = await madeUp(ctx, definition, version.body);
  const [inst] = await query<InstanceRow>(`insert into wf_instance (agency_id, definition_id, version_id, version, subject_object, subject_id, member_id, started_at, started_by, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}') returning *`, [ctx.agency.id, definition.id, version.id, version.version, definition.subject_object, subject.id, subject.memberId, now(), systemActor.id]);
  await insertStepRows(inst!, version.body.steps);
  return withInstance(inst!.id, systemActor, async (run) => {
    const steps: TestedStep[] = []; const turns = new Map<string, number>(); const phase = new Map(version.body.phases.map((p) => [p.key, p.title])); const role = new Map(version.body.responsibilities.map((r) => [r.key, r.label])); let lastLog = 0;
    const began = await run.begin({ atStep: start }); if (!began.started) return { name, steps, end: `Does not start: ${began.reason ?? 'no starting point matches.'}` };
    const note = async (row: StepRow, def: StepDef, waited: string | null, outcome: string | null) => {
      seen.add(def.key); const names = await userNames([row.owner_id]); const events = await query<{ id: number; detail: { results?: ActionResult[] } }>(`select id, detail from wf_event where instance_id = $1 and step_key = $2 and type = 'actions_run' and id > $3 order by id`, [inst!.id, def.key, lastLog]);
      const results = events.flatMap((e) => e.detail.results ?? []); lastLog = Math.max(lastLog, ...events.map((e) => Number(e.id)));
      for (const r of results) if (r.status === 'failed') problems.add(`“${def.title}”: ${r.detail}`);
      steps.push({ key: def.key, title: def.title, phase: phase.get(def.phase) ?? '', round: row.iteration, owner: row.owner_id ? names.get(row.owner_id) ?? null : null, responsible: def.role ? role.get(def.role) ?? null : null, nobody: !row.owner_id && Boolean(row.owner_note), due: row.deadline?.date ?? null, dueConfirmed: row.deadline?.confirmed ?? false, outcome, waited, actions: results.filter((r) => r.status !== 'skipped').map((r) => r.detail) });
    };
    // Steps that the engine finished by itself on the way in are part of the case too.
    const told = new Set<string>();
    for (let turn = 0; run.inst.status === 'active'; turn += 1) {
      if (turn > MOST_STEPS) { problems.add(`${name} loops without ending. Check the steps that lead back: ${steps.slice(-3).map((s) => `“${s.title}”`).join(', ')}.`); return { name, steps, end: 'Stopped: endless loop' }; }
      for (const row of run.rows.values()) { const def = run.def.steps.get(row.step_key)!; if ((row.status === 'done' || (row.status === 'skipped' && row.completed_via === 'record')) && row.available_at && !told.has(`${row.step_key}:${row.iteration}`)) { told.add(`${row.step_key}:${row.iteration}`); await note(row, def, row.status === 'skipped' ? row.skip_reason : null, row.outcome); if (row.status === 'done') for (const b of def.next) if (!row.outcome || b.label === row.outcome) walked.add(edge(def.key, b)); } }
      const row = [...run.rows.values()].find((r) => ['available', 'in_progress', 'blocked'].includes(r.status) && !r.routine); if (!row) break;
      const def = run.def.steps.get(row.step_key)!; const follow = await wayOn(run, row, def, walked, turns); const waited = row.status === 'blocked' ? 'Waits until its condition is met' : null;
      for (const b of follow) { walked.add(edge(def.key, b)); turns.set(edge(def.key, b), (turns.get(edge(def.key, b)) ?? 0) + 1); }
      const outcome = def.kind === 'decision' || def.exclusive ? follow[0]?.label ?? null : null;
      told.add(`${row.step_key}:${row.iteration}`);
      const at = { ...row }; await run.complete(row, def, { via: 'test', actor: systemActor, outcome, follow }); await note({ ...at, status: row.status }, def, waited, outcome);
    }
    for (const row of run.rows.values()) if (row.routine && row.available_at) seen.add(row.step_key);
    const standing = version.body.phases.some((p) => p.mode === 'ongoing' && run.phaseState(p.key).status === 'active');
    return { name, steps, end: run.inst.status === 'completed' ? 'The workflow ends' : standing ? 'The case continues with its ongoing tasks' : 'No step is left' };
  });
}

/** Runs the draft on made-up cases until every path was taken once. Nothing of it is kept but the result. */
async function runTest(agencyId: string, definition: DefinitionRow, version: VersionRow): Promise<DraftTest> {
  const work = version.body.steps.filter((s) => !s.informational); const seen = new Set<string>(); const walked = new Set<string>(); const problems = new Set<string>(); const cases: TestedCase[] = []; const notes: string[] = []; const alone: string[] = [];
  const paths = new Set(work.flatMap((s) => s.next.filter((b) => b.kind !== 'reference').map((b) => edge(s.key, b))));
  const ctx = await systemCtx(agencyId);
  const walk = async (name: string, start?: string) => { const before = seen.size + walked.size; const one = await walkCase(ctx, definition, version, name, start, walked, seen, problems); if (one) cases.push(one); return seen.size + walked.size > before; };
  try {
    await rehearse(async () => {
      // From each beginning, one case after another until a case finds nothing new.
      const from = async (name: string, start?: string) => { for (let n = 1; cases.length < MOST_CASES; n += 1) if (!(await walk(n === 1 ? name : `${name}, path ${n}`, start))) { if (n > 1) cases.pop(); break; } };
      await from('A new case');
      // Phases that a date or a record starts (a renewal, a move between places) are walked from their own first step.
      for (const phase of version.body.phases) for (const entry of phase.entry) if (!seen.has(entry) && work.some((s) => s.key === entry)) await from(`${phase.title}, started on its own`, entry);
      // A starting point that fits only some records is walked from there.
      for (const { step } of version.body.start) if (step && !seen.has(step)) await from(`Starts at “${work.find((s) => s.key === step)?.title ?? step}”`, step);
      // A path that nothing leads to is still tried, and named in the result: a person has to know that no case gets there by itself.
      const led = new Set(work.flatMap((s) => s.next.filter((b) => b.kind !== 'reference').map((b) => b.to)).concat(version.body.start.flatMap((r) => (r.step ? [r.step] : []))));
      for (const step of work) if (!seen.has(step.key) && !led.has(step.key)) { alone.push(step.title); await from(`From “${step.title}”`, step.key); }
      // An answer that the made-up record never gives (the software reads it from the record by itself) is followed from the step it leads to.
      for (const step of work) {
        if (seen.has(step.key)) continue;
        const before = work.find((p) => seen.has(p.key) && p.next.some((b) => b.to === step.key && b.kind !== 'reference')); if (!before) continue;
        const label = before.next.find((b) => b.to === step.key)?.label; await from(label && (before.kind === 'decision' || before.exclusive) ? `“${before.title}” is answered “${label}”` : `After “${before.title}”`, step.key);
      }
    });
  } catch (error) { problems.add(`The test stopped: ${error instanceof Error ? error.message : 'something went wrong.'}`); }
  const missed = work.filter((s) => !seen.has(s.key)); const nobody = new Set(cases.flatMap((c) => c.steps).filter((s) => s.responsible && s.nobody).map((s) => s.responsible!));
  if (cases.length && cases.every((c) => !c.steps.length)) problems.add('No sample case could start. Check the starting points.');
  if (alone.length) notes.push(`Nothing leads to ${alone.map((t) => `“${t}”`).join(', ')}. ${alone.length === 1 ? 'This path was' : 'These paths were'} tested on ${alone.length === 1 ? 'its' : 'their'} own, but no case gets there by itself.`);
  if (missed.length) notes.push(`No path leads to ${count(missed.length, 'step')}: ${missed.slice(0, 5).map((s) => `“${s.title}”`).join(', ')}${missed.length > 5 ? ' and others' : ''}.`);
  for (const who of nobody) notes.push(`No one could be found for ${who}. Their steps would be unassigned.`);
  const open = new Set(cases.flatMap((c) => c.steps).filter((s) => s.due && !s.dueConfirmed).map((s) => s.key)); if (open.size) notes.push(`${count(open.size, 'step')} ${open.size === 1 ? 'has a length that is' : 'have lengths that are'} not confirmed. They show a reminder and no deadline.`);
  return { cases, problems: [...problems], notes, steps: work.length, reached: work.length - missed.length };
}

// ---------- The draft, its test and its approval ----------

interface ApprovalRow { id: string; definition_id: string; version_id: string; version: number; body_hash: string; status: 'waiting' | 'approved' | 'returned' | 'withdrawn'; note: string | null; asked_by: string; asked_by_name: string; asked_at: Date; approver_id: string; approver_name: string; decided_at: Date | null; comment: string | null }
const taskKey = (approvalId: string) => `wf_draft:${approvalId}:approve`;

async function draftOf(ctx: Ctx, definitionId: string): Promise<{ definition: DefinitionRow; draft: VersionRow; hash: string }> {
  const definition = await getDefinition(ctx.agency.id, definitionId);
  const [draft] = await query<VersionRow & { hash: string }>(`select *, md5(body::text) as hash from wf_definition_version where agency_id = $1 and definition_id = $2 and status = 'draft' order by version desc limit 1`, [ctx.agency.id, definitionId]);
  if (!draft) throw badRequest('This workflow has no draft.');
  return { definition, draft, hash: draft.hash };
}
/** Who else may put a workflow in use. */
async function othersWhoMay(ctx: Ctx): Promise<Array<{ id: string; name: string; role: string }>> {
  return query(`select u.id, u.name, r.name as role from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and u.id <> $2 and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [ctx.agency.id, ctx.user.id]);
}
const lastTest = async (agencyId: string, draft: VersionRow) => (await query<{ id: string; body_hash: string; passed: boolean; result: DraftTest; run_at: Date; run_by_name: string }>(`select * from wf_draft_test where agency_id = $1 and version_id = $2 order by run_at desc limit 1`, [agencyId, draft.id]))[0] ?? null;
const lastAsked = async (agencyId: string, draft: VersionRow) => (await query<ApprovalRow>(`select * from wf_draft_approval where agency_id = $1 and version_id = $2 order by asked_at desc limit 1`, [agencyId, draft.id]))[0] ?? null;

async function mustBeReady(definition: DefinitionRow, draft: VersionRow, hash: string): Promise<void> {
  const problems = await problemsOf(definition, draft.body); if (problems.length) throw badRequest(`Fix these first: ${problems.slice(0, 5).join(' ')}`);
  const test = await lastTest(definition.agency_id, draft);
  if (!test || test.body_hash !== hash) throw badRequest(test ? 'The draft changed after its last test. Test it again.' : 'Test the draft on sample cases first.');
  if (!test.passed) throw badRequest(`The test found something to fix: ${test.result.problems.slice(0, 3).join(' ')}`);
}

export interface DraftCheck {
  draft: { version: number; updatedAt: Date; problems: string[] } | null; changes: PartChange[]; comparedWith: number | null;
  test: (DraftTest & { passed: boolean; current: boolean; at: Date; by: string }) | null;
  approval: { id: string; status: ApprovalRow['status']; note: string | null; askedBy: string; askedAt: Date; approver: { id: string; name: string }; decidedAt: Date | null; comment: string | null; current: boolean; mine: boolean; forMe: boolean } | null;
  /** Empty when nobody else may approve: then the person puts it in use alone, and the history says so. */
  approvers: Array<{ id: string; name: string; role: string }>;
}
export async function checkOf(ctx: Ctx, definitionId: string): Promise<DraftCheck> {
  const definition = await getDefinition(ctx.agency.id, definitionId); const approvers = await othersWhoMay(ctx);
  if (!(await query(`select 1 from wf_definition_version where definition_id = $1 and status = 'draft'`, [definition.id])).length) return { draft: null, changes: [], comparedWith: null, test: null, approval: null, approvers };
  const { draft, hash } = await draftOf(ctx, definitionId); const published = definition.published_version ? await getVersion(definition.id, definition.published_version) : null;
  const [test, asked, problems, changes] = await Promise.all([lastTest(ctx.agency.id, draft), lastAsked(ctx.agency.id, draft), problemsOf(definition, draft.body), published ? compareInWords(ctx.agency.id, definition.subject_object, published.body, draft.body) : Promise.resolve([])]);
  return {
    draft: { version: draft.version, updatedAt: draft.updated_at, problems }, changes, comparedWith: published?.version ?? null, approvers,
    test: test && { ...test.result, passed: test.passed, current: test.body_hash === hash, at: test.run_at, by: test.run_by_name },
    approval: asked && { id: asked.id, status: asked.status, note: asked.note, askedBy: asked.asked_by_name, askedAt: asked.asked_at, approver: { id: asked.approver_id, name: asked.approver_name }, decidedAt: asked.decided_at, comment: asked.comment, current: asked.body_hash === hash, mine: asked.asked_by === ctx.user.id, forMe: asked.approver_id === ctx.user.id },
  };
}

const log = (ctx: Ctx, d: DefinitionRow, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'workflow', recordId: d.id, recordLabel: d.name, summary, ip: ctx.ip });
const pageOf = (id: string) => `/setup/workflows/${id}?tab=review`;

export async function testDraft(ctx: Ctx, definitionId: string): Promise<DraftCheck> {
  const { definition, draft, hash } = await draftOf(ctx, definitionId); const problems = await problemsOf(definition, draft.body);
  if (problems.length) throw badRequest(`Fix these before testing: ${problems.slice(0, 5).join(' ')}`);
  const result = await runTest(ctx.agency.id, definition, draft);
  await query(`insert into wf_draft_test (agency_id, definition_id, version_id, body_hash, passed, result, run_at, run_by, run_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ctx.agency.id, definition.id, draft.id, hash, !result.problems.length, JSON.stringify(result), now(), ctx.user.id, ctx.user.name]);
  await log(ctx, definition, `Tested the draft of the workflow ${definition.name} on ${count(result.cases.length, 'made-up case')}${result.problems.length ? `, with ${count(result.problems.length, 'fault')}` : ''}`);
  return checkOf(ctx, definitionId);
}

/** Puts the draft in use without a second person. Only when nobody else in the agency may approve; otherwise somebody is asked. */
export async function publishAlone(ctx: Ctx, definitionId: string, notes?: string | null) {
  const { definition, draft, hash } = await draftOf(ctx, definitionId);
  await mustBeReady(definition, draft, hash);
  if ((await othersWhoMay(ctx)).length) throw forbidden('Someone else must approve a workflow before it’s used. Choose an approver.');
  return publishDraft(ctx.agency.id, definition.id, actorOf(ctx), `${notes?.trim() ? `${notes.trim()} ` : ''}(No one else in the agency could approve it.)`);
}

export async function askApproval(ctx: Ctx, definitionId: string, approverId: string, note: string | null): Promise<DraftCheck> {
  const { definition, draft, hash } = await draftOf(ctx, definitionId);
  if (approverId === ctx.user.id) throw fieldError('approver_id', 'You can’t approve your own workflow. Choose another person.');
  const approver = (await othersWhoMay(ctx)).find((p) => p.id === approverId); if (!approver) throw fieldError('approver_id', 'This person may not approve workflows.');
  await mustBeReady(definition, draft, hash);
  const open = await lastAsked(ctx.agency.id, draft); if (open?.status === 'waiting') { if (open.body_hash === hash && open.approver_id === approverId) throw conflict(`${open.approver_name} was already asked.`); await endAsking(ctx, open, 'withdrawn', null); }
  const [row] = await query<{ id: string }>(`insert into wf_draft_approval (agency_id, definition_id, version_id, version, body_hash, note, asked_by, asked_by_name, asked_at, approver_id, approver_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [ctx.agency.id, definition.id, draft.id, draft.version, hash, note, ctx.user.id, ctx.user.name, now(), approver.id, approver.name]);
  await createTask(ctx, { subject: `Review the workflow “${definition.name}”`, short: 'Review a workflow', about: definition.name, assignee_id: approver.id, description: `${ctx.user.name} changed this workflow and asks you to approve version ${draft.version}.${note ? ` ${note}` : ''} It is not used for any case until you do. Open it under Admin, Workflows.`, type: 'review', source: 'workflow_setup', source_key: taskKey(row!.id) });
  await notify(ctx, approver.id, `Review the workflow “${definition.name}”`, `${ctx.user.name} asks you to approve version ${draft.version}.`, pageOf(definition.id));
  await log(ctx, definition, `Asked ${approver.name} to approve version ${draft.version} of the workflow ${definition.name}`);
  return checkOf(ctx, definitionId);
}

async function endAsking(ctx: Ctx, row: ApprovalRow, status: ApprovalRow['status'], comment: string | null): Promise<void> {
  const [done] = await query(`update wf_draft_approval set status = $2, decided_at = $3, comment = $4 where id = $1 and status = 'waiting' returning id`, [row.id, status, now(), comment]);
  if (!done) throw conflict('Someone else already answered this. The page now shows the answer.');
  await closeTask(await systemCtx(ctx.agency.id), taskKey(row.id));
}

export async function decideDraft(ctx: Ctx, definitionId: string, approve: boolean, comment: string | null): Promise<DraftCheck & { published: { version: number; runningOnOlder: number } | null }> {
  const { definition, draft, hash } = await draftOf(ctx, definitionId); const asked = await lastAsked(ctx.agency.id, draft);
  if (!asked || asked.status !== 'waiting') throw badRequest('No one is currently asked to approve this draft.');
  if (asked.approver_id !== ctx.user.id) throw forbidden(`${asked.approver_name} was asked to approve this workflow.`);
  if (asked.asked_by === ctx.user.id) throw forbidden('You can’t approve your own workflow.');
  if (!approve && !comment) throw fieldError('comment', 'Describe what needs to change.');
  if (approve) {
    if (asked.body_hash !== hash) throw conflict('The draft changed after you were asked. The author must test it and ask again.');
    await mustBeReady(definition, draft, hash);
  }
  await endAsking(ctx, asked, approve ? 'approved' : 'returned', comment);
  const published = approve ? await publishDraft(ctx.agency.id, definition.id, actorOf(ctx), `${asked.note ? `${asked.note} ` : ''}(Changed by ${asked.asked_by_name}, approved by ${ctx.user.name}.)`) : null;
  if (!approve) await log(ctx, definition, `Sent version ${draft.version} of the workflow ${definition.name} back to ${asked.asked_by_name}`);
  await notify(ctx, asked.asked_by, approve ? `The workflow “${definition.name}” is approved` : `The workflow “${definition.name}” was sent back`, approve ? `Version ${draft.version} is in use for new cases.` : `${ctx.user.name} asks for a change.`, pageOf(definition.id));
  return { ...(await checkOf(ctx, definitionId)), published };
}

/** Ends an open question when the draft it was about is changed or thrown away. */
export async function withdrawFor(ctx: Ctx, definitionId: string, onlyIfChanged = false): Promise<void> {
  const rows = await query<ApprovalRow & { hash: string | null }>(`select a.*, (select md5(v.body::text) from wf_definition_version v where v.id = a.version_id) as hash from wf_draft_approval a where a.agency_id = $1 and a.definition_id = $2 and a.status = 'waiting'`, [ctx.agency.id, definitionId]);
  const definition = rows.length ? await getDefinition(ctx.agency.id, definitionId) : null;
  for (const row of rows) {
    if (onlyIfChanged && row.hash === row.body_hash) continue;
    await endAsking(ctx, row, 'withdrawn', null);
    await notify(ctx, row.approver_id, `No approval needed now: “${definition!.name}”`, `${ctx.user.name} is still changing the workflow.`, pageOf(definitionId));
  }
}

const which = { definition_id: z.uuid().describe('The workflow') };
defineAction({ name: 'show_workflow_draft_check', title: 'Show the review of a workflow draft', description: 'What a workflow draft changes, the result of its test on made-up cases, who was asked to approve it and who may.', effect: 'read', permission: ['setup.customize'], input: z.object(which), run: (ctx, i) => checkOf(ctx, i.definition_id) });
defineAction({ name: 'test_workflow_draft', title: 'Test a workflow draft', description: 'Runs the draft on made-up cases along every path and keeps the result. No real case, task or message is touched.', effect: 'draft', permission: ['setup.customize'], input: z.object(which), run: (ctx, i) => testDraft(ctx, i.definition_id) });
defineAction({ name: 'ask_workflow_approval', title: 'Ask for approval of a workflow', description: 'Asks one named person to approve the tested draft. Their approval puts it in use for new cases.', effect: 'change', permission: ['setup.customize'],
  input: z.object({ ...which, approver_id: z.string().min(1, 'Approver is required.').describe('The person who approves'), note: z.string().trim().max(1000).nullish().describe('What changed and why') }), run: (ctx, i) => askApproval(ctx, i.definition_id, i.approver_id, i.note || null) });
defineAction({ name: 'withdraw_workflow_approval', title: 'Withdraw the approval request', description: 'Takes back the open request, so that the draft can be changed.', effect: 'change', permission: ['setup.customize'], input: z.object(which), run: async (ctx, i) => { await withdrawFor(ctx, i.definition_id); return checkOf(ctx, i.definition_id); } });
defineAction({ name: 'decide_workflow_draft', title: 'Approve a workflow or send it back', description: 'The person who was asked approves the draft, which puts it in use for new cases, or sends it back with what has to change.', effect: 'final', permission: ['setup.customize'],
  input: z.object({ ...which, approve: z.boolean().describe('Yes approves it, no sends it back'), comment: z.string().trim().max(1000).nullish().describe('What has to change, required when it is sent back') }), run: (ctx, i) => decideDraft(ctx, i.definition_id, i.approve, i.comment || null) });
