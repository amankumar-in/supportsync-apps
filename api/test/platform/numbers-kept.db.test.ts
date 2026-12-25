// The server never moves a number into its field's range or rounds it without a word: it refuses, and says why. A comma counts only between
// thousands. What the assistant, an import or another system sends arrives this way, without a screen in front of it. Fictional data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('numbers as they were typed', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let cookie = ''; let member = '';
  const post = async (object: string, data: Record<string, unknown>) => { const r = await app.inject({ method: 'POST', url: `/api/o/${object}`, headers: { cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, payload: data }); return { s: r.statusCode, text: r.payload }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-num-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Numbers Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    await addUserToAgency({ agencyId, roleId: agency.roles['agency_admin']!, name: 'ZZTEST Nell Ford', email: `nell@${slug}.test`, password: PASS });
    const signed = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': '10.9.7.2', origin: 'http://localhost:5173' }, payload: { email: `nell@${slug}.test`, password: PASS } }); cookie = signed.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const made = await post('member', { first_name: 'ZZTEST', last_name: 'Numberwell', date_of_birth: '1981-04-09' }); expect(made.s, made.text).toBeLessThan(300); member = (JSON.parse(made.text) as { id?: string; record?: { id: string } }).id ?? (JSON.parse(made.text) as { record: { id: string } }).record.id;
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  const vitals = (more: Record<string, unknown>) => post('vital_sign', { member_id: member, taken_at: '2026-01-05T10:00:00.000Z', ...more });
  it('refuses a number outside the range, and a comma that is not between thousands', async () => {
    for (const [field, value, says] of [['temperature_f', 986, '115'], ['oxygen_saturation', 150, '100'], ['pain', -1, '0'], ['weight_lb', '96,8', 'enter a number']] as const) {
      const r = await vitals({ [field]: value }); expect(r.s, `${field} ${value}: ${r.text}`).toBe(400); expect(r.text).toContain(says);
    }
    const kept = await vitals({ temperature_f: 98.6, weight_lb: '1,004' }); expect(kept.s, kept.text).toBeLessThan(300); expect(kept.text).toContain('1004');
  });
  it('refuses more than cents in an amount instead of rounding it', async () => {
    const r = await post('flex_fund', { member_id: member, amount: 12.345 }); expect(r.s, r.text).toBe(400); expect(r.text).toContain('at most 2 decimal places');
  });
});
