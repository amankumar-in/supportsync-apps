// A broadcast that belongs to a campaign keeps it, and only a campaign of this agency. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('broadcasts', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let headers: Record<string, string> = {}; let slug = '';
  const post = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'POST', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.json() as any }; };
  const turnOn = async (broadcastTo: string[]) => expect((await app.inject({ method: 'PATCH', url: '/api/messaging/settings', headers, payload: { broadcastTo } })).statusCode).toBe(200);
  const notice = async () => (await post('/api/o/message_template', { name: 'ZZTEST notice', channel: 'email', purpose: 'operational', subject: 'Office hours', body: 'We are open on Monday.' })).body.id as string;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-broadcast-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Broadcast Agency', slug, timezone: 'America/Los_Angeles' }); const password = 'violet-Harbor-lamp-1!';
    await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password }); app = await buildApp();
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{contact}', '{"mailing":{"street":"120 ZZTEST Street","city":"Santa Maria","state":"CA","zip":"93454"}}'::jsonb) where id = $1`, [agency.id]);
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agency.id };
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('counts for its campaign and reaches the leads of that campaign only', async () => {
    const campaign = (await post('/api/o/campaign', { name: 'ZZTEST Spring outreach' })).body; const lead = async (n: number, more: object) => post('/api/o/lead', { first_name: 'ZZTEST', last_name: `Lead ${n}`, email: `lead${n}@${slug}.test`, consent_to_contact: true, source: 'website_form', ...more }); const one = await lead(1, { campaign_id: campaign.id }); expect(one.code, JSON.stringify(one.body)).toBe(201); await lead(2, {});
    const template = (await post('/api/o/message_template', { name: 'ZZTEST notice', channel: 'email', purpose: 'operational', subject: 'Office hours', body: 'We are open on Monday.' })).body; expect(template.id, JSON.stringify(template)).toBeTruthy();
    const input = { audience: 'lead', channel: 'email', templateId: template.id, filters: [{ field: 'campaign_member', op: 'in', value: [campaign.id] }] }; const off = await post('/api/messaging/broadcasts/preview', input); expect(off.code).toBe(400); expect(off.body.message).toMatch(/off for your agency/); await turnOn(['lead', 'member']); expect((await post('/api/messaging/broadcasts/preview', input)).body.total).toBe(1);
    expect((await post('/api/messaging/broadcasts', { ...input, campaignId: '00000000-0000-4000-8000-000000000000' })).code).toBeGreaterThanOrEqual(400);
    const made = await post('/api/messaging/broadcasts', { ...input, campaignId: campaign.id }); expect(made.code, JSON.stringify(made.body)).toBe(201); const shown = (await app.inject({ url: `/api/messaging/broadcasts/${made.body.id}`, headers })).json(); expect(shown.broadcast).toMatchObject({ campaign_id: campaign.id, campaign_name: 'ZZTEST Spring outreach', total_count: 1 });
  });
  it('refuses members chosen by health, coverage or case details, also through a group', async () => {
    const template = await notice(); await turnOn(['member']); const ask = async (filters: unknown[]) => (await post('/api/messaging/broadcasts/preview', { audience: 'member', channel: 'email', templateId: template, filters }));
    for (const field of ['plan_member_id', 'safety_flags', 'housing_status', 'cin']) expect((await ask([{ field, op: 'is_not_empty' }])).body.message).toMatch(/cannot be filtered by health, coverage or case details/);
    const group = async (filters: unknown) => (await db.query<{ id: string }>(`insert into o_member_group (agency_id, name, kind, filters, match, shared, created_at, updated_at) values ($1,'ZZTEST list','rules',$2,'and',true,now(),now()) returning id`, [headers['x-agency-id'], JSON.stringify(filters)]))[0]!.id;
    expect((await ask([{ field: 'member_group', op: 'in', value: [await group([{ field: 'housing_status', op: 'is_not_empty' }])] }])).body.message).toMatch(/ZZTEST list.*cannot use it/); expect((await ask([{ field: 'member_group', op: 'in', value: [await group([{ field: 'county', op: 'is_not_empty' }])] }])).code).toBe(200);
  });
  it('takes contacts ticked in a list, with every check for each of them, and no members or leads', async () => {
    const template = await notice(); await turnOn(['member']); const ids: string[] = []; for (const [last, more] of [['Ticked', {}], ['Refused', { email_opt_out: true }], ['Not checked', {}]] as const) ids.push((await post('/api/o/contact', { first_name: 'ZZTEST', last_name: last, email: `${last.replace(' ', '')}@${slug}.test`.toLowerCase(), ...more })).body.id);
    const input = (audience: string) => ({ audience, channel: 'email', templateId: template, filters: [{ field: 'id', op: 'in', value: ids.slice(0, 2) }] }); const report = (await post('/api/messaging/broadcasts/preview', input('contact'))).body; expect(report).toMatchObject({ total: 2, skip: 1 });
    expect(report.sample.map((r: { name: string; outcome: string }) => [r.name, r.outcome === 'skip']).sort()).toEqual([['ZZTEST Refused', true], ['ZZTEST Ticked', false]]); expect((await post('/api/messaging/broadcasts/preview', input('member'))).body.message).toMatch(/Members selected from a list can’t receive a broadcast, because the list may be based on health or coverage/);
  });
  it('reaches an organization through its primary contact and counts those without one', async () => {
    const template = await notice(); const org = async (name: string) => (await post('/api/o/organization', { name })).body.id as string; const one = await org('ZZTEST Clinic'); await org('ZZTEST Shelter');
    for (const [last, primary] of [['First', true], ['Second', false]] as const) expect((await post('/api/o/contact', { first_name: 'ZZTEST', last_name: last, organization_id: one, is_primary: primary, email: `${last}@${slug}.test`.toLowerCase() })).code).toBe(201);
    const input = { audience: 'organization', channel: 'email', templateId: template, filters: [{ field: 'name', op: 'starts_with', value: 'ZZTEST' }] }; const report = (await post('/api/messaging/broadcasts/preview', input)).body; expect(report).toMatchObject({ total: 1, noContact: 1 }); expect(report.sample[0].name).toBe('ZZTEST First, ZZTEST Clinic');
    const made = await post('/api/messaging/broadcasts', input); expect(made.code, JSON.stringify(made.body)).toBe(201); expect(await db.query(`select person_object, name from msg_broadcast_recipient where broadcast_id = $1`, [made.body.id])).toEqual([{ person_object: 'contact', name: 'ZZTEST First, ZZTEST Clinic' }]);
  });
  it('sends no bulk email without a postal address, prints it in each, and stops after a bounce', async () => {
    const template = await notice(); await turnOn(['member']); const ids: string[] = []; for (const last of ['Bulkone', 'Bulktwo']) ids.push((await post('/api/o/contact', { first_name: 'ZZTEST', last_name: last, email: `${last}@${slug}.test`.toLowerCase() })).body.id);
    const input = { audience: 'contact', channel: 'email', templateId: template, filters: [{ field: 'id', op: 'in', value: ids }] }; const agencyId = headers['x-agency-id']!;
    const [kept] = await db.query<{ settings: object }>(`select settings from agency where id = $1`, [agencyId]); await db.query(`update agency set settings = settings - 'contact' where id = $1`, [agencyId]);
    expect((await post('/api/messaging/broadcasts/preview', input)).body).toMatchObject({ total: 2, skip: 2 });
    await db.query(`update agency set settings = $2 where id = $1`, [agencyId, JSON.stringify(kept!.settings)]);
    const made = await post('/api/messaging/broadcasts', input); expect(made.code, JSON.stringify(made.body)).toBe(201);
    const { tickBroadcasts } = await import('../../src/modules/messaging/broadcast.js'); const { recordDeliveryStatus } = await import('../../src/modules/messaging/sender.js'); const { setClockOffset, now } = await import('../../src/lib/clock.js');
    setClockOffset(Date.parse('2027-03-02T19:00:00Z') - Date.now()); await tickBroadcasts(60); void now;
    const [sent] = await db.query<{ id: string; body: string; to_address: string }>(`select id, body, to_address from outbox_message where meta->>'broadcast_id' = $1 order by to_address limit 1`, [made.body.id]); expect(sent!.body).toContain('120 ZZTEST Street');
    await db.query(`update outbox_message set provider_id = $2, status = 'sent' where id = $1`, [sent!.id, `zz-${slug}`]); await recordDeliveryStatus(`zz-${slug}`, 'failed', 'The email bounced: the address does not accept mail.'); setClockOffset(0);
    expect((await post('/api/messaging/broadcasts/preview', input)).body).toMatchObject({ total: 2, skip: 1 });
  });
});
