// The forecast: what counts in a quarter, who may set a quota or put a figure over someone's forecast, and that every figure stays on file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('forecast', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let run: (ctx: Ctx, name: string, input: unknown) => Promise<unknown>;
  let app: FastifyInstance; let admin: Ctx; let lead: Ctx; let ana: Ctx; let ben: Ctx;
  interface Row { user_id: string | null; closed: number; commit: number; best_case: number; pipeline: number; quota: number | null; forecast: number; adjusted: { amount: number; note: string } | null; may_manage: boolean }
  const forecast = async (ctx: Ctx, period = '2027-Q1') => (await run(ctx, 'get_forecast', { period })) as { rows: Row[]; past_close_date: number; no_close_date: number; may_add: Array<{ id: string }> };
  const of = async (ctx: Ctx, who: Ctx, period?: string) => (await forecast(ctx, period)).rows.find((r) => r.user_id === who.user.id);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false }); run = (await import('../../src/platform/actions.js')).runAction;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const made = await createAgency({ name: 'ZZTEST Forecast Agency', slug: `zztest-forecast-${Date.now()}`, timezone: 'America/Los_Angeles' });
    const [agency] = await db.query<Ctx['agency']>(`update agency set settings = settings || '{"platform":{"company":true}}'::jsonb where id = $1 returning *`, [made.id]);
    const person = async (name: string, role: string, access: 'own' | 'team' | 'all'): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency!.id, roleId: made.roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency!.slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency!.id, id]);
      const rights = new Set(['opportunity.view', 'opportunity.edit', 'opportunity.create', ...(role === 'agency_admin' ? ['setup.customize', 'organization.create', 'organization.view'] : [])]);
      return { user: { id, name, email: `${id}@x.test` }, agency: agency!, membership: { id: m!.id, role_id: made.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: made.roles[role]!, key: role, name: role, record_access: access }, permissions: rights, can: (p: string) => rights.has(p), ip: null } as unknown as Ctx;
    };
    admin = await person('ZZTEST Avery', 'agency_admin', 'all'); lead = await person('ZZTEST Lou', 'supervisor', 'all'); ana = await person('ZZTEST Ana', 'outreach_marketing', 'own'); ben = await person('ZZTEST Ben', 'outreach_marketing', 'own');
    const [team] = await db.query<{ id: string }>(`insert into team (agency_id, name, lead_user_id, created_at) values ($1, 'ZZTEST Partnerships', $2, now()) returning id`, [agency!.id, lead.user.id]); await db.query(`update membership set team_id = $2 where user_id = any($1)`, [[ana.user.id, lead.user.id], team!.id]);
    clock.setClockOffset(new Date('2027-02-10T18:00:00Z').getTime() - Date.now());
    const deal = (owner: Ctx, name: string, stage: string, amount: number, close_date: string | null, extra: object = {}) => engine.createRecord(admin, 'opportunity', { name: `ZZTEST ${name}`, stage, amount, close_date, owner_id: owner.user.id, ...extra });
    await deal(ana, 'Won', 'won', 10_000, '2027-01-15'); await deal(ana, 'Sure', 'negotiation', 5_000, '2027-03-31'); await deal(ana, 'Likely', 'proposal', 3_000, '2027-03-01'); await deal(ana, 'Early', 'identified', 2_000, '2027-02-28');
    await deal(ana, 'Left out', 'identified', 99_000, '2027-03-01', { forecast: 'omitted' }); await deal(ana, 'Lost', 'lost', 77_000, '2027-03-01', { lost_reason: 'timing' }); await deal(ana, 'Next quarter', 'negotiation', 44_000, '2027-04-01'); await deal(ana, 'Late', 'identified', 1_000, '2027-01-20'); await deal(ben, 'Undated', 'identified', 8_000, null); await deal(ben, 'Own', 'negotiation', 700, '2027-03-02');
  });
  afterAll(async () => { clock.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('is not there for an agency', async () => {
    const care = { ...admin, agency: { ...admin.agency, settings: {} } } as Ctx; for (const [name, input] of [['get_forecast', { period: '2027-Q1' }], ['get_forecast_of', { period: '2027-Q1', user_id: ana.user.id }], ['save_forecast_entry', { period: '2027-Q1', user_id: ana.user.id, kind: 'quota', amount: 1 }]] as const) await expect(run(care, name, input)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('counts what is won and open in the quarter by category, and says what is out of date', async () => {
    expect(await of(admin, ana)).toMatchObject({ closed: 10_000, commit: 5_000, best_case: 3_000, pipeline: 3_000, forecast: 15_000, quota: null, adjusted: null });
    expect(await of(admin, ana, '2027-03')).toMatchObject({ closed: 0, commit: 5_000, best_case: 3_000, pipeline: 0 }); expect(await forecast(admin)).toMatchObject({ past_close_date: 1, no_close_date: 1 });
  });

  it('lets a team lead set a quota and adjust with a reason, and keeps every figure', async () => {
    const set = (ctx: Ctx, who: Ctx, kind: string, amount: number | null, note?: string) => run(ctx, 'save_forecast_entry', { period: '2027-Q1', user_id: who.user.id, kind, amount, note });
    await set(lead, ana, 'quota', 40_000); await expect(set(lead, ana, 'adjustment', 12_000)).rejects.toThrow('Reason is required'); await set(lead, ana, 'adjustment', 12_000, 'The contract slips'); await set(lead, ana, 'adjustment', 13_000, 'Half of it slips');
    expect(await of(lead, ana)).toMatchObject({ quota: 40_000, forecast: 13_000, adjusted: { amount: 13_000, note: 'Half of it slips' }, may_manage: true });
    await expect(set(lead, ben, 'quota', 1)).rejects.toMatchObject({ statusCode: 403 }); await expect(set(lead, lead, 'quota', 1)).rejects.toMatchObject({ statusCode: 403 }); await expect(set(ana, ana, 'adjustment', 1, 'Mine')).rejects.toMatchObject({ statusCode: 403 });
    await set(admin, ana, 'adjustment', null); expect(await of(admin, ana)).toMatchObject({ forecast: 15_000, adjusted: null });
    const detail = (await run(admin, 'get_forecast_of', { period: '2027-Q1', user_id: ana.user.id })) as { opportunities: unknown[]; entries: Array<{ amount: number | null; by: string }> };
    expect(detail.entries.map((e) => [e.amount, e.by])).toEqual([[null, 'ZZTEST Avery'], [13_000, 'ZZTEST Lou'], [12_000, 'ZZTEST Lou'], [40_000, 'ZZTEST Lou']]);
  });

  it('shows someone with their own work only their own figures', async () => {
    expect((await forecast(ben)).rows.map((r) => r.user_id)).toEqual([ben.user.id]); await expect(run(ben, 'get_forecast_of', { period: '2027-Q1', user_id: ana.user.id })).rejects.toMatchObject({ statusCode: 403 });
    expect(await of(ana, ana)).toMatchObject({ quota: 40_000, may_manage: false });
  });
});
