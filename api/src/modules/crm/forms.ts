// Web-to-lead forms: what an agency asks on its website, and what a visitor may send. The server reads the form again for every
// submission, so a question that is not on it, or is hidden by an answer, is never saved. (Precedent: HubSpot and Salesforce web-to-lead.)
import { hasRole } from '../../platform/by-role.js';
import { isRestricted } from '../intake/restricted.js';
import { wroteHere } from '../crisis/door.js';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { newChallenge, passChallenge } from '../../lib/challenge.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { checkRecord, picklistOptions, resolveObject } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { systemCtx } from '../workflow/store.js';
import { REFERRAL_CONSENT, referralQuestions, takeWebReferral, type Lang } from '../intake/web-referral.js';
import { takeInquiry } from './inquiries.js';
import { isRequired } from '../../lib/words.js';

registerDdl(
  // Made here and not in the routes, which load later: a new, empty database had the changes before the table.
  `create table if not exists lead_form (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, token text not null unique,
     config jsonb not null default '{}', active boolean not null default true, submissions integer not null default 0, created_by text, created_at timestamptz not null)`,
  `alter table lead_form add column if not exists approved_by text`,
  `alter table lead_form add column if not exists approved_at timestamptz`,
  `alter table lead_form add column if not exists approved_config jsonb`,
);

export type FormKind = 'member' | 'partner' | 'referral';
/** What a business writes about itself. Everything else is about a person. */
const BUSINESS = ['last_name', 'company', 'job_title', 'phone', 'email', 'need'];
const PERSON = ['last_name', 'phone', 'email', 'preferred_contact', 'best_time', 'language', 'zip', 'county', 'interests', 'need', 'date_of_birth', 'health_plan'];
/** These say something about a person's health or coverage: the privacy officer approves a form that asks them. */
const HEALTH = ['interests', 'need', 'date_of_birth', 'health_plan'];

const question = z.object({
  key: z.string().min(1).max(80), label: z.string().trim().max(120).optional(), required: z.boolean().optional(),
  /** Not shown: a fixed value, or a value taken from the address of the page. */
  hidden: z.boolean().optional(), value: z.string().max(200).optional(), param: z.string().regex(/^[\w-]*$/, 'Use letters, numbers and dashes.').max(40).optional(),
  /** Shown only after this answer to another question. */
  showIf: z.object({ key: z.string().max(80), value: z.string().min(1).max(200) }).optional(),
  /** Not asked again on the same device once answered. */
  once: z.boolean().optional(),
});
export type Question = z.infer<typeof question>;
export const formConfig = z.object({
  kind: z.enum(['member', 'partner', 'referral']).default('member'), heading: z.string().max(120).optional(), intro: z.string().max(600).optional(), thanks: z.string().max(400).optional(),
  redirectUrl: z.union([z.literal(''), z.string().url('Enter a full web address.').max(500).refine((v) => v.startsWith('https://'), 'The page must start with https://.')]).nullable().optional(),
  questions: z.array(question).max(30).optional(),
  /** Forms from before questions had their own settings. */
  fields: z.array(z.string()).max(12).optional(),
  /** A referral form: the programs a sender can choose. Its questions are fixed (modules/intake/web-referral.ts). */
  programs: z.array(z.string().uuid()).max(20).optional(),
  source: z.string().max(60).optional(), ownerId: z.string().nullable().optional(), queueId: z.string().uuid().nullable().optional(), campaignId: z.string().uuid().nullable().optional(), /** The program the form is about. The visitor does not see it; with a sensitive tag every answer arrives closed. */ programId: z.string().uuid().nullable().optional(),
  consentText: z.string().max(600).optional(), privacyNoticeUrl: z.union([z.literal(''), z.string().url('Enter a full web address.').max(500).refine((v) => v.startsWith('https://'), 'The notice must start with https://.')]).nullable().optional(),
});
export type FormConfig = z.infer<typeof formConfig>;
interface FormRow { id: string; agency_id: string; name: string; token: string; config: FormConfig; active: boolean; submissions: number; created_by: string | null; created_at: string; approved_by: string | null; approved_at: string | null; approved_config: Question[] | null }

export const DEFAULT_CONSENT = 'I agree to be contacted.';
export const questionsOf = (config: FormConfig): Question[] => {
  // What a referral form's approval covers: the programs it names to the public.
  if (config.kind === 'referral') return (config.programs ?? []).map((id) => ({ key: `program:${id}` }));
  if (config.questions) return config.questions;
  const old = config.fields ?? []; return [...old, ...(old.includes('phone') || old.includes('email') ? [] : ['phone'])].map((key) => ({ key }));
};
const kindOf = (config: FormConfig): FormKind => config.kind ?? 'member';
const fieldsFor = async (agencyId: string, kind: FormKind) => {
  const { fields } = await resolveObject(agencyId, 'lead'); const allowed = kind === 'partner' ? BUSINESS : PERSON;
  return fields.filter((f) => allowed.includes(f.key) || (f.custom === true && !f.sensitive && !f.readOnly && ['text', 'textarea', 'picklist', 'multipicklist', 'boolean', 'date', 'number', 'email', 'phone'].includes(f.type)));
};
/** An agency's own field may hold anything, so on a form about a person it counts as health information. */
const healthKeys = (config: FormConfig, fields: FieldDef[]) => (kindOf(config) === 'referral' ? ['referral', ...questionsOf(config).map((q) => q.key)] : kindOf(config) === 'partner' ? [] : questionsOf(config).filter((q) => HEALTH.includes(q.key) || fields.find((f) => f.key === q.key)?.custom).map((q) => q.key).sort());

/** What still stands between this form and the public. */
async function approvalOf(form: Pick<FormRow, 'agency_id' | 'config' | 'approved_at' | 'approved_config'>): Promise<'not_needed' | 'approved' | 'needed'> {
  const asked = healthKeys(form.config, await fieldsFor(form.agency_id, kindOf(form.config)));
  if (!asked.length) return 'not_needed';
  // A referral form always asks about health: 'referral' itself is agreed with any approval.
  const agreed = new Set(['referral', ...(form.approved_config ?? []).map((q) => q.key)]);
  return form.approved_at && form.config.privacyNoticeUrl && asked.every((k) => agreed.has(k)) ? 'approved' : 'needed';
}

async function check(ctx: Ctx, config: FormConfig): Promise<void> {
  if (config.kind === 'referral') {
    const ids = config.programs ?? []; if (!ids.length) throw fieldError('programs', 'Choose at least one program.');
    const [n] = await query<{ n: number }>(`select count(*)::int as n from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, ids]);
    if (n!.n !== ids.length) throw fieldError('programs', 'Programs: choose from the list.');
    return;
  }
  const fields = await fieldsFor(ctx.agency.id, kindOf(config)); const asked = questionsOf(config); const keys = asked.map((q) => q.key);
  const label = (key: string) => fields.find((f) => f.key === key)?.label ?? key;
  for (const q of asked) {
    if (q.key !== 'source_detail' && !fields.some((f) => f.key === q.key)) throw badRequest(`${label(q.key)} can’t be on this type of form.`);
    if (keys.filter((k) => k === q.key).length > 1) throw badRequest(`${label(q.key)} is on the form twice.`);
    if (q.showIf && (!keys.includes(q.showIf.key) || q.showIf.key === q.key || keys.indexOf(q.showIf.key) > keys.indexOf(q.key))) throw badRequest(`${label(q.key)} depends on a question that must come before it.`);
    if (q.hidden && q.required) throw badRequest(`${label(q.key)} is hidden, so it cannot be required.`);
  }
  if (!asked.some((q) => ['phone', 'email'].includes(q.key) && !q.hidden && !q.showIf)) throw badRequest('Add phone or email.');
  if (config.queueId && !(await query(`select 1 from o_task_queue where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, config.queueId])).length) throw badRequest('Queue: choose one of the options.');
  if (config.programId && !(await query(`select 1 from o_program where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, config.programId])).length) throw badRequest('Program: choose one of the options.');
}
const askKey = (id: string) => `lead_form_approval:${id}`;

const find = async (ctx: Ctx, id: string): Promise<FormRow> => {
  const [form] = await query<FormRow>(`select * from lead_form where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!form) throw notFound('Form');
  return form;
};
/** The page and the action ask the same question. */
const mayApprove = async (ctx: Ctx) => ctx.can('compliance.manage') && (hasRole(ctx, 'privacy_officer') || (await officerFor(ctx.agency.id)) === ctx.user.id);

export async function listForms(ctx: Ctx) {
  const forms = await query<FormRow & { approver: string | null }>(`select f.*, u.name as approver from lead_form f left join "user" u on u.id = f.approved_by where f.agency_id = $1 order by f.created_at desc`, [ctx.agency.id]);
  const [member, partner] = await Promise.all([fieldsFor(ctx.agency.id, 'member'), fieldsFor(ctx.agency.id, 'partner')]);
  const plain = async (list: FieldDef[]) => Promise.all(list.map(async (f) => ({ key: f.key, label: f.label, type: f.type, health: HEALTH.includes(f.key) || f.custom === true, options: f.picklist ? (await picklistOptions(ctx.agency.id, f.picklist)).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })) : undefined })));
  return {
    forms: await Promise.all(forms.map(async ({ approved_config: _c, agency_id, ...f }) => ({ ...f, config: { ...f.config, kind: kindOf(f.config), questions: questionsOf(f.config) }, approval: await approvalOf({ ...f, agency_id, approved_config: _c }) }))),
    fields: { member: await plain(member), partner: await plain(partner) }, canApprove: await mayApprove(ctx),
  };
}

export async function saveForm(ctx: Ctx, id: string | null, input: { name?: string; config?: FormConfig; active?: boolean }) {
  const before = id ? await find(ctx, id) : null; const config = input.config ?? before?.config; if (!config) throw badRequest('Add the questions of the form.');
  if (input.config) await check(ctx, input.config);
  const approval = await approvalOf({ agency_id: ctx.agency.id, config, approved_at: before?.approved_at ?? null, approved_config: before?.approved_config ?? null });
  // A form that asks about health starts switched off, and one that begins to ask more goes off until that is approved too.
  if (input.active === true && approval === 'needed') throw badRequest(config.privacyNoticeUrl ? 'The privacy officer has to approve this form first.' : 'Add the link to the privacy notice. Then the privacy officer can approve this form.');
  const active = approval === 'needed' && input.config ? false : input.active ?? before?.active ?? true;
  const [row] = before
    ? await query<{ id: string; token: string }>(`update lead_form set name = $3, config = $4, active = $5 where id = $1 and agency_id = $2 returning id, token`, [before.id, ctx.agency.id, input.name ?? before.name, JSON.stringify(config), active])
    : await query<{ id: string; token: string }>(`insert into lead_form (agency_id, name, token, config, active, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) returning id, token`, [ctx.agency.id, input.name ?? 'Form', randomBytes(18).toString('base64url'), JSON.stringify(config), active, ctx.user.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: before ? 'update' : 'create', object: 'lead_form', recordId: row!.id, recordLabel: input.name ?? before?.name ?? '', summary: active ? 'Lead form is on' : 'Lead form is off', ip: ctx.ip });
  if (approval === 'needed' && config.privacyNoticeUrl) await createTask(ctx, { subject: `Approve the lead form ${input.name ?? before?.name ?? ''}`.trim(), short: 'Approve the lead form', about: input.name ?? (before?.name ? String(before.name) : null), assignee_id: await officerFor(ctx.agency.id), due_date: agencyToday(ctx), type: 'review', source: 'crm', source_key: askKey(row!.id) });
  else await closeTask(ctx, askKey(row!.id));
  return { ...row!, active, approval };
}

defineAction({
  name: 'approve_lead_form', title: 'Approve a lead form', effect: 'final', permission: ['compliance.manage'], description: 'The privacy officer agrees to a public form that asks a person about health. Then the form can be turned on.',
  input: z.object({ form_id: z.string().uuid().describe('The form.') }),
  run: async (ctx, i) => {
    const form = await find(ctx, i.form_id);
    if (!(await mayApprove(ctx))) throw forbidden('The privacy officer approves this form.');
    if (!form.config.privacyNoticeUrl) throw badRequest('Add the link to the privacy notice first.');
    await query(`update lead_form set approved_by = $2, approved_at = $3, approved_config = $4 where id = $1`, [form.id, ctx.user.id, now(), JSON.stringify(questionsOf(form.config))]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'approve', object: 'lead_form', recordId: form.id, recordLabel: form.name, summary: 'Approved a form that asks about health', ip: ctx.ip });
    await closeTask(ctx, askKey(form.id));
    return { ok: true };
  },
});

// ---------- The visitor ----------
const publicForm = async (token: string) => {
  const [form] = await query<FormRow & { agency: string; branding: Record<string, unknown>; agency_phone: string | null }>(`select f.*, a.name as agency, a.branding, a.phone as agency_phone from lead_form f join agency a on a.id = f.agency_id and a.status = 'active' where f.token = $1 and f.active`, [token]);
  if (!form) throw notFound('Form');
  enterAgency(form.agency_id); return form;
};
export async function showForm(token: string, lang: Lang = 'en') {
  const form = await publicForm(token); const c = form.config;
  const said = { agency: form.agency, phone: form.agency_phone, primaryColor: form.branding?.primaryColor ?? null, kind: kindOf(c), heading: c.heading ?? null, intro: c.intro ?? null, thanks: c.thanks ?? null, redirectUrl: c.redirectUrl || null, privacyNoticeUrl: c.privacyNoticeUrl || null };
  // The agency's own heading and words are shown as written; the form's own words come in the chosen language.
  if (c.kind === 'referral') return { ...said, lang, consentText: c.consentText || REFERRAL_CONSENT[lang === 'es' ? 1 : 0], questions: await referralQuestions(form.agency_id, c.programs ?? [], lang) };
  const fields = await fieldsFor(form.agency_id, kindOf(c));
  const questions = await Promise.all(questionsOf(c).filter((q) => !q.hidden || q.param).map(async (q) => {
    const f = fields.find((x) => x.key === q.key);
    return { key: q.key, label: q.label || (q.key === 'need' && kindOf(c) === 'partner' ? 'Message' : f?.label) || q.key, type: f?.type ?? 'text', required: q.required === true, hidden: q.hidden === true, param: q.param, showIf: q.showIf, once: q.once,
      options: f?.picklist ? (await picklistOptions(form.agency_id, f.picklist)).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })) : undefined };
  }));
  return { ...said, lang: 'en' as Lang, consentText: c.consentText || DEFAULT_CONSENT, questions, challenge: newChallenge(token) };
}

const shown = (q: Question, answers: Record<string, unknown>) => { if (!q.showIf) return true; const given = answers[q.showIf.key]; return Array.isArray(given) ? given.includes(q.showIf.value) : String(given ?? '') === q.showIf.value; };
const empty = (v: unknown) => v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);

/** The lead fields these answers fill, by the rules of the form. */
export async function readAnswers(agencyId: string, config: FormConfig, raw: Record<string, unknown>, answeredBefore: string[] = []): Promise<Record<string, unknown>> {
  const fields = await fieldsFor(agencyId, kindOf(config)); const facts: Record<string, unknown> = {};
  const first = typeof raw.first_name === 'string' ? raw.first_name.trim().slice(0, 100) : ''; if (!first) throw fieldError('first_name', 'First name is required.');
  facts.first_name = first;
  for (const q of questionsOf(config)) {
    if (!shown(q, facts)) continue;
    const given = q.hidden ? (q.param && typeof raw[q.key] === 'string' ? raw[q.key] : null) ?? q.value : raw[q.key];
    const value = typeof given === 'string' ? given.trim().slice(0, q.key === 'need' ? 4000 : 200) : given;
    if (empty(value)) { if (q.required && !(q.once && answeredBefore.includes(q.key))) throw fieldError(q.key, isRequired(q.label || fields.find((f) => f.key === q.key)?.label || q.key)); continue; }
    facts[q.key] = value;
  }
  if (!facts.phone && !facts.email) throw badRequest('Enter a phone number or an email so we can reach you.');
  return facts;
}

export async function submitForm(token: string, raw: Record<string, unknown>, from: { ip: string; userAgent: string }, lang: Lang = 'en'): Promise<{ ok: true; reference?: string | null }> {
  const form = await publicForm(token);
  // "website" is a field people never see; anything in it means a robot filled the form.
  if (raw.website) return { ok: true };
  if (raw.consent !== true) throw fieldError('consent', 'Consent is required.');
  const before = Array.isArray(raw.answered) ? raw.answered.filter((k): k is string => typeof k === 'string').slice(0, 30) : [];
  const base = await systemCtx(form.agency_id); const ctx: Ctx = { ...base, ip: from.ip, userAgent: from.userAgent };
  if (form.config.kind === 'referral') {
    const taken = await takeWebReferral(ctx, form, raw, lang, form.config.consentText || REFERRAL_CONSENT[lang === 'es' ? 1 : 0]);
    await query(`update lead_form set submissions = submissions + 1 where id = $1`, [form.id]);
    return { ok: true, ...taken };
  }
  const facts = await readAnswers(form.agency_id, form.config, raw, before);
  const c = form.config; const wording = c.consentText || DEFAULT_CONSENT; const text = typeof facts.need === 'string' ? facts.need : null;
  // Refused answers come back beside their question instead of making half a lead.
  // The site the visitor came from, as its host name only: a whole address can hold what somebody searched for.
  const site = typeof raw.referrer === 'string' && /^[a-z0-9.-]{3,100}$/i.test(raw.referrer) ? raw.referrer.toLowerCase() : null;
  const lead = { ...facts, type: kindOf(c), source: c.source ?? 'website_form', source_detail: [facts.source_detail ?? form.name, site && `from ${site}`].filter(Boolean).join(' · ').slice(0, 250), campaign_id: c.campaignId ?? undefined, ...(kindOf(c) === 'member' && c.programId ? { program_id: c.programId } : {}), consent_to_contact: true, consent_method: 'electronic', consent_on: agencyToday(ctx), ...(c.queueId ? { queue_id: c.queueId } : {}) };
  await checkRecord(ctx, 'lead', null, { status: 'new', ...lead }, { system: true });
  await passChallenge(form.agency_id, token, raw.challenge);
  const { leadId } = await takeInquiry(ctx, { facts: lead, ownerId: c.queueId ? null : c.ownerId ?? form.created_by, business: kindOf(c) === 'partner', title: `Web-to-lead form: ${form.name}`, text, meta: { form_id: form.id, ...(site ? { referrer: site } : {}), consent: true, consent_text: wording, consent_at: now().toISOString() } });
  const of = (key: string) => { const v = (facts as Record<string, unknown>)[key]; return typeof v === 'string' ? v : null; };
  wroteHere({ name: [of('first_name'), of('last_name')].filter(Boolean).join(' '), phone: of('phone'), email: of('email'), where: `Web form: ${form.name}`, link: { open: 'Open lead', to: `/o/lead/${leadId}` }, links: { lead_id: leadId }, staffId: c.ownerId ?? form.created_by, closed: await isRestricted(form.agency_id, 'lead', leadId) });
  await query(`update lead_form set submissions = submissions + 1 where id = $1`, [form.id]);
  return { ok: true };
}

/** A try-out: which field of the lead each answer would fill. Nothing is saved and nobody is told. */
export async function tryForm(ctx: Ctx, config: FormConfig, raw: Record<string, unknown>) {
  await check(ctx, config);
  const facts = await readAnswers(ctx.agency.id, config, raw); const { fields } = await resolveObject(ctx.agency.id, 'lead');
  const changes = await checkRecord(ctx, 'lead', null, { ...facts, type: kindOf(config), source: config.source ?? 'website_form', ...(config.queueId ? { queue_id: config.queueId } : {}) }, { system: true });
  return { writes: Object.keys(facts).map((key) => ({ question: questionsOf(config).find((q) => q.key === key)?.label ?? null, field: fields.find((f) => f.key === key)?.label ?? key, value: changes[key]?.to ?? facts[key] })) };
}
