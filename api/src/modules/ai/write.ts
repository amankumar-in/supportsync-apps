// "Write with AI" beside a long text field (TELE-223). The person types or speaks a few words, or starts from what the record holds; the text lands
// in the field and nothing is saved until they save it. Precedent: field generation in a Salesforce record form.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { ownWords } from './own-words.js';
import { langOf, roomInText } from '../messaging/rules.js';
import { messagingSettings } from '../messaging/settings.js';
import { closedToAi, generate, readerOf, type Material, asSent } from './generate.js';
import { named } from './facts.js';
import { assertAiOn, readAbout } from './gate.js';
import { aiMayRead, type ForRecord } from './opened.js';
import { aiText } from './texts.js';

type Row = Record<string, any>;
export type Place = 'note' | 'form' | 'referral' | 'message' | 'compliance' | 'letter' | 'template' | 'task' | 'billing' | 'month';
export { ownWords };

export async function memberFor(ctx: Ctx, id: unknown): Promise<{ member: Row | null; pronouns: boolean }> { if (!id) return { member: null, pronouns: true }; readAbout(id); const m = await getRecord(ctx, 'member', String(id)); return { member: { first_name: m.preferred_name || m.first_name, last_name: m.last_name, pronouns: m.pronouns ?? null, language: (m._labels as Row)?.language ?? m.language ?? null }, pronouns: Boolean(m.pronouns) }; }
/** Signed notes of a member, newest first, as far as this person may read them. */
export async function notesOf(ctx: Ctx, memberId: string, o: { since?: string | null; limit?: number } = {}): Promise<Row[]> {
  readAbout(memberId); const { listRecords } = await import('../../platform/engine.js'); const rows = await named(ctx, 'note', (await listRecords(ctx, 'note', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['signed', 'amended'] }, ...(o.since ? [{ field: 'service_date', op: 'gte' as const, value: o.since }] : [])], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: o.limit ?? 8 })).records);
  return rows.map((n) => ({ id: n.id, number: n.number, service_date: String(n.service_date).slice(0, 10), signed_at: n.signed_at, type: (n._labels as Row)?.type ?? n.type, narrative: n.narrative, member_response: n.member_response, plan: n.plan, template_answers: n.content, amendments: ((n.amendments ?? []) as Row[]).map((a) => a.text) }));
}

export interface TickedGoal { goal_id: string; progress_note?: string | null; status?: string | null; progress_pct?: number | null }
/** The member's care plan in effect as the AI reads it: open goals, their objectives and open actions, and which of them this note is about. What the member said in their own words stays out: it is quoted by people only. */
export async function planOf(ctx: Ctx, memberId: unknown, ticked: TickedGoal[] = []): Promise<Row[]> {
  if (!memberId || !ctx.can('care_plan.view')) return []; readAbout(memberId);
  const goals = await query<Row>(`select g.id::text, g.goal, g.domain, g.status, g.progress_pct, g.objectives, to_char(g.target_date, 'YYYY-MM-DD') as target_date from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where g.agency_id = $1 and g.member_id = $2 and g.deleted_at is null and p.deleted_at is null and ((p.status = 'active' and coalesce(g.status, 'not_started') not in ('met', 'not_met', 'discontinued')) or g.id::text = any($3::text[])) order by g.position nulls last, g.created_at limit 15`, [ctx.agency.id, memberId, ticked.map((t) => t.goal_id)]);
  const actions = goals.length ? await query<Row>(`select goal_id::text, description, status, to_char(due_date, 'YYYY-MM-DD') as due from o_care_plan_intervention where agency_id = $1 and goal_id::text = any($2::text[]) and deleted_at is null and coalesce(status, 'planned') in ('planned', 'in_progress') order by due_date nulls last limit 40`, [ctx.agency.id, goals.map((g) => g.id)]) : [];
  return goals.map((g) => { const t = ticked.find((x) => x.goal_id === g.id); return { goal: g.goal, area: g.domain, status: g.status, progress_percent: g.progress_pct, target_date: g.target_date, objectives: Array.isArray(g.objectives) ? (g.objectives as unknown[]).map((o) => (typeof o === 'string' ? o : (o as Row)?.text ?? (o as Row)?.label ?? o)) : [], open_actions: actions.filter((a) => a.goal_id === g.id).map(({ goal_id: _g, ...a }) => a), ...(t ? { ticked_on_this_note: true, progress_written_on_this_note: t.progress_note ?? null } : {}) }; });
}

/** What each billing field is for. A field that is not named here gets no text: the AI never writes an amount, a code, a payer or a status. */
const BILLING: Record<string, string> = {
  write_off_note: 'Write the note to the person who approves a write-off: what was tried and why it stops here. One to four sentences.', payer_reason: 'Write the reason given to a payer for returning an overpayment: what was paid too much and how it was found. One to four neutral sentences.',
  item_note: 'Write a note on a claim follow-up item: who was reached, what they said, the reference number and what comes next. One to four sentences in the past tense.', amendment: 'Write to the author of a signed note what billing found missing or unclear in it, so that they can amend it if it is true. Never tell them what to write. One to three sentences.',
};
const amount = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PARTS = [['delivered_amount', 'Services delivered'], ['billed', 'Billed'], ['paid', 'Paid'], ['contractual', 'Contractual adjustments'], ['other', 'Other adjustments'], ['written_off', 'Written off'], ['outstanding', 'Outstanding at the end of the month']] as const;
/** The month beside the one before, worked out here: the AI only puts it into words. Totals of the agency and of each payer, with no program and no member. */
export async function monthChanges(ctx: Ctx, period: string): Promise<Row> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw badRequest('Choose the month first.'); const { monthFigures } = await import('../billing/month-figures.js'); const [y, m] = period.split('-').map(Number); const before = m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`;
  const here = await monthFigures(ctx, period); const was = await monthFigures(ctx, before); type Rows = typeof here.totals; const sum = (rows: Rows, k: (typeof PARTS)[number][0]) => Math.round(rows.reduce((s, r) => s + Number(r[k] ?? 0), 0) * 100) / 100;
  const line = (what: string, a: number, b: number) => ({ what, this_month: amount(a), month_before: amount(b), change: a === b ? 'the same' : `${amount(Math.abs(a - b))} ${a > b ? 'more' : 'less'}` });
  const payers = [...new Set([...here.totals, ...was.totals].map((r) => r.payer))].flatMap((p) => (['billed', 'paid'] as const).map((k) => ({ payer: p, k, a: sum(here.totals.filter((r) => r.payer === p), k), b: sum(was.totals.filter((r) => r.payer === p), k) }))).filter((x) => x.a !== x.b).sort((x, z) => Math.abs(z.a - z.b) - Math.abs(x.a - x.b)).slice(0, 6);
  return { month: period, month_before: before, totals: PARTS.map(([k, what]) => line(what, sum(here.totals, k), sum(was.totals, k))), largest_changes_by_payer: payers.map((x) => ({ payer: x.payer, ...line(x.k === 'paid' ? 'Paid' : 'Billed', x.a, x.b) })), services_not_billed: { this_month: here.unbilled.count, amount: amount(here.unbilled.amount), month_before: was.unbilled.count } };
}

interface Input { goals?: TickedGoal[] | null; place: Place; record_id?: string | null; member_id?: string | null; field: string; label: string; words: string; around: Record<string, string> }
/** What each place gives the AI, and what it asks for. Read with the person's own access. */
async function material(ctx: Ctx, i: Input): Promise<{ m: Material; ask: string }> {
  const need = (p: string) => { if (!ctx.can(p)) throw forbidden(); };
  // Reusable wording is about no member: only the person's own words go, and the merge fields come back as they were.
  if (i.place === 'template') {
    need('conversation.edit'); if (!i.words) throw fieldError('words', 'Write or say a few words first.');
    return { m: { pronouns: true, data: { agency: ctx.agency.name, words_of_the_staff_member: i.words, kind_of_message: i.around } }, ask: 'Write reusable message wording in plain language from the staff member’s words, in the language of those words, warm and direct, at most five short sentences. Keep every {{field}} exactly as written and add none. No health details, no advertising, promise nothing that the words do not say.' };
  }
  if (i.place === 'note') {
    need('note.edit'); const n: Row = (await named(ctx, 'note', [await getRecord(ctx, 'note', i.record_id!)]))[0]!; if (n.status !== 'draft') throw badRequest('This note is signed. Correct it instead.'); const { member, pronouns } = await memberFor(ctx, n.member_id); const plan = await planOf(ctx, n.member_id, i.goals ?? ((n.goal_links ?? []) as TickedGoal[]));
    return { m: { pronouns, data: { member, note: { type: (n._labels as Row)?.type ?? n.type, service_date: n.service_date, contact_method: (n._labels as Row)?.contact_method ?? n.contact_method, participants: n.participants, duration_minutes: n.duration_minutes }, care_plan: plan, other_sections_of_this_note: i.around, words_of_the_staff_member: i.words } }, ask: `Write the section "${i.label}" of a service note. Use care_plan to name goals, objectives and open actions correctly and to say what comes next. Goals ticked on this note come first. Never say that something in the plan was done or discussed unless the staff member’s words or another section say so. ${i.words ? 'Turn the staff member’s own words into clear sentences and keep every fact in them.' : 'They wrote no words for it. Draw it only from the other sections of this note.'} Write only what belongs in this section, from the staff member's side. Name the member by first name. What happened is in the past tense and in simple sentences. ${/plan|next/i.test(i.label) ? 'This section says what will be done next: who does what, and by when if a date is given. ' : ''} If the note says nothing for this section, return an empty text.` };
  }
  if (i.place === 'form') { const { member, pronouns } = await memberFor(ctx, i.member_id); if (!i.words) throw fieldError('words', 'Write or say a few words first.'); return { m: { pronouns, data: { member, words_of_the_staff_member: i.words, other_answers: i.around } }, ask: `Write the answer to "${i.label}" on a form, from the staff member's own words. Keep every fact in them.` }; }
  // Comments on a referral that was sent: what happened, for whoever follows it up. The person's own words are all it knows.
  if (i.place === 'referral' && i.field !== 'reason') { need('referral_out.edit'); if (!i.words) throw fieldError('words', 'Write or say a few words first.'); return { m: { pronouns: false, data: { words_of_the_staff_member: i.words, referral: i.around } }, ask: 'Write a short comment for the record of an outgoing referral, from the staff member’s own words: what was done or said, by whom and when if the words say so. One to three sentences in the past tense.' }; }
  if (i.place === 'billing') {
    need('service_line.view'); if (!i.words) throw fieldError('words', 'Write or say a few words first.');
    const about = BILLING[i.field]; if (!about) throw badRequest('This field has no help from the AI.');
    return { m: { pronouns: false, data: { words_of_the_staff_member: i.words, item: i.around } }, ask: `${about} Write it from the staff member’s own words and keep every fact in them. Amounts, codes, dates and payer names stand exactly as given. Do not judge whether the payer is right, promise nothing, and name no member.` };
  }
  if (i.place === 'month') { need('billing.close_period'); return { m: { pronouns: true, data: { ...(await monthChanges(ctx, i.around.period ?? '')), ...(i.words ? { words_of_the_staff_member: i.words } : {}) } }, ask: 'Write the comment that goes with a closed billing month, for the person who reads the packet: what changed against the month before, the largest changes first, in two to five sentences. Say more or less, never why, unless the staff member’s words say why. Amounts stand exactly as given. Work out no new number.' }; }
  if (i.place === 'referral') {
    need('referral_out.create'); if (!i.member_id) throw badRequest('Choose the member first.'); const { member, pronouns } = await memberFor(ctx, i.member_id); const notes = await notesOf(ctx, i.member_id, { limit: 4 });
    const goals = await planOf(ctx, i.member_id);
    return { m: { pronouns, data: { member: { first_name: member?.first_name, pronouns: member?.pronouns }, referral: i.around, words_of_the_staff_member: i.words, care_plan: goals, signed_notes: notes.map(({ id: _i, ...n }) => n) } }, ask: 'Write the reason for this referral, two to four sentences for the organization that receives it. Share only what they need to give this service: the need and what was tried. Leave out diagnoses, medicines, substance use, mental health, immigration and family details unless the staff member’s words name them.' };
  }
  if (i.place === 'message') {
    need('conversation.edit'); const thread = i.record_id ? await (await import('../messaging/service.js')).threadFor(ctx, i.record_id, 'edit') : null; if (thread?.sensitive && !aiMayRead(thread)) throw forbidden(aiText('restricted_conversation'));
    // The conversation says who it is about; a member named beside it must be the same one.
    if (thread && i.member_id && thread.member_id !== i.member_id) throw badRequest('This conversation is about another member.'); const { member, pronouns } = await memberFor(ctx, thread ? thread.member_id : i.member_id);
    const last = i.record_id ? await query(`select direction, channel, body, created_at from msg_message where agency_id = $1 and thread_id = $2 and direction in ('in', 'out') order by created_at desc limit 8`, [ctx.agency.id, i.record_id]) : []; if (!i.words && !last.length) throw fieldError('words', 'Write or say a few words first.');
    return { m: { pronouns, data: { member, agency: ctx.agency.name, staff_first_name: ctx.user.name.split(' ')[0], conversation_oldest_first: last.reverse(), words_of_the_staff_member: i.words } }, ask: 'Write a short message to the member in plain language, at most five short sentences, warm and direct, in the language of the staff member’s words, or else of the member’s last message. No health details beyond what the member wrote. Promise nothing that the words do not say. When the answer needs a fact that is not here, leave a gap in square brackets for the staff member.' };
  }
  if (i.place === 'task') {
    need('task.edit'); if (!i.words) throw fieldError('words', 'Write or say a few words first.'); const t = i.record_id ? await getRecord(ctx, 'task', i.record_id) : null; const { member, pronouns } = await memberFor(ctx, t ? t.member_id : i.member_id);
    return { m: { pronouns, data: { member: member ? { first_name: member.first_name, pronouns: member.pronouns } : null, task: t ? { subject: t.subject, due: t.due_date } : null, words_of_the_staff_member: i.words } }, ask: 'Write the description of a task for the colleague who does it, from the staff member\u2019s own words: what is to be done and what they need to know, in a few short sentences or lines. Add nothing that the words do not say.' };
  }
  if (i.place === 'compliance') { if (!i.words) throw fieldError('words', 'Write or say a few words first.'); return { m: { pronouns: true, data: { words_of_the_staff_member: i.words, item: i.around } }, ask: `Write "${i.label}" for a compliance record: neutral, factual and in the past tense, from the staff member's own words. No blame, no opinion, no legal conclusion.` }; }
  if (!i.words) throw fieldError('words', 'Write or say a few words first.'); const { member, pronouns } = await memberFor(ctx, i.member_id); return { m: { pronouns, data: { member, agency: ctx.agency.name, words_of_the_staff_member: i.words, letter: i.around } }, ask: `Write "${i.label}" of a letter in plain language that an eighth grader can read, from the staff member's own words.` };
}

const CLOCK = /(?<![\d:-])(\d{1,2}):([0-5]\d)(?::\d\d)?/g; const HOUR = /(?<![\d:-])(\d{1,2})\s*[ap]\.?\s*m\b/gi;
/** Numbers that the text has and the material does not: a date, an amount, a count or a time of day that nobody gave. A time counts as a whole: 1:00 is not known because a 1 and a 00 stand somewhere.
 *  The material is compared as the AI was given it, with its times in the agency's own zone. */
export function newNumbers(text: string, given: unknown): string[] {
  const nums = (s: string) => (s.match(/\d+/g) ?? []).map((x) => x.replace(/^0+(?=\d)/, '')); const all = JSON.stringify(asSent(given)); const known = new Set(nums(all)); for (const x of [...known]) if (Number(x) >= 13 && Number(x) <= 23) known.add(String(Number(x) - 12));
  const at = (h: string, m: string) => `${Number(h) % 12}:${m}`; const times = new Set([...[...all.matchAll(CLOCK)].map((m) => at(m[1]!, m[2]!)), ...[...all.matchAll(HOUR)].map((m) => at(m[1]!, '00'))]);
  const wrong = [...text.matchAll(CLOCK)].filter((m) => !times.has(at(m[1]!, m[2]!))).map((m) => m[0]); return [...new Set([...wrong, ...nums(text.replace(CLOCK, ' ')).filter((x) => !known.has(x))])];
}

/** A curly mark makes a text message count double, so what may go as a text is written with straight ones. */
export const straight = (t: string) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
export const tooLong = (t: string, room: number): string[] => (t.length > room ? [`It has ${t.length} characters and at most ${room} can be sent. Write it shorter.`] : []);
const LONG = 8000;
const recordOf = (i: { place: string; record_id?: string | null }): ForRecord | null => (i.record_id && i.place === 'note' ? { object: 'note', id: i.record_id } : i.record_id && i.place === 'message' ? { object: 'conversation', id: i.record_id } : null);
defineAction({
  name: 'write_with_ai', title: 'Write with AI', effect: 'read', permission: [], description: 'Writes one long text field from the person’s own words and what the record holds. Nothing is saved.',
  input: z.object({
    place: z.enum(['note', 'form', 'referral', 'message', 'compliance', 'letter', 'template', 'task', 'billing', 'month']).describe('Where the field is.'), record_id: z.uuid().nullish().describe('The record that is open.'), member_id: z.uuid().nullish().describe('The member it is about.'),
    field: z.string().max(120).describe('Key of the field.'), label: z.string().max(200).describe('Name of the field on the screen.'), words: z.string().max(LONG, 'This is too long to rewrite. Use at most 8,000 characters.').describe('What the person typed or said.'), goals: z.array(z.object({ goal_id: z.uuid(), progress_note: z.string().max(4000).nullish(), status: z.string().max(60).nullish(), progress_pct: z.number().nullish() })).max(30).nullish().describe('Care plan goals ticked on the note, as they stand on the screen.'), around: z.record(z.string().max(120), z.string().max(LONG)).nullish().describe('Other fields on the screen as they stand.'),
    how: z.enum(['write', 'shorter', 'again']).describe('Write it, write it shorter, or write it another way.'), before: z.string().max(LONG).nullish().describe('The text it wrote before.'),
  }),
  run: async (ctx, i) => closedToAi(async () => {
    await assertAiOn(ctx.agency.id, 'writing'); if (ownWords(i.field, i.label)) throw forbidden(aiText('own_words')); if (i.place === 'note' && !i.record_id) throw badRequest('Save the note first.');
    const reader = readerOf(ctx); const around = Object.fromEntries(Object.entries(i.around ?? {}).filter(([, v]) => v.trim()).slice(0, 25)); if (i.place === 'note' && !i.words.trim() && !Object.keys(around).length) throw fieldError('words', 'Write or say a few words first.');
    const { m, ask } = await material(reader, { ...i, words: i.words.trim(), around }); const data = i.how === 'write' || !i.before ? m.data : { ...m.data, text_written_before: i.before };
    const how = i.how === 'shorter' ? ' Make the text written before about half as long and keep the facts that matter most.' : i.how === 'again' ? ' Write it in another way than the text written before.' : '';
    // A text message has only so much room, and what is over it could not be sent.
    const [w] = i.place === 'message' && i.around?.channel === 'sms' && i.member_id ? await query<{ lang: string | null }>(`select written_language as lang from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, i.member_id]) : [null]; const room = i.place === 'message' && i.around?.channel === 'sms' ? roomInText(messagingSettings(ctx.agency), langOf(w?.lang)) : null;
    const r = await generate(reader, { kind: `write_${i.place}`, about: recordOf(i), task: ask + how + (room ? ` At most ${room} characters in all.` : ''), form: '{"text": "the text for the field"}', material: { ...m, data }, schema: z.object({ text: z.string().max(LONG) }), check: (v) => { const bad = newNumbers(v.text, data); return [...(bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []), ...(room ? tooLong(v.text, room) : [])]; } });
    if (!r.text.trim()) throw fieldError('words', 'There is not enough to write this from. Write or say a few words first.'); return { text: room ? straight(r.text.trim()) : r.text.trim() };
  }, recordOf(i)),
});

const Steps = z.object({ steps: z.array(z.object({ text: z.string().trim().min(3).max(240), source: z.string().max(200), quote: z.string().max(300).nullish() })).max(6) });
const plainText = (s: string) => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').trim();
defineAction({
  name: 'suggest_next_steps', title: 'Suggest next steps', effect: 'read', permission: ['note.edit'], description: 'Proposes next steps for a note from what the note says and the member’s care plan, each with its source. Nothing is saved: the person keeps or removes each one.',
  input: z.object({ record_id: z.uuid().describe('The note.'), field: z.string().max(120).describe('Key of the field the steps go to.'), label: z.string().max(200).describe('Name of the field on the screen.'), words: z.string().max(LONG).nullish().describe('What the field holds now.'), goals: z.array(z.object({ goal_id: z.uuid(), progress_note: z.string().max(4000).nullish(), status: z.string().max(60).nullish(), progress_pct: z.number().nullish() })).max(30).nullish().describe('Care plan goals ticked on the note.'), around: z.record(z.string().max(120), z.string().max(LONG)).nullish().describe('Other sections of the note as they stand.') }),
  run: async (ctx, i) => closedToAi(async () => {
    await assertAiOn(ctx.agency.id, 'writing'); const reader = readerOf(ctx); const around = Object.fromEntries(Object.entries(i.around ?? {}).filter(([, v]) => v.trim()).slice(0, 25));
    const n = await getRecord(reader, 'note', i.record_id); if (n.status !== 'draft') throw badRequest('This note is signed. Correct it instead.'); const plan = await planOf(reader, n.member_id, i.goals ?? ((n.goal_links ?? []) as TickedGoal[])); const { member, pronouns } = await memberFor(reader, n.member_id);
    const sections = Object.entries(around).map(([name, text], k) => ({ source: `S${k + 1}`, section: name, text })); const goals = plan.map((g, k) => ({ source: `G${k + 1}`, ...g })); if (!sections.length && !goals.some((g) => (g as Row).ticked_on_this_note)) throw fieldError('words', 'Write what happened, or tick a care plan goal, first.');
    const data = { member, service_date: n.service_date, sections_of_this_note: sections, care_plan: goals, already_written: i.words?.trim() || null };
    const r = await generate(reader, {
      kind: 'suggest_steps', about: { object: 'note', id: i.record_id }, material: { data, pronouns }, schema: Steps,
      task: 'Propose the next steps that follow from this note, and from the ticked goals and their open actions. One step is one short line that starts with a verb and says who does what and, only if the data says so, by when. Leave out what is already written or already done. Suggest no treatment, diagnosis or change of medicine. Name the source of each step. An empty list is a good answer.',
      form: '{"steps": [{"text": "the step", "source": "S1 or G1", "quote": "for S: the words of that section it comes from, copied exactly, at most 20 words; for G: empty"}]}',
      check: (v) => v.steps.flatMap((s, k) => { const at = `Step ${k + 1}`; const bad = newNumbers(s.text, data); const out = bad.length ? [`${at}: these numbers are not in the data: ${bad.join(', ')}.`] : []; const sec = sections.find((x) => x.source === s.source); if (sec ? !s.quote?.trim() || !plainText(sec.text).includes(plainText(s.quote).replace(/[.…]+$/, '')) : !goals.some((g) => g.source === s.source)) out.push(sec ? `${at}: copy the words from ${s.source} exactly.` : `${at}: there is no source ${s.source}.`); return out; }),
    });
    return { steps: r.steps.map((s) => { const sec = sections.find((x) => x.source === s.source); const g = goals.find((x) => x.source === s.source) as Row | undefined; return { text: s.text, from: sec ? 'note' as const : 'goal' as const, source: sec ? s.quote!.trim() : String(g!.goal) }; }) };
  }, { object: 'note', id: i.record_id }),
});
