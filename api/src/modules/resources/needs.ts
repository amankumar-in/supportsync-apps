// The needs a directory listing and an outgoing referral are sorted by (EXCH-191). A new agency starts with the usual ones; from then on the list is its own.
// Precedent: the top categories of 211 and findhelp.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, getRecord, objectFor, updateRecord } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { allFields, type FormDefinition } from '../clinical/forms-eval.js';
import { systemCtx } from '../workflow/store.js';

registerSetupItem({ kind: 'need_category', label: 'Need category', permission: 'resources.manage' });

const STARTER: Array<{ code: string; name: string; name_es: string; services: string[] }> = [
  { code: 'food', name: 'Food', name_es: 'Comida', services: ['food_assistance', 'medically_tailored_meals'] },
  { code: 'housing', name: 'Housing', name_es: 'Vivienda', services: ['housing_navigation', 'housing_deposits', 'tenancy_services', 'recuperative_care'] },
  { code: 'transport', name: 'Transportation', name_es: 'Transporte', services: ['transportation'] },
  { code: 'benefits', name: 'Benefits and income', name_es: 'Beneficios e ingresos', services: ['benefits_enrollment'] },
  { code: 'health', name: 'Health care', name_es: 'Atención médica', services: ['primary_care', 'dental', 'vision'] },
  { code: 'behavioral_health', name: 'Mental health and substance use', name_es: 'Salud mental y consumo de sustancias', services: ['mental_health_services', 'substance_use_treatment', 'sobering_center'] },
  { code: 'home_care', name: 'Help at home', name_es: 'Ayuda en el hogar', services: ['in_home_supportive_services', 'personal_care', 'respite'] },
  { code: 'legal', name: 'Legal help', name_es: 'Ayuda legal', services: ['legal_aid'] },
  { code: 'work_school', name: 'Work and school', name_es: 'Trabajo y escuela', services: ['employment', 'education'] },
  { code: 'family', name: 'Children and family', name_es: 'Niños y familia', services: ['child_care'] },
  { code: 'safety', name: 'Safety from violence', name_es: 'Protección contra la violencia', services: ['domestic_violence_services'] },
];
/** Once per agency: a list that somebody changed or emptied is never filled again. */
export async function ensureNeeds(agencyId?: string): Promise<void> {
  const agencies = await query<{ id: string }>(`select id from agency where ($1::uuid is null or id = $1) and coalesce(settings->>'needs_made', '') = ''`, [agencyId ?? null]);
  for (const { id } of agencies) await inAgency(id, async () => {
    const ctx = await systemCtx(id); const [have] = await query(`select 1 from o_need_category where agency_id = $1 limit 1`, [id]);
    if (!have) for (const [k, n] of STARTER.entries()) await createRecord(ctx, 'need_category', { ...n, position: k + 1, status: 'active' }, { system: true, quiet: true });
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{needs_made}', 'true'::jsonb) where id = $1`, [id]);
  });
}

// ---------- The agency's own list of needs ----------
const UNASKED = new Set(['member_id', 'service', 'need_id', 'resource_id', 'goal_id', 'referral_id', 'note_id', 'disclosure_id', 'sent_on', 'sent_by', 'route', 'route_id', 'plan_tracked', 'payer_id', 'referral_type', 'referrer_kind', 'external_network', 'external_reference', 'status', 'loop_status', 'closed_on', 'closure_reason', 'outcome', 'consent_basis', 'consent_id', 'priority', 'reason', 'organization_name', 'follow_up_owner_id']);
/** Fields of an outgoing referral that a need can ask for: what staff fill in themselves and what is not asked for every referral anyway. */
async function askable(ctx: Ctx): Promise<Array<{ key: string; label: string }>> { const def = await objectFor(ctx, 'referral_out'); return def.fields.filter((f) => !f.readOnly && !UNASKED.has(f.key) && !['json', 'lookup'].includes(f.type) || ['organization_id', 'contact_id', 'episode_id'].includes(f.key)).map((f) => ({ key: f.key, label: f.label })); }
const plainLabel = (l: unknown) => (typeof l === 'string' ? l : String((l as { en?: string } | null)?.en ?? ''));
interface Question { key: string; label: string; options: Array<{ value: string; label: string }> }
const questionsOf = (def: FormDefinition): Question[] => allFields(def).filter((f) => !f.hidden && (f.options?.length || f.type === 'yes_no')).map((f) => ({ key: f.key, label: [f.number, plainLabel(f.label)].filter(Boolean).join('. '), options: f.options?.length ? f.options.map((o) => ({ value: String(o.value), label: plainLabel(o.label) })) : [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] }));
const latest = `select distinct on (v.form_id) v.form_id as id, f.name, v.definition from o_form_version v join o_form_definition f on f.id = v.form_id and f.deleted_at is null where v.agency_id = $1 and v.deleted_at is null and f.status = 'published'`;
interface Answered { form_id: string; question: string; values: string[] }

/** The needs in use that a referral service meets. */
export const ownNeedsOf = async (agencyId: string, service: string): Promise<string[]> => (await query<{ id: string }>(`select id::text from o_need_category where agency_id = $1 and deleted_at is null and status = 'active' and $2 = any(services)`, [agencyId, service])).map((n) => n.id);
defineAction({
  name: 'get_need_setup', title: 'Open the setup of needs', effect: 'read', permission: ['resources.manage'], description: 'What a need category can be linked to: the fields of an outgoing referral it can ask for, and the questions of published forms.', input: z.object({}),
  run: async (ctx) => { const forms = await query<{ id: string; name: string; definition: FormDefinition }>(`${latest} order by v.form_id, v.version desc`, [ctx.agency.id]); return { fields: await askable(ctx), forms: forms.map((f) => ({ id: f.id, name: f.name, questions: questionsOf(f.definition) })).filter((f) => f.questions.length).sort((a, b) => a.name.localeCompare(b.name)) }; },
});
defineAction({
  name: 'save_need', title: 'Save a need category', effect: 'change', permission: ['resources.manage'], description: 'Adds or changes a need: its names, the referral services that meet it, the screening answers that show it, and the fields a referral for it must have.',
  input: z.object({
    need_id: z.uuid().nullish().describe('The need to change. Empty adds one.'), name: z.string().trim().min(1, 'Name is required.').max(80).describe('Name.'), name_es: z.string().trim().max(80).nullish().describe('Name in Spanish.'), services: z.array(z.string().max(60)).max(60).describe('Referral services that meet this need.'), status: z.enum(['active', 'inactive']).describe('Status.'),
    answers: z.array(z.object({ form_id: z.uuid().describe('The form.'), question: z.string().max(200).describe('The question.'), values: z.array(z.string().max(200)).min(1, 'Choose at least one answer.').max(50).describe('Answers that show the need.') })).max(50).describe('Screening answers that show this need.'), required_fields: z.array(z.string().max(80)).max(30).describe('Fields a referral for this need must have.'),
  }),
  run: async (ctx, i) => {
    const known = new Set((await askable(ctx)).map((f) => f.key)); const odd = i.required_fields.find((k) => !known.has(k)); if (odd) throw fieldError('required_fields', 'One of these fields can no longer be asked for. Remove it.');
    // A service belongs to one need, so that a referral for it asks for one set of fields.
    const [taken] = await query<{ name: string }>(`select name from o_need_category where agency_id = $1 and deleted_at is null and status = 'active' and id is distinct from $2 and services && $3::text[] limit 1`, [ctx.agency.id, i.need_id ?? null, i.status === 'active' ? i.services : []]); if (taken) throw fieldError('services', `One of these services belongs to ${taken.name} already.`);
    const values = { name: i.name, name_es: i.name_es || null, services: i.services, answers: i.answers.length ? i.answers : null, required_fields: i.required_fields.length ? i.required_fields : null, status: i.status }; const pick = (r: Record<string, unknown> | null) => r && Object.fromEntries(Object.keys(values).map((k) => [k, r[k] ?? null]));
    const before = i.need_id ? await getRecord(ctx, 'need_category', i.need_id) : null; const [last] = await query<{ n: number }>(`select coalesce(max(position), 0)::int as n from o_need_category where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
    const saved = before ? await updateRecord(ctx, 'need_category', before.id, values) : await createRecord(ctx, 'need_category', { ...values, position: Math.min(last!.n + 1, 999) }); await recordSetupChange(ctx, { kind: 'need_category', item: saved.id, label: i.name, before: pick(before), after: pick(saved) }); return saved;
  },
});
defineAction({
  name: 'order_needs', title: 'Order need categories', effect: 'change', permission: ['resources.manage'], description: 'Puts the need categories in this order.', input: z.object({ need_ids: z.array(z.uuid()).min(1).max(200).describe('All needs in their new order.') }),
  run: async (ctx, i) => { for (const [k, id] of i.need_ids.entries()) await updateRecord(ctx, 'need_category', id, { position: k + 1 }); return { ok: true }; },
});
/** The needs that the answers of a completed form show, for a directory search that is filtered already. An answer the person may not see shows nothing. */
defineAction({
  name: 'needs_of_response', title: 'Needs shown by a form', effect: 'read', permission: ['form_response.view', 'need_category.view'], description: 'The need categories that the answers of a completed form point to.', input: z.object({ response_id: z.uuid().describe('The completed form.') }),
  run: async (ctx, i) => {
    const { getResponse } = await import('../clinical/forms.js'); const { response } = await getResponse(ctx, i.response_id); const answers = (response.answers ?? {}) as Record<string, unknown>;
    const needs = await query<{ id: string; name: string; answers: Answered[] | null }>(`select id, name, answers from o_need_category where agency_id = $1 and deleted_at is null and status = 'active' and jsonb_typeof(answers) = 'array' order by position nulls last`, [ctx.agency.id]);
    const given = (k: string): string[] => { const v = answers[k]; return (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined).map((x) => (x === true ? 'yes' : x === false ? 'no' : String(x))); };
    return { needs: needs.filter((n) => n.answers!.some((a) => a.form_id === response.form_id && given(a.question).some((x) => a.values.includes(x)))).map(({ id, name }) => ({ id, name })) };
  },
});
