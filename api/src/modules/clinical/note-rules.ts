// The agency's rules for notes: what a note type starts with, what has to be there before it is signed, which codes fit,
// when an unsigned note is frozen, and what the note page is told about all of it. notes.ts calls these.
// Precedent: the note type and encounter setup of behavioral health records, and Epic's sign-time checks.
import { caseNameSql } from '../../platform/program-name.js';
import { isEcmType } from '../casework/program-rules.js';
import { heldIds } from '../../platform/staff-roles.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { codeOptions, loadCodes, resolveContract } from '../billing/lines.js';
import { computeUnits, isUnitRule, type UnitRule } from '../billing/units.js';
import { createTask, notify, settingsOf, supervisorOf, sysUpdate, todayOf } from './common.js';
import { allFields, displayValue, isEmpty, tr, type Answers, type FormDefinition } from './forms-eval.js';
import { addDays, toDay } from './rules.js';
import { frozenMessage } from './note-guard.js';
import { count, usDay } from '../../lib/words.js';
import { authorGone } from './note-corrections.js';

type Row = Record<string, unknown>;
export interface Problem { path: string; message: string }

/** Notes that are not a contact with or about a member: the rules for contacts leave them alone. */
export const NOT_A_CONTACT = ['supervision', 'administrative'];
const isContact = (note: Row) => !NOT_A_CONTACT.includes(String(note.type ?? '')) && String(note.encounter_status ?? 'completed') === 'completed';

// ----- Rules by note type -----
export interface TypeRule {
  template_form_id: string | null; service_code: string | null; modifiers: string | null;
  billable: boolean | null; require_times: boolean | null; plan_check: 'warn' | 'block' | 'off' | null; required: string[];
}

/** The episode's program and payer, which the rules and codes are chosen by. */
export async function episodeFacts(ctx: Ctx, note: Row): Promise<{ program_id: string | null; program_type: string | null; payer_id: string | null }> {
  const [e] = note.episode_id ? await query<{ program_id: string | null; payer_id: string | null }>(`select program_id, payer_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, note.episode_id]) : [];
  const programId = (note.program_id as string | null) ?? e?.program_id ?? null;
  const [p] = programId ? await query<{ type: string | null }>(`select type from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, programId]) : [];
  return { program_id: programId, program_type: p?.type ?? null, payer_id: e?.payer_id ?? null };
}

/** The rules that fit, the most exact one first: note type before program before payer. Each setting comes from the first rule that states it; required elements add up. */
export async function ruleFor(ctx: Ctx, note: Row): Promise<TypeRule> {
  const facts = await episodeFacts(ctx, note);
  const rows = await query<Row>(
    `select * from o_note_type_rule where agency_id = $1 and deleted_at is null and coalesce(active, true)
        and (note_type is null or note_type = $2) and (program_id is null or program_id = $3) and (payer_id is null or payer_id = $4)
      order by (note_type is not null)::int * 4 + (program_id is not null)::int * 2 + (payer_id is not null)::int desc, updated_at desc`,
    [ctx.agency.id, note.type ?? null, facts.program_id, facts.payer_id]);
  const first = <T>(key: string): T | null => (rows.find((r) => r[key] !== null && r[key] !== undefined && r[key] !== '')?.[key] as T | undefined) ?? null;
  const yes = (key: string) => { const v = first<string>(key); return v === null ? null : v === 'yes'; };
  return {
    template_form_id: first('template_form_id'), service_code: first('service_code'), modifiers: first('modifiers'),
    billable: yes('billable'), require_times: yes('require_times'), plan_check: first('plan_check'),
    required: [...new Set(rows.flatMap((r) => (r.required as string[] | null) ?? []))],
  };
}

/** What a new note starts with when the person did not say: template, codes, billable and funding, from the type's rule. */
export async function withTypeDefaults(ctx: Ctx, input: Row): Promise<Row> {
  if (!input.member_id || !input.type) return input;
  const note = { ...input };
  if (!note.episode_id) {
    const open = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' limit 2`, [ctx.agency.id, note.member_id]);
    if (open.length === 1) note.episode_id = open[0]!.id;
  }
  const rule = await ruleFor(ctx, note);
  const fill = (key: string, value: unknown) => { if (value !== null && value !== undefined && (note[key] === undefined || note[key] === null || note[key] === '')) note[key] = value; };
  if (input.template_form_id === undefined) fill('template_form_id', rule.template_form_id);
  fill('service_code', rule.service_code);
  fill('modifiers', rule.modifiers);
  fill('billable', rule.billable);
  return note;
}

// ----- Templates: who a template is offered to (CLIN-055) and who approved it (CLIN-057) -----
export interface TemplateQuery { noteType?: string | null; programId?: string | null; appointmentTypeId?: string | null }
/** Whether staff may be offered it: every published template, or only the approved ones where the agency asks for that. */
export const isOffered = (ctx: Ctx, form: Row) => !settingsOf(ctx).templatesNeedApproval || isApproved(form);
export const isApproved = (form: Row) => Boolean(form.published_version) && Number(form.approved_version ?? 0) === Number(form.published_version);

export function templateFits(ctx: Ctx, form: Row, q: TemplateQuery): boolean {
  const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  const types = list(form.note_types); const visits = list(form.appointment_type_ids); const credentials = list(form.credentials);
  if (types.length && q.noteType && !types.includes(q.noteType)) return false;
  const programs = [...list(form.program_ids), ...(form.program_id ? [String(form.program_id)] : [])]; const roles = list(form.role_ids);
  if (programs.length && q.programId !== undefined && !programs.includes(String(q.programId))) return false;
  if (roles.length && ctx.membership.id && !heldIds(ctx).some((r) => roles.includes(r))) return false;
  if (visits.length && q.appointmentTypeId !== undefined && !visits.includes(String(q.appointmentTypeId))) return false;
  if (credentials.length) {
    // Credentials are free text such as "LCSW, PPS": any one of them that the template names is enough.
    const mine = String(ctx.membership.credentials ?? '').toLowerCase().split(/[^a-z0-9-]+/);
    if (!credentials.some((c) => mine.includes(c.trim().toLowerCase()))) return false;
  }
  return true;
}

export async function templateRefusal(ctx: Ctx, formId: string, q: TemplateQuery): Promise<string | null> {
  const [form] = await query<Row>(`select * from o_form_definition where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, formId]);
  if (!form || form.category !== 'note_template') return null; // the note workflow says what is wrong with these
  if (!isOffered(ctx, form)) return 'This note template is not approved yet. An administrator approves it in Note settings.';
  return templateFits(ctx, form, q) ? null : 'This note template is not offered for this kind of note.';
}

// ----- Mental status in words (CLIN-059) -----
/** A paragraph from the mental status pick lists. The author may change it; a changed one is left as written. */
export function composeMentalStatus(def: FormDefinition, content: Answers): Answers {
  const fields = allFields(def);
  if (!fields.some((f) => f.key === 'mse_narrative')) return content;
  const picks = fields.filter((f) => f.key.startsWith('mse_') && !['mse_narrative', 'mse_detail', 'mse_generated'].includes(f.key) && !isEmpty(content[f.key]));
  const list = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : words.length === 2 ? words.join(' and ') : `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}`);
  const text = picks.map((f) => {
    const raw = content[f.key]; const value = f.type === 'multi_choice' && Array.isArray(raw)
      ? list(raw.map((v) => String(tr(f.options?.find((o) => o.value === v)?.label) || v).toLowerCase()))
      : f.type === 'single_choice' ? String(displayValue(f, raw)).toLowerCase() : String(raw).trim().replace(/\.$/, '');
    return `${tr(f.label)}: ${value}.`;
  }).join(' ');
  const written = String(content.mse_narrative ?? '');
  if (written.trim() !== '' && written !== String(content.mse_generated ?? '')) return content;
  return { ...content, mse_narrative: text, mse_generated: text };
}

// ----- Required before signing -----
const present = (note: Row, key: string) => !(note[key] === null || note[key] === undefined || note[key] === '' || (Array.isArray(note[key]) && !(note[key] as unknown[]).length));
const ELEMENTS: Record<string, { label: string; path: string; message: string; has: (n: Row) => boolean }> = {
  start_end: { label: 'Start and end time', path: 'start_time', message: 'Start time and end time are required.', has: (n) => present(n, 'start_time') && present(n, 'end_time') },
  duration: { label: 'Duration', path: 'duration_minutes', message: 'Duration is required.', has: (n) => Number(n.duration_minutes ?? 0) > 0 },
  method: { label: 'Contact method', path: 'contact_method', message: 'Contact method is required.', has: (n) => present(n, 'contact_method') },
  place: { label: 'Place of service', path: 'place_of_service', message: 'Place of service is required.', has: (n) => present(n, 'place_of_service') },
  site: { label: 'Site', path: 'site_id', message: 'Site is required.', has: (n) => present(n, 'site_id') },
  participants: { label: 'People present', path: 'participants', message: 'People present is required.', has: (n) => present(n, 'participants') },
  diagnosis: { label: 'Diagnosis code', path: 'diagnosis_code', message: 'Diagnosis code is required.', has: (n) => present(n, 'diagnosis_code') },
  core_service: { label: 'ECM core service', path: 'core_services', message: 'ECM core service is required.', has: (n) => present(n, 'core_services') },
  member_response: { label: 'Member response', path: 'member_response', message: 'Member response is required.', has: (n) => present(n, 'member_response') || present(n, 'responses') },
  plan: { label: 'Plan', path: 'plan', message: 'Plan is required.', has: (n) => present(n, 'plan') || present(n, 'next_steps') || Boolean((n.content as Answers | null)?.plan) },
  funding: { label: 'Funding source', path: 'funding_source_id', message: 'Funding source is required.', has: (n) => present(n, 'funding_source_id') },
};

const FAMILY_WORK = ['dyadic', 'family_therapy'];
/** The elements this note needs, from the agency's settings, the note type's rule and the ECM rule. */
export async function requiredElements(ctx: Ctx, note: Row): Promise<Array<{ key: string; label: string; missing: boolean }>> {
  if (!note.member_id || NOT_A_CONTACT.includes(String(note.type ?? ''))) return [];
  const status = String(note.encounter_status ?? 'completed');
  const rule = await ruleFor(ctx, note); const settings = settingsOf(ctx);
  const keys = new Set(status === 'completed' ? rule.required : []);
  if (status === 'completed' && settings.logNoteTimes && (rule.require_times ?? settings.requireNoteTimes)) keys.add('start_end');
  if (!settings.logNoteTimes) keys.delete('start_end');
  // DHCS: every ECM contact, and every attempt, is tagged with one of the seven core service components (CLIN-024).
  if (['completed', 'attempted'].includes(status) && isEcmType((await episodeFacts(ctx, note)).program_type)) keys.add('core_service');
  // A dyadic service and family therapy name who took part: neither is a visit with the member alone (PROG-231).
  if (status === 'completed' && FAMILY_WORK.includes(String(note.type))) keys.add('participants');
  return [...keys].filter((k) => ELEMENTS[k]).map((key) => ({ key, label: ELEMENTS[key]!.label, missing: !ELEMENTS[key]!.has(note) }));
}

interface Section { key: string; label: string; confirmed: boolean }
export const copiedSections = (note: Row): Section[] => ((note.copied_fields as { sections?: Section[] } | null)?.sections ?? []);

// ----- Codes and units (CLIN-029, 030) -----
export interface CodeChoice { code: string; modifiers: string[]; name: string }
interface Codes { confirmed: boolean; options: CodeChoice[]; note: string | null; rates: Row[]; contract: Row | null }

/** The codes a note may carry: those with a rate on the payer's contract that fits the author's staff type. Without a contract the list is the code library, not confirmed. */
export async function codesFor(ctx: Ctx, note: Row): Promise<Codes> {
  const facts = await episodeFacts(ctx, note); const date = toDay(note.service_date) ?? todayOf(ctx);
  const library = await codeOptions(ctx, { programId: facts.program_id, date });
  const contract = facts.payer_id ? await resolveContract(ctx, facts.payer_id, facts.program_id, date) : null;
  const rates = contract ? await query<Row>(`select * from o_rate where agency_id = $1 and contract_id = $2 and deleted_at is null and (effective_from is null or effective_from <= $3::date) and (effective_to is null or effective_to >= $3::date)`, [ctx.agency.id, contract.id, date]) : [];
  if (!rates.length) return { confirmed: false, options: library.options.map((o) => ({ code: o.code, modifiers: o.modifiers, name: o.name })), note: library.note ?? 'Not confirmed: no contract rate is on file for this payer and program.', rates, contract };
  const [who] = await query<{ classification: string | null }>(`select staff_classification as classification from staff_account where agency_id = $1 and user_id = $2`, [ctx.agency.id, note.author_id ?? ctx.user.id]);
  const classification = (note.author_classification as string | null) ?? who?.classification ?? null;
  const names = new Map((await loadCodes(ctx)).map((c) => [c.code, c.name ?? '']));
  const options = new Map<string, CodeChoice>();
  for (const r of rates) {
    const code = String(r.service_code ?? r.revenue_code ?? '');
    if (!code || (r.staff_classification && r.staff_classification !== classification)) continue;
    const modifiers = [r.modifier_1, r.modifier_2].filter(Boolean).map(String);
    options.set(`${code} ${modifiers.join(' ')}`, { code, modifiers, name: names.get(code) ?? '' });
  }
  return { confirmed: true, options: [...options.values()].sort((a, b) => a.code.localeCompare(b.code)), note: !classification && rates.some((r) => r.staff_classification) ? 'The author’s staff type (clinical or non-clinical) is not set, so codes for one staff type are left out.' : null, rates, contract };
}

export interface Units { units: number | null; rule: string | null; label: string; confirmed: boolean; modifiers: string[]; place_of_service: string | null }
/** Units from the recorded time under the payer's rule. Where the plan has not confirmed its rule the number says so, and a billing user confirms it. */
export async function unitsFor(ctx: Ctx, note: Row, codes?: Codes): Promise<Units> {
  const found = codes ?? await codesFor(ctx, note);
  const rate = found.rates.find((r) => r.service_code === note.service_code) ?? null;
  const rule: UnitRule | null = rate?.payment_basis === 'per_encounter' ? 'encounter' : rate?.payment_basis === 'per_diem' ? 'per_day' : isUnitRule(found.contract?.unit_rule) ? found.contract!.unit_rule as UnitRule : null;
  const minutes = note.duration_minutes === null || note.duration_minutes === undefined ? null : Number(note.duration_minutes);
  const result = rule ? computeUnits(rule, minutes) : null;
  const confirmed = Boolean(note.units_confirmed_at) || Boolean(rule && found.contract?.terms_confirmed);
  const modifiers = rate ? [rate.modifier_1, rate.modifier_2].filter(Boolean).map(String) : [];
  return {
    units: result && !result.needsMinutes ? result.units : null, rule, modifiers, confirmed,
    place_of_service: (note.place_of_service as string | null) ?? null,
    label: !result ? 'No unit rule on file. Not confirmed.' : `${result.explanation}${confirmed ? '' : ' Not confirmed with the plan.'}`,
  };
}

/** Everything the rules refuse at signing, each with the field it is about. */
export async function ruleProblems(ctx: Ctx, note: Row): Promise<Problem[]> {
  const out: Problem[] = [];
  for (const e of await requiredElements(ctx, note)) if (e.missing) out.push({ path: ELEMENTS[e.key]!.path, message: ELEMENTS[e.key]!.message });
  for (const s of copiedSections(note)) if (!s.confirmed) out.push({ path: `copied.${s.key}`, message: `Confirm your review of the copied text in ${s.label}.` });
  // Dyadic services belong to a child: a Medi-Cal member under 21 (DHCS, Dyadic Services as a Medi-Cal Benefit).
  if (note.type === 'dyadic' && note.member_id) { const [m] = await query<{ child: boolean | null }>(`select date_of_birth > ($3::date - interval '21 years') as child from o_member where id = $1 and agency_id = $2`, [note.member_id, ctx.agency.id, toDay(note.service_date) ?? todayOf(ctx)]); if (!m?.child) out.push({ path: 'type', message: m?.child === null ? 'The member’s date of birth is not recorded. A dyadic service is for a member under 21.' : 'A dyadic service is for a member under 21. Write the note on the child’s record, or choose another note type.' }); }
  if (note.billable === true && note.service_code && note.member_id) {
    const codes = await codesFor(ctx, note);
    if (codes.confirmed && !codes.options.some((o) => o.code === note.service_code)) out.push({ path: 'service_code', message: `${String(note.service_code)} has no contract rate for this payer, program, and staff type. Choose another code.` });
  }
  return out;
}

/** What signing without an active care plan does for this note: the type's rule, else the agency's setting (CLIN-154). */
export const planCheck = async (ctx: Ctx, note: Row): Promise<'warn' | 'block' | 'off'> => (await ruleFor(ctx, note)).plan_check ?? settingsOf(ctx).signWithoutPlan;

// ----- Co-signature set for one person (CLIN-071) -----
export const cosignFor = (ctx: Ctx, userId = ctx.user.id) => settingsOf(ctx).cosignStaff[userId] ?? null;

// ----- Risk (CLIN-060) -----
const LEVELS = ['low', 'moderate', 'high', 'imminent'];
export const RISK_FIELDS = ['suicide_risk', 'violence_risk', 'self_neglect_risk', 'risk_level'];
/** A risk at or above the agency's level opens one urgent task for the note, as soon as it is recorded. */
export async function riskTask(ctx: Ctx, note: Row): Promise<void> {
  const threshold = settingsOf(ctx).riskTaskLevel; const content = (note.content ?? {}) as Answers;
  if (!threshold || !note.member_id) return;
  const high = RISK_FIELDS.filter((k) => LEVELS.indexOf(String(content[k] ?? '')) >= LEVELS.indexOf(threshold));
  if (!high.length) return;
  await createTask(ctx, {
    subject: `Urgent: risk recorded in note ${String(note.number ?? '')}`, priority: 'urgent', due_date: todayOf(ctx), assignee_id: (await supervisorOf(ctx, String(note.author_id ?? ctx.user.id), note.episode_id as string | null)) ?? ctx.user.id,
    member_id: String(note.member_id), episode_id: note.episode_id as string | null, type: 'follow_up', source: 'Risk in a note', source_key: `note:${String(note.id)}:risk`, description: 'Open the note, check the safety plan, and record what was done.',
  });
}

// ----- Freezing (CLIN-084) -----
export function freezeDue(ctx: Ctx, note: Row): boolean {
  const days = settingsOf(ctx).noteFreezeDays; const serviced = toDay(note.service_date);
  if (!days || !serviced || note.status !== 'draft' || note.frozen_at) return false;
  // A note that was reopened or returned gets the days again from then.
  const again = [note.reopened_at, note.returned_at].map((v) => toDay(v)).filter((v): v is string => Boolean(v));
  if (addDays([serviced, ...again].sort().at(-1)!, days) >= todayOf(ctx)) return false;
  // Never a surprise: the author was told at least this many days before, and told again after the note was reopened or returned.
  const told = toDay(note.freeze_warned_at);
  return Boolean(told) && told! <= addDays(todayOf(ctx), -FREEZE_WARNING_DAYS) && !again.some((d) => d > told!);
}
export const UNSIGNED_SUPERVISOR_DAYS = 3;
/** Past the agency's limit for signing, the author hears once; some days later their supervisor does. One notice for each person, whatever the number of notes. */
export async function remindUnsigned(ctx: Ctx): Promise<number> {
  const due = async (column: 'unsigned_told_at' | 'unsigned_escalated_at', before: Date) => query<{ id: string; number: string; author_id: string; episode_id: string | null }>(
    `select id, number, author_id, episode_id from o_note where agency_id = $1 and deleted_at is null and status = 'draft' and frozen_at is null and author_id is not null and sign_due_at < $2
       and (${column} is null or ${column} < greatest(reopened_at, returned_at))`, [ctx.agency.id, before]);
  let told = 0;
  for (const step of [{ column: 'unsigned_told_at' as const, before: now(), above: false }, { column: 'unsigned_escalated_at' as const, before: new Date(now().getTime() - UNSIGNED_SUPERVISOR_DAYS * 86_400_000), above: true }]) {
    const rows = await due(step.column, step.before);
    const by = new Map<string, typeof rows>();
    for (const n of rows) {
      const gone = await authorGone(ctx.agency.id, n.author_id);
      // Where the author can no longer sign, the supervisor hears it at once and only once.
      const who = step.above || gone ? await supervisorOf(ctx, n.author_id, n.episode_id) : n.author_id;
      if (who && !(step.above && (gone || who === n.author_id))) by.set(who, [...(by.get(who) ?? []), n]);
    }
    for (const [who, notes] of by) {
      await notify(ctx, who, `${count(notes.length, 'note')} ${notes.length === 1 ? 'is' : 'are'} past the time to sign`, notes.map((n) => n.number).join(', ').slice(0, 1500), notes.length === 1 ? `/notes/${notes[0]!.id}` : '/notes');
      told += notes.length;
    }
    if (rows.length) await query(`update o_note set ${step.column} = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, rows.map((n) => n.id), now()]);
  }
  return told;
}
export const FREEZE_WARNING_DAYS = 3;
/** Tells each author, in one notice for all their notes, which drafts will be frozen, at least three days before. Where the author can no longer sign, their supervisor hears it. */
export async function warnBeforeFreezing(ctx: Ctx): Promise<number> {
  const days = settingsOf(ctx).noteFreezeDays; if (!days) return 0;
  const today = todayOf(ctx);
  const rows = await query<{ id: string; number: string; author_id: string; episode_id: string | null }>(
    `select id, number, author_id, episode_id from o_note where agency_id = $1 and deleted_at is null and status = 'draft' and frozen_at is null and author_id is not null
       and greatest(service_date, agency_day(agency_id, reopened_at), agency_day(agency_id, returned_at)) < $2::date
       and (freeze_warned_at is null or agency_day(agency_id, freeze_warned_at) < greatest(agency_day(agency_id, reopened_at), agency_day(agency_id, returned_at)))`, [ctx.agency.id, addDays(today, FREEZE_WARNING_DAYS - days)]);
  const by = new Map<string, typeof rows>();
  for (const n of rows) {
    const who = (await authorGone(ctx.agency.id, n.author_id)) ? await supervisorOf(ctx, n.author_id, n.episode_id) : n.author_id;
    if (who) by.set(who, [...(by.get(who) ?? []), n]);
  }
  for (const [who, notes] of by) {
    await notify(ctx, who, `${count(notes.length, 'unsigned note')} will be frozen soon`, `Sign by ${usDay(addDays(todayOf(ctx), FREEZE_WARNING_DAYS))}: ${notes.map((n) => n.number).join(', ')}`.slice(0, 1500), notes.length === 1 ? `/notes/${notes[0]!.id}` : '/notes');
    await query(`update o_note set freeze_warned_at = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, notes.map((n) => n.id), now()]);
  }
  return rows.length;
}
/** Freezes a draft that is past the agency's days and puts it in front of the author's supervisor. It is not signed by this. */
export async function freezeIfDue<T extends RecordRow>(ctx: Ctx, note: T): Promise<T> {
  if (!freezeDue(ctx, note)) return note;
  const at = now().toISOString();
  await sysUpdate(ctx, 'note', note.id, { frozen_at: at }, 'Not signed by the agency’s deadline');
  await createTask(ctx, {
    subject: `Unsigned note ${String(note.number)} is frozen`, priority: 'high', due_date: todayOf(ctx), assignee_id: (await supervisorOf(ctx, String(note.author_id), note.episode_id as string | null)) ?? String(note.author_id),
    member_id: note.member_id as string, episode_id: note.episode_id as string | null, type: 'review', source: 'Notes', source_key: `note:${note.id}:frozen`, description: 'Ask the author to sign it, or reopen it so that it can be finished.',
  });
  return { ...note, frozen_at: at };
}
export async function freezeOverdue(ctx: Ctx): Promise<number> {
  const days = settingsOf(ctx).noteFreezeDays; if (!days) return 0;
  await warnBeforeFreezing(ctx);
  const rows = await query<{ id: string }>(`select id from o_note where agency_id = $1 and deleted_at is null and status = 'draft' and frozen_at is null and service_date < $2::date`, [ctx.agency.id, addDays(todayOf(ctx), -days)]);
  let n = 0;
  for (const row of rows) if ((await freezeIfDue(ctx, await getRecord(ctx, 'note', row.id, { system: true }))).frozen_at) n++;
  return n;
}
export const refuseFrozen = (note: Row) => { if (note.frozen_at) throw badRequest(frozenMessage); };

// ----- What the note page is told -----
/** The one object the note page draws the rules from: `rules` in the answer of getNote. */
export async function rulesView(ctx: Ctx, note: RecordRow, template: FormDefinition | null) {
  const draft = note.status === 'draft'; const settings = settingsOf(ctx);
  const rule = await ruleFor(ctx, note);
  const required = draft ? await requiredElements(ctx, note) : [];
  const codes = await codesFor(ctx, note);
  const episodes = draft && !note.episode_id ? await query<{ id: string; label: string }>(`select e.id, ${caseNameSql('e', 'p')} as label from o_episode e left join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' order by e.created_at`, [ctx.agency.id, note.member_id]) : [];
  const content = (note.content ?? {}) as Answers;
  const fields = template ? allFields(template) : [];
  const risk = fields.some((f) => RISK_FIELDS.includes(f.key));
  const [safety] = risk ? await query<{ id: string; number: string; on: string }>(`select id, number, to_char(coalesce(administered_on, agency_day(agency_id, created_at)), 'YYYY-MM-DD') as "on" from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and form_key = 'safety_plan' and status <> 'draft' order by completed_at desc nulls last limit 1`, [ctx.agency.id, note.member_id]) : [];
  const frozen = note.frozen_at ? { since: note.frozen_at, message: frozenMessage, canReopen: ctx.can('notes.cosign') && note.author_id !== ctx.user.id } : null;
  const staff = cosignFor(ctx, String(note.author_id));
  return {
    problems: draft ? await ruleProblems(ctx, note) : [],
    required,
    logTimes: settings.logNoteTimes,
    requireTimes: required.some((r) => r.key === 'start_end'),
    coreServicesRequired: required.some((r) => r.key === 'core_service'),
    planCheck: await planCheck(ctx, note),
    episodes,
    frozen,
    codes: { confirmed: codes.confirmed, options: codes.options, note: codes.note },
    units: await unitsFor(ctx, note, codes),
    copied: copiedSections(note).length ? { from: (note.copied_fields as { from_number?: string }).from_number ?? '', sections: copiedSections(note).map((s) => ({ ...s, text: String(content[s.key] ?? (note as Row)[s.key] ?? '') })) } : null,
    cosign: { required: staff?.required ?? false, cosignerId: staff?.cosignerId ?? null },
    sharing: await (await import('../portal/release.js')).noteSharing(ctx, note as Row),
    safetyPlan: safety ?? null,
    mse: content.mse_narrative ? { field: 'mse_narrative', text: String(content.mse_narrative) } : null,
    fundingSources: note.billable === false ? await query<{ id: string; name: string }>(`select id, name from o_funding_source where agency_id = $1 and deleted_at is null and coalesce(active, true) order by name`, [ctx.agency.id]) : null,
    delete: { allowed: draft && ctx.can('note.edit') && (note.author_id === ctx.user.id || ctx.can('notes.cosign')) },
  };
}
