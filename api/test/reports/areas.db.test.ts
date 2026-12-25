// Outreach, authorizations and eligibility in the ready-made reports against a count by hand, and against the figure the rest of the app shows. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('reports of outreach, authorizations and eligibility', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let app: any; let admin: Ctx; let ecm: any; let plan: any; let plan2: any; let n = 0;
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true } as any);
  const member = async (more: Record<string, unknown> = {}) => { n += 1; return make('member', { first_name: 'ZZTEST', last_name: `Area${n}`, status: 'active', ...more }); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp();
    engine = await import('../../src/platform/engine.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const store = await import('../../src/modules/reports/store.js');
    const slug = `zztest-areas-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Areas', slug });
    admin = (await store.ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-42' })))!;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T19:00:00Z') });
    ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); plan = await make('payer', { name: 'ZZTEST Plan' }); plan2 = await make('payer', { name: 'ZZTEST Other plan' });
  }, 180_000);
  afterAll(async () => { vi.useRealTimers(); await app?.close(); await db?.pool.end(); });
  const report = async (key: string) => { const { LIBRARY_REPORTS } = await import('../../src/modules/reports/library.js'); const { runReport } = await import('../../src/modules/reports/run.js'); return runReport(admin, LIBRARY_REPORTS.find((r) => r.key === key)!.definition); };
  const total = (r: any) => Object.fromEntries(r.measures.map((m: any, i: number) => [m.id, Number(Object.values<any>(r.rows.find((x: any) => x.total).cells).at(-1).v[i])]));

  it('an outreach attempt counts the same on the case and in every report', async () => {
    const m = await member({ status: 'prospect' }); await make('referral', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Area', direction: 'in', program_id: ecm.id, payer_id: plan.id, status: 'converted', received_at: '2026-06-01T18:00:00Z' });
    const kase = async () => (await db.query<any>(`select * from o_episode where agency_id = $1 and member_id = $2`, [admin.agency.id, m.id]))[0]; await expect.poll(kase).toBeTruthy(); const e = await kase();
    const { onOutreach } = await import('../../src/modules/casework/engine.js'); const now = async () => { const k = await kase(); return [k.stage, k.engagement_status, k.outreach_attempts, k.outreach_started_on ? new Date(k.outreach_started_on).toISOString().slice(0, 10) : null]; };
    const attempt = async (on: string, outcome: string, more: Record<string, unknown> = {}) => { const o = await make('outreach_attempt', { member_id: m.id, episode_id: e.id, staff_id: admin.user.id, attempted_at: `${on}T18:00:00Z`, method: 'phone', outcome, ...more }); await onOutreach(admin, o); return o; };
    await engine.updateRecord(admin, 'episode', e.id, { care_manager_id: admin.user.id }, { system: true });
    // A mass mailing first, a call without consent, a call entered as reached and corrected to a message, and a visit.
    await attempt('2026-06-02', 'no_answer', { method: 'mass' }); await attempt('2026-06-03', 'reached', { not_billable_reason: 'no_contact_consent' }); expect(await now()).toEqual(['referral', 'pending', 0, null]);
    const wrong = await attempt('2026-06-05', 'reached'); await attempt('2026-06-05', 'left_message', { corrects_id: wrong.id }); await attempt('2026-06-09', 'not_home', { method: 'in_person' }); expect((await now()).slice(1)).toEqual(['pending', 2, '2026-06-05']); await engine.updateRecord(admin, 'episode', e.id, { stage: 'outreach' }, { system: true, skipHooks: true } as any);
    const { outreachMade } = await import('../../src/modules/programs/outreach.js'); expect(await outreachMade(db.query as any, admin.agency.id, e.id)).toEqual({ n: 2, in_person: 1, methods: 2 });
    expect(total(await report('outreach_attempts_success'))).toMatchObject({ attempts: 2, reached: 0 }); expect(total(await report('outreach_summary'))).toMatchObject({ tried: 1, reached: 0, attempts: 2, person: 1 });
    // The corrected "reached" does not take the member off the list of those nobody reached.
    const list = await report('members_not_reached'); expect(total(list)).toMatchObject({ count: 1, tries: 2 }); expect(total(await report('referral_timing'))).toMatchObject({ count: 1, try: 4 });
  });

  it('units are those of authorizations in effect that state units', async () => {
    const m = await member(); const auth = (data: Record<string, unknown>) => make('authorization', { member_id: m.id, payer_id: plan.id, program_id: ecm.id, type: 'initial', status: 'approved', start_date: '2026-01-01', end_date: '2026-12-31', unit_type: 'visit', ...data });
    await auth({ units_authorized: 40, units_used_prior: 10 }); await auth({ units_authorized: 10, units_used_prior: 12 }); await auth({ units_authorized: null, units_used_prior: 25 }); await auth({ units_authorized: 100, units_used_prior: 100, end_date: '2026-06-19' });
    await auth({ units_authorized: 100, units_used_prior: 0, start_date: '2026-06-21' }); await auth({ units_authorized: 50, status: 'submitted' }); await auth({ units_authorized: 20, units_used_prior: 5, end_date: '2026-06-20' });
    expect(total(await report('authorization_utilization'))).toMatchObject({ count: 3, authorized: 70, used: 27, left: 45 });
  });

  it('eligibility: the report says what the eligibility page says, with the agency’s own number of days', async () => {
    const cover = async (last: string | null, more: Record<string, unknown> = {}, who: Record<string, unknown> = {}) => make('coverage', { member_id: (await member(who)).id, payer_id: plan.id, status: 'active', effective_date: '2026-01-01', last_verified_on: last, ...more });
    await cover('2026-06-15'); await cover('2026-06-10'); await cover('2026-06-09'); await cover(null); await cover('2026-06-15', { end_date: '2026-06-19' }); await cover(null, {}, { status: 'inactive' }); await cover(null, { status: 'inactive' });
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{eligibility}', '{"recheckDays": 10}'::jsonb) where id = $1`, [admin.agency.id]);
    const r = await report('eligibility_verification_coverage'); const of = (label: string) => Number(Object.values<any>(r.rows.find((x: any) => x.labels[0] === label)!.cells).at(-1).v[0]);
    expect([of('Up to date'), of('Too long ago'), of('Never verified'), total(r).count]).toEqual([2, 1, 1, 4]);
  });

  it('coverage that goes on with the same payer is not ending', async () => {
    const m = await member(); const cover = (data: Record<string, unknown>) => make('coverage', { member_id: m.id, payer_id: plan2.id, status: 'active', effective_date: '2026-01-01', ...data });
    await cover({ end_date: '2026-06-30' }); await cover({ effective_date: '2026-07-01', end_date: null }); const lost = await member(); await cover({ member_id: lost.id, end_date: '2026-08-01' }); await cover({ member_id: (await member()).id, end_date: '2026-10-01' });
    expect(total(await report('coverage_ending'))).toMatchObject({ members: 1 });
  });
});
