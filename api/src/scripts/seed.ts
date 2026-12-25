// Creates a demonstration agency with fictional people and records. Safe to run again: it stops if the agency exists.
// Sign-in details are read from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (env), never written in the repository.
import '../db/as-script.js';
import '../objects/index.js';
import { agencyMade } from './demo-seeded.js';
import { randomBytes } from 'node:crypto';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { addUserToAgency, createAgency } from '../lib/agencies.js';
import type { Ctx } from '../lib/context.js';
import { syncObjectTables } from '../platform/ddl.js';
import { clearDemoStaff, loadDemoRecords } from '../modules/platform-console/tenants/demo-data.js';
import { initWorkflowModule } from '../modules/workflow/index.js';
import { idle } from '../modules/workflow/runtime.js';
import { seedWorkflowDefaults } from '../modules/workflow/seed.js';
import { saveWorkforceSettings } from '../modules/workforce/settings.js';
import { validateRegistry } from '../platform/registry.js';

validateRegistry();
const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
// Asked before the tables are looked at, which is heavy work for the database.
if (await agencyMade(slug)) {
  console.log(`Agency ${slug} already exists; nothing to do.`);
  await pool.end();
  process.exit(0);
}
await runMigrations();
await syncObjectTables();

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@demo.supportsync.test';
const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
const agency = await createAgency({ name: process.env.SEED_AGENCY_NAME ?? 'Harbor Community Care (demo)', slug, legalName: 'Harbor Community Care Services (fictional)' });
const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email, password, title: 'Agency administrator' });
const staff = [
  ['Sam Supervisor', 'supervisor', 'Program supervisor', 'LCSW'], ['Casey Caremanager', 'care_manager', 'Lead care manager', 'CHW'], ['Jordan Intake', 'intake_coordinator', 'Intake coordinator', ''],
  ['Riley Clinician', 'clinician', 'Clinician', 'LMFT'], ['Blake Biller', 'billing_specialist', 'Billing specialist', 'CPC'], ['Pat Privacy', 'privacy_officer', 'Privacy officer', ''],
] as const;
const ids: Record<string, string> = { agency_admin: adminId };
for (const [name, role, title, credentials] of staff) {
  ids[role] = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${role}@demo.supportsync.test`, password, title, credentials });
}
// Staff type decides the ECM code and modifier: a license of a listed clinical type is clinical, a certification without a license is not.
await query(`update o_staff_profile p set staff_classification = case when p.credential_suffix in ('LCSW', 'LMFT') then 'clinical' else 'non_clinical' end
  where p.agency_id = $1 and p.credential_suffix in ('LCSW', 'LMFT', 'CHW') and p.staff_classification is null`, [agency.id]);

const [agencyRow] = await query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
const ctx: Ctx = {
  user: { id: adminId, name: 'Avery Admin', email }, agency: agencyRow!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} },
  role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'seed', userAgent: 'seed',
};
await loadDemoRecords(ctx, ids);
// The plan's workflow runs on the demonstration cases, as at every new agency: without it no due date is ever set.
await initWorkflowModule();
await seedWorkflowDefaults(agency.id);
await idle();
// Clearance is enforced, as at every new agency: the staff above are cleared, and one new hire is not, so that both can be seen.
await clearDemoStaff(ctx, Object.values(ids).filter((id) => id !== adminId));
await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Nia Newhire', email: 'new_hire@demo.supportsync.test', password, title: 'Lead care manager' });
await saveWorkforceSettings(agency.id, { clearance: { on: true } });

console.log(`Created agency "${agencyRow!.name}" with ${staff.length + 1} staff sign-ins.`);
console.log(`Admin sign-in: ${email}`);
if (!process.env.SEED_ADMIN_PASSWORD) console.log(`Generated password (shown once): ${password}`);
await pool.end();
