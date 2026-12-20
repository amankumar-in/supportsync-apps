import type { FastifyInstance } from 'fastify';
import { setupRoutes } from './setup.js';

/** Routes with their own logic, beyond the generic record routes. */
export async function moduleRoutes(app: FastifyInstance) {
  await app.register(setupRoutes);
}
