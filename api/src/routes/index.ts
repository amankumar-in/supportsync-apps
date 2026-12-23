import type { FastifyInstance } from 'fastify';
import { registerSigning } from '../modules/security/signing.js';
import { eligibilityRoutes } from './eligibility.js';
import { onActivityLogged } from '../platform/routes.js';
import { crmRoutes, touchLastContact } from './crm.js';
import { setupRoutes } from './setup.js';
import { installCasework } from '../modules/casework/engine.js';
import { installContactLog } from '../modules/casework/contact.js';
import '../modules/programs/index.js';
import { installFollowUps } from '../modules/crm/follow-ups.js';
import { installPartners } from '../modules/crm/partners.js';
import { installLeadQueues } from '../modules/crm/queues.js';
import '../modules/crm/stage-facts.js';
import '../modules/crm/forecast.js';
import '../modules/duplicates/pairs.js';
import '../modules/records/record-page.js';
import '../modules/records/list-work.js';
import { installCampaigns } from '../modules/crm/campaigns.js';
import '../modules/crm/message-timeline.js';
import { installHiddenDuplicates } from '../modules/crm/convert.js';
import { installScoring } from '../modules/crm/scoring.js';

onActivityLogged(touchLastContact);
installCasework();
installContactLog();
installFollowUps();
installLeadQueues();
installPartners();
installCampaigns();
installScoring();
installHiddenDuplicates();

/** Routes with their own logic, beyond the generic record routes. */
export async function moduleRoutes(app: FastifyInstance) {
  registerSigning(app);
  await app.register(setupRoutes);
  await app.register(crmRoutes); await app.register((await import('./cards.js')).cardRoutes);
  await app.register(eligibilityRoutes); await app.register((await import('./actions.js')).actionRoutes); await app.register((await import('./assistant.js')).assistantRoutes);
  await app.register((await import('./billing.js')).billingRoutes);
  await app.register((await import('./workflow.js')).workflowRoutes);
  await app.register((await import('./calendar.js')).calendarRoutes);
  await app.register((await import('./clinical.js')).clinicalRoutes);
  await app.register((await import('./messaging.js')).messagingRoutes);
  await app.register((await import('./reports.js')).reportRoutes);
  await app.register((await import('./documents.js')).documentRoutes);
  await app.register((await import('./console.js')).consoleRoutes);
  await app.register((await import('./portal.js')).portalRoutes);
  await app.register((await import('./compliance.js')).complianceRoutes); await app.register((await import('./foster.js')).fosterRoutes); await app.register((await import('./meds.js')).medRoutes); await app.register((await import('./rx.js')).rxRoutes); await app.register((await import('./workforce.js')).workforceRoutes); await app.register((await import('./time.js')).timeRoutes);
  await app.register((await import('./exchange.js')).exchangeRoutes);
  await app.register((await import('./tasks.js')).taskRoutes);
  await app.register((await import('./intake.js')).intakeRoutes);
  await app.register((await import('./planforms.js')).planFormRoutes);
  await app.register((await import('./edi.js')).ediRoutes);
  await app.register((await import('./visits.js')).visitRoutes);
  await app.register((await import('./health-exchange.js')).healthExchangeRoutes); await app.register((await import('./fhir.js')).fhirRoutes);
  await app.register((await import('./imports.js')).importRoutes); await app.register((await import('./migration.js')).migrationRoutes);
  await app.register((await import('./client-errors.js')).clientErrorRoutes); await app.register((await import('../modules/offline/index.js')).offlineRoutes);
}
