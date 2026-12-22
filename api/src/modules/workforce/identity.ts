// One set of facts about a staff member. Two records hold them: the account in this agency (membership), which
// billing, signatures, letters and the scheduler read, and the staff profile, which the Staff screens show and edit.
// A change on either side is copied to the other, so an NPI typed on a profile is the NPI on the next claim.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

type Row = Record<string, unknown>;
type Run = <T = Row>(text: string, params?: unknown[]) => Promise<T[]>;

/** staff_profile field -> account column */
const SHARED: Record<string, string> = { npi: 'npi', credential_suffix: 'credentials', job_title: 'title', work_phone: 'phone', languages: 'languages' };
const plain = (value: unknown) => JSON.stringify(Array.isArray(value) && !value.length ? null : value ?? null);
const same = (a: unknown, b: unknown) => plain(a) === plain(b);

/** After a profile is saved: what changed on it goes to the account. Runs inside the same transaction as the save. */
export async function profileToAccount(run: Run, agencyId: string, saved: Row, existing: Row | null | undefined): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [agencyId, saved.user_id, now()];
  for (const [field, column] of Object.entries(SHARED)) {
    if (same(saved[field], existing?.[field])) continue;
    params.push(column === 'languages' ? saved[field] ?? [] : saved[field] ?? null);
    sets.push(`${column} = $${params.length}${column === 'languages' ? '::text[]' : ''}`);
  }
  if (!same(saved.taxonomy_code, existing?.taxonomy_code)) {
    params.push(JSON.stringify({ taxonomy: saved.taxonomy_code ?? null }));
    sets.push(`preferences = coalesce(preferences, '{}'::jsonb) || $${params.length}::jsonb`);
  }
  if (sets.length) await run(`update membership set ${sets.join(', ')}, updated_at = $3 where agency_id = $1 and user_id = $2`, params);
  // The preferred name and pronouns also show in the person's own settings.
  if (!same(saved.preferred_name, existing?.preferred_name) || !same(saved.pronouns, existing?.pronouns)) {
    await run(
      `update membership set preferences = coalesce(preferences, '{}'::jsonb) || jsonb_build_object('profile', coalesce(preferences -> 'profile', '{}'::jsonb) || $3::jsonb) where agency_id = $1 and user_id = $2`,
      [agencyId, saved.user_id, JSON.stringify({ preferred_name: saved.preferred_name ?? null, pronouns: saved.pronouns ?? null })]);
  }
}

/** After an account is changed in Admin > Users and teams, or in a person's own settings: the profile follows. */
export async function accountToProfile(agencyId: string, userId: string, own: { preferred_name?: string | null; pronouns?: string | null } = {}): Promise<void> {
  await query(
    `update o_staff_profile p set npi = m.npi, credential_suffix = m.credentials, job_title = m.title, work_phone = m.phone, languages = m.languages, supervisor_id = m.supervisor_user_id, updated_at = $3
       from membership m where p.agency_id = $1 and p.user_id = $2 and p.deleted_at is null and m.agency_id = p.agency_id and m.user_id = p.user_id`, [agencyId, userId, now()]);
  if (own.preferred_name !== undefined) await query(`update o_staff_profile set preferred_name = $3 where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId, own.preferred_name]);
  if (own.pronouns !== undefined) await query(`update o_staff_profile set pronouns = $3 where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId, own.pronouns]);
}

// Records saved before the two were kept together: where only one side has a value, the other takes it. Once both
// sides move together these find nothing to do.
const JOIN = 'm.agency_id = p.agency_id and m.user_id = p.user_id and p.deleted_at is null';
const empty = (column: string, value: string) => (column === 'languages' ? `coalesce(cardinality(${value}), 0) = 0` : `coalesce(${value}, '') = ''`);
for (const [field, column] of Object.entries(SHARED)) {
  registerDdl(`update membership m set ${column} = p.${field} from o_staff_profile p where ${JOIN} and ${empty(column, `m.${column}`)} and not (${empty(column, `p.${field}`)})`);
  registerDdl(`update o_staff_profile p set ${field} = m.${column} from membership m where ${JOIN} and ${empty(column, `p.${field}`)} and not (${empty(column, `m.${column}`)})`);
}
