// Drafts for care: an update to the care plan from newly signed notes, a summary before a visit, and a reply to a member's message.
import { isSpanishDraft } from './spanish-review.js';
import { forbidden } from '../../lib/errors.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, createRecord, getRecord } from '../../platform/engine.js';
import { newVersion, updateGoalProgress } from '../clinical/careplans.js';
import { createTask, sysUpdate } from '../clinical/common.js';
import { toDay } from '../clinical/rules.js';
import { langOf, roomInText } from '../messaging/rules.js';
import { messagingSettings } from '../messaging/settings.js';
import { goalFacts, noteFacts, taskFacts } from './facts.js';
import { draftFor, draftKind, settle, type Found } from './drafts.js';
import { generate } from './generate.js';
import { memberFor, newNumbers, notesOf, planOf, straight, tooLong } from './write.js';

type Row = Record<string, any>;
const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const flat = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const wordsOf = (n: Row): string => flat(JSON.stringify([n.narrative, n.member_response, n.plan, n.template_answers, n.amendments]).replace(/\\n/g, ' ').replace(/\\"/g, '"'));

// ---------- Care plan ----------

const Source = z.object({ note: z.string(), quote: z.string().max(300) }); const text = (n: number) => z.string().trim().min(1).max(n);
const Change = z.object({ type: z.enum(['new_goal', 'progress', 'new_action', 'check']), title: text(200), detail: z.string().max(400).nullish(), goal_id: z.string().nullish(), domain: z.string().nullish(), action: z.string().max(400).nullish(), status: z.string().nullish(), sources: z.array(Source).min(1).max(3) });
const Plan = z.object({ changes: z.array(Change).max(8) }); type PlanChange = z.infer<typeof Change>;
/** Signed this long ago at least: a day's notes are often signed one after the other. */
const SETTLE_MINUTES = 15;
const SINCE = `coalesce(p.approved_at, p.created_at)`;

draftKind('care_plan', {
  find: async (agency) => query<Found>(
    `select p.id::text || ':' || (array_agg(n.id order by n.signed_at desc))[1]::text as material, coalesce(e.care_manager_id, p.author_id) as owner_id, p.member_id, 'care_plan' as record_type, p.id::text as record_id
       from o_care_plan p join o_episode e on e.id = p.episode_id and e.stage = 'enrolled' join o_note n on n.agency_id = p.agency_id and n.member_id = p.member_id and n.deleted_at is null and n.status in ('signed', 'amended') and not coalesce(n.sensitive, false) and n.signed_at > ${SINCE}
      where p.agency_id = $1 and p.deleted_at is null and p.status = 'active' and coalesce(e.care_manager_id, p.author_id) is not null and not exists (select 1 from o_care_plan d where d.episode_id = p.episode_id and d.deleted_at is null and d.status in ('draft', 'returned', 'in_review'))
      group by p.id, e.id having max(n.signed_at) < $2::timestamptz - interval '${SETTLE_MINUTES} minutes' order by max(n.signed_at) limit 20`, [agency.id, now()]),
  still: async (d) => (await query(`select 1 from o_care_plan p where p.id = $1 and p.deleted_at is null and p.status = 'active' and not exists (select 1 from o_care_plan x where x.episode_id = p.episode_id and x.deleted_at is null and x.status in ('draft', 'returned', 'in_review'))`, [d.record_id])).length > 0,
  make: async (reader, f) => {
    const plan = await getRecord(reader, 'care_plan', f.record_id); const since = toDay(plan.approved_at ?? plan.created_at)!; const all = await notesOf(reader, f.member_id!, { limit: 40 }); const cut = new Date(String(plan.approved_at ?? plan.created_at)).getTime();
    const notes = all.filter((n) => new Date(String(n.signed_at)).getTime() > cut).slice(0, 20).reverse(); if (!notes.length) return null; const { member, pronouns } = await memberFor(reader, f.member_id);
    const goals = await query<Row>(`select id::text, goal, domain, status, progress_pct, target_date, objectives from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [reader.agency.id, f.record_id]); const actions = await query<Row>(`select goal_id::text, description, status from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null`, [reader.agency.id, f.record_id]);
    const lists = await agencyPicklists(reader.agency.id); const opts = (k: string) => (lists.find((l) => l.key === k)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
    const domains = opts('care_domain'); const states = opts('goal_status'); const byKey = new Map(notes.map((n, i) => [`N${i + 1}`, n])); const goalKey = new Map(goals.map((g, i) => [`G${i + 1}`, g]));
    const data = { member, care_plan_goals: goals.map((g, i) => ({ goal: `G${i + 1}`, text: g.goal, domain: g.domain, status: g.status, progress_percent: g.progress_pct, target_date: g.target_date, objectives: g.objectives, actions: actions.filter((a) => a.goal_id === g.id).map((a) => `${a.description} (${a.status})`) })), notes_signed_since_the_plan: notes.map((n, i) => ({ note: `N${i + 1}`, date: n.service_date, type: n.type, narrative: n.narrative, member_response: n.member_response, plan: n.plan, answers: n.template_answers, amendments: n.amendments })), allowed_domains: domains, allowed_goal_statuses: states.filter((s) => !['discontinued'].includes(s.value)) };
    const r = await generate(reader, {
      kind: 'draft_care_plan', material: { data, pronouns }, schema: Plan,
      task: 'Compare the notes signed since the care plan was approved with the plan. Suggest only changes that a note clearly supports and that the plan does not hold yet: a new goal for a need the member stated, progress on a goal, a new action under a goal. When two notes disagree about something that matters for care, add an item of type check titled like "Alcohol use: two notes disagree", with what to ask in detail, and suggest no goal or action for it. At most six items, the most important first. An empty list is a good answer when the plan already covers the notes.',
      form: '{"changes": [{"type": "new_goal | progress | new_action | check", "title": "the goal, or the action, or what moved, in at most 15 words, for progress like: Move to stable housing: application sent", "detail": "for check: what to do before a goal is added; otherwise empty", "goal_id": "G1 and so on, for progress and new_action", "domain": "one of allowed_domains value, for new_goal", "action": "for new_goal: the first step staff will take, or empty", "status": "for progress: one of allowed_goal_statuses value", "sources": [{"note": "N1", "quote": "words copied exactly from that note, at most 25 words, words of the member when there are some"}]}]}',
      check: (v) => v.changes.flatMap((c, i) => {
        const at = `Item ${i + 1}`; const out: string[] = []; for (const s of c.sources) { const n = byKey.get(s.note); if (!n) out.push(`${at}: there is no note ${s.note}.`); else if (!wordsOf(n).includes(flat(s.quote).replace(/[.…]+$/, ''))) out.push(`${at}: the quote is not in note ${s.note}. Copy the words exactly.`); }
        if (['progress', 'new_action'].includes(c.type) && !goalKey.has(c.goal_id ?? '')) out.push(`${at}: name the goal, such as G1.`); if (c.type === 'new_goal' && !domains.some((d) => d.value === c.domain)) out.push(`${at}: use one of the allowed domains.`); if (c.type === 'progress' && !states.some((s) => s.value === c.status)) out.push(`${at}: use one of the allowed goal statuses.`); if (c.type === 'check' && c.sources.length < 2) out.push(`${at}: a check names both notes.`);
        const bad = newNumbers(`${c.title} ${c.detail ?? ''} ${c.action ?? ''}`, data); if (bad.length) out.push(`${at}: these numbers are not in the data: ${bad.join(', ')}.`); return out;
      }),
    });
    if (!r.changes.length) return null; const label = (l: Array<{ value: string; label: string }>, x: unknown) => l.find((o) => o.value === x)?.label ?? null;
    const order = [...r.changes].sort((a, b) => Number(a.type === 'check') - Number(b.type === 'check')); const changes = order.map((c, i) => { const g = goalKey.get(c.goal_id ?? ''); return { key: `c${i + 1}`, type: c.type, title: c.title, detail: c.detail || null, goal_id: g?.id ?? null, goal: g?.goal ?? null, was: c.type === 'progress' ? label(states, g?.status) : null, status: c.type === 'progress' ? c.status : null, status_label: c.type === 'progress' ? label(states, c.status) : null, domain: c.type === 'new_goal' ? c.domain : null, action: c.type === 'new_goal' ? c.action || null : null, sources: c.sources.map((s) => { const n = byKey.get(s.note)!; return { note_id: n.id, date: n.service_date, quote: s.quote.trim().replace(/^["“”']+|["“”']+$/g, '') }; }) }; });
    return { title: 'Care plan update', made_from: `${count(notes.length, 'note')} signed since ${dayWords(since)}`, content: { changes, facts: [...goalFacts(goals, f.record_id), ...noteFacts(notes)] } };
  },
});

const Edited = z.object({ key: z.string().max(10), title: text(500).describe('The goal, action or progress as the person wants it.'), action: z.string().trim().max(500).nullish(), domain: z.string().max(60).nullish(), status: z.string().max(60).nullish() });
defineAction({
  name: 'accept_care_plan_draft', title: 'Add an AI draft to a new version of the care plan', effect: 'change', permission: ['care_plan.create'], description: 'Starts a new version of the care plan with the changes the person kept. The version is a draft and still needs approval.',
  input: z.object({ id: z.uuid().describe('The draft.'), changes: z.array(Edited).min(1, 'Choose at least one change.').max(12).describe('The changes to keep, as edited.') }),
  run: async (ctx, i) => {
    const d = await draftFor(ctx, i.id, 'care_plan'); const all = (d.content.changes as Array<Omit<PlanChange, 'sources'> & { key: string; goal_id: string | null; sources: Array<{ note_id: string; date: string; quote: string }> }>); const keep = i.changes.map((e) => { const c = all.find((x) => x.key === e.key); if (!c || c.type === 'check') throw badRequest('This change is not in the draft.'); return { c, e }; });
    const made = await newVersion(ctx, d.record_id, `From ${d.made_from}`); const plan = made.plan as Row; const goals = await query<Row>(`select n.id, o.id::text as old from o_care_plan_goal n join o_care_plan_goal o on coalesce(o.lineage_id, o.id::text) = n.lineage_id and o.care_plan_id = $2 where n.agency_id = $1 and n.care_plan_id = $3`, [ctx.agency.id, d.record_id, plan.id]); const now_ = (id: string | null) => goals.find((g) => g.old === id)?.id as string | undefined;
    for (const { c, e } of keep) {
      const from = `From the note of ${c.sources.map((s) => dayWords(s.date)).join(' and ')}`; const base = { care_plan_id: plan.id, member_id: d.member_id };
      if (c.type === 'new_goal') { const g = await createRecord(ctx, 'care_plan_goal', { ...base, domain: e.domain ?? c.domain ?? 'other', goal: e.title, problem: `${from}: “${c.sources[0]!.quote}”` }); if (e.action?.trim()) await createRecord(ctx, 'care_plan_intervention', { ...base, goal_id: g.id, description: e.action.trim(), responsible_type: 'staff', responsible_user_id: d.owner_id }); }
      else { const goal = now_(c.goal_id as string | null); if (!goal) throw badRequest('The goal is no longer on the plan. Dismiss this draft.'); if (c.type === 'new_action') await createRecord(ctx, 'care_plan_intervention', { ...base, goal_id: goal, description: e.title, responsible_type: 'staff', responsible_user_id: d.owner_id }); else await updateGoalProgress(ctx, goal, { status: e.status ?? c.status ?? null, note: `${e.title}. ${from}.`, noteId: c.sources[0]!.note_id }); }
    }
    await sysUpdate(ctx, 'care_plan', String(plan.id), { change_reason: `From ${d.made_from}` }); await settle(ctx, d, 'accepted', { care_plan_id: plan.id, kept: keep.length, of: all.filter((c) => c.type !== 'check').length }); return { care_plan_id: plan.id as string };
  },
});
defineAction({
  name: 'task_from_draft_check', title: 'Add a task from an AI draft', effect: 'change', permission: ['task.create'], description: 'Makes a task to clear up something two notes disagree about.', input: z.object({ id: z.uuid().describe('The draft.'), key: z.string().max(10).describe('The item.') }),
  run: async (ctx, i) => { const d = await draftFor(ctx, i.id); const c = (d.content.changes as Array<Row> | undefined)?.find((x) => x.key === i.key && x.type === 'check'); if (!c) throw badRequest('This item is not in the draft.'); const plan = await getRecord(ctx, 'care_plan', d.record_id); const t = await createTask(ctx, { words: true, subject: String(c.title).slice(0, 200), description: String(c.detail ?? ''), assignee_id: ctx.user.id, due_date: addDays(agencyToday(ctx), 7), member_id: d.member_id, episode_id: plan.episode_id as string | null, source: 'Care plan', source_key: `ai_draft:${d.id}:${i.key}` }); return { task_id: t.id }; },
});

// ---------- Before a visit ----------

const Visit = z.object({ summary: z.array(text(300)).min(1).max(5), ask: z.array(text(200)).max(5) });
draftKind('visit', {
  find: async (agency) => {
    const zone = agency.timezone || 'America/Los_Angeles'; const today = dayIn(zone, now());
    return query<Found>(
      `select v.id::text || ':' || $2 as material, v.staff_id as owner_id, v.member_id, 'calendar_event' as record_type, v.id::text as record_id from o_calendar_event v
        where v.agency_id = $1 and v.deleted_at is null and v.member_id is not null and v.staff_id is not null and coalesce(v.status, 'scheduled') in ('scheduled', 'confirmed') and (v.start_at at time zone $3)::date = $2::date and v.start_at > $4 and extract(hour from ($4::timestamptz at time zone $3)) >= 5
          and exists (select 1 from o_note n where n.agency_id = v.agency_id and n.member_id = v.member_id and n.deleted_at is null and n.status in ('signed', 'amended') and not coalesce(n.sensitive, false)) order by v.start_at limit 40`, [agency.id, today, zone, now()]);
  },
  still: async (d) => (await query(`select 1 from o_calendar_event where id::text = $1 and deleted_at is null and coalesce(status, 'scheduled') in ('scheduled', 'confirmed', 'checked_in', 'in_session') and start_at > $2::timestamptz - interval '3 hours'`, [d.record_id, now()])).length > 0,
  make: async (reader, f) => {
    const v = await getRecord(reader, 'calendar_event', f.record_id); const { member, pronouns } = await memberFor(reader, f.member_id); const notes = await notesOf(reader, f.member_id!, { limit: 3 }); if (!notes.length) return null;
    const tasks = await query<Row>(`select subject, to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(cardinality(episode_tags), 0) = 0 and status in ('open', 'in_progress', 'waiting') order by due_date nulls last limit 8`, [reader.agency.id, f.member_id]);
    const data = { member: { first_name: member?.first_name, pronouns: member?.pronouns }, appointment: { title: v.title, starts: v.start_at }, care_plan: await planOf(reader, f.member_id), last_notes_newest_first: notes.map(({ id: _i, ...n }) => n), open_tasks: tasks };
    const r = await generate(reader, { kind: 'draft_visit', material: { data, pronouns }, schema: Visit, task: 'Prepare a staff member for this appointment, to be read in half a minute. Say what happened at the last contacts and what is still open, then what to ask today because of it and because of the open actions in the care plan.', form: '{"summary": ["one short sentence each, at most four"], "ask": ["one short question or thing to check each, at most four"]}', check: (x) => { const bad = newNumbers([...x.summary, ...x.ask].join(' '), data); return bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []; } });
    const at = new Date(String(v.start_at)).toLocaleTimeString('en-US', { timeZone: reader.agency.timezone, hour: 'numeric', minute: '2-digit' }).replace(/ (AM|PM)$/, '');
    return { title: `Summary for the ${at} visit`, made_from: `Last ${count(notes.length, 'note')}${tasks.length ? `, ${count(tasks.length, 'open task')}` : ''}`, content: { ...r, starts_at: v.start_at, notes: notes.map((n) => ({ id: n.id, date: n.service_date })), tasks, facts: [...goalFacts(data.care_plan), ...noteFacts(notes), ...taskFacts(tasks)] } };
  },
});

// ---------- A member's message ----------

const Reply = z.object({ text: text(1500) });
const LAST = `(select m.id, m.direction, m.created_at from msg_message m where m.thread_id = t.id and m.direction in ('in', 'out') order by m.created_at desc limit 1)`;
draftKind('reply', {
  find: async (agency) => query<Found>(
    `select l.id::text as material, t.assignee_id as owner_id, t.member_id, 'conversation' as record_type, t.id::text as record_id from o_conversation t cross join lateral ${LAST} l join o_member b on b.id = t.member_id
      where t.agency_id = $1 and t.deleted_at is null and not coalesce(t.sensitive, false) and not coalesce(b.safety_hold, false) and b.date_of_death is null and coalesce(t.status, 'open') <> 'closed' and t.assignee_id is not null and l.direction = 'in' and l.created_at > $2::timestamptz - interval '3 days' order by l.created_at limit 20`, [agency.id, now()]),
  still: async (d) => (await query(`select 1 from o_conversation t cross join lateral ${LAST} l where t.id::text = $1 and t.deleted_at is null and l.id::text = $2`, [d.record_id, d.material])).length > 0,
  make: async (reader, f) => {
    const { threadFor } = await import('../messaging/service.js'); const thread = await threadFor(reader, f.record_id, 'view'); if (thread.sensitive) return null; const { member, pronouns } = await memberFor(reader, f.member_id);
    const last = (await query<Row>(`select id::text, direction, channel, body, created_at from msg_message where agency_id = $1 and thread_id = $2 and direction in ('in', 'out') order by created_at desc limit 8`, [reader.agency.id, f.record_id])).reverse(); const theirs = last.at(-1); if (!theirs?.body?.trim()) return null;
    // “Ok” and “thank you” end a conversation. Nobody has to answer them.
    if (/^(ok(ay)?|k|thanks?( you)?|thank u|ty|great|got it|perfect|gracias|muchas gracias|est[aá] bien|de acuerdo|listo)[\s.!👍🙏]*$/iu.test(theirs.body.trim())) return null;
    // A reply that no channel could carry is not prepared: the person would have nowhere to send it.
    const { channelOptions, participantsOf } = await import('../messaging/service.js'); const people = await participantsOf(f.record_id); const ways = await channelOptions(reader.agency, thread, people.find((p) => p.kind !== 'staff' && p.is_primary) ?? people.find((p) => p.kind !== 'staff') ?? null);
    if (!ways.options.some((o) => o.channel !== 'note' && o.available && !o.typed)) return null;
    const next = await query<Row>(`select title, start_at from o_calendar_event where agency_id = $1 and member_id = $2 and deleted_at is null and start_at > $3 and coalesce(status, 'scheduled') in ('scheduled', 'confirmed') order by start_at limit 2`, [reader.agency.id, f.member_id, now()]);
    const [w] = await query<{ written_language: string | null }>(`select written_language from o_member where agency_id = $1 and id = $2`, [reader.agency.id, f.member_id]);
    // A text has only so much room, and what is over it could not be sent.
    const room = theirs.channel === 'sms' ? roomInText(messagingSettings(reader.agency), langOf(w?.written_language)) ?? 1500 : 1500;
    const data = { today: dayIn(reader.agency.timezone, now()), member, agency: reader.agency.name, staff_first_name: reader.user.name.split(' ')[0], conversation_oldest_first: last.map(({ id: _i, ...m }) => ({ ...m, direction: m.direction === 'in' ? 'from the member' : 'from the agency' })), next_appointments: next };
    const r = await generate(reader, { kind: 'draft_reply', material: { data, pronouns }, schema: Reply, task: `Write a reply to the member’s last message for the staff member to start from. Plain and warm, at most five short sentences, in the language of the member’s last message. Repeat no health detail that the member did not write. Promise nothing and confirm nothing that the data does not show. When an answer needs a fact that is not here, leave a gap in square brackets. If the message suggests danger to someone, write only a short reply that asks them to call 911 or 988 now and says that staff will call.${room < 1500 ? ` At most ${room} characters in all.` : ''}`, form: '{"text": "the reply"}', check: (x) => { const bad = newNumbers(x.text, data).filter((k) => !['911', '988'].includes(k)); return [...(bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []), ...tooLong(x.text, room)]; } });
    const at = new Date(theirs.created_at as string).toLocaleString('en-US', { timeZone: reader.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); return { title: 'Reply to a message', made_from: `Message received ${at}`, content: { text: theirs.channel === 'sms' ? straight(r.text) : r.text, message: theirs.body, facts: [{ label: `The member’s message, ${at}`, path: null, known: 'member_reported' as const }, ...(next.length ? [{ label: count(next.length, 'next appointment'), path: null, known: 'staff_entered' as const }] : [])] } };
  },
});
defineAction({ name: 'use_ai_draft', title: 'Use an AI draft', effect: 'change', permission: [], description: 'Marks a prepared reply or summary as used. The person sends or files the text themselves.', input: z.object({ id: z.uuid().describe('The draft.') }), run: async (ctx: Ctx, i) => {
  const d = await draftFor(ctx, i.id);
  if (['reply', 'missed'].includes(d.kind) && !ctx.can('messaging.spanish_review')) {
    const [m] = d.member_id ? await query<{ written_language: string | null }>(`select written_language from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, d.member_id]) : [];
    if (isSpanishDraft(String(d.content.text ?? ''), m?.written_language)) throw forbidden('A Spanish draft is used by a reviewer your agency names as qualified in Spanish. Ask one to review it, or write the reply yourself.');
  }
  await settle(ctx, d, 'accepted'); return { ok: true };
} });
