// Workforce, funding and marketing routes. Each area registers its own handlers.
import type { FastifyInstance } from 'fastify';
import { peopleRoutes } from '../modules/workforce/routes-people.js';
import { fundingRoutes } from '../modules/workforce/funding/routes.js';
import { marketingRoutes } from '../modules/workforce/marketing/routes.js';

export async function workforceRoutes(app: FastifyInstance) {
  await app.register(peopleRoutes);
  await app.register(fundingRoutes);
  await app.register(marketingRoutes);
}
