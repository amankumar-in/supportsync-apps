// Working a county referral: the county's document read into a draft, the queue with one next step for each referral, and the first contact. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCounty } from '../../src/modules/programs/county-work.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe('a county document', () => {
  it('gives the values that stand beside a label, and guesses nothing', () => {
    expect(readCounty('ZZTEST County Social Services  Referral number: PC-2026-118  Client ID: 77120  Social worker: Robin Vale Phone: (805) 555-0142  Email: robin.vale@example.test  Authorized service: Parenting classes  Participants: Mother and father Authorized units: 12  Start date: 01/05/2027  End date: 04/05/2027'))
      .toEqual({ referral_number: 'PC-2026-118', client_number: '77120', worker_name: 'Robin Vale', worker_phone: '(805) 555-0142', worker_email: 'robin.vale@example.test', service: 'parenting_class', people: 'Mother and father', units: 12, start_date: '2027-01-05', end_date: '2027-04-05' });
    expect(readCounty('Referral #: A-9\nService: 52-week batterer intervention\nEffective: January 5, 2027 through December 31, 2027\n16 sessions')).toMatchObject({ referral_number: 'A-9', service: 'dv_accountability', start_date: '2027-01-05', end_date: '2027-12-31' });
    expect(readCounty('Please see the family soon. Call 805 555 0100.')).toEqual({});
  });
});
describe.skipIf(!url)('county referral queue', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: any; let second: any; let today: string; const id: Record<string, string> = {}; let act: (name: string, input: unknown, as?: any) => Promise<any>;
  const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(ctx, object, data, { system: true, skipHooks: true, incomplete: true });
  const add = (more: Record<string, unknown> = {}, as = ctx) => act('add_county_referral', { program_id: id.capts, payer_id: id.county, service: 'parenting_class', source: 'ZZTEST desk', received_at: new Date(Date.now() - 3_600_000).toISOString(), referral_number: `ZZ-${Math.random().toString(36).slice(2, 8)}`, people: 'One parent', start_date: today, end_date: addDays(today, 90), units: 6, document_id: id.paper, member_id: id.member, ...more }, as);
  const step = async (r: string) => (await act('show_county_referral', { id: r })).step; const verify = (r: string) => act('accept_county_referral', { id: r, confirmed: ['service', 'people', 'dates', 'units'] });
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-county-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST County work', slug, timezone: 'America/Los_Angeles' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const user = async (role: string, name: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!; ctx = await user('agency_admin', 'Avery Admin'); second = await user('supervisor', 'Sam Supervisor');
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, as = ctx) => runAction(as, name, input); today = (await import('../../src/lib/agency-date.js')).agencyToday(ctx);
    id.capts = (await make('program', { name: 'ZZTEST county', type: 'capts' })).id; id.county = (await make('payer', { name: 'ZZTEST County', type: 'county' })).id; id.paper = (await make('document', { name: 'ZZTEST letter.pdf' })).id; id.dvpaper = (await make('document', { name: 'ZZTEST second letter.pdf' })).id;
    id.member = (await make('member', { first_name: 'ZZTEST', last_name: 'County', date_of_birth: '1980-01-01', phone: '+18055550151' })).id; id.other = (await make('member', { first_name: 'ZZTEST', last_name: 'Quiet', date_of_birth: '1980-01-01', phone: '+18055550152' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('names one next step from arrival to closing, and the three contact times stay apart', async () => {
    const r = await add({ referral_number: 'ZZ-100' }); expect(await step(r.id)).toMatchObject({ key: 'verify' }); await expect(add({ referral_number: 'zz-100' })).rejects.toThrow(/already has this number/);
    await verify(r.id); expect(await step(r.id)).toMatchObject({ key: 'contact' }); expect((await db.query<any>(`select status from o_task where source_key = $1`, [`county:${r.id}:verify`]))[0].status).toBe('done');
    await expect(act('record_county_contact', { id: r.id, first_attempt_at: ago(600) })).rejects.toThrow(/before the referral was received/); await act('record_county_contact', { id: r.id, first_attempt_at: ago(30) }); expect(await step(r.id)).toMatchObject({ key: 'reach' });
    await expect(act('record_county_contact', { id: r.id, reached_at: ago(40) })).rejects.toThrow(/before First attempt/); await act('record_county_contact', { id: r.id, reached_at: ago(20) }); expect(await step(r.id)).toMatchObject({ key: 'book' });
    const { record } = await act('show_county_referral', { id: r.id }); expect(record.booked_at).toBeNull(); await act('record_county_contact', { id: r.id, booked_at: ago(10) }); expect(await step(r.id)).toBeNull();
    await db.query(`update o_county_authorization set units_used = 5 where id = $1`, [r.id]); expect(await step(r.id)).toMatchObject({ key: 'extend', title: '1 unit left' });
    await act('request_county_extension', { id: r.id, units: 4 }); expect(await step(r.id)).toMatchObject({ key: 'answer' }); const answer = await act('record_county_extension_answer', { id: r.id, approved: true, reference: 'ZZTEST letter', document_id: id.paper }); expect(await step(r.id)).toMatchObject({ key: 'version', link: `/county-referrals/${answer.version_id}` });
    await verify(answer.version_id); expect((await act('show_county_referral', { id: r.id })).step).toBeNull(); expect((await act('list_county_referrals', { tab: 'closed' })).rows.map((x: any) => x.id)).toContain(r.id);
  });
  it('keeps a domestic violence referral, its document and its service from everybody else', async () => {
    await expect(add({ service: 'dv_survivor' }, { ...ctx, can: (p: string) => p !== 'dv.roster' && ctx.can(p) })).rejects.toThrow(/does not include these groups/);
    const r = await add({ service: 'dv_survivor', member_id: id.other, document_id: id.dvpaper, referral_number: 'ZZ-Q' }); await verify(r.id); expect(await step(r.id)).toMatchObject({ key: 'safety' });
    const mine = await act('list_county_referrals', { q: 'ZZ-Q' }); expect(mine).toMatchObject({ total: 1 }); expect(mine.rows[0]).toMatchObject({ member: expect.stringContaining('Quiet'), step: { key: 'safety' } }); if (second.can('county_authorization.view')) { const seen = await act('list_county_referrals', { q: 'ZZ-Q' }, second); expect(seen.total).toBe(0); expect(seen.services.map((s: any) => s.value)).not.toContain('dv_survivor'); }
    const { getDocument } = await import('../../src/modules/documents/files.js'); expect((await getDocument(ctx, id.dvpaper!)).id).toBe(id.dvpaper); await expect(getDocument(second, id.dvpaper!)).rejects.toThrow(/not found/); await expect(engine.getRecord(second, 'document', id.dvpaper!)).rejects.toThrow();
    const [episode] = await db.query<any>(`select * from o_episode where agency_id = $1 and member_id = $2`, [ctx.agency.id, id.other]); expect(episode.service_key).toBeNull(); await expect(engine.updateRecord(second, 'episode', episode.id, { service_key: 'dv_survivor' })).rejects.toThrow(/only be recorded on the county referral/);
    const tasks = await db.query<{ subject: string; description: string | null }>(`select subject, description from o_task where agency_id = $1 and member_id = $2`, [ctx.agency.id, id.other]); expect(tasks.length).toBeGreaterThan(0); expect(JSON.stringify(tasks)).not.toMatch(/violence|survivor|accountab/i);
  });
});
