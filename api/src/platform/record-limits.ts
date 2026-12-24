// An administrator can limit whose leads and referrals a person sees, by program, county or site (Salesforce territory
// rules). The limit narrows every role, also one that sees the whole agency. A record without a value in a limited part
// is outside the limit; the person it is assigned to still sees it.

/** The limit as an "and" clause on a lead or a referral. True for a person who has none. */
export function recordLimitSql(object: 'lead' | 'referral', alias: string, me: string): string {
  const county = object === 'lead' ? `${alias}.county` : `coalesce(${alias}.person_county, (select lm.county from o_member lm where lm.agency_id = ${alias}.agency_id and lm.id = ${alias}.member_id))`;
  const assigned = object === 'lead' ? `${alias}.owner_id is not distinct from ${me}` : `${alias}.owner_id is not distinct from ${me} or ${alias}.backup_owner_id is not distinct from ${me}`;
  const has = (column: string) => `jsonb_array_length(coalesce(lp.${column}, '[]'::jsonb)) > 0`;
  return `(${assigned} or not exists (select 1 from o_staff_profile lp where lp.agency_id = ${alias}.agency_id and lp.user_id = ${me} and lp.deleted_at is null and (
      (${has('limit_program_ids')} and not coalesce(lp.limit_program_ids ? ${alias}.program_id::text, false))
      or (${has('limit_counties')} and not coalesce(lp.limit_counties ? ${county}, false))
      or (${has('limit_site_ids')} and not exists (select 1 from o_program sp where sp.agency_id = ${alias}.agency_id and sp.id = ${alias}.program_id
        and exists (select 1 from jsonb_array_elements_text(coalesce(sp.site_ids, '[]'::jsonb)) s(id) where lp.limit_site_ids ? s.id))))))`;
}
