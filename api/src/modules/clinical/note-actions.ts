// What people do with notes besides writing and signing: delete or reopen a draft, confirm copied text, keep a note off the
// member website, code it for billing, approve templates, set who co-signs for whom, and keep favourite picks.
// Precedent: the note actions of behavioral health records (delete with reason, "do not share" with reason, coding queue).
import { isOpened, orOpened } from '../../platform/sensitive.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyPicklists, deleteRecord, getRecord, onRecordEvent, openSql } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { assertMaySee, closeTask, logEvent, settingsOf, sysUpdate, todayOf } from './common.js';
import { codesFor, copiedSections, isApproved, unitsFor } from './note-rules.js';

const reason = (what: string) => z.string().trim().min(5, 'Reason is required.').max(500).describe(what);
const noteId = z.uuid('Note is required.').describe('The note.');
const supervisorOrAuthor = (ctx: Ctx, note: RecordRow, what: string) => { if (note.author_id !== ctx.user.id && !ctx.can('notes.cosign')) throw forbidden(`Only the author or a supervisor can ${what}.`); };
async function loadNote(ctx: Ctx, id: string): Promise<RecordRow> { const note = await getRecord(ctx, 'note', id); assertMaySee(ctx, note, 'note'); return note; }
const saveSettings = async (ctx: Ctx, key: string, value: unknown) => {
  await query(`update agency set settings = jsonb_set(settings, '{clinical}', coalesce(settings->'clinical', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ [key]: value }), now()]);
  (ctx.agency.settings as { clinical?: Record<string, unknown> }).clinical = { ...((ctx.agency.settings as { clinical?: Record<string, unknown> }).clinical ?? {}), [key]: value };
};

// ----- Drafts -----
defineAction({
  name: 'delete_draft_note', title: 'Delete draft note', effect: 'final', permission: ['note.edit'], description: 'Deletes an unsigned draft. Only its author or a supervisor may, and the reason is kept in the audit log. A signed note is never deleted.',
  input: z.object({ note_id: noteId, reason: reason('Why the draft is deleted.') }),
  run: async (ctx, i) => {
    const note = await loadNote(ctx, i.note_id);
    if (note.status !== 'draft') throw conflict('Only a draft can be deleted. A signed note is corrected or marked as entered in error.');
    supervisorOrAuthor(ctx, note, 'delete this draft');
    await deleteRecord(ctx, 'note', note.id, { system: true, skipHooks: true, reason: i.reason });
    for (const step of ['frozen', 'risk']) await closeTask(ctx, `note:${note.id}:${step}`);
    return { ok: true, member_id: note.member_id };
  },
});

defineAction({
  name: 'reopen_frozen_note', title: 'Reopen frozen note', effect: 'change', permission: ['notes.cosign'], description: 'A supervisor lets the author change a draft that was frozen for being unsigned too long. Nothing is signed.',
  input: z.object({ note_id: noteId, reason: reason('Why it is reopened.') }),
  run: async (ctx, i) => {
    const note = await loadNote(ctx, i.note_id);
    if (!note.frozen_at) throw conflict('This note is not frozen.');
    if (note.author_id === ctx.user.id) throw forbidden('Another supervisor reopens your own note.');
    await sysUpdate(ctx, 'note', note.id, { frozen_at: null, reopened_at: now().toISOString() }, i.reason);
    await closeTask(ctx, `note:${note.id}:frozen`);
    await logEvent(ctx, 'note', note, 'reopen', 'Reopened after being frozen', i.reason);
    return { ok: true };
  },
});

defineAction({
  name: 'confirm_copied_section', title: 'Confirm copied text', effect: 'change', permission: ['note.edit'], description: 'The author says they reviewed one section that was copied from an earlier note. A note with unreviewed copied text cannot be signed.',
  input: z.object({ note_id: noteId, section: z.string().min(1).max(60).describe('The key of the copied section.'), confirmed: z.boolean().default(true).describe('False takes the confirmation back.') }),
  run: async (ctx, i) => {
    const note = await loadNote(ctx, i.note_id);
    if (note.author_id !== ctx.user.id) throw forbidden('Only the author confirms copied text.');
    if (note.status !== 'draft') throw conflict('This note is already signed.');
    if (!copiedSections(note).some((s) => s.key === i.section)) throw notFound('Copied section');
    const sections = copiedSections(note).map((s) => (s.key === i.section ? { ...s, confirmed: i.confirmed, at: now().toISOString() } : s));
    const saved = await sysUpdate(ctx, 'note', note.id, { copied_fields: { ...(note.copied_fields as object), sections } });
    return { sections, version: saved.updated_at, copied_fields: saved.copied_fields };
  },
});

// ----- Coding by billing, without the narrative (CLIN-027, 030) -----
const ICD10 = /^[A-TV-Z][0-9][0-9A-Z](\.?[0-9A-Z]{1,4})?$/;
const SOCIAL_NEED = /^Z(5[5-9]|6[0-5])(\.?[0-9A-Z]{1,4})?$/;
const codes = (what: string) => z.array(z.string().trim().toUpperCase().max(10)).max(12).describe(what);

async function codingFacts(ctx: Ctx, id: string) {
  const params: unknown[] = [ctx.agency.id, id]; const open = openSql(ctx, 'note', 'n.id', (v) => `$${params.push(v)}`);
  const [row] = await query<Record<string, unknown>>(
    `select n.id, n.number, n.member_id, concat_ws(', ', m.last_name, m.first_name) as member, to_char(m.date_of_birth, 'YYYY-MM-DD') as date_of_birth, to_char(n.service_date, 'YYYY-MM-DD') as service_date, n.type, n.status,
            n.duration_minutes, n.start_time, n.end_time, n.place_of_service, n.contact_method, n.service_code, n.modifiers, n.units, n.diagnosis_code, n.billing_diagnosis_codes, n.social_need_codes, n.coded_at, n.units_confirmed_at,
            n.episode_id, n.program_id, n.author_id, n.author_classification, u.name as author, coalesce(n.sensitive, false) as sensitive, n.sensitive_tags, n.billable
       from o_note n join o_member m on m.id = n.member_id left join "user" u on u.id = n.author_id
      where n.agency_id = $1 and n.id = $2 and n.deleted_at is null and n.status in ('pending_cosign', 'signed', 'amended') and ${open}`, params);
  // A restricted note is coded by someone who may see restricted records.
  if (!row || (row.sensitive && !ctx.can('phi.sensitive') && !isOpened(row))) throw notFound('Note');
  return row;
}

defineAction({
  name: 'list_notes_to_code', title: 'List notes to code', effect: 'read', permission: ['billing.submit'], description: 'Signed billable notes that have no diagnosis code or whose units nobody has confirmed. No narrative.',
  input: z.object({ show: z.enum(['open', 'all']).default('open').describe('Open ones, or also the coded ones of the last 90 days.') }),
  run: async (ctx, i) => { const params: unknown[] = [ctx.agency.id, ctx.can('phi.sensitive'), todayOf(ctx)]; const open = openSql(ctx, 'note', 'n.id', (v) => `$${params.push(v)}`); return {
    notes: await query(
      `select n.id, n.number, n.member_id, concat_ws(', ', m.last_name, m.first_name) as member, to_char(n.service_date, 'YYYY-MM-DD') as service_date, n.type, u.name as author, n.service_code, n.diagnosis_code, n.billing_diagnosis_codes, n.coded_at
         from o_note n join o_member m on m.id = n.member_id left join "user" u on u.id = n.author_id
        where n.agency_id = $1 and n.deleted_at is null and n.status in ('signed', 'amended') and n.billable and ($2 or not coalesce(n.sensitive, false))
          and ${i.show === 'open' ? `n.coded_at is null and (coalesce(n.diagnosis_code, '') = '' or n.units_confirmed_at is null)` : `n.service_date >= $3::date - 90`}
          ${i.show === 'open' ? 'and $3::date is not null' : ''}
          and ${open}
        order by n.service_date desc limit 500`, params),
  }; },
});

defineAction({
  name: 'get_note_coding', title: 'Get note coding', effect: 'read', permission: ['billing.submit'], description: 'The billing facts of one signed note: member, date, time, code, units, and diagnosis codes. No narrative.',
  input: z.object({ note_id: noteId }),
  run: async (ctx, i) => {
    const note = await codingFacts(ctx, i.note_id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'note', recordId: i.note_id, recordLabel: String(note.number), summary: 'Opened for coding', ip: ctx.ip, userAgent: ctx.userAgent });
    const found = await codesFor(ctx, note);
    const { author_id: _a, author_classification: _c, sensitive: _s, ...facts } = note;
    return { note: facts, units: await unitsFor(ctx, note, found), codes: { confirmed: found.confirmed, options: found.options, note: found.note } };
  },
});

defineAction({
  name: 'code_note', title: 'Code note', effect: 'change', permission: ['billing.submit'], description: 'Billing adds diagnosis codes and social need (Z) codes to a signed note and confirms its units. The note the author signed does not change.',
  input: z.object({ note_id: noteId, diagnosis_codes: codes('ICD-10-CM diagnosis codes, the first one primary.'), social_need_codes: codes('').default([]).describe('ICD-10-CM social need codes, Z55 to Z65.'), confirm_units: z.boolean().default(false).describe('True when the units were checked against the plan’s rule.') }),
  run: async (ctx, i) => {
    const note = await codingFacts(ctx, i.note_id);
    const bad = i.diagnosis_codes.find((c) => !ICD10.test(c)); if (bad) throw fieldError('diagnosis_codes', `${bad} is not an ICD-10-CM code.`);
    const notSocial = i.social_need_codes.find((c) => !SOCIAL_NEED.test(c)); if (notSocial) throw fieldError('social_need_codes', `${notSocial} is not a social need code. They run from Z55 to Z65.`);
    const at = now().toISOString();
    await sysUpdate(ctx, 'note', i.note_id, {
      billing_diagnosis_codes: [...new Set(i.diagnosis_codes)], social_need_codes: [...new Set(i.social_need_codes)], coded_at: at, coded_by: ctx.user.id,
      ...(i.confirm_units ? { units_confirmed_at: at, units_confirmed_by: ctx.user.id } : {}),
    });
    await logEvent(ctx, 'note', { id: i.note_id, _name: String(note.number) }, 'update', `Coded: ${[...i.diagnosis_codes, ...i.social_need_codes].join(', ') || 'no codes'}${i.confirm_units ? '; units confirmed' : ''}`);
    return { ok: true };
  },
});

// ----- Template approval (CLIN-057) -----
async function approve(ctx: Ctx, form: Record<string, unknown>) {
  await sysUpdate(ctx, 'form_definition', String(form.id), { approved_version: form.published_version, approved_at: now().toISOString(), approved_by: ctx.user.id });
  await logEvent(ctx, 'form_definition', { id: String(form.id), _name: String(form.name) }, 'approve', `Approved version ${String(form.published_version)} for use`);
}
const unapproved = (ctx: Ctx) => query<Record<string, unknown>>(`select * from o_form_definition where agency_id = $1 and deleted_at is null and category = 'note_template' and status = 'published' and coalesce(approved_version, 0) <> published_version order by name`, [ctx.agency.id]);

defineAction({
  name: 'approve_note_template', title: 'Approve note template', effect: 'change', permission: ['setup.customize'], description: 'Lets staff use the published version of one note template. The approver and date are recorded. A new version needs approval again.',
  input: z.object({ form_id: z.uuid('Template is required.').describe('The note template.') }),
  run: async (ctx, i) => {
    const form = await getRecord(ctx, 'form_definition', i.form_id);
    if (form.category !== 'note_template' || form.status !== 'published') throw badRequest('Publish the note template first.');
    if (!isApproved(form)) await approve(ctx, form);
    return { ok: true };
  },
});
defineAction({
  name: 'approve_shipped_templates', title: 'Approve shipped templates', effect: 'change', permission: ['setup.customize'], description: 'Approves every unchanged template that SupportSync ships and that nobody approved yet, in your name. Your agency’s own templates are approved one by one.',
  input: z.object({}),
  run: async (ctx) => {
    await (await import('./forms.js')).seedStandardForms(ctx);
    const forms = (await unapproved(ctx)).filter((f) => f.standard);
    for (const form of forms) await approve(ctx, form);
    return { approved: forms.length };
  },
});

// ----- Co-signature by staff member (CLIN-071) -----
defineAction({
  name: 'set_staff_cosign', title: 'Set co-signature for a staff member', effect: 'change', permission: ['setup.users'], description: 'Whether this person’s notes always need a co-signature, and who co-signs them.',
  input: z.object({ user_id: z.string().min(1, 'Staff member is required.').max(80).describe('The staff member.'), required: z.boolean().describe('True: every note waits for a co-signature.'), cosigner_id: z.string().max(80).nullable().default(null).describe('Who co-signs for them. Null: their supervisor.') }),
  run: async (ctx, i) => {
    const active = async (id: string) => (await query<{ permissions: string[] }>(`select held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, id]))[0];
    if (!(await active(i.user_id))) throw notFound('Staff member');
    if (i.cosigner_id) {
      if (i.cosigner_id === i.user_id) throw fieldError('cosigner_id', 'A person can’t co-sign their own notes.');
      if (!(await active(i.cosigner_id))?.permissions.includes('notes.cosign')) throw fieldError('cosigner_id', 'That person cannot co-sign notes. Choose a supervisor.');
    }
    const all = { ...settingsOf(ctx).cosignStaff };
    if (i.required || i.cosigner_id) all[i.user_id] = { required: i.required, cosignerId: i.cosigner_id }; else delete all[i.user_id];
    await saveSettings(ctx, 'cosignStaff', all);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed co-signature for a staff member', recordId: i.user_id, ip: ctx.ip });
    return { cosignStaff: all };
  },
});

// ----- Favourite picks (CLIN-065) -----
registerDdl(`create table if not exists clinical_favorite (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, list text not null, value text not null, position int not null, primary key (agency_id, user_id, list, value))`);
export const PICK_LISTS = ['clinical_intervention', 'member_response_type', 'clinical_symptom', 'clinical_finding', 'clinical_history_item', 'clinical_reason'] as const;

export async function clinicalPicks(ctx: Ctx) {
  const lists = await agencyPicklists(ctx.agency.id);
  const favorites = await query<{ user_id: string; list: string; value: string; position: number }>(`select user_id, list, value, position from clinical_favorite where agency_id = $1 and user_id in ('', $2) order by position`, [ctx.agency.id, ctx.user.id]);
  return PICK_LISTS.map((key) => {
    const list = lists.find((l) => l.key === key)!; const of = (who: string) => favorites.filter((f) => f.list === key && f.user_id === who).map((f) => f.value);
    const mine = of(ctx.user.id); const agency = of('');
    const rank = (v: string) => (mine.includes(v) ? mine.indexOf(v) : agency.includes(v) ? 1000 + agency.indexOf(v) : 2000);
    const options = list.options.filter((o) => o.active !== false).map((o, index) => ({ value: o.value, label: o.label, favorite: mine.includes(o.value) ? 'mine' as const : agency.includes(o.value) ? 'agency' as const : null, index }))
      .sort((a, b) => rank(a.value) - rank(b.value) || a.index - b.index).map(({ index: _i, ...o }) => o);
    return { key, label: list.label, options, mine, agency };
  });
}
defineAction({
  name: 'list_clinical_picks', title: 'List clinical pick lists', effect: 'read', permission: ['note.view'], description: 'The pick lists of clinical sections, favourites first: your own, then the agency’s, then the rest in the order set in Picklists.',
  input: z.object({}), run: async (ctx) => ({ lists: await clinicalPicks(ctx) }),
});
defineAction({
  name: 'set_pick_favorites', title: 'Set favourite picks', effect: 'change', permission: ['note.view'], description: 'Saves which values of a clinical pick list are shown first, in order, for yourself or for the agency.',
  input: z.object({ list: z.enum(PICK_LISTS).describe('The pick list.'), values: z.array(z.string().max(80)).max(40).describe('The favourite values, first to last.'), scope: z.enum(['me', 'agency']).default('me').describe('Whose favourites.') }),
  run: async (ctx, i) => {
    if (i.scope === 'agency') assertCan(ctx, 'setup.customize');
    const who = i.scope === 'me' ? ctx.user.id : '';
    await query(`delete from clinical_favorite where agency_id = $1 and user_id = $2 and list = $3`, [ctx.agency.id, who, i.list]);
    for (const [position, value] of [...new Set(i.values)].entries()) await query(`insert into clinical_favorite (agency_id, user_id, list, value, position) values ($1, $2, $3, $4, $5)`, [ctx.agency.id, who, i.list, value, position]);
    return { lists: await clinicalPicks(ctx) };
  },
});

// ----- Favourite diagnosis codes (CLIN-028) -----
const ICD = 'icd10';
export async function favoriteDiagnoses(ctx: Ctx) {
  const rows = await query<{ user_id: string; value: string }>(`select user_id, value from clinical_favorite where agency_id = $1 and list = $2 and user_id in ('', $3) order by user_id desc, position`, [ctx.agency.id, ICD, ctx.user.id]);
  const codes = [...new Set(rows.map((r) => r.value))]; const { checkIcd10 } = await import('./health.js');
  const known = await Promise.all(codes.map((code) => checkIcd10(ctx, code)));
  return known.map((k) => ({ code: k.code, description: k.description, billable: k.billable, problem: k.problem, mine: rows.some((r) => r.value === k.code && r.user_id === ctx.user.id), agency: rows.some((r) => r.value === k.code && !r.user_id) }));
}
defineAction({
  name: 'list_favorite_diagnoses', title: 'List favorite diagnosis codes', effect: 'read', permission: ['note.view'], description: 'The diagnosis codes this person and the agency marked as favorites, with their descriptions and whether each may be billed today.',
  input: z.object({}), run: async (ctx) => ({ codes: await favoriteDiagnoses(ctx) }),
});
defineAction({
  name: 'set_favorite_diagnosis', title: 'Mark a favorite diagnosis code', effect: 'change', permission: ['note.view'], description: 'Adds a diagnosis code to the favorites shown first in notes, for yourself or for the agency, or takes it off.',
  input: z.object({ code: z.string().trim().min(3).max(10).describe('The ICD-10 code.'), favorite: z.boolean().describe('True to add, false to take off.'), scope: z.enum(['me', 'agency']).default('me').describe('Whose favorites.') }),
  run: async (ctx, i) => {
    if (i.scope === 'agency') assertCan(ctx, 'setup.customize'); const { checkIcd10 } = await import('./health.js'); const found = await checkIcd10(ctx, i.code); if (!found.known) throw fieldError('code', 'This diagnosis code is not on the list.');
    const who = i.scope === 'me' ? ctx.user.id : ''; await query(`delete from clinical_favorite where agency_id = $1 and user_id = $2 and list = $3 and value = $4`, [ctx.agency.id, who, ICD, found.code]);
    if (i.favorite) await query(`insert into clinical_favorite (agency_id, user_id, list, value, position) select $1, $2, $3, $4, coalesce(max(position), 0) + 1 from clinical_favorite where agency_id = $1 and user_id = $2 and list = $3`, [ctx.agency.id, who, ICD, found.code]);
    return { codes: await favoriteDiagnoses(ctx) };
  },
});

// ----- Safety and crisis plans on the member website (CLIN-159) -----
export const SHAREABLE_PLANS = ['safety_plan', 'crisis_plan'];
defineAction({
  name: 'share_plan_with_member', title: 'Share safety or crisis plan', effect: 'final', permission: ['form_response.edit'], description: 'Shows a completed safety or crisis plan on the member website, when the member agreed to it; or takes it off again.',
  input: z.object({ response_id: z.uuid('Plan is required.').describe('The completed safety or crisis plan.'), share: z.boolean().describe('True to share, false to take it off.'), member_agreed: z.boolean().default(false).describe('The member said yes to seeing it there.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'form_response', i.response_id); assertMaySee(ctx, plan, 'plan');
    if (!SHAREABLE_PLANS.includes(String(plan.form_key))) throw badRequest('Only a safety plan or a crisis plan is shared this way.');
    if (i.share && plan.status === 'draft') throw conflict('Complete the plan first.');
    if (i.share && !i.member_agreed) throw fieldError('member_agreed', 'The member’s agreement is required.');
    await sysUpdate(ctx, 'form_response', plan.id, { shared_to_member_at: i.share ? now().toISOString() : null, shared_to_member_by: i.share ? ctx.user.id : null });
    await logEvent(ctx, 'form_response', plan, 'update', i.share ? 'Shared on the member website; the member agreed' : 'Taken off the member website');
    return { ok: true };
  },
});

// ----- The seven core services of an episode (CLIN-025) -----
export async function coreServices(ctx: Ctx, episodeId: string) {
  await getRecord(ctx, 'episode', episodeId);
  const list = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'ecm_core_service')!;
  const notes = await query<{ tag: string; on: string; id: string }>(
    `select distinct on (tag) tag, to_char(n.service_date, 'YYYY-MM-DD') as "on", n.id from o_note n cross join unnest(n.core_services) as tag
      where n.agency_id = $1 and n.episode_id = $2 and n.deleted_at is null and n.status in ('pending_cosign', 'signed', 'amended') and ($3 or not coalesce(n.sensitive, false)${orOpened('n')}) order by tag, n.service_date desc`, [ctx.agency.id, episodeId, ctx.can('phi.sensitive')]);
  const goals = await query<{ tag: string; n: number; on: string }>(
    `select tag, count(*)::int as n, to_char(max(g.updated_at), 'YYYY-MM-DD') as "on" from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id cross join unnest(g.core_services) as tag
      where g.agency_id = $1 and p.episode_id = $2 and g.deleted_at is null and p.deleted_at is null and p.status <> 'superseded' group by tag`, [ctx.agency.id, episodeId]);
  return list.options.map((o) => {
    const note = notes.find((n) => n.tag === o.value); const goal = goals.find((g) => g.tag === o.value);
    return { value: o.value, label: o.label, note_on: note?.on ?? null, note_id: note?.id ?? null, goals: goal?.n ?? 0, goal_on: goal?.on ?? null };
  });
}
defineAction({
  name: 'get_core_services', title: 'Get core services of a case', effect: 'read', permission: ['note.view'], description: 'For each of the seven ECM core services, whether a note or a care plan goal of the case carries it, and the date of the latest one.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.') }), run: async (ctx, i) => ({ services: await coreServices(ctx, i.episode_id) }),
});

// ----- A new supervisor takes over what waits for a co-signature (CLIN-085) -----
onRecordEvent(async ({ ctx, object, record, changes }) => {
  if (object !== 'staff_profile' || !changes.supervisor_id) return;
  const person = String(record.user_id ?? ''); const next = (record.supervisor_id as string | null) ?? null;
  if (!person || !next || next === person) return;
  const [may] = await query<{ permissions: string[] }>(`select held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, next]);
  if (!may?.permissions.includes('notes.cosign')) return;
  const items = await query<{ id: string; record_id: string; object: string; history: unknown[] | null }>(`select id, record_id, object, history from o_review_item where agency_id = $1 and deleted_at is null and status = 'pending' and type = 'cosign' and requested_by = $2 and reviewer_id is distinct from $3`, [ctx.agency.id, person, next]);
  for (const item of items) {
    await sysUpdate(ctx, 'review_item', item.id, { reviewer_id: next, owner_id: next, history: [...(item.history ?? []), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, action: 'reassigned', to: next, reason: 'Supervisor changed' }] });
    if (item.object === 'note') await sysUpdate(ctx, 'note', item.record_id, { cosigner_id: next });
    await logEvent(ctx, 'review_item', { id: item.id }, 'update', 'Moved to the new supervisor’s queue');
  }
});
