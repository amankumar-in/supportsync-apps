// The needs a directory listing and an outgoing referral are sorted by (EXCH-191). A new agency starts with the usual ones; from then on the list is its own.
// Precedent: the top categories of 211 and findhelp.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { createRecord } from '../../platform/engine.js';
import { systemCtx } from '../workflow/store.js';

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
