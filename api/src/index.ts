import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { isolationProblems, protectTables } from './db/isolation.js';
import { ownerPool } from './db/owner.js';
import { across } from './db/scope.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { syncObjectTables, tablesDone } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';

await runMigrations();
// The application's own database account, which the app needs while it is built. Made at the first start; later starts find it.
await protectTables();
// Timers are set while the app is built, and what they start works over all agencies.
const app = await across('jobs', () => buildApp({ logger: true }));
await syncObjectTables(); tablesDone();
for (const problem of await isolationProblems()) app.log.error(problem);
await across('start-up', repairs);
await across('jobs', () => app.ready());
await app.listen({ port: env.PORT, host: env.HOST });

/** What is made or corrected once, after the tables stand. Not indented, so that the builders who add a line here do not all change the same block. */
async function repairs(): Promise<void> {
await syncRolePermissions();
// Permissions that came with later modules (grants, workforce and so on) reach the standard roles of agencies made before them.
await import('./modules/clinical/careplans.js').then((m) => m.removePartsOfDeletedPlans()).catch((error: unknown) => app.log.error(error, 'Goals of deleted care plans could not be removed'));
await import('./modules/compliance/role-sync.js').then(async (m) => { await m.grantModulePermissions(); await m.removeReferralsFromPartnerRole(); await m.keepPlanFormRoles(); }).catch((error: unknown) => app.log.error(error, 'Module permissions could not be granted'));
await import('./modules/clinical/careplans.js').then((m) => m.markAreasWithoutNeed()).catch((error: unknown) => app.log.error(error, 'Care plan areas without a need could not be marked'));
await import('./modules/compliance/role-sync.js').then(async (m) => { await m.grantModulePermissions(); await m.removeReferralsFromPartnerRole(); }).catch((error: unknown) => app.log.error(error, 'Module permissions could not be granted'));
await import('./modules/imports/permissions.js').then((m) => m.grantImportPermissions()).catch((error: unknown) => app.log.error(error, 'Import permissions could not be granted'));
await import('./modules/platform-console/catalog-sync.js').then((m) => m.syncCatalog()).catch((error: unknown) => app.log.error(error, 'New modules could not be added to packages'));
await import('./modules/workforce/removed-areas.js').then((m) => m.closeRemovedAreas()).catch((error: unknown) => app.log.error(error, 'Removed areas could not be closed'));
await import('./modules/clinical/plan-start.js').then((m) => m.ensurePlanLibrary()).catch((error: unknown) => app.log.error(error, 'The care plan library could not be made'));
await import('./modules/messaging/member-app.js').then((m) => m.moveOldAppMessages()).catch((error: unknown) => app.log.error(error, 'Older member website messages could not be moved to the Inbox'));
await import('./modules/messaging/agreements.js').then(async (m) => { await m.fillAgreements(); await m.moveSafePhones(); }).catch((error: unknown) => app.log.error(error, 'Agreements to texts could not be filled in'));
await import('./modules/workflow/messages.js').then((m) => m.moveRuleTemplates()).catch((error: unknown) => app.log.error(error, 'Message templates of automation rules could not be moved'));
await import('./platform/signatures.js').then((m) => m.repairSignatureNames()).catch((error: unknown) => app.log.error(error, 'Names of signatures could not be repaired'));
await import('./modules/billing/old-tasks.js').then((m) => m.repairOldBillingTasks()).catch((error: unknown) => app.log.error(error, 'Old billing tasks could not be repaired'));
await import('./modules/billing/remittance-dates.js').then((m) => m.repairRemittanceDates()).catch((error: unknown) => app.log.error(error, 'Remittance dates could not be repaired'));
await import('./modules/casework/program-repair.js').then((m) => m.repairProgramRequirements()).catch((error: unknown) => app.log.error(error, 'Requirements of other programs could not be corrected'));
// Agencies with no appointment type get the starter set (a failure here never stops the server from starting).
await import('./modules/scheduling/starter.js').then((m) => m.ensureStarterAppointmentTypes()).catch((error: unknown) => app.log.error(error, 'Starter appointment types could not be made'));
await import('./modules/workforce/access.js').then((m) => m.adoptOpenInvitations()).catch((error: unknown) => app.log.error(error, 'Open invitations could not be given staff records'));
await import('./modules/platform-console/first-operator.js').then((m) => m.ensureFirstOperator()).catch((error: unknown) => app.log.error(error, 'The first Operator could not be set'));
await import('./modules/platform-console/server-operator.js').then((m) => m.grantFromServer()).then((r) => { if (r !== 'none') app.log.info(`OPERATOR_GRANT: ${r}`); }).catch((error: unknown) => app.log.error(error, 'The Operator of the server setting could not be added'));
await import('./modules/platform-console/sales/company.js').then((m) => m.translateDemoPage()).catch((error: unknown) => app.log.error(error));
await import('./modules/compliance/member-app.js').then((m) => m.adoptPortalRequests()).catch((error: unknown) => app.log.error(error, 'Records requests from the member website could not be moved'));
// The diagnosis codes that ship with the product, once per edition. The server does not wait for them.
void import('./modules/clinical/icd10.js').then((m) => m.ensureCodes()).catch((error: unknown) => app.log.error(error, 'Diagnosis codes could not be loaded'));
startClockSync(app.log);
}

const shutdown = async () => {
  await app.close();
  await pool.end(); await ownerPool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
