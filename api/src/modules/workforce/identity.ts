// Where the facts about a staff member are kept. The staff profile holds them, once: title, credentials, NPI,
// taxonomy, work phone, languages, supervisor, classification. The account in an agency (membership) holds only
// access: role, team and whether the person may sign in. Everything that needs both reads the staff_account view.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

const SYSTEM_EMAIL = '%@system.supportsync.invalid';

/** Every person with an account has a staff profile. Run when a person is added, and again before staff are listed. */
export async function ensureProfiles(agencyId: string): Promise<void> {
  const at = now();
  await query(
    `insert into o_staff_profile (agency_id, user_id, display_name, status, created_at, updated_at)
     select m.agency_id, m.user_id, u.name, case when m.status = 'deactivated' then 'former' else 'active' end, $2, $2
       from membership m join "user" u on u.id = m.user_id
      where m.agency_id = $1 and u.email not like '${SYSTEM_EMAIL}'
        and not exists (select 1 from o_staff_profile p where p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null)
     on conflict (agency_id, user_id) where deleted_at is null do nothing`, [agencyId, at]);
  // The profile's name is the account's name, copied for lists and search.
  await query(`update o_staff_profile p set display_name = u.name from "user" u where p.agency_id = $1 and u.id = p.user_id and p.deleted_at is null and p.display_name is distinct from u.name`, [agencyId]);
}

registerDdl(`create unique index if not exists staff_profile_one_per_person on o_staff_profile (agency_id, user_id) where deleted_at is null`);

// The account used to hold its own copy of these facts. This moves what is there to the profile, never over a value
// the profile already has, then removes the old columns, so it has nothing left to do the next time the server starts.
registerDdl(`do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'membership' and column_name = 'npi') then
    insert into o_staff_profile (agency_id, user_id, display_name, status, created_at, updated_at)
      select m.agency_id, m.user_id, u.name, case when m.status = 'deactivated' then 'former' else 'active' end, now(), now()
        from membership m join "user" u on u.id = m.user_id
       where u.email not like '${SYSTEM_EMAIL}' and not exists (select 1 from o_staff_profile p where p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null);
    update o_staff_profile p set
        npi = coalesce(nullif(p.npi, ''), m.npi), credential_suffix = coalesce(nullif(p.credential_suffix, ''), m.credentials), job_title = coalesce(nullif(p.job_title, ''), m.title),
        work_phone = coalesce(nullif(p.work_phone, ''), m.phone, m.preferences -> 'profile' ->> 'phone'), work_phone_extension = coalesce(nullif(p.work_phone_extension, ''), m.preferences -> 'profile' ->> 'extension'),
        languages = case when coalesce(cardinality(p.languages), 0) = 0 then m.languages else p.languages end, supervisor_id = coalesce(p.supervisor_id, m.supervisor_user_id),
        preferred_name = coalesce(nullif(p.preferred_name, ''), m.preferences -> 'profile' ->> 'preferred_name'), pronouns = coalesce(nullif(p.pronouns, ''), m.preferences -> 'profile' ->> 'pronouns'),
        staff_classification = coalesce(p.staff_classification, m.preferences ->> 'staff_classification'), taxonomy_code = coalesce(nullif(p.taxonomy_code, ''), m.preferences ->> 'taxonomy')
      from membership m
     where p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
       and (m.npi is not null or m.credentials is not null or m.title is not null or m.phone is not null or m.supervisor_user_id is not null or cardinality(m.languages) > 0 or m.preferences ?| array['profile', 'staff_classification', 'taxonomy']);
    update membership m set npi = null, credentials = null, title = null, phone = null, supervisor_user_id = null, languages = '{}', preferences = m.preferences - 'profile' - 'staff_classification' - 'taxonomy'
     where (m.npi is not null or m.credentials is not null or m.title is not null or m.phone is not null or m.supervisor_user_id is not null or cardinality(m.languages) > 0 or m.preferences ?| array['profile', 'staff_classification', 'taxonomy'])
       and exists (select 1 from o_staff_profile p where p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null);
    -- The old places are empty now, so they go: nothing can write a second copy there again.
    if not exists (select 1 from membership where npi is not null or credentials is not null or title is not null or phone is not null or supervisor_user_id is not null or cardinality(languages) > 0) then
      alter table membership drop column npi, drop column credentials, drop column title, drop column phone, drop column supervisor_user_id, drop column languages;
    end if;
  end if;
end $$`);

/** Access and staff facts side by side, for reading. Column names are the ones its readers have always used. */
registerDdl(`create or replace view staff_account with (security_invoker = true) as
  select m.id, m.agency_id, m.user_id, m.role_id, m.team_id, m.status, m.preferences, m.created_at, m.updated_at,
         p.id as profile_id, p.supervisor_id as supervisor_user_id, p.job_title as title, p.credential_suffix as credentials, p.npi, p.work_phone as phone,
         coalesce(p.languages, '{}'::text[]) as languages, p.staff_classification, p.taxonomy_code as taxonomy, coalesce(p.is_external, false) as is_external, m.access_ends_on
    from membership m left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null`);
