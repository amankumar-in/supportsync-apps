// What a form allows, apart from its questions: who may still send one in, what is carried over, who is told, and when it comes round again.
// These are settings of the form, not of a version, so that changing them needs no new publication.
import { usDays } from '../../lib/words.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import type { Condition, FormDefinition } from '../clinical/forms-eval.js';

const who = z.object({ user_id: z.string().max(80).optional(), role: z.string().max(60).optional() });
export const rulesInput = z.object({
  editAfterSubmit: z.boolean().optional(), onePerMember: z.boolean().optional(), cap: z.number().int().min(1).max(100000).nullable().optional(),
  opensOn: z.iso.date().nullable().optional(), closesOn: z.iso.date().nullable().optional(), carryForward: z.boolean().optional(), receipt: z.boolean().optional(),
  notify: z.array(who.extend({ when: z.record(z.string(), z.unknown()).optional() })).max(20).optional(),
  approver: who.nullable().optional(), linkCheck: z.enum(['none', 'dob', 'code']).optional(),
  theme: z.object({ accent: z.enum(['coral', 'blue', 'teal', 'green', 'plum', 'slate']).optional(), background: z.enum(['plain', 'tint']).optional() }).nullable().optional(),
  /** The header and footer of this form's printed page. Left out, the agency's name and the form's title stand above and the page number below. */
  print: z.object({ heading: z.string().trim().max(90).optional(), subheading: z.string().trim().max(120).optional(), footer: z.string().trim().max(160).optional(), logo: z.boolean().optional(), logoAt: z.enum(['left', 'center', 'right']).optional(), pages: z.boolean().optional(), details: z.boolean().optional() }).nullable().optional(),
  schedule: z.object({ points: z.array(z.object({ label: z.string().min(1).max(60), months: z.number().int().min(0).max(120) })).max(24) }).nullable().optional(),
});
/** Where answers go on the agency's own PDF: a box of the PDF by name, or a place on a page as parts of its width and height. */
export interface PdfMap { documentId: string; fields: Array<{ field: string; control?: string; page?: number; x?: number; y?: number; w?: number; h?: number; /** The choice this box marks with an X; for a signature, 'date' for the day it was signed. */ option?: string; /** Letter size in points. */ size?: number }> }
export type FormRules = Omit<z.infer<typeof rulesInput>, 'notify'> & { notify?: Array<{ user_id?: string; role?: string; when?: Condition }>; pdf?: PdfMap | null };
export const rulesOf = (form: object): FormRules => ((form as { rules?: unknown }).rules ?? {}) as FormRules;

/** Why no new response may be started, or null. */
export async function closedReason(agencyId: string, formId: string, rules: FormRules, memberId: string, today: string): Promise<string | null> {
  if (rules.opensOn && today < rules.opensOn) return `This form opens on ${usDays(rules.opensOn)}.`;
  if (rules.closesOn && today > rules.closesOn) return `This form closed on ${usDays(rules.closesOn)}.`;
  if (!rules.cap && !rules.onePerMember) return null;
  const [n] = await query<{ all: number; mine: number }>(`select count(*)::int as all, count(*) filter (where member_id = $3)::int as mine from o_form_response where agency_id = $1 and form_id = $2 and deleted_at is null`, [agencyId, formId, memberId]);
  if (rules.onePerMember && n!.mine > 0) return 'This member already has this form. Each member can have it only once.';
  if (rules.cap && n!.all >= rules.cap) return rules.cap === 1 ? 'This form accepts only one response, and it already has one.' : `This form accepts only ${rules.cap} responses, and it already has them all.`;
  return null;
}

/** A question marked unique may not repeat an answer of another completed copy. */
export async function refuseRepeats(agencyId: string, formId: unknown, responseId: string, def: FormDefinition, values: Record<string, unknown>): Promise<void> {
  let others: Array<Record<string, unknown>> | null = null;
  for (const field of def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields))) {
    const value = values[field.key];
    if (!field.validation?.unique || value === undefined || value === '') continue;
    // The answers are encrypted, so they are compared here.
    others ??= (await query<{ answers: Record<string, unknown> | null }>(`select answers from o_form_response where agency_id = $1 and form_id = $2 and id <> $3 and deleted_at is null and status <> 'draft'`, [agencyId, formId, responseId])).map((r) => r.answers ?? {});
    const said = (v: unknown) => (v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : String(v)).toLowerCase());
    if (others.some((o) => said(o[field.key]) === said(value))) { const e = badRequest(`${typeof field.label === 'string' ? field.label : field.label.en}: this answer is already used on another completed form.`); Object.assign(e, { fields: [{ path: field.key, message: 'Already used.' }] }); throw e; }
  }
}
