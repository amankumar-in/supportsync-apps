// Workforce and funding routes. Each area registers its own handlers.
import type { FastifyInstance } from 'fastify';
import { peopleRoutes } from '../modules/workforce/routes-people.js';
import '../modules/workforce/clearance-actions.js';
import '../modules/workforce/offboarding.js';
import '../modules/workforce/placements.js';
import '../modules/workforce/worker-files.js';
import '../modules/workforce/disclosure.js';
import { fundingRoutes } from '../modules/workforce/funding/routes.js';

export async function workforceRoutes(app: FastifyInstance) {
  await app.register(peopleRoutes);
  await app.register(fundingRoutes);
}
