// A campaign: who is in it, how they answered, and what came of it. Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('campaigns', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let run: (ctx: Ctx, name: string, input: unknown) => Promise<unknown>; let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let campaign = '';
  interface People { people: Array<{ id: string; name: string; object: string; record_id: string; status: string; responded_on: string | null }>; found: number; total: number; counts: Record<string, number> }
  const people = async (ctx: Ctx, extra = {}) => (await run(ctx, 'list_campaign_people', { campaign_id: campaign, ...extra })) as People;
  const results = async (ctx: Ctx) => (await run(ctx, 'get_campaign_results', { campaign_id: campaign })) as { people: number; reached: number; responses: number; response_rate: number; leads: number; converted: number; partners: number; referrals: { band: string; count?: number }; opportunities: Record<string, number>; cost_per_response: number };
  const contact = (last: string, extra = {}) => engine.createRecord(admin, 'contact', { first_name: 'ZZTEST', last_name: last, ...extra });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false }); run = (await import('../../src/platform/actions.js')).runAction as never;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const made = await createAgency({ name: 'ZZTEST Campaign Agency', slug: `zztest-campaign-${Date.now()}`, timezone: 'America/Los_Angeles' }); const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    const person = async (name: string, role: string, rights: string[]): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency!.id, roleId: made.roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency!.slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency!.id, id]); const set = new Set(rights);
      return { user: { id, name, email: `${id}@x.test` }, agency: agency!, membership: { id: m!.id, role_id: made.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: made.roles[role]!, key: role, name: role, record_access: 'all', permissions: rights }, permissions: set, can: (p: string) => set.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    const crm = ['campaign', 'contact', 'lead', 'organization', 'opportunity'].flatMap((o) => ['view', 'create', 'edit'].map((x) => `${o}.${x}`));
    admin = await person('ZZTEST Avery', 'agency_admin', [...crm, 'referral.view', 'referral.create', 'contact.delete', 'setup.customize']); ana = await person('ZZTEST Ana', 'outreach_marketing', crm);
    campaign = (await engine.createRecord(admin, 'campaign', { name: 'ZZTEST Hospital breakfast', type: 'provider_visit', status: 'active', actual_cost: 300 })).id;
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('adds people one by one or by filter, once each, and never someone who asked not to be contacted', async () => {
    const a = await contact('Alder', { job_title: 'ZZTEST Planner' }); const b = await contact('Birch', { job_title: 'ZZTEST Planner' }); const no = await contact('Cedar', { job_title: 'ZZTEST Planner', do_not_contact: true }); expect(no.id).toBeTruthy();
    expect(await run(ana, 'add_campaign_people', { campaign_id: campaign, object: 'contact', ids: [a.id] })).toEqual({ added: 1, already: 0, do_not_contact: 0 });
    expect(await run(ana, 'add_campaign_people', { campaign_id: campaign, object: 'contact', filters: [{ field: 'job_title', op: 'eq', value: 'ZZTEST Planner' }] })).toEqual({ added: 1, already: 1, do_not_contact: 1 });
    await expect(run(ana, 'add_campaign_people', { campaign_id: campaign, object: 'contact' })).rejects.toThrow('Add at least one filter'); await expect(run(ana, 'add_campaign_people', { campaign_id: campaign, object: 'contact', ids: [a.id], status: 'nothing' })).rejects.toThrow('Choose a status');
    expect((await people(ana)).people.map((p) => p.name)).toEqual(['ZZTEST Alder', 'ZZTEST Birch']); expect((await people(ana, { q: 'birch' })).people.map((p) => p.record_id)).toEqual([b.id]);
  });

  it('keeps the day of the first response, and takes it away with the response', async () => {
    const [a] = (await people(ana)).people; const set = (status: string, responded_on?: string) => run(ana, 'set_campaign_status', { campaign_id: campaign, ids: [a!.id], status, responded_on }); const row = async () => (await people(ana, { q: 'alder' })).people[0]!;
    await set('responded', '2026-01-05'); await set('attended'); expect(await row()).toMatchObject({ status: 'attended', responded_on: '2026-01-05' }); await expect(set('responded', '2099-01-01')).rejects.toThrow('today or an earlier day');
    await set('declined'); expect((await row()).responded_on).toBeNull(); await set('responded'); expect(await results(ana)).toMatchObject({ people: 2, reached: 1, responses: 1, response_rate: 50, cost_per_response: 300 });
  });

  it('counts leads, new partners, opportunities and referrals, with a range for who may not open the care side', async () => {
    const { convertLead } = await import('../../src/modules/crm/convert.js'); const lead = await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST', last_name: 'Dogwood', company: 'ZZTEST Dogwood Clinic', type: 'partner', source: 'phone_call', email: 'dogwood@example.test' });
    await run(ana, 'add_campaign_people', { campaign_id: campaign, object: 'lead', ids: [lead.id], status: 'responded' }); const made = await convertLead(admin, lead.id, { mode: 'partner', createOpportunity: true } as never);
    const all = await people(admin); expect(all.total).toBe(3); expect(all.people.find((p) => p.record_id === made.contactId)).toMatchObject({ object: 'contact', status: 'responded' });
    await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST', last_name: 'Elm', campaign_id: campaign, type: 'partner', source: 'phone_call', company: 'ZZTEST Elm' }); await engine.updateRecord(admin, 'opportunity', made.opportunityId!, { stage: 'won', amount: 5000 }, { system: true });
    for (const [name, stage] of [['Birch', 'identified'], ['Cedar', 'won']]) await engine.createRecord(admin, 'opportunity', { name: `ZZTEST ${name}`, campaign_id: campaign, stage, amount: 700 }, { system: true });
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true }); const [alder] = all.people; const referral = (extra: object) => engine.createRecord(admin, 'referral', { program_id: program.id, person_first_name: 'ZZTEST', person_last_name: 'Person', ...extra }, { system: true }); await referral({ source_contact_id: alder!.record_id }); await referral({ source_contact_id: alder!.record_id, received_at: '2020-01-01T00:00:00Z' });
    expect((await people(admin)).people.find((p) => p.name.includes('Elm'))).toMatchObject({ object: 'lead', status: 'responded' }); expect(await results(admin)).toMatchObject({ leads: 1, converted: 0, partners: 1, referrals: { band: 'under_11', count: 1 }, opportunities: { started: 2, influenced: 1, open: 1, won: 1, won_amount: 700 } }); expect((await results(ana)).referrals).toEqual({ band: 'under_11' });
  });

  it('keeps one place in the campaign when two contacts are merged, and gives it back when that is undone', async () => {
    const inIt = (op: 'in' | 'not_in') => engine.listRecords(admin, 'contact', { filters: [{ field: 'campaign_member', op, value: [campaign] }] }); expect((await inIt('in')).total + (await inIt('not_in')).total).toBe((await engine.listRecords(admin, 'contact')).total); expect((await inIt('in')).total).toBe((await people(admin)).people.filter((p) => p.object === 'contact').length);
    await expect(engine.listRecords(admin, 'organization', { filters: [{ field: 'campaign_member', op: 'in', value: [campaign] }] })).rejects.toThrow('cannot be filtered this way');
    const [a, b] = (await people(admin)).people.filter((p) => ['ZZTEST Alder', 'ZZTEST Birch'].includes(p.name)); const kept = await contact('Fir'); const names = async () => (await people(admin)).people.map((p) => p.name);
    const cookie = String((await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${admin.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' } })).headers['set-cookie']).split(';')[0]!;
    const post = async (path: string, payload: object = {}) => { const r = await app.inject({ method: 'POST', url: path, payload, headers: { cookie, 'x-agency-id': admin.agency.id } }); expect(r.statusCode, r.body).toBe(200); };
    await post('/api/o/contact/merge', { masterId: kept.id, duplicateId: b!.record_id }); expect(await names()).toContain('ZZTEST Fir'); expect(await names()).not.toContain('ZZTEST Birch');
    await post('/api/o/contact/merge', { masterId: a!.record_id, duplicateId: kept.id }); expect((await names()).filter((n) => /Alder|Birch|Fir/.test(n))).toEqual(['ZZTEST Alder']);
    for (let n = 0; n < 2; n++) { const [last] = await db.query<{ id: string }>(`select id from merge_log where agency_id = $1 and undone_at is null order by merged_at desc limit 1`, [admin.agency.id]); await post(`/api/merges/${last!.id}/undo`); }
    expect((await names()).filter((n) => /Alder|Birch|Fir/.test(n))).toEqual(['ZZTEST Alder', 'ZZTEST Birch']);
    expect(((await run(admin, 'list_campaigns_of_person', { object: 'contact', id: a!.record_id })) as { campaigns: Array<{ name: string }> }).campaigns.map((c) => c.name)).toEqual(['ZZTEST Hospital breakfast']);
    await run(ana, 'remove_campaign_people', { campaign_id: campaign, ids: [b!.id] }); expect((await people(admin)).total).toBe(3); await expect(run(ana, 'remove_campaign_people', { campaign_id: campaign, ids: [b!.id] })).rejects.toThrow('no longer in the campaign');
  });
});
