import type { FastifyInstance } from 'fastify';
import { eligibilityRoutes } from './eligibility.js';
import { onActivityLogged } from '../platform/routes.js';
import { crmRoutes, touchLastContact } from './crm.js';
import { setupRoutes } from './setup.js';

onActivityLogged(touchLastContact);

/** Routes with their own logic, beyond the generic record routes. */
export async function moduleRoutes(app: FastifyInstance) {
  await app.register(setupRoutes);
  await app.register(crmRoutes);
  await app.register(eligibilityRoutes);
  await app.register((await import('./billing.js')).billingRoutes);
}
