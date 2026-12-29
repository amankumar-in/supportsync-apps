import { ensureProfiles } from '../modules/workforce/identity.js';
import { seedFederalHolidays } from './us-holidays.js';
import { query, queryAs } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { passwordProblem } from '../auth/passwords.js';
import { auth } from '../auth/auth.js';
import { now } from './clock.js';
import { badRequest, conflict } from './errors.js';
import { permissionsFor, roleGrants, roleTemplates } from '../platform/default-roles.js';
import { withoutCases } from '../platform/staff-roles.js';
import { allObjects } from '../platform/registry.js';
import { keyForNewAgency } from '../platform/keys.js';

/** Standard roles added to the product after agencies existed. Each is offered to an agency once; one it deleted stays deleted. */
const ADDED_ROLES = ['nurse', 'prescriber', 'safety_administrator', 'executive_director', 'grants_manager', 'hr'];
async function addRole(agencyId: string, template: (typeof roleTemplates)[number]): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into role (agency_id, key, name, description, permissions, record_access, system, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,true,$7,$7) returning id`,
    [agencyId, template.key, template.name, template.description, permissionsFor(template), template.recordAccess, now()],
  );
  return row!.id;
}

export async function createAgency(input: { name: string; slug: string; timezone?: string; legalName?: string; npi?: string }): Promise<{ id: string; roles: Record<string, string> }> {
  const exists = await query(`select 1 from agency where slug = $1`, [input.slug]);
  if (exists.length) throw conflict('This web address name is already in use.');
  const at = now();
  const [agency] = await query<{ id: string }>(
    `insert into agency (name, slug, legal_name, npi, timezone, settings, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7) returning id`,
    [input.name, input.slug, input.legalName ?? null, input.npi ?? null, input.timezone ?? 'America/Los_Angeles', JSON.stringify({ knownObjects: allObjects().map((o) => o.key), knownRoles: ADDED_ROLES }), at],
  );
  await keyForNewAgency(agency!.id);
  const roles: Record<string, string> = {};
  for (const template of roleTemplates) roles[template.key] = await addRole(agency!.id, template);
  // Its roles were made with the rights of today, so the step that adds them to older roles must not run for it.
  await query(`insert into startup_step (key, agency_id) values ('record_rights', $1) on conflict do nothing`, [agency!.id]);
  // A holiday list to start from, so closed days are not offered for booking before anyone sets them up.
  await seedFederalHolidays(agency!.id, at.getUTCFullYear()).catch(() => 0);
  return { id: agency!.id, roles };
}

/** Creates the sign-in for a person (or finds it) and links them to an agency with a role. */
export async function addUserToAgency(input: { agencyId: string; roleId: string; name: string; email: string; password?: string; title?: string; credentials?: string }): Promise<string> {
  const email = input.email.trim().toLowerCase();
  let [user] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [email]);
  if (!user) {
    if (!input.password) throw conflict('Password is required for a new user.');
    const problem = await passwordProblem(input.password, { name: input.name, email });
    if (problem) throw badRequest(problem);
    const created = await auth.api.signUpEmail({ body: { name: input.name, email, password: input.password } });
    user = { id: created.user.id };
  }
  const at = now();
  await query(
    `insert into membership (agency_id, user_id, role_id, created_at, updated_at) values ($1,$2,$3,$4,$4)
     on conflict (agency_id, user_id) do update set role_id = excluded.role_id, status = 'active', updated_at = excluded.updated_at`,
    [input.agencyId, user.id, input.roleId, at],
  );
  await ensureProfiles(input.agencyId);
  if (input.title || input.credentials) await query(`update o_staff_profile set job_title = coalesce($3, job_title), credential_suffix = coalesce($4, credential_suffix) where agency_id = $1 and user_id = $2 and deleted_at is null`, [input.agencyId, user.id, input.title || null, input.credentials || null]);
  return user.id;
}

/** When the software gains new record types, standard roles get their template's access to them. Custom roles are left alone. */
export async function syncRolePermissions(): Promise<void> {
  const keys = allObjects().map((o) => o.key);
  const agencies = await query<{ id: string; settings: { knownObjects?: string[]; knownRoles?: string[]; roleGrantsVersion?: number } }>(`select id, settings from agency`);
  const latest = Math.max(0, ...roleGrants.map((g) => g.version));
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const offered = agency.settings.knownRoles ?? [];
    if (ADDED_ROLES.some((k) => !offered.includes(k))) {
      const have = (await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1`, [agency.id]));
      for (const t of roleTemplates.filter((r) => ADDED_ROLES.includes(r.key) && !offered.includes(r.key))) if (!have.some((h) => h.key === t.key || h.name.toLowerCase() === t.name.toLowerCase())) await addRole(agency.id, t);
      await query(`update agency set settings = jsonb_set(settings, '{knownRoles}', $2::jsonb) where id = $1`, [agency.id, JSON.stringify([...new Set([...offered, ...ADDED_ROLES])])]);
    }
    const applied = agency.settings.roleGrantsVersion ?? 0;
    if (applied < latest) {
      for (const grant of roleGrants.filter((g) => g.version > applied)) {
        await query(`update role set permissions = (select array_agg(distinct p) from unnest(permissions || case when no_cases then $4::text[] else $3::text[] end) p) where agency_id = $1 and key = $2 and system`, [agency.id, grant.role, grant.permissions, withoutCases({ no_cases: true }, grant.permissions)]);
      }
      await query(`update agency set settings = jsonb_set(settings, '{roleGrantsVersion}', to_jsonb($2::int)) where id = $1`, [agency.id, latest]);
    }
    const known = new Set(agency.settings.knownObjects ?? []);
    const fresh = keys.filter((k) => !known.has(k));
    if (!fresh.length) return;
    const roles = await query<{ id: string; key: string; permissions: string[]; no_cases: boolean }>(`select id, key, permissions, no_cases from role where agency_id = $1 and system`, [agency.id]);
    for (const role of roles) {
      const template = roleTemplates.find((t) => t.key === role.key);
      if (!template) continue;
      const wanted = withoutCases(role, permissionsFor(template).filter((p) => fresh.includes(p.split('.')[0]!)));
      const merged = [...new Set([...role.permissions, ...wanted])];
      await query(`update role set permissions = $2 where id = $1`, [role.id, merged]);
    }
    await query(`update agency set settings = jsonb_set(settings, '{knownObjects}', $2::jsonb) where id = $1`, [agency.id, JSON.stringify(keys)]);
  });
}
