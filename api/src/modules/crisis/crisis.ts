// A member writes something that may mean danger: to end their life, an overdose, an emergency, abuse, or harm to somebody else. Every message and every answer passes here the moment it arrives.
// First the word check (words.ts), which always works; then the assistant reads for meaning (meaning.ts). When it may be a crisis, the lead care manager, the backup and the supervisor each get an
// urgent task and a notice at once, also outside working hours, and the conversation goes to the top with a mark. That stands until a person writes down what was done.
// The assistant only raises the mark. It never answers the member and never takes the mark away.
// Precedents: the risk queue of Crisis Text Line, which puts conversations by risk and not by time, and Epic's best practice alert, which closes with an action or a reason.
import { z } from 'zod';
import { atOnce, query, whenKept } from '../../db/client.js';
import { inAgency, openTags, scopeNow } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, ifMissing, logFailure } from '../../lib/errors.js';
import { every, once } from '../../lib/jobs.js';
import { defineAction } from '../../platform/actions.js';
import { ableTo, holdersOf } from '../../platform/by-role.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { taskLines, type Line } from '../../platform/task-lines.js';
import { resolveClinicalSettings } from '../clinical/rules.js';
import { callFacts, memberName, phoneWords } from '../messaging/call-instead.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { isAway } from '../messaging/rules.js';
import { userSetting } from '../messaging/settings.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { supervisorFor } from '../workforce/supervisor.js';
import { systemCtx } from '../workflow/store.js';
import { taskSeenSql } from '../tasks/sensitive.js';
import { ownLine, tellHelp } from './help.js';
import { alarmSql, CALL_CARE_TEAM, CLOSES_ALARM, closesAlarms, readsAlarms } from '../../platform/alarm.js';
import { registerChangeRule } from '../../platform/change-gate.js';
import { closedLink } from '../tasks/access.js';
import { CRISIS, crisisThreadsSql, markOfDetails, OPEN_TASK, ruleOfAnswers } from './rule.js';
import './tables.js';
import { aiAway } from '../assistant/away.js';
import { askWhetherBack } from '../assistant/provider.js';
import { startMeasureJob } from './measure.js';
import { DANGERS, dangerIn, type Danger } from './words.js';

registerNotificationEvent({ key: 'safety.crisis', group: 'Safety', label: 'Someone who wrote to us may be in danger', always: true, urgent: true, defaults: { in_app: true, email: 'instant', push: true, text: 'instant' } });

registerNotificationEvent({ key: 'safety.closed', group: 'Safety', label: 'Somebody else closed your urgent safety task', defaults: { in_app: true, email: 'off', push: true, text: 'off' } });

registerNotificationEvent({ key: 'safety.read', group: 'Safety', label: 'A message could not be checked for danger', urgent: true, defaults: { in_app: true, email: 'off', push: true, text: 'off' } });

/** Who wrote, and where it can be read. */
export interface Heard {
  /** The member it is about, when known. */ memberId?: string | null; /** Whoever wrote, when it is somebody else or not a member. */ name?: string | null; phone?: string | null; email?: string | null;
  /** How it came, such as "Text" or "Answer on a form". */ where: string; /** The page where it is read. */ link?: { open: string; to: string } | null;
  threadId?: string | null; messageId?: string | null; /** The channel to answer on. */ channel?: string | null;
  /** Whose work it is when no care team is known. */ staffId?: string | null; links?: Partial<Record<'lead_id' | 'contact_id', string>>;
  /** What the answer of a form says, in one sentence. */ answer?: string | null;
  /** From a sensitive form or record: the task does not repeat the words, and no AI reads them. */ closed?: boolean;
}
interface Kept extends Heard { text: string; at: string; /** What unclear words may stand for, when nothing clear was found. */ maybe?: Danger }

/** The people who take care of this member: the lead care manager, the backup and the supervisor. Somebody who left is not asked. Without a care team, whoever has the conversation and the supervisors. */
export async function whoActs(agencyId: string, h: Pick<Heard, 'memberId' | 'staffId'>): Promise<string[]> {
  const [e] = h.memberId ? await openTags('follow-up', () => query<{ id: string; lead: string | null; backup: string | null; supervisor: string | null }>(
    `select id, care_manager_id as lead, backup_care_manager_id as backup, supervisor_id as supervisor from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by care_manager_id is null, created_at desc limit 1`, [agencyId, h.memberId])) : [];
  const [m] = h.memberId ? await query<{ lead: string | null; backup: string | null; own: string | null }>(`select m.care_manager_id as lead, m.backup_care_manager_id as backup, m.owner_id as own from o_member m where m.agency_id = $1 and m.id = $2`, [agencyId, h.memberId]) : [];
  const lead = e?.lead ?? m?.lead ?? h.staffId ?? m?.own ?? null;
  const asked = [lead, e?.backup ?? m?.backup ?? null, e?.supervisor ?? await supervisorFor(agencyId, lead, e?.id ?? null), h.staffId ?? null].filter((u): u is string => Boolean(u));
  // Whoever is away has said who covers for them: that person hears of it as well.
  for (const u of [...asked]) { const away = (await userSetting(agencyId, u)).out_of_office; if (isAway(away, now()) && away.coverUserId) asked.push(away.coverUserId); }
  const working = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and user_id = any($2::text[]) and status = 'active'`, [agencyId, asked])).map((r) => r.user_id));
  const people = [...new Set(asked)].filter((u) => working.has(u));
  // Fewer than two people is one person who may be asleep: the supervisors are asked as well.
  // First whoever may also close it; anybody who sees messages only when an agency has nobody else.
  if (people.length < 2) for (const may of [['conversation.view', 'task.view', CLOSES_ALARM[0]!], ['conversation.view', 'task.view']]) if (people.length < 3) people.push(...(await ableTo(agencyId, may, { first: ['supervisor', 'care_manager'], last: ['trainee', 'auditor'] })).filter((u) => !people.includes(u)).slice(0, 3 - people.length));
  return people.slice(0, 6);
}

const markOf = (h: Heard) => `crisis:${h.memberId ? `member:${h.memberId}` : h.threadId ? `conversation:${h.threadId}` : h.links?.lead_id ? `lead:${h.links.lead_id}` : `message:${h.messageId ?? crypto.randomUUID()}`}`;
const openTasks = (agencyId: string, mark: string) => query<{ id: string; number: string; assignee_id: string | null; status: string; name: string | null; created_at: Date }>(`select id, number, assignee_id, status, (select u.name from "user" u where u.id = assignee_id) as name, created_at from o_task where agency_id = $1 and source = $2 and source_key like $3 and status in ${OPEN_TASK} and deleted_at is null order by created_at, id`, [agencyId, CRISIS, `${mark}:%`]);
const link = (taskId: string) => `/tasks?task=${taskId}`;
const TITLE = 'Act now: someone who wrote to us may be in danger';

/** What raised it. Unclear words that nobody could read for meaning tell a person, but the member gets no answer by itself. */
type By = 'words' | 'unclear' | 'assistant' | 'answer';
/** Raises the mark, the tasks and the notices. While the mark of this person stands, what they write next joins it. */
export const raise = (agencyId: string, h: Heard & { text?: string | null }, kind: Danger, by: By): Promise<void> => atOnce(() => raiseIt(agencyId, h, kind, by));
async function raiseIt(agencyId: string, h: Heard & { text?: string | null }, kind: Danger, by: By): Promise<void> {
  const ctx = await systemCtx(agencyId); const at = now(); const mark = markOf(h); const words = DANGERS[kind];
  if (h.messageId) await query(`update msg_message set meta = meta || $3::jsonb where agency_id = $1 and id = $2`, [agencyId, h.messageId, JSON.stringify({ danger: kind, danger_by: by })]);
  if (h.threadId) await query(`update o_conversation set status = 'open', closed_at = null, snoozed_until = null, spam_at = null, trashed_at = null where agency_id = $1 and id = $2`, [agencyId, h.threadId]);
  // Two messages at the same moment make one mark.
  await query(`select pg_advisory_xact_lock(hashtext($1))`, [`${agencyId}:${mark}`]);
  let tasks = await openTasks(agencyId, mark); const fresh = !tasks.length;
  if (fresh) {
    const people = await whoActs(agencyId, h); const [thread] = h.threadId ? await query<{ closed: boolean }>(`select coalesce(sensitive, false) or coalesce(cardinality(sensitive_tags), 0) > 0 as closed from o_conversation where id = $1 and agency_id = $2`, [h.threadId, agencyId]) : [];
    const name = h.memberId ? await memberName(agencyId, h.memberId) : h.name?.trim() || (h.phone ? phoneWords(h.phone) : h.email) || 'the person who wrote'; const other = h.memberId && h.name && h.name !== name ? h.name : null;
    const protocol = resolveClinicalSettings(ctx.agency.settings).crisisProtocol.trim();
    const lines: Array<Line | null | false> = [
      ['Why', `${words.mark}. ${by === 'assistant' ? 'The assistant read the message.' : by === 'answer' ? (h.answer && !h.closed ? h.answer : 'Their answer says so.') : by === 'unclear' ? 'Found by words that can also be harmless.' : 'Found by the words they used.'}`],
      // What stands in a sensitive conversation is read there.
      h.text && !thread?.closed && !h.closed ? ['They wrote', `“${h.text.replace(/\s+/g, ' ').trim().slice(0, 300)}”`] : null, ['How it came', other ? `${h.where}, from ${other}` : h.where],
      ...(h.memberId ? await callFacts(agencyId, h.memberId) : [h.phone ? ['Phone', phoneWords(h.phone)] as Line : null, h.email ? ['Email', h.email] as Line : null]),
      protocol ? ['Your agency’s steps', protocol.slice(0, 1500)] : null, h.threadId ? { open: 'Open conversation', to: `/inbox?c=${h.threadId}` } : h.link ?? null,
    ];
    for (const [i, who] of (people.length ? people : [null]).entries()) await createRecord(ctx, 'task', {
      // Somebody who is being hurt may not be alone with the phone. The subject stands on many lists, so it never says why: that is the first line of the details.
      subject: `${kind === 'abuse' ? 'Reach' : 'Call'} ${name}${kind === 'abuse' ? ' safely' : ''} now`.slice(0, 250), priority: 'urgent', type: 'call', status: 'open', due_date: agencyToday(ctx), assignee_id: who, member_id: h.memberId ?? null, ...h.links,
      description_rich: taskLines(lines), source: CRISIS, source_key: `${mark}:${who ?? i}`,
    }, { system: true });
    tasks = await openTasks(agencyId, mark);
  }
  if (h.threadId && tasks[0]) {
    await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_at) values ($1,$2,'task',$3,$4,$5) on conflict do nothing`, [agencyId, h.threadId, tasks[0].id, CRISIS, at]);
    const { addEvent, addParticipant } = await import('../messaging/service.js');
    // They follow the conversation, so that they can open it and hear of every answer.
    for (const t of tasks) if (t.assignee_id) await addParticipant(agencyId, h.threadId, { userId: t.assignee_id });
    if (fresh) await addEvent(agencyId, h.threadId, `This person may be in danger. ${by === 'assistant' ? 'The assistant raised this from the message.' : by === 'answer' ? 'Raised by an answer on a form.' : by === 'unclear' ? 'Raised by words that can also be harmless.' : 'Raised by the words in the message.'} Urgent tasks went to ${await namesOf(tasks.map((t) => t.assignee_id))}.`, null);
  }
  if (fresh) {
    const made = tasks; await whenKept(async () => { await tellTeam(agencyId, made); if (by !== 'unclear') await tellHelp(ctx.agency, h, made[0]!.created_at).catch(logFailure('Safety check: help numbers to the member')); });
  } else {
    // What they write next is a notice of its own, but not one for every line of a quick exchange.
    const [last] = await query<{ at: Date }>(`select max(created_at) as at from notification where agency_id = $1 and event = 'safety.crisis' and link = any($2::text[])`, [agencyId, tasks.map((t) => link(t.id))]);
    if (!last?.at || at.getTime() - new Date(last.at).getTime() > 5 * 60_000) await tellTeam(agencyId, tasks, 'They wrote again.');
    // Whoever holds the task reads there what came since, with the way to it. The same place is named once.
    const to = h.threadId ? `/inbox?c=${h.threadId}` : h.link?.to; const [shut] = h.threadId ? await query<{ closed: boolean }>(`select coalesce(sensitive, false) or coalesce(cardinality(sensitive_tags), 0) > 0 as closed from o_conversation where id = $1 and agency_id = $2`, [h.threadId, agencyId]) : [];
    if (to) for (const t of tasks) {
      const task = await getRecord(ctx, 'task', t.id, { audit: false }); const has = String(task.description_rich ?? ''); if (has.includes(to)) continue;
      const more: Array<Line | null> = [['Then', `${words.mark}. ${h.where}${by === 'answer' && h.answer && !h.closed ? `. ${h.answer}` : ''}`], h.text && !shut?.closed && !h.closed ? ['They wrote', `“${h.text.replace(/\s+/g, ' ').trim().slice(0, 300)}”`] : null, h.threadId ? { open: 'Open conversation', to } : h.link ?? null];
      await updateRecord(ctx, 'task', t.id, { description_rich: has + taskLines(more) }, { system: true });
    }
    // They may have written on a form or the website first: a text or an email of theirs still gets the numbers, one time while the mark stands.
    const since = tasks[0]!.created_at; if (by !== 'unclear') await whenKept(() => tellHelp(ctx.agency, h, since).catch(logFailure('Safety check: help numbers to the member')));
  }
}
/** One safety task for a person about a member: what a form asks of somebody who already holds the open one (raised by what the member wrote, or by an answer on this form) joins it, with the way to the form.
 *  'added' when the line was put on their open task now, 'there' when it already stands on a safety task of theirs, open or closed, null when they hold none: nobody is asked twice and nobody loses the alarm.
 *  A follow-up (`sound`) tells its holder again, as a new message does, and becomes a task of its own when somebody else closes the alarm (followUpsOf). */
export async function joinSafety(agencyId: string, memberId: string, userId: string, formId: string, line: [label: string, value: string], sound = false): Promise<'added' | 'there' | null> {
  const ctx = await systemCtx(agencyId); const said = taskLines([line]); const to = `/forms/responses/${formId}`; const way: Line = { open: 'Open form', to };
  return openTags('messages', async () => {
    const mine = await query<{ id: string; open: boolean }>(`select id, status in ${OPEN_TASK} as open from o_task where agency_id = $1 and source = $2 and (source_key like $3 or source_key like $5) and assignee_id = $4 and deleted_at is null order by created_at, id`, [agencyId, CRISIS, `crisis:member:${memberId}:%`, userId, `form_response:${formId}:%`]);
    let stands: 'added' | 'there' | null = null;
    for (const t of mine) {
      // A task that was made with plain words keeps them as its first line.
      const task = await getRecord(ctx, 'task', t.id, { audit: false }); const has = String(task.description_rich ?? '') || (task.description ? taskLines([String(task.description)]) : ''); const there = has.includes(to) && has.includes(said);
      if (there) { stands ??= 'there'; continue; }
      if (!t.open) continue;
      // A follow-up stands with its own way to the form, so that it can be read again when the alarm closes.
      await updateRecord(ctx, 'task', t.id, { description_rich: has + taskLines([line, sound || !has.includes(to) ? way : null]) }, { system: true }); stands = 'added';
      if (sound) {
        const [last] = await query<{ at: Date }>(`select max(created_at) as at from notification where agency_id = $1 and event = 'safety.crisis' and link = $2`, [agencyId, link(t.id)]);
        if (!last?.at || now().getTime() - new Date(last.at).getTime() > 5 * 60_000) await tellTeam(agencyId, [{ id: t.id, assignee_id: userId }], 'A new answer on a form needs follow-up.', 'Act now: a safety answer needs follow-up');
      }
    }
    return stands;
  });
}
/** The follow-ups that joined a safety task (joinSafety): each with its form. */
function followUpsOf(rich: unknown): Array<{ subject: string; formId: string }> {
  const plain = (s: string) => s.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...String(rich ?? '').replace(/\\"/g, '"').matchAll(/<strong>To do:<\/strong>\s*([^<]+)<\/p>\s*<p><a href="\/forms\/responses\/([0-9a-f-]{36})"/g)].map((m) => ({ subject: plain(m[1]!.trim()), formId: m[2]! }));
}
/** Somebody closed the alarm for everyone: a follow-up that stood only on another person's task was not read by whoever closed it, so that person gets it as a safety task of its own, as before the two were joined. */
async function keepFollowUps(agencyId: string, o: { id: string; assignee_id: string | null }, closedBy: string): Promise<void> {
  const ctx = await systemCtx(agencyId); const task = await getRecord(ctx, 'task', o.id, { audit: false });
  for (const f of followUpsOf(task.description_rich)) {
    const key = `form_response:${f.formId}:follow:${o.assignee_id ?? ''}`; const [had] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [agencyId, key]); if (had) continue;
    const made = await createRecord(ctx, 'task', { subject: 'Follow up now on a safety answer', priority: 'urgent', type: 'follow_up', status: 'open', due_date: agencyToday(ctx), assignee_id: o.assignee_id, member_id: task.member_id ?? null, episode_id: task.episode_id ?? null,
      description_rich: taskLines([['Why', `${closedBy} closed the alarm this follow-up stood on. The answer on the form still needs its follow-up.`], ['To do', f.subject], { open: 'Open form', to: `/forms/responses/${f.formId}` }]), source: CRISIS, source_key: key }, { system: true });
    await tellTeam(agencyId, [{ id: String(made.id), assignee_id: o.assignee_id }], undefined, 'Act now: a safety answer needs follow-up');
  }
}

async function namesOf(ids: Array<string | null>): Promise<string> {
  const rows = await query<{ name: string }>(`select u.name from unnest($1::text[]) with ordinality x(id, n) join "user" u on u.id = x.id order by x.n`, [ids.filter(Boolean)]); const names = rows.map((r) => r.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? 'nobody yet';
}
/** The notice names nobody and says nothing of health. It comes through quiet hours, and nobody can turn it off. */
export async function tellTeam(agencyId: string, tasks: Array<{ id: string; assignee_id: string | null }>, body = 'Open your urgent task to see how to reach them.', title = TITLE): Promise<void> {
  for (const t of tasks) await notifyMany(agencyId, [t.assignee_id], { event: 'safety.crisis', kind: 'crisis', urgent: true, title, body, link: link(t.id) });
}

/** Everything a member writes comes through here. The answer says whether the word check found something, so that the page can show the help numbers at once. */
export async function heard(agencyId: string, h: Heard, ...texts: Array<string | null | undefined>): Promise<Danger | null> { return hear(agencyId, h, texts, true); }
/** While somebody is still typing (a form that saves itself) only the words are checked: half a sentence has no meaning yet. */
export async function heardTyping(agencyId: string, h: Heard, ...texts: Array<string | null | undefined>): Promise<Danger | null> { return hear(agencyId, h, texts, false); }
const found = new WeakMap<object, Danger>();
/** What was found in the texts and answers of this request. */
export const foundIn = (scope: { trace?: object } | undefined): Danger | null => (scope?.trace ? found.get(scope.trace) ?? null : null);
/** Requests whose texts were given to `heard` by the place that took them. The door (door.ts) sees to the others. */
const handed = new WeakSet<object>();
export const wasHeard = (scope: { trace?: object } | undefined): boolean => Boolean(scope?.trace && handed.has(scope.trace));
async function hear(agencyId: string, h: Heard, texts: Array<string | null | undefined>, meaning: boolean): Promise<Danger | null> {
  const trace = scopeNow()?.trace; if (trace) handed.add(trace);
  const said = [...new Set(texts.map((t) => t?.trim()).filter((t): t is string => Boolean(t && /\p{L}{2}/u.test(t))))]; if (!said.length) return null;
  const hits = said.map((text) => ({ text, found: dangerIn(text) })); const clear = hits.find((x) => x.found && !x.found.unsure); const kind = clear?.found?.kind ?? null; if (kind && trace) found.set(trace, kind); if (!kind && !meaning) return null;
  // Unclear words are read together with everything else that was sent, those words first.
  const maybe = kind ? undefined : hits.find((x) => x.found)?.found?.kind;
  const kept: Kept = { ...h, text: (clear?.text ?? [...hits].sort((x, y) => Number(Boolean(y.found)) - Number(Boolean(x.found))).map((x) => x.text).join('\n')).slice(0, 8000), at: now().toISOString(), ...(maybe ? { maybe } : {}) };
  const [line] = await query<{ id: string }>(`insert into crisis_check (agency_id, member_id, words, created_at, next_at) values ($1,$2,$3,$4,$4) returning id`, [agencyId, h.memberId ?? null, sealedJson(agencyId, kept), now()]);
  // Clear words raise the mark before the answer leaves. Reading for meaning takes a few seconds, so it goes on by itself.
  if (kind) await check(agencyId, line!.id, kept).catch(logFailure('Safety check')); else void inAgency(agencyId, () => check(agencyId, line!.id, kept)).catch(logFailure('Safety check'));
  return kind;
}
const done = (id: string) => query(`delete from crisis_check where id = $1`, [id]);
async function check(agencyId: string, id: string, h: Kept): Promise<void> {
  // Whoever takes the line has it for two minutes; after that somebody else may try, later each time and at least every ten minutes.
  const [mine] = await query<{ asked_at: Date | null }>(`update crisis_check set tries = tries + 1, next_at = $2::timestamptz + make_interval(mins => least(2 * tries, 8)) where id = $1 and next_at <= $3 returning asked_at`, [id, new Date(now().getTime() + 120_000), now()]); if (!mine) return;
  const said = h.maybe ? null : dangerIn(h.text); if (said && !said.unsure) { await openTags('messages', () => raise(agencyId, h, said.kind, 'words')); await done(id); return; }
  const { meaningOf } = await import('./meaning.js'); const read = await meaningOf(agencyId, h);
  // Without the assistant, or when it is late, a person reads the unclear words. The rest is read later.
  if ((read === 'off' || read === 'later' || read === 'unsure') && h.maybe) await openTags('messages', () => raise(agencyId, h, h.maybe!, 'unclear'));
  // Nobody has read it yet, or the assistant could not tell: the care team is asked to read it. It stays in line, so that a late answer still counts.
  else if (read === 'later') { if (!mine.asked_at) { await openTags('messages', () => askToRead(agencyId, id, h, 'late')); await query(`update crisis_check set asked_at = $2 where id = $1`, [id, now()]); } return; }
  else if (read === 'unsure') await openTags('messages', () => askToRead(agencyId, id, h, 'unsure'));
  else if (read && read !== 'off') await openTags('messages', () => raise(agencyId, h, read, 'assistant'));
  else if (read === 'off' && h.messageId && !h.maybe) await openTags('messages', () => query(`update msg_message set words_only = true where id = $1 and agency_id = $2 and staff_opened_at is null`, [h.messageId, agencyId]));
  await done(id); if (read !== 'unsure' && read !== 'off') await readAfterAll(agencyId, id, h, Boolean(read));
}
const readKey = (id: string, h: Heard, why: 'late' | 'unsure') => `read:${why}:${markOf({ ...h, messageId: h.messageId ?? id })}`;
/** One task to read the message for whoever leads the care, and a notice for everybody who would hear of danger. More messages of the same person join it. It is no alarm, and the person who wrote hears nothing. */
const askToRead = (agencyId: string, id: string, h: Kept, why: 'late' | 'unsure'): Promise<void> => atOnce(async () => {
  const key = readKey(id, h, why); await query(`select pg_advisory_xact_lock(hashtext($1))`, [`${agencyId}:${key}`]);
  if ((await openTasks(agencyId, markOf({ ...h, messageId: h.messageId ?? id }))).length || (await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and status in ${OPEN_TASK} and deleted_at is null`, [agencyId, key])).length) return;
  const ctx = await systemCtx(agencyId); const people = await whoActs(agencyId, h); const name = h.memberId ? await memberName(agencyId, h.memberId) : h.name?.trim() || (h.phone ? phoneWords(h.phone) : h.email) || 'a visitor of your website';
  const lines: Array<Line | null> = [['Why', why === 'late' ? 'The assistant did not answer, so this message is not checked for danger yet.' : 'The assistant could not tell whether this message means danger.'], ['They wrote', `“${h.text.replace(/\s+/g, ' ').trim().slice(0, 300)}”`], ['How it came', h.where], h.threadId ? { open: 'Open conversation', to: `/inbox?c=${h.threadId}` } : h.link ?? null];
  const task = await createRecord(ctx, 'task', { subject: `Please read the message from ${name}`.slice(0, 250), priority: 'high', type: 'follow_up', status: 'open', due_date: agencyToday(ctx), assignee_id: people[0] ?? null, member_id: h.memberId ?? null, ...h.links, description_rich: taskLines(lines), source: 'Message', source_key: key }, { system: true });
  await whenKept(async () => { await notifyMany(agencyId, people, { event: 'safety.read', kind: 'action', title: 'Please read a message', body: why === 'late' ? 'It is not checked for danger yet.' : 'It may mean danger. The assistant could not tell.', link: h.threadId ? `/inbox?c=${h.threadId}` : link(String(task.id)) }); });
});
/** The assistant answered after all. The task to read it closes by itself once no other message of this person waits. */
async function readAfterAll(agencyId: string, id: string, h: Kept, danger: boolean): Promise<void> {
  const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and status in ${OPEN_TASK} and deleted_at is null`, [agencyId, readKey(id, h, 'late')]); if (!open.length) return;
  if (!danger) {
    // Who wrote is in the kept words when they are no known member, so those lines are compared one by one.
    const waiting = await query<{ id: string; words: Kept }>(`select id, words from crisis_check where agency_id = $1 and id <> $3 and member_id is not distinct from $2::uuid`, [agencyId, h.memberId ?? null, id]); const mine = readKey(id, h, 'late');
    if (waiting.some((w) => readKey(w.id, w.words, 'late') === mine)) return;
  }
  const ctx = await systemCtx(agencyId); for (const t of open) await updateRecord(ctx, 'task', t.id, { status: 'done', outcome: danger ? 'The assistant read it later. An urgent task was made.' : 'The assistant read it later and found no danger.' }, { system: true });
}
/** What nobody read is checked again: each minute at first, for 30 days. While the AI service is away, only what no person was asked to read yet; the rest is read as soon as it is back. */
export async function checkAgain(agencyId?: string): Promise<number> {
  const rows = await query<{ id: string; agency_id: string }>(`select id, agency_id from crisis_check where next_at <= $1 and ($2::uuid is null or agency_id = $2) and (asked_at is null or not $3) order by created_at limit 200`, [now(), agencyId ?? null, aiAway() !== null]);
  for (const r of rows) await inAgency(r.agency_id, async () => { const [line] = await query<{ words: Kept }>(`select words from crisis_check where id = $1`, [r.id]); if (line) await check(r.agency_id, r.id, line.words); }).catch(logFailure('Safety check'));
  await query(`delete from crisis_check where created_at < $1 and tries > 5`, [new Date(now().getTime() - 30 * 86_400_000)]); return rows.length;
}

/** The answers of a form that a member filled in: a safety question answered with yes raises the mark by itself, and what they wrote is read like a message. */
export async function heardForm(agencyId: string, h: Heard, answers: Parameters<typeof ruleOfAnswers>[0], texts: string[], sent: boolean): Promise<Danger | null> {
  const kind = ruleOfAnswers(answers); const trace = scopeNow()?.trace; if (kind && trace) found.set(trace, kind);
  // "The member reported thoughts of … (question 9). Follow the procedure": the first sentence is the answer.
  const first = answers.alerts.find((a) => a.severity === 'critical')?.message?.split(/(?<=[.!?])\s/)[0] ?? null;
  if (kind) await openTags('messages', () => raise(agencyId, { ...h, answer: first }, kind, 'answer')).catch(logFailure('Safety check of a form'));
  return (await hear(agencyId, h, texts, sent)) ?? kind;
}

// ---------- Nobody has started ----------

/** Fifteen minutes without anybody on it: everyone who got a task hears again, and every supervisor with them. After that each hour. */
export async function remindCrisis(agencyId?: string): Promise<number> {
  const at = now(); const ago = (minutes: number) => new Date(at.getTime() - minutes * 60_000);
  const rows = await query<{ agency_id: string; mark: string; ids: string[]; people: Array<string | null> }>(
    `select agency_id, regexp_replace(source_key, ':[^:]*$', '') as mark, array_agg(id order by created_at, id) as ids, array_agg(assignee_id order by created_at, id) as people from o_task
      where source = $1 and status in ${OPEN_TASK} and deleted_at is null and ($4::uuid is null or agency_id = $4) group by 1, 2 having bool_and(status = 'open' or not coalesce(held_permissions(agency_id, assignee_id) && $5::text[], false)) and min(created_at) <= $2 and (max(reminded_at) is null or max(reminded_at) <= $3)`, [CRISIS, ago(15), ago(60), agencyId ?? null, CLOSES_ALARM]);
  for (const r of rows) await inAgency(r.agency_id, async () => {
    await query(`update o_task set reminded_at = $2 where agency_id = $1 and id = any($3::uuid[])`, [r.agency_id, at, r.ids]);
    const bosses = (await holdersOf(r.agency_id, ['supervisor'])).map((s) => s.user_id).filter((u) => !r.people.includes(u));
    await tellTeam(r.agency_id, [...r.ids.map((id, i) => ({ id, assignee_id: r.people[i] ?? null })), ...bosses.map((u) => ({ id: r.ids[0]!, assignee_id: u }))], 'Nobody of the care team has started on it yet.');
  }).catch(logFailure('Reminder of a possible crisis'));
  return rows.length;
}

// ---------- Closing ----------

/** One of them writes down what was done, or calls it a false alarm: that closes it for the others and is told in the conversation. */
async function closeOthers(ctx: Ctx, task: Record<string, unknown>): Promise<void> {
  const agencyId = ctx.agency.id; const mark = String(task.source_key).replace(/:[^:]*$/, ''); const false_alarm = task.status === 'cancelled'; const said = String((false_alarm ? task.cancel_reason : task.outcome) ?? '').trim();
  const others = await openTasks(agencyId, mark); const system = await systemCtx(agencyId);
  for (const o of others) await keepFollowUps(agencyId, o, ctx.user.name).catch(logFailure('Keeping a follow-up of a closed alarm'));
  for (const o of others) await updateRecord(system, 'task', o.id, false_alarm ? { status: 'cancelled', cancel_reason: said } : { status: 'done', outcome: said }, { system: true, reason: `${ctx.user.name} closed it for everyone` });
  // The red line on top of everybody's screen goes with it.
  await query(`update notification n set read_at = $3 where n.agency_id = $1 and n.event = 'safety.crisis' and n.read_at is null and n.link in (select '/tasks?task=' || t.id from o_task t where t.agency_id = $1 and t.source = $4 and t.source_key like $2)`, [agencyId, `${mark}:%`, now(), CRISIS]);
  // Whoever had one of the tasks, and the supervisor, hear that somebody else closed it.
  const holders = [task.assignee_id, ...others.map((o) => o.assignee_id)].filter((u): u is string => typeof u === 'string' && Boolean(u)); const lead = holders.find((u) => u !== ctx.user.id) ?? holders[0] ?? null;
  const [e] = typeof task.member_id === 'string' ? await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null order by coalesce(stage, 'referral') = 'closed', created_at desc limit 1`, [agencyId, task.member_id]) : [];
  const told = new Set([...holders, await supervisorFor(agencyId, lead, e?.id ?? null)].filter((u): u is string => Boolean(u) && u !== ctx.user.id));
  await notifyMany(agencyId, [...told], { event: 'safety.closed', kind: 'action', title: false_alarm ? 'An urgent safety task was closed as a false alarm' : 'An urgent safety task was closed', body: `${ctx.user.name} closed it. Open the task to read ${false_alarm ? 'the reason' : 'what was done'}.`, link: link(String(task.id)) });
  const threads = await threadsOf(agencyId, mark); const { addEvent } = await import('../messaging/service.js');
  for (const id of threads) await addEvent(agencyId, id, false_alarm ? `${ctx.user.name} closed this as a false alarm. The reason is in the task.` : `${ctx.user.name} closed this and wrote down what was done. It is in the task.`, { id: ctx.user.id, name: ctx.user.name });
}
const threadsOf = async (agencyId: string, mark: string) => (await query<{ thread_id: string }>(`select distinct l.thread_id from msg_thread_link l join o_task k on k.id = l.record_id where l.agency_id = $1 and l.object = 'task' and k.source = $2 and k.source_key like $3`, [agencyId, CRISIS, `${mark}:%`])).map((r) => r.thread_id);
onRecordEvent(async (event) => {
  if (event.object !== 'task' || event.type !== 'updated' || event.record.source !== CRISIS || !event.changes.status || event.ctx.user.id.startsWith('system')) return; const to = event.changes.status.to;
  if (to === 'done' || to === 'cancelled') { await closeOthers(event.ctx, event.record); if (event.record.member_id) await (await import('../clinical/forms.js')).reviewAfterSafety(event.ctx.agency.id, String(event.record.member_id)); return; }
  if (to === 'in_progress') { const { addEvent } = await import('../messaging/service.js'); for (const id of await threadsOf(event.ctx.agency.id, String(event.record.source_key).replace(/:[^:]*$/, ''))) await addEvent(event.ctx.agency.id, id, `${event.ctx.user.name} is on it.`, { id: event.ctx.user.id, name: event.ctx.user.name }); }
});

/** The words of an alarm in the history of a task, for whoever may not read them on the task itself. */
const WORDS = ['subject', 'description', 'description_rich', 'checklist', 'outcome', 'cancel_reason'];
registerChangeRule('task', async (ctx, entries) => {
  if (readsAlarms(ctx)) return entries.map(() => []);
  const rows = await query<{ id: string }>(`select id from o_task t where agency_id = $1 and id::text = any($2::text[]) and ${alarmSql('t')}`, [ctx.agency.id, entries.flatMap((e) => (e.id ? [e.id] : []))]); const alarms = new Set(rows.map((r) => r.id));
  return entries.map((e) => (!e.id || alarms.has(e.id) ? WORDS : []));
});

/** What stands above a conversation or a member while a possible crisis is open. */
export interface OpenCrisis { /** The reason stands in a restricted answer: it is not said here, only where it can be read by whoever may read it. */ closed_reason?: boolean; read_at?: string | null; task_id: string; mark: string; since: Date; on_it: string | null; /** Somebody of the care team is on it. */ care_on_it: boolean; /** This person may close it. */ may_close: boolean; /** The person who asks is on it. */ on_me: boolean; people: string[]; /** What it rests on, in the person's own words or the answer's. Null when the words stand in a restricted conversation or form, or this person may not read the task. */ why: string | null; /** How it came, such as "Text" or "Answer on a form". */ from: string | null; /** The number to call, unless calling it may do harm or this person may not see it: then the task says how to reach them. */ call: string | null }
async function numberOf(ctx: Ctx, t: { subject: string; description: string | null; member_id: string | null; lead_id: string | null }, mark: string): Promise<string | null> {
  if (!readsAlarms(ctx) || markOfDetails(t.description)?.kind === 'abuse') return null; const digits = (v: unknown) => (/^\+?[\d\s().-]{10,}$/.test(String(v ?? '')) ? String(v) : null);
  if (t.member_id) {
    const m = await getRecord(ctx, 'member', t.member_id, { audit: false }).catch(ifMissing(null)); if (!m || !digits(m.phone) || m.confidential_phone || m.safety_hold || (m.phone_no_calls && !m.safe_phone)) return null;
    const number = digits(m.safe_phone) ?? digits(m.phone); return await safeContactProblem(ctx.agency.id, t.member_id, agencyToday(ctx), number) ? null : number;
  }
  if (t.lead_id) return digits((await getRecord(ctx, 'lead', t.lead_id, { audit: false }).catch(ifMissing(null)))?.phone);
  const [m] = await query<{ from_address: string | null }>(`select x.from_address from msg_message x where x.agency_id = $1 and x.direction = 'in' and x.channel = 'sms' and x.thread_id = any($2::uuid[]) order by x.created_at desc limit 1`, [ctx.agency.id, await threadsOf(ctx.agency.id, mark)]);
  return digits(m?.from_address);
}
/** The reason as the task gives it: what they wrote, or what their answer says. A line that only says how it was found is no reason. */
const FOUND = /^(?:The assistant read the message|Their answer says so|Found by .*)\.?$/;
export function reasonOf(details: unknown): { why: string | null; from: string | null } {
  const text = String(details ?? ''); const line = (label: string) => new RegExp(`(?:^|\\n)\\s*${label}:\\s*(.+)`).exec(text)?.[1]?.trim() ?? null;
  const mark = markOfDetails(text)?.mark; const answer = line('Why')?.replace(mark ? `${mark}.` : '', '').trim() ?? '';
  return { why: line('They wrote') ?? (answer && !FOUND.test(answer) ? answer.replace(/\.$/, '') : null), from: line('How it came') ?? line('From')?.replace(/\s*\([A-Z]+-\d+\)$/, '') ?? null };
}
export async function openCrisis(ctx: Ctx, of: { memberId?: string | null; threadId?: string | null; taskId?: string | null }): Promise<OpenCrisis | null> {
  const [first] = await query<{ source_key: string }>(of.taskId ? `select source_key from o_task where agency_id = $1 and id = $2 and source = '${CRISIS}' and status in ${OPEN_TASK} and deleted_at is null` : of.threadId
    ? `select k.source_key from msg_thread_link l join o_task k on k.id = l.record_id where l.agency_id = $1 and l.thread_id = $2 and l.object = 'task' and k.source = '${CRISIS}' and k.status in ${OPEN_TASK} and k.deleted_at is null limit 1`
    : `select source_key from o_task where agency_id = $1 and member_id = $2 and source = '${CRISIS}' and status in ${OPEN_TASK} and deleted_at is null limit 1`, [ctx.agency.id, of.taskId ?? of.threadId ?? of.memberId ?? null]);
  if (!first) return null;
  const rows = await query<{ id: string; assignee_id: string | null; name: string | null; status: string; subject: string; description: string | null; care: boolean; created_at: Date; member_id: string | null; lead_id: string | null }>(`select t.id, t.assignee_id, u.name, t.status, t.subject, t.description, coalesce(held_permissions(t.agency_id, t.assignee_id) && $4::text[], false) as care, t.created_at, t.member_id, t.lead_id from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.source = $2 and t.source_key like $3 and t.status in ${OPEN_TASK} and t.deleted_at is null order by t.created_at, t.id`, [ctx.agency.id, CRISIS, `${first.source_key.replace(/:[^:]*$/, '')}:%`, CLOSES_ALARM]);
  const mine = rows.find((r) => r.assignee_id === ctx.user.id) ?? rows[0]!; const started = rows.filter((r) => r.status === 'in_progress').sort((a, b) => Number(b.care) - Number(a.care));
  const may_close = closesAlarms(ctx) && (rows.some((r) => r.assignee_id === ctx.user.id) || !(await closedLink(ctx.agency.id, ctx.user.id, mine)));
  // The task is read with this person's own access, so the reason stands on the page only where they could open it.
  const seen = readsAlarms(ctx) ? await getRecord(ctx, 'task', mine.id, { audit: false }).catch(ifMissing(null)) : null; const reason = seen && !(seen._masked as string[] | undefined)?.includes('description') ? reasonOf(seen.description) : { why: null, from: null };
  const closed_reason = Boolean(seen) && !reason.why && /\brestricted answer\b/.test(mine.subject); const form = closed_reason && ctx.can('phi.sensitive') ? /^form_response:([0-9a-f-]{36}):/.exec(first.source_key)?.[1] : undefined;
  return { ...reason, closed_reason, read_at: form ? `/forms/responses/${form}` : null, task_id: mine.id, mark: readsAlarms(ctx) ? markOfDetails(mine.description)?.mark ?? 'Possible crisis' : CALL_CARE_TEAM, may_close, since: rows[0]!.created_at, on_it: started[0]?.name ?? null, care_on_it: Boolean(started[0]?.care), people: rows.flatMap((r) => (r.name ? [r.name] : [])), on_me: rows.some((r) => r.status === 'in_progress' && r.assignee_id === ctx.user.id), call: await numberOf(ctx, mine, first.source_key.replace(/:[^:]*$/, '')) };
}

/** For the member's own page: whether to keep showing how to get help. True while a message of theirs has an open mark; a mark that staff closed takes it away. */
export async function supportFor(agency: AgencyRow, personId: string): Promise<{ line: string | null } | null> {
  const [hit] = await query(`select 1 from msg_message m where m.agency_id = $1 and m.direction = 'in' and m.author_ref_id = $2 and m.meta ? 'danger' and m.meta ->> 'danger_by' <> 'unclear' and m.thread_id in ${crisisThreadsSql()} limit 1`, [agency.id, personId]);
  return hit ? { line: ownLine(agency) } : null;
}

defineAction({
  name: 'get_open_crisis', title: 'Possible crisis of a member', effect: 'read', permission: ['member.view'], description: 'Whether a message or answer of this member raised a possible crisis that nobody has closed yet, who was told and who is on it.',
  input: z.object({ member_id: z.uuid().describe('The member') }), run: async (ctx, i) => { await getRecord(ctx, 'member', i.member_id, { audit: false }); return { crisis: await openCrisis(ctx, { memberId: i.member_id }) }; },
});

defineAction({
  name: 'get_crisis_of_task', title: 'Possible crisis of a task', effect: 'read', permission: ['task.view'], description: 'Who is on an urgent safety task, who else was told, and the number to call.',
  input: z.object({ task_id: z.uuid().describe('The task') }), run: async (ctx, i) => { await getRecord(ctx, 'task', i.task_id, { audit: false }); return { crisis: await openCrisis(ctx, { taskId: i.task_id }) }; },
});

defineAction({
  name: 'list_my_open_crises', title: 'People who may be in danger', effect: 'read', permission: ['task.view'], description: 'The urgent tasks of the person who asks about somebody who may be in danger, with who is on it.',
  input: z.object({}), run: async (ctx) => {
    const params: unknown[] = [ctx.agency.id, ctx.user.id]; const rows = await query<{ id: string; subject: string; description: string | null; source_key: string; created_at: Date; member_id: string | null; lead_id: string | null; first_name: string | null; last_name: string | null }>(
      `select t.id, t.subject, t.description, t.source_key, t.created_at, t.member_id, t.lead_id, concat_ws(' ', m.first_name, m.preferred_name) as first_name, m.last_name from o_task t left join o_member m on m.id = t.member_id where t.agency_id = $1 and t.assignee_id = $2 and t.source = '${CRISIS}' and t.status in ${OPEN_TASK} and t.deleted_at is null and ${taskSeenSql(ctx, 't', (v) => `$${params.push(v)}`)} order by t.created_at limit 20`, params);
    return { crises: await Promise.all(rows.map(async (r) => {
      const mark = r.source_key.replace(/:[^:]*$/, ''); const c = (await openCrisis(ctx, { taskId: r.id }))!; const knows = readsAlarms(ctx); const why = knows ? markOfDetails(r.description)?.mark : null;
      return { ...c, subject: knows ? `${r.subject}${why ? `. ${why}` : ''}` : CALL_CARE_TEAM, who: /^(?:Call|Reach) (.+?)(?: safely)? now$/.exec(r.subject)?.[1] ?? (r.first_name || r.last_name ? [r.first_name, r.last_name].filter(Boolean).join(' ') : null), call: await numberOf(ctx, r, mark), first_name: r.first_name, last_name: r.last_name, /** Who it is about, so that two tasks about one person are told as one person, and two people with one name as two. */ person: r.member_id ?? r.lead_id ?? r.id, task_id: r.id, mark: '', since: r.created_at };
    })) };
  },
});

defineAction({
  name: 'start_on_crisis', title: 'Say that you are on an urgent safety task', effect: 'change', permission: ['task.edit'], description: 'Tells the others that this person is on an urgent safety task. Whoever has no task of their own for it gets one, so that nobody of the care team loses theirs.',
  input: z.object({ task_id: z.uuid().describe('The urgent safety task') }), run: async (ctx, i) => {
    const seen = await getRecord(ctx, 'task', i.task_id, { audit: false }); if (seen.source !== CRISIS || ['done', 'cancelled'].includes(String(seen.status))) throw conflict('This task is closed already.');
    const agencyId = ctx.agency.id; const mark = String(seen.source_key).replace(/:[^:]*$/, ''); const own = (await openTasks(agencyId, mark)).find((t) => t.assignee_id === ctx.user.id);
    if (own) { if (own.status !== 'in_progress') await updateRecord(ctx, 'task', own.id, { status: 'in_progress' }); return { task_id: own.id }; }
    const system = await systemCtx(agencyId); const t = await getRecord(system, 'task', i.task_id, { audit: false, system: true });
    const made = await createRecord(system, 'task', { ...Object.fromEntries(['subject', 'priority', 'type', 'due_date', 'member_id', 'episode_id', 'lead_id', 'contact_id', 'description_rich'].map((k) => [k, t[k] ?? null])), status: 'in_progress', assignee_id: ctx.user.id, source: CRISIS, source_key: `${mark}:${ctx.user.id}` }, { system: true, reason: `${ctx.user.name} is on it` });
    const { addEvent } = await import('../messaging/service.js'); for (const id of await threadsOf(agencyId, mark)) await addEvent(agencyId, id, `${ctx.user.name} is on it.`, { id: ctx.user.id, name: ctx.user.name });
    return { task_id: String(made.id) };
  },
});

export function startCrisisJobs(): void {
  // First whether the AI service answers, then what waits for it.
  const look = async () => { await askWhetherBack().catch(logFailure('State of the AI service')); await checkAgain(); }; once(look, 20_000); every(look, 60_000); every(() => remindCrisis(), 5 * 60_000); startMeasureJob();
}
