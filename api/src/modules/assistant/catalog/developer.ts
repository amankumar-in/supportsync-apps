// Assistant catalog: API keys and webhooks. The secrets stand on the person's own card, once; the assistant hears only the name and the ID. The addresses of the API itself
// are called by other systems with their key.
import { actionCard, skip } from '../catalog.js';
const V = '/api/v1';
skip('webhook', ...['me', 'record-types', 'record-types/:type', 'openapi.json', 'changelog', 'records/:type', 'records/:type/deleted', 'records/:type/:id', 'jobs/:id', 'jobs/:id/results', 'jobs/:id/files/:name', 'events', 'event-types', '*'].map((p) => `GET ${V}/${p}`),
  ...['records/:type/search', 'records/:type', 'jobs/load', 'jobs/extract', 'jobs/:id/stop', '*'].map((p) => `POST ${V}/${p}`), ...['records/:type/:id', '*'].map((p) => `PATCH ${V}/${p}`), `PUT ${V}/*`, `DELETE ${V}/*`);
const once = { key: 'secret', label: 'Secret, shown once', kind: 'code' as const };
actionCard('create_api_key', { does: 'secret', button: 'Create key', show: [once], tell: ['id', 'state'] });
actionCard('renew_api_key', { does: 'secret', button: 'Renew key', show: [once], tell: ['id'] });
actionCard('create_webhook', { does: 'secret', button: 'Create webhook', show: [{ ...once, label: 'Signing secret, shown once' }], tell: ['id'] });
actionCard('renew_webhook_secret', { does: 'secret', button: 'Renew secret', show: [{ ...once, label: 'Signing secret, shown once' }], tell: ['id'] });
actionCard('open_api_explorer', { does: 'go', button: 'the API reference', page: '/admin/api?tab=reference' });
