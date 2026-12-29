// The platform console's API (/api/console/...) for SupportSync's own staff, and the public site's API (/api/public/...).
import type { FastifyInstance } from 'fastify';
import '../modules/platform-console/access.js';
import '../modules/crm/lead-response.js';

export async function consoleRoutes(app: FastifyInstance) {
  const { askReference, supportRoutes } = await import('../modules/platform-console/support-access.js'); const { refuseOwnSales } = await import('../modules/platform-console/sales/not-an-agency.js'); app.addHook('preHandler', refuseOwnSales); app.addHook('preHandler', askReference); await app.register(supportRoutes);
  await app.register((await import('../modules/platform-console/readiness/http.js')).readinessRoutes);
  await app.register((await import('../modules/platform-console/registry-added.js')).addedRegistryRoutes);
  await app.register((await import('../modules/platform-console/tenants/http.js')).tenantRoutes);
  await app.register((await import('../modules/platform-console/packs/http.js')).packsRoutes);
  await app.register((await import('../modules/platform-console/setup-requests.js')).setupRequestRoutes);
  await app.register((await import('../modules/platform-console/imports/http.js')).importsRoutes);
  await app.register((await import('../modules/platform-console/controls-http.js')).controlRoutes);
  await app.register((await import('../modules/platform-console/usage-http.js')).usageRoutes);
  await app.register((await import('../modules/platform-console/tenants/life-http.js')).lifeRoutes);
  await app.register((await import('../modules/platform-console/operations-http.js')).operationsRoutes);
  await app.register((await import('../modules/languages/http.js')).languageRoutes);
  await app.register((await import('../modules/platform-console/barriers.js')).barrierRoutes);
  await app.register((await import('../modules/platform-console/sales/demos-http.js')).demoRoutes);
  await app.register((await import('../modules/guidance/http.js')).guidanceConsoleRoutes);
  await app.register((await import('../modules/exchange/console.js')).planFileLayoutRoutes);
  await app.register((await import('../modules/planforms/library/http.js')).formLibraryRoutes);
  await app.register((await import('../modules/platform-console/work/approvals.js')).approvalRoutes);
  await app.register((await import('../modules/platform-console/work/today.js')).todayRoutes);
  await app.register((await import('../modules/platform-console/work/team.js')).teamRoutes);
  await app.register((await import('../modules/platform-console/work/setup-guide.js')).setupGuideRoutes);
  await app.register((await import('../modules/platform-console/work/plan-profiles.js')).planProfileRoutes);
  await app.register((await import('../modules/platform-console/work/rule-changes.js')).ruleChangeRoutes);
  await app.register((await import('../modules/platform-console/work/states.js')).stateRoutes);
  await app.register((await import('../modules/platform-console/work/pack-studio.js')).packStudioRoutes);
  await app.register((await import('../modules/platform-console/work/drift.js')).driftRoutes);
  await app.register((await import('../modules/platform-console/work/people.js')).peopleRoutes);
  await app.register((await import('../modules/platform-console/work/stuck.js')).stuckRoutes);
  await app.register((await import('../modules/platform-console/work/signals.js')).signalRoutes);
  await app.register((await import('../modules/platform-console/work/announcements.js')).announcementRoutes);
  await app.register((await import('../modules/platform-console/work/proof.js')).proofRoutes);
  await app.register((await import('../modules/platform-console/work/playbooks.js')).playbookRoutes);
}
