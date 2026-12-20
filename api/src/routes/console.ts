// The platform console's API (/api/console/...) for SupportSync's own staff, and the public site's API (/api/public/...).
import type { FastifyInstance } from 'fastify';
import '../modules/platform-console/access.js';

export async function consoleRoutes(app: FastifyInstance) {
  await app.register((await import('../modules/platform-console/readiness/http.js')).readinessRoutes);
  await app.register((await import('../modules/platform-console/packs/http.js')).packsRoutes);
  await app.register((await import('../modules/platform-console/imports/http.js')).importsRoutes);
}
