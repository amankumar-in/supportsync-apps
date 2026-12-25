// Who may open the fixed copy of a record: the people who may open the record it was made from. Kept apart so that record types can use it.
import type { Ctx } from '../../lib/context.js';
import { heldIds } from '../../platform/staff-roles.js';
import './library-tables.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists record_copy (
  agency_id uuid not null, object text not null, record_id text not null, version text not null, document_id uuid, tries int not null default 0, error text, created_at timestamptz not null default now(), primary key (agency_id, object, record_id, version))`,
  // When this version was first taken up; a retry changes created_at only.
  `alter table record_copy add column if not exists first_at timestamptz not null default now()`,
`create index if not exists record_copy_document on record_copy (document_id)`);

export const COPY_PERMISSION: Record<string, string> = { care_plan: 'care_plan.view', note: 'note.view', form_response: 'form_response.view', referral_out: 'referral_out.view', case_closing: 'episode.view', required_report: 'reports.view' };
/** SQL that hides a document of a category that the agency opens to some people only. Its owner and whoever added it keep it, and an administrator of the library opens every one, as with folders. */
export const categoryClause = (ctx: Pick<Ctx, 'can' | 'user' | 'role' | 'membership' | 'agency'>, alias: string, p: (v: unknown) => string): string | null => {
  if (ctx.can('setup.customize')) return null; const me = p(ctx.user.id); const at = `ca.agency_id = ${alias}.agency_id and ca.category = ${alias}.category`;
  return `(${alias}.created_by = ${me} or ${alias}.owner_id = ${me} or not exists (select 1 from doc_category_access ca where ${at}) or exists (select 1 from doc_category_access ca where ${at} and ((ca.who_type = 'user' and ca.who_id = ${me}) or (ca.who_type = 'role' and ca.who_id = any(${p(heldIds(ctx))}::text[]))${ctx.membership.team_id ? ` or (ca.who_type = 'team' and ca.who_id = ${p(ctx.membership.team_id)})` : ''})))`;
};
/** SQL that hides a copy from people who may not open its record. `p` binds a value. */
export const copyClause = (ctx: Pick<Ctx, 'can' | 'user' | 'role' | 'membership' | 'agency'>, alias: string, p: (v: unknown) => string): string | null => {
  const closed = Object.entries(COPY_PERMISSION).filter(([, k]) => !ctx.can(k)).map(([o]) => o); const parts = closed.length ? [`not exists (select 1 from record_copy rc where rc.document_id = ${alias}.id and rc.object = any(${p(closed)}::text[]))`] : [];
  // The county's letter names the domestic violence group: only people who may see the group open it.
  if (!ctx.can('dv.roster')) parts.push(`not exists (select 1 from o_county_authorization dv where dv.document_id = ${alias}.id and dv.agency_id = ${alias}.agency_id and dv.service in ('dv_survivor', 'dv_accountability'))`);
  // A lab's or imaging report holds the values of the result: whoever may not read results does not open, list or find it, saved with a result or only attached so far.
  if (!ctx.can('lab_result.view')) parts.push(`${alias}.kind is distinct from 'lab_report'`, `not exists (select 1 from o_lab_result lr where lr.document_id = ${alias}.id and lr.agency_id = ${alias}.agency_id)`);
  const category = categoryClause(ctx, alias, p); if (category) parts.push(category);
  // A certificate or license of a staff member opens to that person, their supervisor, and the people who keep, protect or audit staff records (WORK-085).
  if (!['workforce.manage', 'workforce.hr', 'credentialing.manage', 'credentialing.read', 'privacy.grant_sensitive'].some((k) => ctx.can(k))) {
    const me = p(ctx.user.id); const theirs = `sf.user_id is not null and sf.user_id <> ${me} and not exists (select 1 from o_staff_profile sp where sp.agency_id = ${alias}.agency_id and sp.user_id = sf.user_id and sp.supervisor_id = ${me} and sp.deleted_at is null)`;
    for (const table of ['o_training_completion', 'o_staff_credential', 'o_exclusion_screening', 'o_staff_document']) parts.push(`not exists (select 1 from ${table} sf where sf.document_id = ${alias}.id and sf.agency_id = ${alias}.agency_id and ${theirs})`);
  }
  // What only HR and the person read stays with them, whoever else manages staff. The agency's own contracts open to the people who may read them.
  if (!ctx.can('workforce.hr')) parts.push(`not exists (select 1 from o_staff_document hd where hd.document_id = ${alias}.id and hd.agency_id = ${alias}.agency_id and hd.hr_only and hd.user_id <> ${p(ctx.user.id)})`);
  if (!ctx.can('workforce.manage') && !ctx.can('compliance.manage')) parts.push(`not exists (select 1 from o_agency_contract ac where ac.document_id = ${alias}.id and ac.agency_id = ${alias}.agency_id)`, `not exists (select 1 from o_supervision_assignment sa where sa.agreement_document_id = ${alias}.id and sa.agency_id = ${alias}.agency_id and ${p(ctx.user.id)} not in (sa.supervisee_id, sa.supervisor_id))`);
  return parts.length ? `(${parts.join(' and ')})` : null;
};
