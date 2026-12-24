// Every way to take many records out or to change access asks again who is there (modules/security/signing.ts). The names come from the assistant's catalog, which lists every route.
import { beforeAll, describe, expect, it } from 'vitest';

Object.assign(process.env, { DATABASE_URL: 'postgres://none:none@127.0.0.1:1/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
/** Empty forms, calendars without a word about a member, templates and other files that name nobody. */
const NAMES_NOBODY = ['export_form_questions'];

describe('asking again who is there', () => {
  let routes: Array<{ method: string; path: string; name: string }>; let actions: Set<string>; let s: typeof import('../../src/modules/security/signing.js');
  beforeAll(async () => { await import('../../src/objects/index.js'); await import('../../src/modules/assistant/catalog/index.js'); s = await import('../../src/modules/security/signing.js'); const app = await (await import('../../src/app.js')).buildApp({ logger: false }); routes = (await import('../../src/modules/assistant/catalog.js')).routeActions; actions = new Set((await import('../../src/platform/actions.js')).allActions().map((a) => a.name)); await app.close(); }, 60_000);
  const own = (r: { method: string; path: string }) => s.STEP_UP_ROUTES.has(`${r.method} ${r.path}`) || s.SIGNING_ROUTES.has(r.path) || s.RELEASE_ROUTES.has(r.path);

  it('covers every export, role, account and security step', () => {
    const risky = routes.filter((r) => /^export_/.test(r.name) || (r.method !== 'GET' && /^\/api\/(setup\/roles|setup\/users\/|admin\/)/.test(r.path)));
    expect(risky.length).toBeGreaterThan(15); expect(risky.filter((r) => !own(r) && !NAMES_NOBODY.includes(r.name)).map((r) => `${r.method} ${r.path} ${r.name}`)).toEqual([]);
    expect([...actions].filter((n) => /^export_/.test(n) && !s.STEP_UP_ACTIONS.has(n) && !NAMES_NOBODY.includes(n))).toEqual([]);
  });
  it('names only routes and actions that exist', () => {
    const known = new Set(routes.map((r) => `${r.method} ${r.path}`)); expect([...s.STEP_UP_ROUTES].filter((r) => !known.has(r))).toEqual([]); expect([...s.STEP_UP_ACTIONS].filter((n) => !actions.has(n))).toEqual([]);
  });
});
