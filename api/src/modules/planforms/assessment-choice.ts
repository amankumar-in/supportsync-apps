// Which comprehensive assessment an agency uses: SupportSync's own, the health plan's form, or whichever staff choose for the member. One default for the agency, an exception
// for a plan, and what each plan says about its own form (not needed, preferred or required) with who confirmed it and when. Used while the release flag `own_assessment` is on;
// without it the payer's own setting decides as before (assessment.ts).
// Precedent: Healthie's default forms, which an administrator sets for the practice and staff may change for one client.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { assertReleased, flagOn } from '../platform-console/switches.js';
import { formSetFor } from './maps.js';

export const OWN_ASSESSMENT = 'own_assessment';
export type Use = 'own' | 'plan' | 'ask'; export type PlanSays = 'not_needed' | 'preferred' | 'required';
export interface PlanRule { use?: Use | null; says?: PlanSays | null; confirmed_by?: string | null; confirmed_on?: string | null }
export interface AssessmentSetup { default: Use; plans: Record<string, PlanRule>; /** License types that sign as the clinician. */ signers: string[]; chosen: boolean }
/** Who may sign an assessment as the licensed clinician, until an agency changes it. */
export const SIGNERS = ['physician', 'np', 'psych_np', 'pa', 'psych_pa', 'rn', 'lcsw', 'lpcc', 'lmft', 'psychologist'];

export function setupOf(settings: unknown): AssessmentSetup {
  const s = ((settings as { clinical?: { ownAssessment?: Partial<AssessmentSetup> } } | null)?.clinical?.ownAssessment ?? {}) as Partial<AssessmentSetup>;
  return { default: s.default ?? 'own', plans: s.plans ?? {}, signers: s.signers?.length ? s.signers : SIGNERS, chosen: Boolean(s.default) };
}
export const ownAssessmentOn = (agencyId: string): Promise<boolean> => flagOn(OWN_ASSESSMENT, { agencyId });

/** What the agency chose for one payer. An exception written on the payer before there was a default still counts. */
export function useFor(setup: AssessmentSetup, payer: Record<string, unknown> | null): { use: Use; says: PlanSays | null; rule: PlanRule } {
  const rule = payer ? setup.plans[String(payer.id)] ?? {} : {}; const earlier = payer?.assessment_source === 'agency_form' ? 'own' : payer?.assessment_source === 'plan_form' ? 'plan' : null;
  return { use: rule.says === 'required' ? 'plan' : rule.use ?? earlier ?? setup.default, says: rule.says ?? null, rule };
}

const plansWithForms = async (agencyId: string) => (await query<Record<string, unknown>>(`select * from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') <> 'inactive' order by name`, [agencyId]))
  .map((p) => ({ payer: p, forms: (formSetFor(p)?.forms ?? []).filter((f) => f.kind === 'assessment').map((f) => f.title) })).filter((p) => p.forms.length);

defineAction({
  name: 'show_assessment_setup', title: 'View which assessment is used', effect: 'read', permission: ['form_definition.view'], description: 'Which comprehensive assessment the agency uses by default, the exceptions by health plan, what each plan says about its own form, and who may sign as the clinician.', input: z.object({}),
  run: async (ctx) => {
    await assertReleased(OWN_ASSESSMENT, { agencyId: ctx.agency.id, userId: ctx.user.id, role: ctx.role.key }); const setup = setupOf(ctx.agency.settings);
    const { ownQuestions } = await import('../clinical/own-assessment-work.js'); const questions = await ownQuestions(ctx);
    return { default: setup.default, chosen: setup.chosen, signers: setup.signers, questions, may_change: ctx.can('setup.customize'),
      plans: (await plansWithForms(ctx.agency.id)).map(({ payer, forms }) => { const u = useFor(setup, payer); return { id: String(payer.id), name: String(payer.short_name || payer.name), forms, use: setup.plans[String(payer.id)]?.use ?? (payer.assessment_source === 'agency_form' ? 'own' : payer.assessment_source === 'plan_form' ? 'plan' : null), says: u.says, confirmed_by: u.rule.confirmed_by ?? null, confirmed_on: u.rule.confirmed_on ?? null }; }) };
  },
});
const USE = z.enum(['own', 'plan', 'ask']).describe('own: our assessment; plan: the plan’s form; ask: staff choose each time');
defineAction({
  name: 'save_assessment_setup', title: 'Change which assessment is used', effect: 'change', permission: ['setup.customize'], description: 'Sets the agency’s default comprehensive assessment, the exception for a health plan, what that plan says about its own form, or who may sign as the clinician. Assessments already started stay as they are.',
  input: z.object({ default: USE.optional().describe('The agency’s default. own: our assessment; plan: the plan’s form; ask: staff choose each time.'), signers: z.array(z.enum(SIGNERS as [string, ...string[]])).min(1, 'Choose at least one license type.').optional().describe('License types that may sign as the clinician.'),
    plan: z.object({ payer_id: z.uuid().describe('The health plan.'), use: USE.nullish().describe('The exception for this plan. Empty: the agency’s default.'), says: z.enum(['not_needed', 'preferred', 'required']).nullish().describe('What the plan says about its own form.'), confirmed_by: z.string().trim().max(120).nullish().describe('Who at the plan confirmed it.'), confirmed_on: z.iso.date().nullish().describe('When it was confirmed.') }).optional().describe('What counts for one health plan.') }),
  run: async (ctx, i) => {
    await assertReleased(OWN_ASSESSMENT, { agencyId: ctx.agency.id, userId: ctx.user.id, role: ctx.role.key }); const before = setupOf(ctx.agency.settings); const { chosen: _c, ...next } = structuredClone(before);
    if (!i.default && !i.signers && !i.plan) throw badRequest('Nothing to change.');
    if (i.default) next.default = i.default; else if (!before.chosen) delete (next as Partial<AssessmentSetup>).default; if (i.signers) next.signers = i.signers;
    if (i.plan) {
      const { payer_id, ...rule } = i.plan; if (!(await plansWithForms(ctx.agency.id)).some((p) => p.payer.id === payer_id)) throw fieldError('plan.payer_id', 'This health plan has no assessment form of its own here.');
      if (rule.says && !(rule.confirmed_by && rule.confirmed_on)) throw fieldError(rule.confirmed_by ? 'plan.confirmed_on' : 'plan.confirmed_by', rule.confirmed_by ? 'Date is required.' : 'Enter who confirmed it.');
      next.plans[payer_id] = rule.says ? rule : { use: rule.use ?? null };
    }
    const [row] = await query<{ settings: Record<string, unknown> }>(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{clinical}', coalesce(settings -> 'clinical', '{}') || jsonb_build_object('ownAssessment', $2::jsonb)), updated_at = $3 where id = $1 returning settings`, [ctx.agency.id, JSON.stringify(next), now()]);
    ctx.agency.settings = row!.settings; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed which comprehensive assessment is used', ip: ctx.ip });
    return { saved: true };
  },
});
