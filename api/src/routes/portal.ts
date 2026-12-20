// The member app's own API (/api/portal/...). Members and their helpers sign in as themselves; staff never use these routes.
import type { FastifyInstance } from 'fastify';

export async function portalRoutes(_app: FastifyInstance) {
  // Filled in by modules/portal.
}
