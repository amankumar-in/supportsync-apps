// Reads the inputs of every staff route from the app's own code, so that the assistant knows them without a second copy.
// Each handler is started with a stand-in request and no database; the first check of its body or query is written down and
// the handler is stopped there. Run with: npm run assistant:inputs (scripts/assistant-inputs.sh builds the prepared copy it needs).
import { writeFileSync } from 'node:fs';
import path from 'node:path';

type Probe = (schema: { _zod: unknown }, value: unknown) => { value: unknown } | undefined;
const shared = globalThis as unknown as { __zodProbe?: Probe; __probeCtx?: unknown; __probeRow?: unknown };
export interface RouteInput { method: string; path: string; body?: unknown; query?: unknown; keys?: string[] }
class Stop extends Error {}
const ID = '00000000-0000-4000-8000-000000000000';

export async function routeInputs(): Promise<{ routes: RouteInput[]; unread: string[] }> {
  Object.assign(process.env, { DATABASE_URL: 'postgres://none:none@127.0.0.1:1/none', BETTER_AUTH_SECRET: 'probe-only-0123456789-0123456789-0123', BETTER_AUTH_URL: 'http://localhost:1', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  const { z } = await import('zod'); const { default: Fastify } = await import('fastify'); const websocket = (await import('@fastify/websocket')).default; const multipart = (await import('@fastify/multipart')).default;
  await import('../objects/index.js'); const { moduleRoutes } = await import('../routes/index.js'); const { platformRoutes } = await import('../platform/routes.js');
  const found: Array<{ method: string; path: string; handler: (request: unknown, reply: unknown) => unknown }> = []; const app = Fastify(); await app.register(websocket); await app.register(multipart);
  app.addHook('onRoute', (r) => { for (const method of [r.method].flat()) if (method !== 'HEAD' && method !== 'OPTIONS' && !(r as { websocket?: boolean }).websocket) found.push({ method, path: r.url, handler: r.handler as never }); });
  await app.register(moduleRoutes); await app.register(platformRoutes); await app.ready();
  const agency = { id: ID, name: 'Probe', slug: 'probe', timezone: 'America/Los_Angeles', settings: {}, branding: {}, address: null, status: 'active' };
  const ctx = { user: { id: 'probe', name: 'Probe', email: 'probe@example.test' }, agency, membership: { id: ID, role_id: ID, team_id: null, preferences: {} }, role: { id: ID, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: '', userAgent: '' };
  const routes: RouteInput[] = []; const unread: string[] = [];
  const row = (v: Record<string, unknown>) => ({ id: ID, agency_id: ID, user_id: 'probe', created_by: 'probe', name: 'Probe', settings: {}, permissions: [], ...v }); const rows = [row({ status: 'draft' }), row({ status: 'open', state: 'open' }), row({ status: 'active' })];
  for (const r of found) {
    const out: RouteInput = { method: r.method, path: r.path }; const keys = new Set<string>();
    const seen = (from: 'body' | 'query') => new Proxy({}, { get: (_t, k) => { if (typeof k === 'string' && k !== 'then' && k !== 'toJSON') keys.add(`${from}.${k}`); return undefined; } });
    const body = seen('body'); const query = seen('query'); const params = new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? ID : undefined) }); let read = false;
    shared.__probeCtx = ctx;
    shared.__zodProbe = (schema, value) => {
      if (value === params) return { value: params };
      if (value === query) { out.query ??= z.toJSONSchema(schema as never, { io: 'input', unrepresentable: 'any' }); return { value: {} }; }
      if (value === body) { out.body = z.toJSONSchema(schema as never, { io: 'input', unrepresentable: 'any' }); read = true; throw new Stop(); }
      return undefined;
    };
    const reply = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : () => reply) }) as unknown;
    const start = () => Promise.race([Promise.resolve(r.handler.call(app, { body, query, params, headers: {}, ip: '', url: r.path, method: r.method, id: 'probe', log: app.log, raw: {}, routeOptions: { url: r.path } }, reply)), new Promise((_, no) => { setTimeout(() => no(new Error('slow')), 1500).unref(); })]).then(() => undefined, () => undefined);
    await start();
    // Stopped at a database read before the check: once more, with a stand-in row.
    if (!read && r.method !== 'GET') for (const row of rows) { shared.__probeRow = row; await start(); shared.__probeRow = undefined; if (read) break; }
    if (!read && keys.size) out.keys = [...keys].sort();
    if (!read && r.method !== 'GET') unread.push(`${r.method} ${r.path}${keys.size ? ` (${[...keys].join(', ')})` : ''}`);
    for (const s of [out.body, out.query] as Array<{ $schema?: string } | undefined>) if (s) delete s.$schema;
    routes.push(out);
  }
  shared.__probeCtx = undefined; shared.__zodProbe = undefined; await app.close().catch(() => undefined);
  routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)); return { routes, unread };
}

const target = path.resolve('src/modules/assistant/route-inputs.json');
const { routes, unread } = await routeInputs();
const text = `[\n${routes.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;
if (process.argv.includes('--check')) { const { readFileSync } = await import('node:fs'); process.stdout.write(readFileSync(target, 'utf8') === text ? 'same\n' : 'different\n'); } else writeFileSync(target, text);
console.log(`${routes.length} routes, ${routes.filter((r) => r.body).length} with a body read, ${unread.length} changes without one`); if (process.argv.includes('--list')) console.log(unread.sort().join('\n'));
process.exit(0);
