// Completed forms for connected apps, as FHIR QuestionnaireResponse (Structured Data Capture). Only an app in which a staff member signed in reads them, and it gets what that
// person's role shows: the record engine decides about each form and the form about each hidden answer. A partner's system gets none, because a consent names kinds of health
// information and a form can hold any of them; a member's app gets none, because members see their forms on the member website once staff have checked them.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { listRecords } from '../../platform/engine.js';
import { getResponse } from '../clinical/forms.js';
import { allFields, asLang, buildPrintPayload, tr, type Answers, type FormDefinition, type FormField, type Unanswered } from '../clinical/forms-eval.js';
import type { Resource } from './fhir.js';

const STATUS: Record<string, string> = { draft: 'in-progress', completed: 'completed', signed: 'completed', amended: 'amended' };
/** An answer in the type the standard has for it. What it has no type for is given in words. */
function valueOf(field: FormField, value: unknown, words: string): Array<Record<string, unknown>> {
  const one = (v: unknown): Record<string, unknown> => {
    if (typeof v === 'boolean') return { valueBoolean: v };
    if (field.type === 'number' && typeof v === 'number') return Number.isInteger(v) ? { valueInteger: v } : { valueDecimal: v };
    if (field.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { valueDate: String(v) };
    const option = field.options?.find((o) => String(o.value) === String(v)); if (option) return { valueCoding: { code: String(v), display: tr(option.label, 'en') } };
    return { valueString: typeof v === 'string' && !['rich_text', 'file', 'lookup'].includes(field.type) ? v : words };
  };
  return Array.isArray(value) && field.options?.length ? value.map(one) : [one(value)];
}

async function resourceOf(ctx: Ctx, base: string, id: string): Promise<Resource | null> {
  const found = await getResponse(ctx, id).catch(ifMissing(null));
  if (!found) return null;
  const { response, evaluation } = found; const def = found.definition as FormDefinition; const answers = response.answers as Answers;
  const page = evaluation ? buildPrintPayload(def, evaluation, { lang: asLang(response.language), hideSensitive: !ctx.can('phi.sensitive'), unanswered: (response.unanswered ?? []) as Unanswered[] }) : null; const words = new Map(page?.pages.flatMap((p) => p.sections.flatMap((s) => s.rows.map((r) => [r.key, r.value] as const))) ?? []);
  return {
    resourceType: 'QuestionnaireResponse', id: response.id, identifier: { system: `${base}/form-number`, value: String(response.number) }, questionnaire: `${base}/Questionnaire/${String(response.form_id)}|${String(response.version)}`, _questionnaire: { extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/display', valueString: String(response.form_name) }] },
    status: STATUS[String(response.status)] ?? 'completed', subject: { reference: `Patient/${String(response.member_id)}` }, ...(response.completed_at ? { authored: new Date(String(response.completed_at)).toISOString() } : {}),
    source: response.fill_source === 'member' ? { reference: `Patient/${String(response.member_id)}` } : { display: 'Staff' },
    item: allFields(def).filter((f) => answers[f.key] !== undefined && answers[f.key] !== null && answers[f.key] !== '').map((f) => ({ linkId: f.key, text: tr(f.label, 'en'), answer: valueOf(f, answers[f.key], String(words.get(f.key) ?? '')) })),
  };
}

export interface FormSearch { memberId?: string | null; form?: string; status?: string[]; authored?: string[]; ids?: string[] }
/** Forms this person may open, newest first. Without a member it needs the form, so that nobody asks for everything by mistake. */
export async function formsOut(ctx: Ctx, base: string, s: FormSearch): Promise<Resource[]> {
  if (!ctx.can('form_response.view')) return [];
  const form = s.form?.replace(/^.*Questionnaire\//, '').split('|')[0];
  const [def] = form ? await query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and deleted_at is null and (id::text = $2 or key = $2)`, [ctx.agency.id, form]) : [];
  if (form && !def) return [];
  const list = (await listRecords(ctx, 'form_response', { filters: [...(s.memberId ? [{ field: 'member_id', op: 'eq' as const, value: s.memberId }] : []), ...(def ? [{ field: 'form_id', op: 'eq' as const, value: def.id }] : []), ...(s.ids ? [{ field: 'id', op: 'in' as const, value: s.ids }] : [])], pageSize: 200, sort: [{ field: 'completed_at', dir: 'desc' }] })).records;
  const wanted = list.filter((r) => (!s.status?.length || s.status.every((v) => v.split(',').includes(STATUS[String(r.status)] ?? ''))) && (s.authored ?? []).every((v) => { const m = /^(ge|gt|le|lt|eq)?(\d{4}-\d{2}-\d{2})/.exec(v); const day = String(r.completed_at ? new Date(String(r.completed_at)).toISOString() : '').slice(0, 10); if (!m || !day) return false; return m[1] === 'ge' ? day >= m[2]! : m[1] === 'gt' ? day > m[2]! : m[1] === 'le' ? day <= m[2]! : m[1] === 'lt' ? day < m[2]! : day === m[2]; }));
  const out: Resource[] = []; for (const r of wanted) { const one = await resourceOf(ctx, base, r.id); if (one) out.push(one); }
  return out;
}
