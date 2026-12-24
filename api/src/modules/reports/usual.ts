// Which reports a role usually opens. The Reports page starts with them, so that nobody has to look for their question in the whole library.
// An agency changes the list on a report (“Usual for roles”); without a change the lists below apply.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { roleTemplates } from '../../platform/default-roles.js';

/** Library keys in the order in which a person needs them: what is late first, then how the work goes. */
export const USUAL: Record<string, string[]> = {
  agency_admin: ['enrollment_trend', 'caseload_by_manager_stage', 'contacts_overdue', 'unsigned_notes_aging', 'revenue_by_status', 'ar_aging', 'denial_rate', 'referral_timing', 'exports_log'],
  supervisor: ['contacts_overdue', 'members_without_contact', 'cosign_waiting', 'assessments_due', 'care_plans_due', 'plan_forms_due', 'plan_forms_waiting', 'tasks_overdue', 'unsigned_notes_aging', 'caseload_by_manager_stage', 'services_per_staff'],
  care_manager: ['contacts_overdue', 'members_without_contact', 'assessments_due', 'care_plans_due', 'care_plan_reviews', 'plan_forms_due', 'plan_forms_waiting', 'transition_follow_up', 'authorizations_expiring', 'coverage_ending'],
  intake_coordinator: ['open_referrals_by_age', 'referrals_without_update', 'time_to_first_contact', 'members_not_reached', 'referrals_by_source', 'coverage_ending', 'eligibility_verification_coverage', 'plan_forms_waiting'],
  clinician: ['assessments_due', 'care_plan_reviews', 'unsigned_notes_aging', 'cosign_waiting', 'orders_open', 'members_by_diagnosis', 'immunizations_due'],
  nurse: ['orders_open', 'immunizations_due', 'members_by_medication', 'transition_follow_up'],
  prescriber: ['orders_open', 'members_by_medication', 'members_by_diagnosis', 'cosign_waiting'],
  billing_specialist: ['unbilled_charges', 'charges_without_rate', 'denials_open', 'ar_aging', 'follow_up_aging', 'top_denial_reasons', 'daily_reconciliation', 'daily_payments', 'deposit_slip_members', 'claims_by_status', 'authorization_utilization'],
  privacy_officer: ['record_access_by_user', 'access_with_reason', 'emergency_access_uses', 'exports_log', 'disclosures_log', 'consents_expiring', 'incidents_by_type', 'report_releases'],
  auditor: ['record_access_by_user', 'record_access_by_member', 'unsigned_notes_aging', 'consents_expiring', 'claims_voided', 'write_offs'],
  outreach_marketing: ['referrals_by_organization', 'referrals_by_source', 'lead_funnel', 'leads_by_source', 'pipeline_by_stage', 'partner_leaderboard'],
};

/** A role that the agency made itself starts with the list of the standard role whose permissions are closest to it. */
function likeRole(ctx: Ctx): string {
  if (USUAL[ctx.role.key]) return ctx.role.key;
  let best = ''; let most = 0;
  for (const t of roleTemplates) {
    if (!USUAL[t.key]) continue; const special = new Set(t.special); if (!special.size) continue;
    const shared = t.special.filter((p) => ctx.can(p)).length; const all = special.size + [...ctx.permissions].filter((p) => ALL_SPECIAL.has(p) && !special.has(p)).length; const share = shared / all;
    if (share > most) { most = share; best = t.key; }
  }
  return best;
}
const ALL_SPECIAL = new Set(roleTemplates.flatMap((t) => t.special));

/** The place of each report on this person's own short list: its number, or null when it is not on it. */
export async function usualFor(ctx: Ctx, rows: Array<{ id: string; library_key: string | null; name: string }>): Promise<Map<string, number>> {
  const chosen = new Map((await query<{ id: string; usual_roles: string[] | null }>(`select id, usual_roles from report where agency_id = $1 and deleted_at is null and usual_roles is not null`, [ctx.agency.id])).map((r) => [r.id, r.usual_roles!]));
  const keys = USUAL[likeRole(ctx)] ?? []; const out = new Map<string, number>();
  for (const row of rows) {
    const roles = chosen.get(row.id); const at = row.library_key ? keys.indexOf(row.library_key) : -1;
    if (roles ? roles.includes(ctx.role.key) : at >= 0) out.set(row.id, at >= 0 ? at : keys.length);
  }
  return out;
}
/** For the person who changes it: the roles a report is usual for today. */
export const usualRoles = (row: { library_key: string | null; usual_roles?: string[] | null }): string[] => row.usual_roles ?? Object.keys(USUAL).filter((role) => row.library_key && USUAL[role]!.includes(row.library_key));
