// The assistant knows every route of the app, or says why not, and only one file talks to an AI provider.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../src'); const files: string[] = []; const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } }; walk(src);
describe('assistant catalog', () => {
  it('has every staff route once, with a known effect', async () => {
    Object.assign(process.env, { DATABASE_URL: 'postgres://none:none@127.0.0.1:1/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { default: Fastify } = await import('fastify'); await import('../../src/objects/index.js'); const { moduleRoutes } = await import('../../src/routes/index.js'); const { platformRoutes } = await import('../../src/platform/routes.js'); const app = Fastify(); await app.register((await import('@fastify/websocket')).default); await app.register((await import('@fastify/multipart')).default); const real: string[] = [];
    app.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if (!['HEAD', 'OPTIONS', 'QUERY', 'TRACE'].includes(m)) real.push(`${m} ${r.url}`); }); await app.register(moduleRoutes); await app.register(platformRoutes);
    // The member app, public pages, the operator console, connected apps and the assistant itself are other people's doors.
    const staff = real.filter((r) => !/ \/(fhir|api\/(portal|public|console|auth|assistant))\b/.test(r)); await import('../../src/modules/assistant/catalog/index.js'); const { routeActions, routeSkips, inputOf } = await import('../../src/modules/assistant/catalog.js'); const listed = [...routeActions, ...routeSkips].map((r) => `${r.method} ${r.path}`);
    expect(staff.filter((r) => !listed.includes(r))).toEqual([]); expect(listed.filter((r) => !staff.includes(r))).toEqual([]); expect(listed.filter((r, i) => listed.indexOf(r) !== i)).toEqual([]);
    const names = routeActions.map((r) => r.name); expect(names.filter((x, i) => names.indexOf(x) !== i)).toEqual([]); expect(names.filter((x) => !/^[a-z]+(_[a-z]+)+$/.test(x))).toEqual([]);
    const taken = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/defineAction\(\{\s*name: '([a-z_]+)'/g)].map((m) => m[1]!))); expect(names.filter((x) => taken.has(x))).toEqual([]);
    // Deleting, sending, signing and submitting are never marked as something that can be taken back.
    expect(routeActions.filter((r) => r.method === 'DELETE' && r.effect === 'read')).toEqual([]); expect(routeActions.filter((r) => /\/(send|submit|transmit|broadcast|void|refund)$/.test(r.path) && r.effect !== 'final').map((r) => r.path)).toEqual(['/api/clinical/care-plans/:id/submit']); expect(routeActions.filter((r) => r.method === 'GET' && r.effect !== 'read').map((r) => r.path)).toEqual([]);
    // Inputs are read from the code for every route that changes something; run npm run assistant:inputs after adding one.
    expect(routeActions.filter((r) => !inputOf(r.method, r.path)).map((r) => `${r.method} ${r.path}`)).toEqual([]); await app.close();
  }, 60_000);
  it('talks to an AI provider in one place only', () => { expect(files.filter((f) => /deepseek|openai\.com|anthropic\.com|chat\/completions/i.test(readFileSync(f, 'utf8'))).map((f) => path.relative(src, f).replaceAll('\\', '/')).sort()).toEqual(['env.ts', 'modules/assistant/provider.ts']); });
  it('opens pages of the app only, and finds actions by plain words', async () => {
    const { safePath, findDoables, forModel } = await import('../../src/modules/assistant/tools.js'); for (const bad of ['//evil.test', 'https://evil.test', '/api/o/member', '/a/../b', 'javascript:alert(1)', '/x"onload']) expect(safePath(bad)).toBeNull(); expect(safePath('/billing/claims?tab=draft')).toBe('/billing/claims?tab=draft');
    const d = (name: string, title: string, description = '') => ({ name, title, description, effect: 'change' as const, contacts: false, input: {}, request: () => ({ method: 'POST', url: '/' }) }); expect(findDoables([d('approve_claim', 'Approve a claim'), d('submit_batch', 'Submit a claim batch'), d('book_appointment', 'Book an appointment')], 'send the claims batch')[0]!.name).toBe('submit_batch');
    expect(forModel({ ssn: '1', name: 'A', safety_hold: true, street: 'x', _labels: { a: 'b' }, note: '' })).toEqual({ name: 'A', safety_hold: true });
  });
  it('gives times in the agency’s zone, so an evening visit stays on its day', async () => { const { forModel, localTime } = await import('../../src/modules/assistant/tools.js'); expect(localTime('2026-12-29T03:15:00.000Z', 'America/Los_Angeles')).toBe('2026-12-28T19:15:00-08:00'); expect(forModel({ start_at: '2027-07-01T03:15:00Z', service_date: '2026-12-29' }, 'America/Los_Angeles')).toEqual({ start_at: '2027-06-30T20:15:00-07:00', service_date: '2026-12-29' }); });
  it('keeps whole turns when a long conversation is shortened', async () => { const { trim } = await import('../../src/modules/assistant/run.js'); const turn = (i: number) => [{ role: 'user' as const, content: `${i}${'x'.repeat(100)}` }, { role: 'assistant' as const, content: 'y'.repeat(100) }]; const out = trim([...turn(1), ...turn(2), ...turn(3)], 300); expect(out).toHaveLength(3); expect(out[1]!.content).toContain('3x'); });
});
