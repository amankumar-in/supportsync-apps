// Import is its own permission for each record type. Roles that could import before keep what they had: the permission
// is handed out once, for the record types they may add.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { exportsHealth } from '../../platform/default-roles.js';
import { allObjects } from '../../platform/registry.js';

export const importKeys = (permissions: string[]): string[] => (permissions.includes('data.import') ? allObjects().filter((o) => permissions.includes(`${o.key}.create`)).map((o) => `${o.key}.import`) : []);
export async function grantImportPermissions(): Promise<void> {
  for (const a of await query<{ id: string }>(`insert into startup_step (key, agency_id) select 'import_permissions', id from agency on conflict do nothing returning agency_id as id`)) await inAgency(a.id, async () => {
    for (const r of await query<{ id: string; permissions: string[] }>(`select id, permissions from role where agency_id = $1 and 'data.import' = any(permissions) and not exists (select 1 from unnest(permissions) p where p like '%.import' and p <> 'data.import')`, [a.id])) await query(`update role set permissions = $2 where id = $1`, [r.id, [...r.permissions, ...importKeys(r.permissions)]]);
  });
}
/** The same for leads that hold health information: roles that could export them before keep it, once, and an admin can take it away. */
export async function grantExportOfHealthLeads(): Promise<void> {
  for (const a of await query<{ id: string }>(`insert into startup_step (key, agency_id) select 'lead_export_health', id from agency on conflict do nothing returning agency_id as id`)) {
    for (const r of await query<{ id: string; permissions: string[] }>(`select id, permissions from role where agency_id = $1 and not 'lead.export_health' = any(permissions)`, [a.id])) if (exportsHealth(r.permissions)) await query(`update role set permissions = $2 where id = $1`, [r.id, [...r.permissions, 'lead.export_health']]);
  }
}
