// Money and sending: services in two programs at the same time, and a handover to another service. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('overlaps and handovers', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: any; let act: (name: string, input: unknown, as?: any) => Promise<any>; let overlaps: typeof import('../../src/modules/programs/overlap-review.js'); let out: typeof import('../../src/modules/clinical/referrals.js'); const id: Record<string, string> = {}; let on: string; let month: string;
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(ctx, object, data, { system: true, skipHooks: true, incomplete: true });
  const charge = (program: string, start: string | null, end: string | null, day = on) => make('service_line', { member_id: id.member, program_id: program, service_date: day, start_time: start, end_time: end, status: 'ready' });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-overlap-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Overlap', slug, timezone: 'America/Los_Angeles' });
    ctx = await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Ada ZZTEST', email: `ada@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, as = ctx) => runAction(as, name, input); overlaps = await import('../../src/modules/programs/overlap-review.js'); out = await import('../../src/modules/clinical/referrals.js');
    month = overlaps.lastMonth((await import('../../src/lib/agency-date.js')).agencyToday(ctx)); on = `${month}-10`;
    id.ecm = (await make('program', { name: 'ZZTEST ECM', type: 'ecm' })).id; id.cs = (await make('program', { name: 'ZZTEST CS', type: 'cs' })).id; id.member = (await make('member', { first_name: 'ZZTEST', last_name: 'Overlap' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('tells full, partial and back to back apart, and leaves the rest alone', () => {
    const k = (a: string, b: string, c: string, d: string) => overlaps.overlapKind({ from: a, to: b }, { from: c, to: d });
    expect([k('09:00', '10:00', '09:15', '09:45'), k('09:00', '10:00', '09:30', '10:30'), k('09:00', '10:00', '10:00', '11:00'), k('09:00', '10:00', '10:01', '11:00')]).toEqual(['full', 'partial', 'back_to_back', null]);
  });
  it('asks a clinician and a biller, changes no charge, and asks again when the times change', async () => {
    const a = await charge(id.ecm!, '09:00', '10:00'); const b = await charge(id.cs!, '09:30', '10:30'); await charge(id.ecm!, '13:00', '14:00'); await charge(id.cs!, null, null);
    const list = async () => (await act('list_program_overlaps', { month })).overlaps; expect(await list()).toHaveLength(1); expect((await list())[0]).toMatchObject({ kind: 'partial', first: { id: a.id }, second: { id: b.id }, clinical: null, billing: null });
    const review = (side: string, answer: string, note: string | null, as?: any) => act('review_program_overlap', { first_line: a.id, second_line: b.id, side, answer, note }, as);
    await expect(review('billing', 'separate', null)).rejects.toThrow(/Reason is required/); await expect(review('clinical', 'separate', 'x', { ...ctx, can: (p: string) => p !== 'notes.cosign' && ctx.can(p) })).rejects.toThrow(/clinical review/);
    expect(await overlaps.askForOverlapReview(ctx.agency.id)).toBe(2); expect(await overlaps.askForOverlapReview(ctx.agency.id)).toBe(0);
    await review('billing', 'correct', 'The end time is wrong.'); expect((await list())[0]).toMatchObject({ clinical: null, billing: { answer: 'correct' } });
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`overlap:${a.id}:${b.id}`])).toHaveLength(1); expect((await db.query<any>(`select status from o_service_line where id = $1`, [a.id]))[0].status).toBe('ready');
    await db.query(`update o_service_line set end_time = '10:15' where id = $1`, [b.id]); expect((await list())[0].billing).toBeNull();
  });
  it('sends a handover once, says who took over, and holds case management until the age is known', async () => {
    const send = (more: Record<string, unknown>) => out.createReferralOut(ctx, { member_id: id.member, service: 'food_assistance', reason: 'ZZTEST need', organization_name: 'ZZTEST Pantry', priority: 'normal', sent_on: `${month}-11`, route: 'phone', follow_up_owner_id: ctx.user.id, shared_categories: [], ...more } as any);
    await expect(send({ handover: 'warm_handoff' })).rejects.toThrow(/Taken over by is required/);
    const taken = { taken_over_by: 'Robin ZZTEST', taken_over_at: new Date(Date.now() - 3_600_000).toISOString() }; const first: any = await send({ handover: 'crisis_escalation', ...taken }); expect(first.referral ?? first).toMatchObject({ priority: 'urgent' });
    await expect(send({ handover: 'crisis_escalation', ...taken })).rejects.toThrow(/still open/);
    const plan = await make('payer', { name: 'CenCal Health', type: 'medi_cal_mcp' }); const { planOfPayer } = await import('../../src/modules/platform-console/send-gate.js'); expect(await planOfPayer(ctx.agency, plan.id)).toBe('P06');
    await make('coverage', { member_id: id.member, payer_id: plan.id, status: 'active' }); await expect(send({ service: 'case_management' })).rejects.toThrow(/date of birth is missing/);
    await db.query(`update o_member set date_of_birth = '2015-01-01' where id = $1`, [id.member]); const made: any = await send({ service: 'case_management' }); expect((made.referral ?? made).case_management_team).toMatch(/0 to 20/);
  });
});
