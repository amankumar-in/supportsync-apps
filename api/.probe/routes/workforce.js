import { peopleRoutes } from '../modules/workforce/routes-people.js';
import { fundingRoutes } from '../modules/workforce/funding/routes.js';
export async function workforceRoutes(app) {
    await app.register(peopleRoutes);
    await app.register(fundingRoutes);
}
