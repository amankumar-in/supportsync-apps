// Changes of outside rules: what changes, when, whom it touches, and handing it out to agencies after a second person approved it.
// Found, source opened, confirmed by somebody else, the work done, agencies told, done. Which agencies a change touches is worked out from their programs, plans and
// counties each time, never kept. Precedents: RegScan and Thomson Reuters Regulatory Intelligence (a horizon by date with an owner), Vanta's tasks (owner and due date).
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { planById, PLANS, programByKey, PROGRAMS } from '../registry.js';
import { approvalKind, askApproval, openApprovals, type Decider } from './approvals.js';
import { agencyFacts, counties, placeOf, programType, worksWith, type AgencyFacts } from './profile-places.js';
import { SEED_CHANGES, SEED_WATCHES } from './rule-changes-seed.js';
import { isUsState } from './us-states.js';
import { addWaiting, groupByDay, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_change (id uuid primary key default gen_random_uuid(), seed_key text unique, title text not null, what text not null, was text, becomes text, publisher text not null, source_title text not null, source_link text, found_on date not null, effective_on date, effective_note text,
     state text not null default 'found', programs text[] not null default '{}', plans text[] not null default '{}', counties text[] not null default '{}', certainty text not null, review text not null default 'rules', owner_id text, reviewer_id text, checked_by text, checked_by_name text, checked_at timestamptz,
     confirmed_by_name text, confirmed_at timestamptz, told_by_name text, told_at timestamptz, closed_by_name text, closed_at timestamptz, closed_reason text, created_by_name text not null, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create index if not exists pc_change_state_idx on pc_change (state, effective_on)`,
  `create table if not exists pc_change_task (id uuid primary key default gen_random_uuid(), change_id uuid not null references pc_change(id) on delete cascade, kind text not null, title text not null, owner_id text, due_on date, done_at timestamptz, done_by_name text, created_at timestamptz not null)`,
  `create table if not exists pc_change_event (id bigserial primary key, change_id uuid not null references pc_change(id) on delete cascade, at timestamptz not null, by_name text not null, what text not null)`,
  `create table if not exists pc_watch (id uuid primary key default gen_random_uuid(), publisher text not null, title text not null, link text not null, owner_id text, every_days integer not null, last_looked_on date, last_looked_by text, last_result text, created_on date not null, ended_at timestamptz)`,
  // The same lists serve the lookout for new states (states-findings.ts): what is looked at for an opening there is kept apart from what is looked at for a rule.
  `alter table pc_watch add column if not exists purpose text not null default 'rule'`, `alter table pc_watch add column if not exists us_state text`,
  `alter table pc_change add column if not exists kind text not null default 'rule'`, `alter table pc_change add column if not exists us_state text`,
);

export type ChangeState = 'found' | 'checking' | 'confirmed' | 'handed_out' | 'done' | 'not_for_us';
const OPEN: ChangeState[] = ['found', 'checking', 'confirmed', 'handed_out'];
/** What has to be done for a change, and the page where that kind of work is done. */
export const TASK_KINDS = { rule: { label: 'Change a rule value', to: '/console/plan-profiles' }, form: { label: 'Change a form', to: '/console/plan-forms' }, workflow: { label: 'Change a workflow', to: '/console/packs' }, codes: { label: 'Change a code list', to: '/console/controls' }, tell: { label: 'Tell agencies', to: '/console/announcements' } } as const;
type TaskKind = keyof typeof TASK_KINDS;
export interface Change { id: string; seed_key: string | null; title: string; what: string; was: string | null; becomes: string | null; publisher: string; source_title: string; source_link: string | null; found_on: string; effective_on: string | null; effective_note: string | null; state: ChangeState; programs: string[]; plans: string[]; counties: string[]; certainty: 'document' | 'excerpt'; review: 'rules' | 'clinical'; owner_id: string | null; reviewer_id: string | null; checked_by: string | null; checked_by_name: string | null; checked_at: Date | null; confirmed_by_name: string | null; confirmed_at: Date | null; told_by_name: string | null; told_at: Date | null; closed_by_name: string | null; closed_at: Date | null; closed_reason: string | null; created_by_name: string; created_at: Date }
interface Task { id: string; change_id: string; kind: TaskKind; title: string; owner_id: string | null; due_on: string | null; done_at: Date | null; done_by_name: string | null }
interface Watch { id: string; publisher: string; title: string; link: string; owner_id: string | null; us_state: string | null; every_days: number; last_looked_on: string | null; last_looked_by: string | null; last_result: 'nothing' | 'change' | null; created_on: string }
/** Only rules: an opportunity in another state is never confirmed, announced or handed out from here, because nothing on these pages can find it. */
const SELECT = `select c.*, c.found_on::text as found_on, c.effective_on::text as effective_on from (select * from pc_change where kind = 'rule') c`;
const today = () => dayIn(DEFAULT_ZONE, now());
type Q = typeof query;

/** Once, while the lists have never held anything: what we know of today. Nothing in them is ever deleted, so they never fill twice. */
export async function ensureChanges(): Promise<void> {
  const [has] = await query<{ changes: boolean; watches: boolean }>(`select exists (select 1 from pc_change where kind = 'rule') as changes, exists (select 1 from pc_watch where purpose = 'rule') as watches`); if (has!.changes && has!.watches) return;
  await transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext('pc_change'))`); const at = now(); const by = 'SupportSync, shipped';
    if (!(await q(`select 1 from pc_change where kind = 'rule' limit 1`)).length) for (const c of SEED_CHANGES) {
      const [made] = await q<{ id: string }>(`insert into pc_change (seed_key, title, what, was, becomes, publisher, source_title, source_link, found_on, effective_on, effective_note, programs, certainty, review, created_by_name, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16) returning id`, [c.key, c.title, c.what, c.before, c.after, c.publisher, c.source, c.link, '2026-12-27', c.on, c.note, c.programs, c.certainty, c.review, by, at]);
      if (c.task) await q(`insert into pc_change_task (change_id, kind, title, created_at) values ($1,'form',$2,$3)`, [made!.id, c.task, at]);
    }
    if (!(await q(`select 1 from pc_watch where purpose = 'rule' limit 1`)).length) for (const w of SEED_WATCHES) await q(`insert into pc_watch (publisher, title, link, every_days, created_on) values ($1,$2,$3,$4,$5)`, [w.publisher, w.title, w.link, w.days, today()]);
  });
}

// ---------- Reading ----------
const CONFIRM_KIND = 'rule_change_confirm';
/** What a second person confirms. When any of it changes meanwhile, their confirmation would be about something else. */
const factsOf = (c: Change): string => createHash('sha256').update(JSON.stringify([c.title, c.what, c.was, c.becomes, c.publisher, c.source_title, c.source_link, c.effective_on, c.effective_note, c.programs, c.plans, c.counties, c.checked_at])).digest('hex').slice(0, 24);
const waitsFor = async () => new Map((await openApprovals(CONFIRM_KIND)).map((a) => [(a.payload as { id: string }).id, { id: a.id, by: a.asked_by_name }]));
/** Everybody who may take work on here. An Operator of one agency has no part in what belongs to all. */
export const people = async (): Promise<Array<{ value: string; label: string }>> => (await query<{ id: string; name: string }>(`select u.id, u.name from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.scope_agency_id is null and (o.ends_on is null or o.ends_on >= $1) and (a.role = 'admin' or 'readiness.manage' = any(o.keys)) order by u.name`, [today()])).map((p) => ({ value: p.id, label: p.name }));

export interface Touched { id: string; name: string; /** The change names counties, and this agency has none on record. */ unsure: boolean }
/** Which agencies a change concerns. A change that names no program, plan or county concerns all of them. */
export function touches(facts: AgencyFacts[], c: Pick<Change, 'programs' | 'plans' | 'counties'>): Touched[] {
  const types = c.programs.map(programType);
  return facts.flatMap((a) => {
    if (types.length && !types.some((t) => a.programs.some((p) => p.type === t) || a.cells.some((x) => x.type === t))) return []; if (c.plans.length && !c.plans.some((p) => worksWith(a, p))) return [];
    const unsure = c.counties.length > 0 && !a.counties.length; return !c.counties.length || unsure || c.counties.some((x) => a.counties.includes(x)) ? [{ id: a.id, name: a.name, unsure }] : [];
  });
}
const scopeWords = (c: Pick<Change, 'programs' | 'plans' | 'counties'>) => [...c.programs.map((p) => programByKey(p)?.name ?? p), ...c.plans.map((p) => planById(p)?.shortName ?? p), ...c.counties.map((k) => placeOf(k)?.name ?? k)];
const brief = (c: Change, names: Map<string, string>, facts: AgencyFacts[], waits: Awaited<ReturnType<typeof waitsFor>>) => ({ id: c.id, title: c.title, publisher: c.publisher, state: c.state, effectiveOn: c.effective_on, effectiveNote: c.effective_note, certainty: c.certainty, confirmed: Boolean(c.confirmed_at), waits: waits.has(c.id), owner: c.owner_id ? names.get(c.owner_id) ?? null : null, scope: scopeWords(c), agencies: touches(facts, c).length, open: OPEN.includes(c.state) });
export type ChangeBrief = ReturnType<typeof brief>;

export type Purpose = 'rule' | 'opportunity';
/** The public pages that somebody looks at, with the day of the next look. */
export async function watchList(purpose: Purpose) {
  const [rows, who] = await Promise.all([query<Watch>(`select id, publisher, title, link, owner_id, us_state, every_days, last_looked_on::text, last_looked_by, last_result, created_on::text from pc_watch where ended_at is null and purpose = $1 order by publisher, title`, [purpose]), people()]); const names = new Map(who.map((p) => [p.value, p.label])); const day = today();
  return rows.map((w) => { const due = addDays(w.last_looked_on ?? w.created_on, w.last_looked_on ? w.every_days : 0); return { id: w.id, publisher: w.publisher, title: w.title, link: w.link, usState: w.us_state, ownerId: w.owner_id, owner: w.owner_id ? names.get(w.owner_id) ?? null : null, every: w.every_days, lastOn: w.last_looked_on, lastBy: w.last_looked_by, lastResult: w.last_result, due, late: due < day }; });
}
async function list(o: Operator) {
  await ensureChanges(); const [rows, who, facts, waits, watches] = await Promise.all([query<Change>(`${SELECT} order by c.effective_on nulls last, c.title`), people(), agencyFacts(o), waitsFor(), watchList('rule')]);
  const names = new Map(who.map((p) => [p.value, p.label])); const day = today();
  return { today: day, soon: addDays(day, 120), changes: rows.map((c) => brief(c, names, facts, waits)), people: who, watches };
}
const load = async (id: string, q: Q = query): Promise<Change> => { const [c] = await q<Change>(`${SELECT} where c.id = $1`, [z.uuid().safeParse(id).success ? id : null]); if (!c) throw notFound('Rule change'); return c; };
async function detail(o: Operator, id: string) {
  await ensureChanges(); const c = await load(id); const [who, facts, waits, tasks, events] = await Promise.all([people(), agencyFacts(o), waitsFor(), query<Task>(`select id, change_id, kind, title, owner_id, due_on::text, done_at, done_by_name from pc_change_task where change_id = $1 order by done_at nulls first, due_on nulls last, created_at`, [c.id]), query<{ at: Date; by_name: string; what: string }>(`select at, by_name, what from pc_change_event where change_id = $1 order by id desc limit 100`, [c.id])]);
  const names = new Map(who.map((p) => [p.value, p.label]));
  return { ...brief(c, names, facts, waits), what: c.what, was: c.was, becomes: c.becomes, sourceTitle: c.source_title, sourceLink: c.source_link, foundOn: c.found_on, foundBy: c.created_by_name, review: c.review, ownerId: c.owner_id, reviewerId: c.reviewer_id, reviewer: c.reviewer_id ? names.get(c.reviewer_id) ?? null : null, programs: c.programs, plans: c.plans, counties: c.counties, scope: scopeWords(c),
    checkedBy: c.checked_by_name, checkedAt: c.checked_at, confirmedBy: c.confirmed_by_name, confirmedAt: c.confirmed_at, toldBy: c.told_by_name, toldAt: c.told_at, closedBy: c.closed_by_name, closedAt: c.closed_at, closedReason: c.closed_reason, waiting: waits.get(c.id) ?? null, today: today(),
    profiles: [...c.plans, ...c.counties].map((k) => ({ key: k, name: placeOf(k)?.short ?? k })), touched: touches(facts, c), people: who, kinds: Object.entries(TASK_KINDS).map(([value, k]) => ({ value, label: k.label })),
    tasks: tasks.map((t) => ({ id: t.id, kind: t.kind, kindLabel: TASK_KINDS[t.kind].label, to: t.kind === 'rule' && c.plans.length + c.counties.length === 1 ? `/console/plan-profiles/${[...c.plans, ...c.counties][0]}` : TASK_KINDS[t.kind].to, title: t.title, ownerId: t.owner_id, owner: t.owner_id ? names.get(t.owner_id) ?? null : null, dueOn: t.due_on, doneAt: t.done_at, doneBy: t.done_by_name })), events };
}
/** For the search and the playbooks: every change that is not settled, the nearest first. */
export async function openRuleChanges(): Promise<Array<{ id: string; title: string; state: ChangeState; publisher: string; effectiveOn: string | null; confirmed: boolean; to: string }>> {
  await ensureChanges(); return (await query<Change>(`${SELECT} where c.state = any($1) order by c.effective_on nulls last, c.title`, [OPEN])).map((c) => ({ id: c.id, title: c.title, state: c.state, publisher: c.publisher, effectiveOn: c.effective_on, confirmed: Boolean(c.confirmed_at), to: `/console/rule-changes/${c.id}` }));
}
/** The open changes that name this plan or county, for its profile. */
export async function changesNaming(key: string): Promise<Array<{ id: string; title: string; effectiveOn: string | null; state: ChangeState }>> { await ensureChanges(); return (await query<Change>(`${SELECT} where c.state = any($1) and ($2 = any(c.plans) or $2 = any(c.counties)) order by c.effective_on nulls last`, [OPEN, key])).map((c) => ({ id: c.id, title: c.title, effectiveOn: c.effective_on, state: c.state })); }

// ---------- Changing ----------
const happened = (q: Q, id: string, o: Pick<Operator, 'user'>, what: string) => q(`insert into pc_change_event (change_id, at, by_name, what) values ($1,$2,$3,$4)`, [id, now(), o.user.name, what]);
/** One step at a time on a change, with the row held, so that two people cannot take it two ways at once. */
async function step(o: Operator, id: string, action: string, run: (c: Change, q: Q) => Promise<{ what: string; after?: unknown; reason?: string | null }>): Promise<void> {
  const done = await transaction(async (q) => { await load(id, q); await q(`select 1 from pc_change where id = $1 for update`, [id]); const c = await load(id, q); const r = await run(c, q); await q(`update pc_change set updated_at = $2 where id = $1`, [id, now()]); await happened(q, id, o, r.what); return { ...r, title: c.title }; });
  await consoleAudit(o, { action: `rule_change.${action}`, area: 'readiness', target: id, summary: `${done.title}: ${done.what}`, after: done.after, reason: done.reason ?? null });
}
const notWaiting = async (id: string) => { if ((await waitsFor()).has(id)) throw conflict('This change waits for approval. Take that request back first.'); };
const mustBe = (c: Change, states: ChangeState[], why: string) => { if (!states.includes(c.state)) throw conflict(why); };
const isPerson = async (id: string | null | undefined, field: string) => { if (id && !(await people()).some((p) => p.value === id)) throw fieldError(field, 'Choose an Operator.'); };

const day = z.iso.date('Enter a date.').nullish().transform((v) => v || null); const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null); const need = (label: string, max: number) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max);
const link = z.union([z.literal(''), z.url({ protocol: /^https?$/, error: 'Enter a web address.' }).max(600)]).nullish().transform((v) => v || null); const person = z.string().max(80).nullish().transform((v) => v || null);
const keysOf = (label: string, known: () => string[]) => z.array(z.string().max(60)).max(80).default([]).transform((v) => [...new Set(v)]).refine((v) => v.every((k) => known().includes(k)), `Choose ${label} from the list.`);
const Facts = z.object({ title: need('Title', 200), what: need('What changes', 2000), was: text(1000), becomes: text(1000), publisher: need('Publisher', 120), source_title: need('Source', 300), source_link: link, effective_on: day, effective_note: text(500), certainty: z.enum(['document', 'excerpt'], 'How sure is required.'), review: z.enum(['rules', 'clinical']).default('rules'),
  programs: keysOf('programs', () => PROGRAMS.map((p) => p.key)), plans: keysOf('health plans', () => PLANS.map((p) => p.id)), counties: keysOf('counties', () => counties().map((c) => c.key)) });
type Facts = z.infer<typeof Facts>; const COLS = ['title', 'what', 'was', 'becomes', 'publisher', 'source_title', 'source_link', 'effective_on', 'effective_note', 'certainty', 'review', 'programs', 'plans', 'counties'] as const;

async function create(o: Operator, f: Facts, watchId: string | null): Promise<string> {
  const id = await transaction(async (q) => {
    const [made] = await q<{ id: string }>(`insert into pc_change (${COLS.join(', ')}, found_on, created_by_name, created_at, updated_at, owner_id) values (${COLS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLS.length + 1}, $${COLS.length + 2}, $${COLS.length + 3}, $${COLS.length + 3}, $${COLS.length + 4}) returning id`, [...COLS.map((k) => f[k]), today(), o.user.name, now(), o.user.id]);
    await happened(q, made!.id, o, 'Found'); if (watchId) await looked(q, o, watchId, 'change'); return made!.id;
  });
  await consoleAudit(o, { action: 'rule_change.add', area: 'readiness', target: id, summary: `Added the rule change “${f.title}”.`, after: f }); return id;
}
export async function looked(q: Q, o: Operator, id: string, result: 'nothing' | 'change'): Promise<string> { const [w] = await q<{ title: string }>(`update pc_watch set last_looked_on = $2, last_looked_by = $3, last_result = $4 where id = $1 and ended_at is null returning title`, [id, today(), o.user.name, result]); if (!w) throw notFound('Source'); return w.title; }

/** Whoever checked the source cannot also confirm it, and a named reviewer is the only one who can. A reviewer who left no longer holds it up. */
const barred = async (o: Decider, c: Change): Promise<string | null> => {
  if (c.checked_by === o.user.id) return 'You checked the source. Somebody else has to confirm it.'; if (!c.reviewer_id || c.reviewer_id === o.user.id) return null;
  const who = (await people()).find((x) => x.value === c.reviewer_id)?.label; return who ? `${who} is the reviewer of this change and has to confirm it.` : null;
};
approvalKind<{ id: string; facts: string }>(CONFIRM_KIND, { label: 'Outside rule change', needs: 'readiness.manage', mayDecide: async (o, p) => { const [c] = await query<Change>(`${SELECT} where c.id = $1`, [p.id]); return c ? barred(o, c) : null; }, apply: async (p, approver) => {
  await step(approver, p.id, 'confirm', async (c, q) => {
    mustBe(c, ['checking'], 'This change is not being checked any more.'); if (factsOf(c) !== p.facts) throw conflict('The change was edited after this was asked. Ask for approval again.');
    // Asked again with the row held: the reviewer may have changed a moment ago.
    const why = await barred(approver, c); if (why) throw conflict(why);
    await q(`update pc_change set state = 'confirmed', confirmed_by_name = $2, confirmed_at = $3 where id = $1`, [c.id, approver.user.name, now()]); return { what: 'Confirmed' };
  });
  return 'The change is confirmed.';
} });

/** For the announcement page: a message about this change went out to agencies. */
export async function changeTold(o: Operator, id: string): Promise<void> { await step(o, id, 'told', async (c, q) => { mustBe(c, ['confirmed', 'handed_out'], 'Only a confirmed change is announced.'); await q(`update pc_change set state = 'handed_out', told_by_name = $2, told_at = $3 where id = $1`, [c.id, o.user.name, now()]); return { what: 'Agencies told' }; }); }

// ---------- What waits ----------
addWaiting('rule-changes', { needs: 'readiness.manage', read: async (o) => {
  if (o.scopeAgencyId) return []; await ensureChanges(); const at = today(); const rows = await query<Change>(`${SELECT} where c.state = any($1) order by c.effective_on nulls last`, [OPEN]); const who = new Map((await people()).map((p) => [p.value, p.label])); const out: Waiting[] = [];
  const near = rows.filter((c) => c.effective_on && c.effective_on <= addDays(at, 60));
  for (const c of near) {
    const due = c.effective_on!; const owner = c.owner_id ? who.get(c.owner_id) ?? null : null; const link = { key: `rule-change:${c.id}`, to: `/console/rule-changes/${c.id}`, owner, ownerId: owner ? c.owner_id : null }; const stands = owner ? c.confirmed_at ? 'Confirmed, work open' : 'Not confirmed' : 'Nobody is assigned';
    // It was over before anybody here knew of it. Nobody is late with it, so it carries no due date: the question is only whether it was dealt with.
    if (due < c.found_on) { out.push({ ...link, group: 'now', title: `Check whether this is handled: ${c.title}`, why: `Took effect ${usDay(due)}, before it was found. ${stands}`, tone: 'warn' }); continue; }
    // With nobody on it a month is already short, so it is for now until somebody takes it.
    const past = due < at; out.push({ ...link, group: !owner && due <= addDays(at, 30) ? 'now' : groupByDay(due, at), title: `${c.title}: ${past ? 'date passed' : 'coming'}`, why: `${past ? 'Took effect' : 'Takes effect'} ${usDay(due)}. ${stands}`, due, tone: past ? 'bad' : due <= addDays(at, 7) || !owner ? 'warn' : null });
  }
  const nobody = rows.filter((c) => !near.includes(c) && (!c.owner_id || !who.has(c.owner_id))); if (nobody.length) out.push({ key: 'rule-change:nobody', group: 'later', title: `${count(nobody.length, 'later rule change has', 'later rule changes have')} nobody assigned`, why: nobody.slice(0, 3).map((c) => c.title).join('; '), to: '/console/rule-changes' });
  const old = await query<{ title: string }>(`select title from pc_watch where purpose = 'rule' and ended_at is null and coalesce(last_looked_on, created_on) <= $1 order by title`, [addDays(at, -90)]);
  if (old.length) out.push({ key: 'rule-change:sources', group: 'now', title: `${count(old.length, 'source was', 'sources were')} not looked at for 90 days`, why: old.slice(0, 3).map((w) => w.title).join('; '), to: '/console/rule-changes?view=sources', tone: 'warn' });
  return out;
} });

type P = { Params: Record<string, string> };
export async function ruleChangeRoutes(app: FastifyInstance): Promise<void> {
  const ROOT = '/api/console/rule-changes';
  const may = async (request: FastifyRequest): Promise<Operator> => { const o = await requireOperator(request, 'readiness.manage'); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  const uuid = (v: string | undefined, what = 'Rule change') => { const r = z.uuid().safeParse(v); if (!r.success) throw notFound(what); return r.data; };
  app.get(ROOT, async (request) => list(await requireOperator(request)));
  app.get<P>(`${ROOT}/:id`, async (request) => detail(await requireOperator(request), uuid(request.params.id)));
  app.post(ROOT, async (request, reply) => { const o = await may(request); const b = Facts.extend({ watch_id: z.uuid().nullish() }).parse(request.body); const { watch_id, ...f } = b; await ensureChanges(); return reply.code(201).send({ id: await create(o, f, watch_id ?? null) }); });
  app.put<P>(`${ROOT}/:id`, async (request) => {
    const o = await may(request); const id = uuid(request.params.id); const f = Facts.parse(request.body); await notWaiting(id);
    // What was confirmed was this text. With another text it has to be checked and confirmed again.
    await step(o, id, 'edit', async (c, q) => { mustBe(c, OPEN, 'This change is closed. Open it again first.'); const again = c.state === 'confirmed' || c.state === 'handed_out'; const before = c as unknown as Record<string, unknown>; const changed = COLS.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(f[k] ?? null)); if (!changed.length) throw badRequest('Nothing was changed.');
      await q(`update pc_change set ${COLS.map((k, i) => `${k} = $${i + 2}`).join(', ')}${again ? `, state = 'checking', confirmed_by_name = null, confirmed_at = null, checked_by = null, checked_by_name = null, checked_at = null` : ''} where id = $1`, [id, ...COLS.map((k) => f[k])]); return { what: again ? 'Edited. It has to be confirmed again' : 'Edited', after: Object.fromEntries(changed.map((k) => [k, f[k]])) }; });
    return { ok: true };
  });
  app.post<P>(`${ROOT}/:id/people`, async (request) => {
    const o = await may(request); const id = uuid(request.params.id); const b = z.object({ owner_id: person, reviewer_id: person }).parse(request.body); await isPerson(b.owner_id, 'owner_id'); await isPerson(b.reviewer_id, 'reviewer_id'); if (b.owner_id && b.owner_id === b.reviewer_id) throw fieldError('reviewer_id', 'Choose somebody else as reviewer.');
    await step(o, id, 'people', async (c, q) => { mustBe(c, OPEN, 'This change is closed. Open it again first.'); await q(`update pc_change set owner_id = $2, reviewer_id = $3 where id = $1`, [id, b.owner_id, b.reviewer_id]); return { what: 'Changed who works on it', after: b }; }); return { ok: true };
  });
  app.post<P>(`${ROOT}/:id/checked`, async (request) => {
    const o = await may(request); const id = uuid(request.params.id); const b = z.object({ effective_on: day, effective_note: text(500), source_title: need('Source', 300), source_link: link }).parse(request.body); await notWaiting(id); if (!b.effective_on && !b.effective_note) throw fieldError('effective_note', 'Enter the effective date, or a note why there is none.');
    await step(o, id, 'checked', async (c, q) => { mustBe(c, ['found', 'checking'], 'This change is past this step.'); await q(`update pc_change set state = 'checking', certainty = 'document', effective_on = $2, effective_note = $3, source_title = $4, source_link = $5, checked_by = $6, checked_by_name = $7, checked_at = $8, owner_id = coalesce(owner_id, $6) where id = $1`, [id, b.effective_on, b.effective_note, b.source_title, b.source_link, o.user.id, o.user.name, now()]); return { what: 'Read in the source document', after: b }; }); return { ok: true };
  });
  app.post<P>(`${ROOT}/:id/ask`, async (request) => {
    const o = await may(request); const c = await load(uuid(request.params.id)); await notWaiting(c.id); if (c.state !== 'checking' || !c.checked_at) throw conflict('Read the source document first.'); if (c.reviewer_id === o.user.id) throw conflict('You are the reviewer, so somebody else has to ask. Then you can confirm it.');
    const all = touches(await agencyFacts(null), c); return askApproval(o, { kind: CONFIRM_KIND, title: `Confirm: ${c.title}`, summary: `${c.what} Source: ${c.publisher}, ${c.source_title}. Read by ${c.checked_by_name}.`, payload: { id: c.id, facts: factsOf(c) }, reach: all.length, changes: [{ what: c.effective_on ? `From ${usDay(c.effective_on)}` : c.effective_note ?? 'No date', before: c.was, after: c.becomes ?? c.what }, ...(c.source_link ? [{ what: 'Link', after: c.source_link }] : [])] });
  });
  app.post<P>(`${ROOT}/:id/told`, async (request) => { const o = await may(request); await changeTold(o, uuid(request.params.id)); return { ok: true }; });
  app.post<P>(`${ROOT}/:id/done`, async (request) => {
    const o = await may(request); const facts = await agencyFacts(null); await step(o, uuid(request.params.id), 'done', async (c, q) => { mustBe(c, ['confirmed', 'handed_out'], 'Only a confirmed change can be finished.'); const [open] = await q<{ n: number }>(`select count(*)::int as n from pc_change_task where change_id = $1 and done_at is null`, [c.id]); if (open!.n) throw conflict(`${count(open!.n, 'task is', 'tasks are')} still open.`); if (c.state === 'confirmed' && touches(facts, c).length) throw conflict('Tell the agencies first.');
      await q(`update pc_change set state = 'done', closed_by_name = $2, closed_at = $3 where id = $1`, [c.id, o.user.name, now()]); return { what: 'Done' }; }); return { ok: true };
  });
  app.post<P>(`${ROOT}/:id/not-for-us`, async (request) => { const o = await may(request); const id = uuid(request.params.id); const { reason } = z.object({ reason: need('Reason', 500) }).parse(request.body); await notWaiting(id); await step(o, id, 'not_for_us', async (c, q) => { mustBe(c, OPEN, 'This change is closed already.'); await q(`update pc_change set state = 'not_for_us', closed_by_name = $2, closed_at = $3, closed_reason = $4 where id = $1`, [id, o.user.name, now(), reason]); return { what: `Not for us: ${reason}`, reason }; }); return { ok: true }; });
  app.post<P>(`${ROOT}/:id/reopen`, async (request) => { const o = await may(request); const id = uuid(request.params.id); await step(o, id, 'reopen', async (c, q) => { mustBe(c, ['done', 'not_for_us'], 'This change is open.'); await q(`update pc_change set state = 'found', checked_by = null, checked_by_name = null, checked_at = null, confirmed_by_name = null, confirmed_at = null, told_by_name = null, told_at = null, closed_by_name = null, closed_at = null, closed_reason = null where id = $1`, [id]); return { what: 'Opened again' }; }); return { ok: true }; });

  const TaskBody = z.object({ kind: z.enum(Object.keys(TASK_KINDS) as [TaskKind, ...TaskKind[]], 'Type is required.'), title: need('Task', 200), owner_id: person, due_on: day });
  app.post<P>(`${ROOT}/:id/tasks`, async (request, reply) => { const o = await may(request); const id = uuid(request.params.id); const b = TaskBody.parse(request.body); await isPerson(b.owner_id, 'owner_id'); await step(o, id, 'task', async (c, q) => { mustBe(c, OPEN, 'This change is closed. Open it again first.'); await q(`insert into pc_change_task (change_id, kind, title, owner_id, due_on, created_at) values ($1,$2,$3,$4,$5,$6)`, [id, b.kind, b.title, b.owner_id, b.due_on, now()]); return { what: `Task added: ${b.title}`, after: b }; }); return reply.code(201).send({ ok: true }); });
  const onTask = async (request: FastifyRequest<P>, action: string, run: (t: Task, q: Q, o: Operator) => Promise<string>) => { const o = await may(request); const id = uuid(request.params.id); const taskId = uuid(request.params.task, 'Task'); await step(o, id, action, async (c, q) => { mustBe(c, OPEN, 'This change is closed. Open it again first.'); const [t] = await q<Task>(`select id, change_id, kind, title, owner_id, due_on::text, done_at, done_by_name from pc_change_task where id = $1 and change_id = $2`, [taskId, id]); if (!t) throw notFound('Task'); return { what: await run(t, q, o) }; }); return { ok: true }; };
  app.put<P>(`${ROOT}/:id/tasks/:task`, async (request) => { await may(request); const b = TaskBody.parse(request.body); await isPerson(b.owner_id, 'owner_id'); return onTask(request, 'task_edit', async (t, q) => { await q(`update pc_change_task set kind = $2, title = $3, owner_id = $4, due_on = $5 where id = $1`, [t.id, b.kind, b.title, b.owner_id, b.due_on]); return `Task changed: ${b.title}`; }); });
  app.post<P>(`${ROOT}/:id/tasks/:task/done`, async (request) => { await may(request); const { done } = z.object({ done: z.boolean() }).parse(request.body); return onTask(request, 'task_done', async (t, q, o) => { await q(`update pc_change_task set done_at = $2, done_by_name = $3 where id = $1`, [t.id, done ? now() : null, done ? o.user.name : null]); return `${done ? 'Task done' : 'Task opened again'}: ${t.title}`; }); });
  app.delete<P>(`${ROOT}/:id/tasks/:task`, async (request) => onTask(request, 'task_remove', async (t, q) => { await q(`delete from pc_change_task where id = $1`, [t.id]); return `Task removed: ${t.title}`; }));

  const WatchBody = z.object({ publisher: need('Publisher', 120), title: need('Title', 200), link: z.url({ protocol: /^https?$/, error: 'Enter a web address.' }).max(600), owner_id: person, every_days: z.number({ error: 'Look every is required.' }).int().min(1).max(365), purpose: z.enum(['rule', 'opportunity']).optional(), us_state: z.string().max(2).nullish().transform((v) => (v === undefined ? undefined : v || null)).refine((v) => !v || isUsState(v), 'Choose a state from the list.') });
  app.post(`${ROOT}/sources`, async (request, reply) => { const o = await may(request); const b = WatchBody.parse(request.body); await isPerson(b.owner_id, 'owner_id'); await ensureChanges(); const [w] = await query<{ id: string }>(`insert into pc_watch (publisher, title, link, owner_id, every_days, created_on, purpose, us_state) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [b.publisher, b.title, b.link, b.owner_id, b.every_days, today(), b.purpose ?? 'rule', b.us_state ?? null]); await consoleAudit(o, { action: 'rule_source.add', area: 'readiness', target: w!.id, summary: `Added the source to watch “${b.title}”.`, after: b }); return reply.code(201).send(w); });
  app.put<P>(`${ROOT}/sources/:id`, async (request) => { const o = await may(request); const b = WatchBody.parse(request.body); await isPerson(b.owner_id, 'owner_id'); const [w] = await query(`update pc_watch set publisher = $2, title = $3, link = $4, owner_id = $5, every_days = $6, purpose = coalesce($7, purpose), us_state = case when $8 then $9 else us_state end where id = $1 and ended_at is null returning id`, [uuid(request.params.id, 'Source'), b.publisher, b.title, b.link, b.owner_id, b.every_days, b.purpose ?? null, b.us_state !== undefined, b.us_state ?? null]); if (!w) throw notFound('Source'); await consoleAudit(o, { action: 'rule_source.edit', area: 'readiness', target: request.params.id!, summary: `Changed the source to watch “${b.title}”.`, after: b }); return { ok: true }; });
  app.post<P>(`${ROOT}/sources/:id/nothing`, async (request) => { const o = await may(request); const title = await looked(query, o, uuid(request.params.id, 'Source'), 'nothing'); await consoleAudit(o, { action: 'rule_source.look', area: 'readiness', target: request.params.id!, summary: `Looked at “${title}”: nothing new.` }); return { ok: true }; });
  app.delete<P>(`${ROOT}/sources/:id`, async (request) => { const o = await may(request); const [w] = await query<{ title: string }>(`update pc_watch set ended_at = $2 where id = $1 and ended_at is null returning title`, [uuid(request.params.id, 'Source'), now()]); if (!w) throw notFound('Source'); await consoleAudit(o, { action: 'rule_source.end', area: 'readiness', target: request.params.id!, summary: `Stopped watching “${w.title}”.` }); return { ok: true }; });
}
