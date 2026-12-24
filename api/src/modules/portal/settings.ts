// What the member app shows and how invitations work, set by the agency. The member's own rights (records requests, privacy
// choices, complaints, documents, to-dos, appointments) are always there and cannot be turned off.
import { assertOurs } from '../../platform/ours.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup, picklistOptions } from '../../platform/engine.js';
import { DEFAULT_SETTINGS, portalSettings, spanishApproved, spanishWords } from './service.js';
import { STANDARD_TODOS } from './standard-todos.js';

export const OPTIONAL_PARTS = ['messages', 'care_plan', 'health', 'coverage', 'billing', 'booking'] as const;
const LABEL: Record<(typeof OPTIONAL_PARTS)[number], string> = { messages: 'Messages', care_plan: 'Care plan', health: 'Health record', coverage: 'Insurance', billing: 'Bills', booking: 'Booking visits online' };
defineAction({
  name: 'get_portal_settings', title: 'See member website settings', effect: 'read', permission: ['setup.agency'], description: 'What the member website shows and how invitations work.', input: z.object({}),
  run: async (ctx) => {
    const [n] = await query<{ members: number; helpers: number; waiting: number }>(`select (select count(*)::int from portal_account where agency_id = $1 and status = 'active' and kind = 'member') as members, (select count(*)::int from portal_account where agency_id = $1 and status = 'active' and kind <> 'member') as helpers, (select count(*)::int from portal_invite where agency_id = $1 and used_at is null and revoked_at is null and expires_at > $2) as waiting`, [ctx.agency.id, now()]);
    const bills = Boolean((ctx.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
    const noteTypes = (await picklistOptions(ctx.agency.id, 'note_type')).map((o) => ({ value: o.value, label: o.label }));
    const programs = await query<{ value: string; label: string }>(`select id::text as value, name as label from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    const staff = await query<{ value: string; label: string }>(`select m.user_id as value, u.name as label from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]);
    const roles = await query<{ value: string; label: string }>(`select id as value, name as label from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]);
    const templates = [...STANDARD_TODOS.map((t) => ({ value: `std:${t.key}`, label: t.en.title })),
      ...await query<{ value: string; label: string }>(`select id::text as value, name as label from o_message_template where agency_id = $1 and channel = 'todo' and variant_of_id is null and deleted_at is null and coalesce(active, true) order by name`, [ctx.agency.id])];
    const queues = await query<{ value: string; label: string }>(`select 'queue:' || id as value, name as label from o_task_queue where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    const now_ = portalSettings(ctx.agency);
    const spanish = { waiting: spanishWords(now_) !== spanishWords(DEFAULT_SETTINGS) && !spanishApproved(now_), written_by: now_.spanish_written_by?.name ?? null, mine: now_.spanish_written_by?.id === ctx.user.id, approved_by: spanishApproved(now_) ? now_.spanish_approved!.by : null };
    const scoreForms = await query<{ value: string; label: string }>(`select id::text as value, name as label from o_form_definition where agency_id = $1 and deleted_at is null and category in ('assessment', 'instrument') order by name`, [ctx.agency.id]);
    return { scoreForms, queues, spanish, roles, templates, staff, noteTypes, programs, settings: portalSettings(ctx.agency), defaults: DEFAULT_SETTINGS, parts: OPTIONAL_PARTS.map((value) => ({ value, label: LABEL[value], ...(value === 'billing' && !bills ? { note: 'Member billing is off in Billing setup.' } : {}) })), counts: n };
  },
});
defineAction({
  name: 'save_portal_settings', title: 'Save member website settings', effect: 'change', permission: ['setup.agency'], description: 'Changes what the member website shows and how invitations work. A part turned off disappears at once for members and helpers.',
  input: z.object({
    hidden: z.array(z.enum(OPTIONAL_PARTS)).describe('Parts not shown.'), refills: z.boolean().describe('Members may ask for a medication refill.'), message_topics: z.boolean().optional().describe('Members choose a topic for a new message. Each team inbox says which topics it takes.'), response_time_text: z.string().trim().max(300).describe('Sentence above the message box about how fast the team answers.'), response_time_text_es: z.string().trim().max(300).describe('The same sentence in Spanish, written by a qualified person.'), name_before_sign_in: z.boolean().optional().describe('Show the organization’s name and logo before anyone signs in.'), help_line: z.string().trim().max(30).optional().describe('The phone number shown before sign-in. Without it, the agency’s main number.'), welcome_text: z.string().trim().max(400).optional().describe('A short welcome on the member’s first page. Say nothing about a health condition or service.'), welcome_text_es: z.string().trim().max(400).optional().describe('The same welcome in Spanish, written by a qualified person.'),
    quick_exit_url: z.url({ protocol: /^https$/, error: 'Enter an address that starts with https://.' }).describe('Where Quick exit goes. An everyday site that says nothing about care.'), invite_hours: z.number().int().min(1).max(336).describe('Hours an invitation link works.'), assisted_minutes: z.number().int().min(5).max(120).describe('Minutes a set-up code works when staff help in person.'), invite_tries: z.number().int().min(3).max(10).default(5).describe('Wrong codes or birth dates before an invitation locks.'), min_member_age: z.number().int().min(12).max(18).describe('Minimum age for a member’s own sign-in. Never under 12.'), terms_version: z.string().trim().min(1, 'Terms version is required.').max(40).describe('Version of the terms and privacy notice members accept.'), todo_templates_only: z.boolean().optional().describe('Staff send member to-dos from templates only, with a short note.'), privacy_notice: z.string().trim().max(20000).optional().describe('The agency’s notice of privacy practices, shown to members.'), privacy_notice_es: z.string().trim().max(20000).optional().describe('The same notice in Spanish, written by a qualified person.'),
    todo_rules: z.record(z.string().max(80), z.object({ due_days: z.number().int().min(1).max(365).nullable().optional(), roles: z.array(z.string().max(80)).max(40).optional() })).default({}).describe('For each to-do template: days until due, and the roles that may send it.'),
    hidden_by_program: z.record(z.string().max(60), z.array(z.enum(OPTIONAL_PARTS))).default({}).describe('Parts not shown to the members of a program.'),
    labels: z.partialRecord(z.enum(OPTIONAL_PARTS), z.object({ en: z.string().trim().max(30).optional(), es: z.string().trim().max(30).optional() })).default({}).describe('The agency’s own name for a part, in English and Spanish.'),
    second_step: z.boolean().default(false).describe('Members who sign in with a password also enter a code sent by text.'),
    remember_days: z.number().int().min(0).max(90).default(0).describe('Remember device (days) after the code. 0 asks every time.'),
    review_skip: z.array(z.enum(['preferred_name', 'pronouns', 'home_address', 'mailing_address'])).default(['preferred_name', 'pronouns']).describe('Details a member changes that go straight onto their record. The rest wait until staff verify them.'),
    refill_to: z.string().max(100).nullable().optional().describe('The staff member who gets refill requests. Without one, the member’s care manager does.'),
    show_conditions: z.boolean().default(true).describe('Members can read their list of active conditions on the member website.'),
    show_notes: z.boolean().default(true).describe('Members can read signed notes on the member website.'),
    notes_off_types: z.array(z.string().max(60)).max(60).default([]).describe('Note types that are not shown on the member website.'),
    notes_off_programs: z.array(z.string().max(60)).max(60).default([]).describe('Hidden notes by program on the member website.'),
    score_forms: z.array(z.object({ form_id: z.string().uuid(), explain_en: z.string().trim().min(1, 'Plain-language explanation of the score is required.').max(400), explain_es: z.string().trim().max(400).optional() })).max(20).default([]).describe('Assessments whose total score members see, each with a plain explanation.'),
    note_delay_days: z.number().int().min(0).max(30).default(0).describe('Days after signing before a member can read a note. 0 = immediately.'),
    note_delay_types: z.record(z.string().max(60), z.number().int().min(0).max(30).nullable()).default({}).describe('A different number of days for one kind of note.'),
    note_delay_programs: z.record(z.string().max(60), z.number().int().min(0).max(30).nullable()).default({}).describe('A longer number of days for the notes of one program.'),
    notes_off_reason: z.string().trim().max(500).default('').describe('Why these kinds of note or programs are left out.'),
    prepare_days: z.number().int().min(0).max(30).default(0).describe('Days before a visit that the member website asks the member to check their details, medicines and papers. 0 turns it off.'),
    two_people: z.boolean().default(true).describe('Always wait for a second person before a helper’s access is approved, also while nobody else who may approve it is on duty.'), grant_reminder_days: z.number().int().min(1).max(180).default(30).describe('Days before a helper’s access ends that staff get a task.'),
    proof_policy: z.object({ parent_guardian_of_minor: z.string().trim().max(500).optional(), conservator: z.string().trim().max(500).optional(), court_order: z.string().trim().max(500).optional(), member_choice: z.string().trim().max(500).optional() }).default({}).describe('Which documents are accepted as proof, for each basis.'),
  }),
  run: async (ctx, i) => {
    if ((i.notes_off_types.length || i.notes_off_programs.length || i.note_delay_days || Object.values(i.note_delay_types).some(Boolean) || Object.values(i.note_delay_programs).some(Boolean)) && i.notes_off_reason.length < 10) throw fieldError('notes_off_reason', 'Reason for holding back these notes is required. Members have a right to read their notes.');
    for (const [field, kind, ids] of [['refill_to', 'user', i.refill_to], ['score_forms', 'form_definition', i.score_forms.map((f) => f.form_id)], ['notes_off_programs', 'program', i.notes_off_programs], ['note_delay_programs', 'program', Object.keys(i.note_delay_programs)], ['hidden_by_program', 'program', Object.keys(i.hidden_by_program)]] as const) await assertOurs(ctx.agency.id, field, kind, ids);
    const before = portalSettings(ctx.agency); const next = { ...before, ...i };
    if (spanishWords(next) !== spanishWords(before)) next.spanish_written_by = { id: ctx.user.id, name: ctx.user.name };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{portal}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); ctx.agency.settings = { ...ctx.agency.settings, portal: next }; invalidateAgencySetup(ctx.agency.id);
    const changed = Object.keys(i).filter((k) => JSON.stringify(before[k as keyof typeof before]) !== JSON.stringify(i[k as keyof typeof i])); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed member website settings', changes: Object.fromEntries(changed.map((k) => [k, { from: before[k as keyof typeof before], to: i[k as keyof typeof i] }])), ip: ctx.ip }); return { settings: next };
  },
});
defineAction({
  name: 'approve_member_spanish', title: 'Approve the Spanish words for members', effect: 'final', permission: ['setup.agency'],
  description: 'Shows the agency’s Spanish section names, welcome and response time to members. The person who wrote them cannot approve them.', input: z.object({}),
  run: async (ctx) => {
    const s = portalSettings(ctx.agency);
    if (s.spanish_written_by?.id === ctx.user.id) throw conflict('Someone else must approve Spanish wording you wrote.');
    const next = { ...s, spanish_approved: { words: spanishWords(s), by: ctx.user.name, at: now().toISOString() } };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{portal}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); ctx.agency.settings = { ...ctx.agency.settings, portal: next }; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Approved the Spanish words for members', ip: ctx.ip });
    return { ok: true };
  },
});
