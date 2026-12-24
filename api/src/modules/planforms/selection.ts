// Which form a plan asks for, when, and how many days there are: one rule per plan, program and step, shared by all agencies. A rule taken from research is proposed until a named
// Operator approves it. A proposed rule speaks only at practice and demo agencies, never at one that works with a plan for real. Precedent: the source line of a payer policy library.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { addDays } from '../../lib/agency-date.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { createTask } from '../clinical/common.js';
import type { Operator } from '../platform-console/access.js';
import { consoleAudit } from '../platform-console/access.js';
import { planById } from '../platform-console/registry.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import type { Subject } from './facts.js';
import { blanksOf } from './hand.js';
import type { FormDef } from './maps.js';
import { practice } from './routes-register.js';

registerDdl(
  `create table if not exists pf_rule (
     id uuid primary key default gen_random_uuid(), code text not null unique, plan_id text not null, program text not null, kind text not null, form_key text, form_name text, requirement text not null, source text not null,
     age_min int, age_max int, referrer text, due_days int, due_from text, every_renewal boolean not null default false, notice_days int, note text, reconfirm boolean not null default true,
     status text not null default 'proposed', approved_at timestamptz, approved_by text, approved_by_name text, changed_at timestamptz not null, changed_by_name text)`,
);

export const DUE_FROM = { authorization_decision: 'the initial service authorization decision', enrollment: 'enrollment', referral: 'the referral', closing: 'the end of services' } as const;
export type DueFrom = keyof typeof DUE_FROM;
export interface Rule {
  id: string; code: string; plan_id: string; program: string; kind: string; form_key: string | null; form_name: string | null; requirement: 'required' | 'optional' | 'conditional'; source: string; age_min: number | null; age_max: number | null;
  /** Only when the referrer is, or is not, an ECM provider under contract with the plan. */ referrer: 'ecm_provider' | 'other' | null; due_days: number | null; due_from: DueFrom | null; every_renewal: boolean; notice_days: number | null; note: string | null; reconfirm: boolean;
  status: 'proposed' | 'approved' | 'retired'; approved_at: Date | null; approved_by_name: string | null; changed_at: Date; changed_by_name: string | null;
}
type Seed = Pick<Rule, 'code' | 'plan_id' | 'program' | 'kind' | 'requirement' | 'source'> & Partial<Rule>;
const OUTLINE = 'CenCal Health ECM forms outline'; const EDITION = 'Which language edition is used is the agency’s choice, not the plan’s rule.';
const SEEDS: Seed[] = [
  { code: 'CC-ECM-REF-A', plan_id: 'P06', program: 'ecm', kind: 'referral', form_key: 'REF-ADULT', age_min: 21, requirement: 'required', source: 'CenCal Health ECM page: adult and child referral forms' },
  { code: 'CC-ECM-REF-C', plan_id: 'P06', program: 'ecm', kind: 'referral', form_key: 'REF-CHILD', age_max: 20, requirement: 'required', source: 'CenCal Health ECM page: adult and child referral forms' },
  { code: 'CC-ECM-AUTH-B', plan_id: 'P06', program: 'ecm', kind: 'screening', form_key: 'FORM-B', requirement: 'optional', source: `${OUTLINE}: encouraged, not required` },
  { code: 'CC-ECM-ASM-C', plan_id: 'P06', program: 'ecm', kind: 'assessment', form_key: 'FORM-C', age_min: 21, requirement: 'required', due_days: 30, due_from: 'authorization_decision', source: OUTLINE, note: EDITION },
  { code: 'CC-ECM-ASM-H', plan_id: 'P06', program: 'ecm', kind: 'assessment', form_key: 'FORM-H', age_max: 20, requirement: 'required', source: 'Title of the form: members under age 21', note: `The plan has published no due date for this form. ${EDITION}` },
  { code: 'CC-ECM-CP-D', plan_id: 'P06', program: 'ecm', kind: 'care_plan', form_key: 'FORM-D', requirement: 'required', due_days: 60, due_from: 'authorization_decision', every_renewal: true, source: OUTLINE, note: EDITION },
  { code: 'CC-ECM-CP-DII', plan_id: 'P06', program: 'ecm', kind: 'care_plan', form_key: 'FORM-DII', requirement: 'conditional', source: 'Continuation pages, when the goals do not fit on Form D', note: 'The plan has published neither a due date nor when it asks for this form.' },
  { code: 'CC-ECM-CLOSE', plan_id: 'P06', program: 'ecm', kind: 'discontinuation', form_key: 'FORM-E', requirement: 'required', notice_days: 10, source: `${OUTLINE}: before services end` },
  { code: 'CC-CS-REF', plan_id: 'P06', program: 'cs', kind: 'referral', form_key: 'CS-REF', requirement: 'required', source: 'CenCal Health Community Supports page' },
  { code: 'CC-CS-CLOSE', plan_id: 'P06', program: 'cs', kind: 'discontinuation', form_key: 'CS-CLOSE', requirement: 'required', notice_days: 14, source: 'Community Supports discontinuation request, page 1' },
  { code: 'IEHP-ECM-REF-N', plan_id: 'P15', program: 'ecm', kind: 'referral', form_name: 'ECM referral, Non ECM Provider Version', referrer: 'other', requirement: 'required', source: 'Title of the form' },
  { code: 'IEHP-ECM-REF-E', plan_id: 'P15', program: 'ecm', kind: 'referral', form_name: 'ECM referral, ECM Contracted Providers and Internal IEHP', referrer: 'ecm_provider', requirement: 'required', source: 'Title of the form' },
];
const COLUMNS = ['code', 'plan_id', 'program', 'kind', 'form_key', 'form_name', 'requirement', 'source', 'age_min', 'age_max', 'referrer', 'due_days', 'due_from', 'every_renewal', 'notice_days', 'note', 'reconfirm'] as const;
/** Puts the researched rules on the list once. What an Operator changed or approved stays as it is. */
export async function syncRules(): Promise<void> {
  for (const s of SEEDS) { const v: Partial<Rule> = { every_renewal: false, reconfirm: true, ...s }; await query(`insert into pf_rule (${COLUMNS.join(', ')}, changed_at, changed_by_name) values (${COLUMNS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLUMNS.length + 1}, 'SupportSync') on conflict (code) do nothing`, [...COLUMNS.map((c) => v[c] ?? null), now()]); }
  // These two were listed by name while the plan's forms were not in the library yet. A name that an Operator changed stays.
  for (const [code, key, name] of [['CC-CS-REF', 'CS-REF', 'Community Supports referral form'], ['CC-CS-CLOSE', 'CS-CLOSE', 'Community Supports discontinuation request']]) await query(`update pf_rule set form_key = $2, form_name = null where code = $1 and form_key is null and form_name = $3`, [code, key, name]);
}

let kept: { at: number; rows: Rule[] } | null = null;
async function allRules(): Promise<Rule[]> { if (kept && Date.now() - kept.at < 30_000) return kept.rows; const rows = await query<Rule>(`select * from pf_rule where status <> 'retired' order by plan_id, program, kind, code`); kept = { at: Date.now(), rows }; return rows; }
const reread = () => { kept = null; };

export interface CaseRule { code: string; requirement: Rule['requirement']; source: string; proposed: boolean; note: string | null; reconfirm: boolean; formKey: string | null; formName: string | null; kind: string; due: string | null; dueWords: string | null; noticeDays: number | null }
/** The rules that speak for this case: the plan's, for its program, the member's age and who referred. */
export async function rulesFor(ctx: Ctx, s: Subject): Promise<CaseRule[]> {
  if (!s.payer) return []; const planId = await planOfPayer(ctx.agency, String(s.payer.id)); if (!planId) return [];
  const trying = practice(ctx); const program = s.program ?? 'ecm'; const referrer = referrerKind(s);
  const mine = (await allRules()).filter((r) => r.plan_id === planId && r.program === program && (r.status === 'approved' || trying) && (s.age === null || ((r.age_min === null || s.age >= r.age_min) && (r.age_max === null || s.age <= r.age_max))) && (!r.referrer || !referrer || r.referrer === referrer));
  const needs = mine.some((r) => r.due_days !== null); const starts = needs ? await startsOf(ctx, s) : null;
  return mine.map((r) => {
    const from = r.due_from && starts ? starts[r.due_from] : null;
    return { code: r.code, requirement: r.requirement, source: r.source, proposed: r.status !== 'approved', note: r.note, reconfirm: r.reconfirm, formKey: r.form_key, formName: r.form_name, kind: r.kind, noticeDays: r.notice_days, due: from && r.due_days !== null ? addDays(from, r.due_days) : null,
      dueWords: r.due_days === null || !r.due_from ? null : `Within ${r.due_days} days of ${DUE_FROM[r.due_from]}${r.every_renewal ? ', and with each reauthorization' : ''}` };
  });
}
/** Whether the referrer is an ECM provider, when the referral says so. */
const referrerKind = (s: Subject): 'ecm_provider' | 'other' | null => { const v = s.referral?.referrer_ecm_provider; return v === true ? 'ecm_provider' : v === false ? 'other' : null; };
async function startsOf(ctx: Ctx, s: Subject): Promise<Record<DueFrom, string | null>> {
  const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
  const [decision] = s.member && s.episode ? await query<{ on: string | null }>(`select to_char(min(decision_on), 'YYYY-MM-DD') as on from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial', 'expired') and coalesce(type, 'initial') not in ('outreach', 'reauthorization', 'extension') and (episode_id = $3 or episode_id is null)`, [ctx.agency.id, s.member.id, s.episode.id]) : [];
  return { authorization_decision: decision?.on ?? null, enrollment: day(s.episode?.enrolled_on), referral: s.referral ? s.referralDate : null, closing: day(s.episode?.closed_on) };
}
/** FORM-C speaks for FORM-C-EN and FORM-C-ENES: a rule names a form, not its language editions. */
export const ruleOf = (rules: CaseRule[], form: Pick<FormDef, 'id' | 'kind'>) => rules.find((r) => r.formKey && (form.id === r.formKey || form.id.replace(/-(EN|ES|ENES)$/, '') === r.formKey)) ?? null;

/** Who looks after forms at the agency: somebody who may publish them, an administrator last. */
export async function stewardOf(ctx: Ctx): Promise<string | null> {
  const rows = await query<{ user_id: string; key: string; permissions: string[] }>(`select m.user_id, coalesce(r.based_on, r.key) as key, held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' order by m.user_id`, [ctx.agency.id]);
  return (rows.find((r) => r.key !== 'agency_admin' && r.permissions.includes('forms.publish')) ?? rows.find((r) => r.key === 'agency_admin'))?.user_id ?? null;
}

/** Nobody has said which form this plan asks for: the person who looks after forms gets one task for each plan and program, and the case goes on by hand. It is never read as "no form needed". */
export async function askForRule(ctx: Ctx, s: Subject): Promise<void> {
  if (!s.payer || !s.episode || s.set?.forms.length || (await rulesFor(ctx, s)).length || (await blanksOf(ctx.agency.id, String(s.payer.id))).length) return; const key = `plan_forms:no_rule:${String(s.payer.id)}:${s.program ?? 'any'}`;
  if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, key])).length) return;
  const steward = await stewardOf(ctx);
  await createTask(ctx, { subject: `Ask ${String(s.payer.name)} which forms it needs`.slice(0, 200), description: 'No rule on file says which forms this plan asks for. Add the plan’s blank forms on the payer, so that staff can complete them by hand.', assignee_id: steward ?? ctx.user.id, type: 'follow_up', due_date: addDays(s.today, 7), source: 'Plan form', source_key: key });
}

// ---------- The console ----------

export const RuleInput = z.object({
  plan_id: z.string().min(1, 'Health plan is required.').max(10), program: z.string().min(1, 'Program is required.').max(40), kind: z.string().min(1, 'Step is required.').max(40), form_key: z.string().trim().max(60).nullish().transform((v) => v || null), form_name: z.string().trim().max(200).nullish().transform((v) => v || null),
  requirement: z.enum(['required', 'optional', 'conditional'], 'Needed is required.'), source: z.string().trim().min(3, 'Source is required.').max(300), age_min: z.number().int().min(0).max(120).nullish().transform((v) => v ?? null), age_max: z.number().int().min(0).max(120).nullish().transform((v) => v ?? null),
  referrer: z.enum(['ecm_provider', 'other']).nullish().transform((v) => v ?? null), due_days: z.number().int().min(1).max(730).nullish().transform((v) => v ?? null), due_from: z.enum(Object.keys(DUE_FROM) as [DueFrom, ...DueFrom[]]).nullish().transform((v) => v ?? null), every_renewal: z.boolean().default(false),
  notice_days: z.number().int().min(0).max(120).nullish().transform((v) => v ?? null), note: z.string().trim().max(400).nullish().transform((v) => v || null), reconfirm: z.boolean().default(true),
});
export const listRules = async () => (await query<Rule>(`select * from pf_rule order by (status = 'retired'), plan_id, program, kind, code`)).map((r) => ({ ...r, plan: planById(r.plan_id)?.shortName ?? r.plan_id }));
const one = async (id: string) => { const [r] = await query<Rule>(`select * from pf_rule where id = $1`, [id]); if (!r) throw notFound('Rule'); return r; };
const say = (o: Operator, action: string, r: Pick<Rule, 'code'>, summary: string) => consoleAudit(o, { action: `forms.rule_${action}`, area: 'forms', target: r.code, summary, reason: null });
/** A new rule, or a changed one. Whatever is changed is proposed again: an approval holds for the words that were read. */
export async function saveRule(o: Operator, id: string | null, input: z.output<typeof RuleInput>): Promise<Rule> {
  if (!planById(input.plan_id)) throw badRequest('That health plan is not on the list.'); if (input.age_min !== null && input.age_max !== null && input.age_min > input.age_max) throw badRequest('The lowest age is above the highest.');
  if ((input.due_days === null) !== (input.due_from === null)) throw badRequest('Give both the days and what they count from, or neither.'); if (!input.form_key && !input.form_name) throw badRequest('Form is required.');
  const cols = Object.keys(input) as Array<keyof typeof input>; const values = cols.map((c) => input[c] ?? null);
  if (id) { const before = await one(id); if (before.status === 'retired') throw conflict('This rule is retired.'); await query(`update pf_rule set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, status = 'proposed', approved_at = null, approved_by = null, approved_by_name = null, changed_at = $${cols.length + 2}, changed_by_name = $${cols.length + 3} where id = $1`, [id, ...values, now(), o.user.name]); reread(); await say(o, 'changed', before, 'Changed a selection rule; it is proposed again'); return one(id); }
  const [n] = await query<{ n: number }>(`select count(*)::int as n from pf_rule where plan_id = $1`, [input.plan_id]); const code = `${input.plan_id}-${input.program}-${input.kind}-${n!.n + 1}-${now().getTime().toString(36).slice(-4)}`.toUpperCase();
  const [made] = await query<Rule>(`insert into pf_rule (code, ${cols.join(', ')}, changed_at, changed_by_name) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}, $${cols.length + 2}, $${cols.length + 3}) returning *`, [code, ...values, now(), o.user.name]); reread(); await say(o, 'added', made!, 'Added a selection rule'); return made!;
}
export async function approveRule(o: Operator, id: string): Promise<Rule> { const r = await one(id); if (r.status !== 'proposed') throw conflict(r.status === 'approved' ? 'This rule is already approved.' : 'This rule is retired.'); await query(`update pf_rule set status = 'approved', approved_at = $2, approved_by = $3, approved_by_name = $4 where id = $1`, [id, now(), o.user.id, o.user.name]); reread(); await say(o, 'approved', r, 'Approved a selection rule'); return one(id); }
export async function retireRule(o: Operator, id: string): Promise<Rule> { const r = await one(id); await query(`update pf_rule set status = 'retired', changed_at = $2, changed_by_name = $3 where id = $1`, [id, now(), o.user.name]); reread(); await say(o, 'retired', r, 'Took a selection rule out of use'); return one(id); }
