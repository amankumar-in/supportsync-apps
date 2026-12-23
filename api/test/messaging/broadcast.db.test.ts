// A broadcast that belongs to a campaign keeps it, and only a campaign of this agency. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('broadcasts', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let headers: Record<string, string> = {}; let slug = '';
  const post = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'POST', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.json() as any }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-broadcast-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Broadcast Agency', slug, timezone: 'America/Los_Angeles' }); const password = 'violet-Harbor-lamp-1!';
    await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password }); app = await buildApp();
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agency.id };
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('counts for its campaign and reaches the leads of that campaign only', async () => {
    const campaign = (await post('/api/o/campaign', { name: 'ZZTEST Spring outreach' })).body; const lead = async (n: number, more: object) => post('/api/o/lead', { first_name: 'ZZTEST', last_name: `Lead ${n}`, email: `lead${n}@${slug}.test`, consent_to_contact: true, source: 'website_form', ...more }); const one = await lead(1, { campaign_id: campaign.id }); expect(one.code, JSON.stringify(one.body)).toBe(201); await lead(2, {});
    const template = (await post('/api/o/message_template', { name: 'ZZTEST notice', channel: 'email', purpose: 'operational', subject: 'Office hours', body: 'We are open on Monday.' })).body; expect(template.id, JSON.stringify(template)).toBeTruthy();
    const input = { audience: 'lead', channel: 'email', templateId: template.id, filters: [{ field: 'campaign_id', op: 'in', value: [campaign.id] }] }; expect((await post('/api/messaging/broadcasts/preview', input)).body.total).toBe(1);
    expect((await post('/api/messaging/broadcasts', { ...input, campaignId: '00000000-0000-4000-8000-000000000000' })).code).toBeGreaterThanOrEqual(400);
    const made = await post('/api/messaging/broadcasts', { ...input, campaignId: campaign.id }); expect(made.code, JSON.stringify(made.body)).toBe(201); const shown = (await app.inject({ url: `/api/messaging/broadcasts/${made.body.id}`, headers })).json(); expect(shown.broadcast).toMatchObject({ campaign_id: campaign.id, campaign_name: 'ZZTEST Spring outreach', total_count: 1 });
  });
});
