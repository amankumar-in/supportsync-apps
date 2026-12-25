// Helpers shared by the clinical workflows: system saves, settings, tasks, notifications,
// the review queue and the facts forms are prefilled from.
import { taskLines, type Line } from '../../platform/task-lines.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { isOpened } from '../../platform/sensitive.js';
import { supervisorFor } from '../workforce/supervisor.js';
import { count, plainWords, usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden } from '../../lib/errors.js';
import { SYSTEM_WRITE } from '../../objects/clinical.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, inOwnWords, updateRecord } from '../../platform/engine.js';
import { opensRecord } from '../../platform/opens.js';
import type { RecordRow } from '../../platform/types.js';
import { addDays, ageOn, dayIn, resolveClinicalSettings, toDay, type ClinicalSettings } from './rules.js';

export const settingsOf = (ctx: Ctx): ClinicalSettings => resolveClinicalSettings(ctx.agency.settings);
export const todayOf = (ctx: Ctx): string => dayIn(ctx.agency.timezone, now());

/** A save made by a clinical workflow on the user's behalf, after the workflow has checked what the user may do. */
export const sys = (input: Record<string, unknown>): Record<string, unknown> => ({ ...input, [SYSTEM_WRITE]: true });
export const sysUpdate = (ctx: Ctx, object: string, id: string, patch: Record<string, unknown>, reason?: string) => updateRecord(ctx, object, id, sys(patch), { system: true, reason });
export const sysCreate = (ctx: Ctx, object: string, input: Record<string, unknown>) => createRecord(ctx, object, sys(input), { system: true });

export const signerOf = (ctx: Ctx) => ({ id: ctx.user.id, name: ctx.user.name, credentials: ctx.membership.credentials });

/** Restricted records (42 CFR Part 2, minor consent, safety, county counseling) open only for people with access to sensitive information, and for the person who wrote them (the same rule as the engine's lists). */
const maySee = (ctx: Ctx, r: Record<string, unknown>) => r.sensitive !== true || ctx.can('phi.sensitive') || isOpened(r) || (Boolean(r.created_by) && r.created_by === ctx.user.id);
export function assertMaySee(ctx: Ctx, record: Record<string, unknown>, what = 'record'): void {
  if (!maySee(ctx, record)) throw forbidden(`This ${what} is restricted. Ask a supervisor or the privacy officer if you need it.`);
}
export const visibleTo = <T extends Record<string, unknown>>(ctx: Ctx, records: T[]): T[] => records.filter((r) => maySee(ctx, r));

export async function logEvent(ctx: Ctx, object: string, record: { id: string; _name?: unknown }, action: string, summary: string, reason?: string) {
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object, recordId: record.id, recordLabel: String(record._name ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
}

/** What a task says: a sentence, or the sentence with the short words beside it. */
export type Said = string | readonly [sentence: string, short: string];
export const said = (words: Said): { subject: string; short: string | null } => (typeof words === 'string' ? { subject: words, short: null } : { subject: words[0], short: words[1] });

/** Which one it is, on a row without a member. A closed task (no short words) says nothing. */
function aboutOf(input: TaskInput): string | null {
  if (input.about !== undefined || input.member_id || !input.short) return input.about?.trim() || null;
  const fact = input.lines?.find((l): l is [string, string] => Array.isArray(l) && Boolean(l[1])); return fact ? `${fact[0]} ${fact[1]}` : null;
}

export interface TaskInput {
  subject: string; /** The same in at most 30 characters, for a row that already shows the person: no name, no number, and like a colleague’s note. */ short?: string | null; /** The name of the thing, for a row that shows no member: the report, the file, the policy. Without one, a task about no member takes its first labeled line. */ about?: string | null; priority?: string; due_date?: string | null; assignee_id?: string | null; member_id?: string | null; episode_id?: string | null;
  type?: string; description?: string | null; source: string;
  /** The details as facts and links, in place of `description`. */
  lines?: Array<Line | null | undefined | false>; source_key?: string | null;
  /** The subject repeats what somebody wrote or an agency named. In a restricted case it moves to the details, which only open with the case. */
  words?: true;
  /** For a date that is the plan’s or the state’s: what it is and where it comes from, shown on the task. */
  deadline?: { label: string; source: string };
  /** The organization, contact, lead or opportunity it is about. */
  links?: Partial<Record<'organization_id' | 'contact_id' | 'lead_id' | 'opportunity_id' | 'referral_id', string>>;
}
/** How a restricted case is called in words that others read as well, or nothing when the case is an ordinary one. */
export async function quietCase(agencyId: string, episodeId: string): Promise<string | null> {
  const [e] = await openTags('follow-up', () => query<{ number: string }>(`select number from o_episode where agency_id = $1 and id = $2 and sensitive_tags is not null`, [agencyId, episodeId])); return e ? `restricted case ${e.number}` : null;
}
/** Creates a task. With a source key, an open task with the same key is reused instead of creating a second one. */
export async function createTask(ctx: Ctx, input: TaskInput): Promise<RecordRow> {
  if (input.source_key) {
    const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [ctx.agency.id, input.source_key]);
    // The same thing may already be asked for in other words, by the workflow of the case or another rule.
    const id = open[0]?.id ?? await (await import('../tasks/same-work.js')).joinedTask(ctx, input);
    if (id) return getRecord(ctx, 'task', id, { system: true });
  }
  // A plan form's title can tell what the case is about. The task of a restricted form names its number, and the words stand on the form.
  const form = input.source_key && /(?:plan_form|form_hold|form_hold_billing):([0-9a-f-]{36})/.exec(input.source_key)?.[1];
  const [closed] = form ? await openTags('follow-up', () => query<{ number: string }>(`select number from o_plan_form where agency_id = $1 and id = $2 and sensitive_tags is not null`, [ctx.agency.id, form])) : [];
  if (closed) input = { ...input, subject: `Open restricted plan form ${closed.number}`, short: null, about: null, description: null, lines: undefined };
  else if (input.words && input.episode_id) { const quiet = await quietCase(ctx.agency.id, input.episode_id); if (quiet) input = { ...input, subject: `Complete a task on ${quiet}`, short: null, about: null, description: [input.subject, input.description].filter(Boolean).join('\n\n'), lines: input.lines && [input.subject, ...input.lines] }; }
  return createRecord(ctx, 'task', {
    subject: usDays(input.subject).slice(0, 250), short: input.short && input.short.length <= 40 ? input.short : null, about: aboutOf(input)?.slice(0, 80) ?? null, priority: input.priority, due_date: input.due_date ?? null, assignee_id: input.assignee_id ?? (ctx.user.id.startsWith('system') ? null : ctx.user.id),
    member_id: input.member_id ?? null, episode_id: input.episode_id ?? null, type: input.type ?? 'follow_up', ...(input.lines ? { description_rich: taskLines(input.lines, usDays) } : { description: input.description ? usDays(input.description) : null }),
    source: input.source, source_key: input.source_key ?? null, status: 'open', ...input.links, ...(input.deadline ? { deadline_label: input.deadline.label, deadline_source: input.deadline.source } : {}),
  }, { system: true });
}
export async function closeTask(ctx: Ctx, sourceKey: string): Promise<void> {
  const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, sourceKey]);
  for (const task of open) await updateRecord(ctx, 'task', task.id, { status: 'done' }, { system: true });
}

/** In-app notification. Text must be neutral: no member name and no health detail. */
export async function notify(ctx: Ctx, userId: string | null | undefined, title: string, body: string, link?: string): Promise<void> {
  if (!userId || userId === ctx.user.id) return; [title, body] = [usDays(title), usDays(body)]; plainWords('A notification', title, body); [title, body] = [await inOwnWords(ctx.agency.id, title), await inOwnWords(ctx.agency.id, body)];
  const member = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, userId]);
  if (!member.length) return;
  await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [ctx.agency.id, userId, title, body, link ?? null, now()]);
}

/** The person's supervisor (workforce/supervisor.ts holds the one rule). */
export const supervisorOf = (ctx: Ctx, userId: string, episodeId?: string | null): Promise<string | null> => supervisorFor(ctx.agency.id, userId, episodeId);
export async function careManagerOf(ctx: Ctx, episodeId?: string | null): Promise<string | null> {
  if (!episodeId) return null;
  const rows = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, episodeId]);
  return rows[0]?.care_manager_id ?? null;
}
export async function taskAssignee(ctx: Ctx, who: string | undefined, authorId: string, episodeId?: string | null): Promise<string> {
  if (who === 'supervisor') return (await supervisorOf(ctx, authorId, episodeId)) ?? authorId;
  if (who === 'care_manager') return (await careManagerOf(ctx, episodeId)) ?? authorId;
  return authorId;
}

// ----- Review queue -----
export interface ReviewInput { type: string; object: string; record_id: string; summary: string; member_id?: string | null; episode_id?: string | null; reviewer_id?: string | null; due_date?: string | null; checklist?: unknown }
/** The person the agency named for this kind of review, for the case's program first. Never the author, and nobody who has left. */
export async function namedReviewer(ctx: Ctx, input: Pick<ReviewInput, 'type' | 'episode_id'>): Promise<{ user: string | null; role: string | null } | null> {
  // What a trainee wrote goes to the supervisor of record, whoever is named for the others.
  const lines = isTrainee(ctx) ? [] : settingsOf(ctx).reviewers.filter((l) => l.type === input.type && l.user_id !== ctx.user.id); if (!lines.length) return null;
  const [e] = input.episode_id ? await query<{ program_id: string | null }>(`select program_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, input.episode_id]) : [];
  for (const line of [...lines.filter((l) => l.program_id && l.program_id === e?.program_id), ...lines.filter((l) => !l.program_id)]) {
    const people = (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $4 and ($2::text is null or m.user_id = $2) and ($3::uuid is null or (m.role_id = $3 and 'notes.cosign' = any(held_permissions(m.agency_id, m.user_id))))`, [ctx.agency.id, line.role_id ? null : line.user_id ?? '', line.role_id ?? null, ctx.user.id])).map((p) => p.user_id);
    // One person in the role gets it by name. With several it waits for the first of them who takes it.
    if (people.length === 1) return { user: people[0]!, role: null }; if (people.length) return { user: null, role: line.role_id! };
  }
  return null;
}
/** What kind of work waits, in a notice that names no member. */
const REVIEW_WORDS: Record<string, string> = { cosign: 'A note is waiting for your co-signature', care_plan: 'A care plan is waiting for your approval', closure_request: 'A case closure is waiting for your approval', assessment: 'An assessment is waiting for your review', reauthorization: 'An authorization request is waiting for your review', screening_override: 'A screening result is waiting for your review' };
/** Tells a reviewer what waits and who sent it, with the link that opens that item. */
export const tellReviewer = (ctx: Ctx, who: string | null, item: RecordRow): Promise<unknown> => notify(ctx, who, REVIEW_WORDS[String(item.type)] ?? 'Work is waiting for your review', `${ctx.user.name} sent ${String(item.number ?? 'it')}.`, `/supervision?item=${String(item.id)}`);

/** Puts something in a supervisor's queue. A returned item that is sent again reopens the same item with a new round. */
export async function openReview(ctx: Ctx, input: ReviewInput): Promise<RecordRow> {
  // The queue is read by others too: a restricted case is named by its number alone, and the item still points to it.
  const quiet = input.episode_id ? await quietCase(ctx.agency.id, input.episode_id) : null; if (quiet) input = { ...input, summary: `Review ${quiet}` };
  const keep = <T>(work: () => Promise<T>) => (quiet ? openTags('inherit', work) : work());
  const named = input.reviewer_id ? null : await namedReviewer(ctx, input); const role = named?.role ?? null;
  const reviewer = input.reviewer_id ?? named?.user ?? (role ? null : await supervisorOf(ctx, ctx.user.id, input.episode_id));
  const checklist = [...((input.checklist ?? []) as unknown[]), ...(settingsOf(ctx).reviewChecklists[input.type] ?? []).map((label) => ({ label, done: false, ask: true }))]; const lines = checklist.length ? checklist : null;
  if (reviewer === ctx.user.id) throw badRequest('You cannot review your own work. Choose another reviewer.');
  // Whoever decides has to be able to read it: the case opens to them, with a tag through its own approval.
  if (input.reviewer_id && input.episode_id && !quiet && !(await opensRecord(ctx.agency.id, input.reviewer_id, 'episode', input.episode_id))) throw fieldError('reviewer_id', 'That person cannot open this case. Choose a reviewer who can.');
  // A chosen person who cannot review would leave the work waiting for good.
  if (input.reviewer_id && !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'notes.cosign' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, input.reviewer_id])).length) throw badRequest('That person cannot review or co-sign. Choose a supervisor.');
  const earlier = await query<{ id: string; status: string; round: number; history: unknown[] | null }>(
    `select id, status, round, history from o_review_item where agency_id = $1 and object = $2 and record_id = $3 and type = $4 and deleted_at is null order by created_at desc limit 1`,
    [ctx.agency.id, input.object, input.record_id, input.type],
  );
  const at = now().toISOString();
  const entry = { at, by: ctx.user.id, by_name: ctx.user.name, action: 'sent' };
  let item: RecordRow;
  const again = earlier[0];
  if (again && ['pending', 'returned'].includes(again.status)) {
    item = await keep(() => sysUpdate(ctx, 'review_item', again.id, {
      status: 'pending', reviewer_id: reviewer, requested_by: ctx.user.id, requested_at: at, decided_at: null, decided_by: null, summary: input.summary,
      round: again.status === 'returned' ? Number(again.round ?? 1) + 1 : Number(again.round ?? 1), history: [...(again.history ?? []), entry], checklist: lines, reviewer_role_id: role,
    }));
  } else {
    item = await keep(() => sysCreate(ctx, 'review_item', {
      type: input.type, object: input.object, record_id: input.record_id, summary: input.summary.slice(0, 250), member_id: input.member_id ?? null, episode_id: input.episode_id ?? null,
      requested_by: ctx.user.id, requested_at: at, reviewer_id: reviewer, due_date: input.due_date ?? null, status: 'pending', history: [entry], round: 1, checklist: lines, reviewer_role_id: role, owner_id: reviewer ?? ctx.user.id,
    }));
  }
  const told = role ? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and role_id = $2 and status = 'active'`, [ctx.agency.id, role])).map((p) => p.user_id) : [reviewer];
  for (const who of told) await tellReviewer(ctx, who, item);
  await closeTask(ctx, `review_return:${input.object}:${input.record_id}`); await closeTask(ctx, `review_return:${input.object}:${input.record_id}:assessment`);
  return item;
}

export async function findReview(ctx: Ctx, object: string, recordId: string, type: string): Promise<{ id: string; reviewer_id: string | null; status: string; requested_by: string | null; history: unknown[] | null } | null> {
  const rows = await query<{ id: string; reviewer_id: string | null; status: string; requested_by: string | null; history: unknown[] | null }>(
    `select id, reviewer_id, status, requested_by, history from o_review_item where agency_id = $1 and object = $2 and record_id = $3 and type = $4 and deleted_at is null order by created_at desc limit 1`,
    [ctx.agency.id, object, recordId, type],
  );
  return rows[0] ?? null;
}

/** An approval stands for every line of the agency's checklist, wherever the reviewer approves. */
export async function assertChecked(ctx: Ctx, object: string, recordId: string, type: string): Promise<void> {
  const [item] = await query<{ status: string; checklist: Array<{ ask?: boolean; done?: boolean }> | null }>(`select status, checklist from o_review_item where agency_id = $1 and object = $2 and record_id = $3 and type = $4 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, object, recordId, type]);
  const open = item?.status === 'pending' ? (item.checklist ?? []).filter((c) => c.ask && !c.done).length : 0; if (open) throw badRequest(`Tick the checklist in the review queue first. ${count(open, 'line')} left.`);
}

/** Records the reviewer's decision on the queue item. An approval is not a signature on a plan form and ticks no attestation. */
export async function closeReview(ctx: Ctx, object: string, recordId: string, type: string, decision: 'approved' | 'returned' | 'cancelled', comment?: string | null): Promise<void> {
  const item = await findReview(ctx, object, recordId, type);
  if (!item || item.status !== 'pending') return;
  const at = now().toISOString();
  await sysUpdate(ctx, 'review_item', item.id, {
    status: decision, decided_at: at, decided_by: ctx.user.id, comment: comment ?? null,
    history: [...(item.history ?? []), { at, by: ctx.user.id, by_name: ctx.user.name, action: decision, comment: comment ?? null }],
  });
  if (decision !== 'cancelled') await notify(ctx, item.requested_by, decision === 'approved' ? 'Your work was approved' : 'Your work was returned for changes', 'Open your work list to see it.', '/tasks');
}

// ----- Facts for prefill and for conditions ("$ctx.member.age") -----
export async function formContext(ctx: Ctx, memberId: string, episodeId?: string | null): Promise<{ facts: Record<string, unknown>; member: RecordRow; age: number | null }> {
  const member = await getRecord(ctx, 'member', memberId);
  const today = todayOf(ctx);
  const dob = toDay(member.date_of_birth);
  const age = dob ? ageOn(dob, today) : null;
  let episode: Record<string, unknown> | null = null;
  if (episodeId) {
    const e = await getRecord(ctx, 'episode', episodeId); if (e.member_id !== memberId) throw badRequest('This case belongs to another member.');
    episode = { ...e, program_name: e._labels && (e._labels as Record<string, string>).program_id, care_manager_name: e._labels && (e._labels as Record<string, string>).care_manager_id };
  }
  const safeMember: Record<string, unknown> = { ...member, age, full_name: [member.first_name, member.last_name].filter(Boolean).join(' ') };
  delete safeMember.ssn; // never prefilled anywhere
  return {
    member, age,
    facts: {
      member: safeMember, episode: episode ?? {},
      staff: { id: ctx.user.id, name: ctx.user.name, credentials: ctx.membership.credentials, title: ctx.membership.title, email: ctx.user.email },
      agency: { name: ctx.agency.name, legal_name: ctx.agency.legal_name, npi: ctx.agency.npi, phone: ctx.agency.phone, tax_id: ctx.agency.tax_id },
      today,
    },
  };
}

export { addDays };
