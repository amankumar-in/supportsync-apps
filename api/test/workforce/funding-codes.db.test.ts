// Money codes and shares: cost codes with defaults per plan and program, the funding source of a plan, enrollment holds, and a service two sources may both pay for (WORK-056, 181, 187 to 190, 221).
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database. Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('cost codes and funding sources', () => {
  let a: Awaited<ReturnType<typeof import('../billing/agency.js')['billingAgency']>>;
  const error = async (run: () => Promise<unknown>) => { try { await run(); } catch (e) { return e as { statusCode?: number; message: string; code?: string }; } throw new Error('expected an error'); };
  beforeAll(async () => { a = await (await import('../billing/agency.js')).billingAgency(url!); await import('../../src/modules/time/cost-codes.js'); await import('../../src/modules/billing/service-funding.js'); await import('../../src/modules/workforce/funding/routes.js'); });
  afterAll(async () => { await a?.end(); });

  it('starts a new charge with the code of its plan and program, and offers a retired code no more', async () => {
    const { value } = await a.act(a.ctx, 'save_cost_code', { label: '6100 ZZTEST salaries' }); await a.act(a.ctx, 'set_default_cost_code', { payer_id: a.payer.id, program_id: a.program.id, cost_code: value });
    expect((await error(() => a.act(a.ctx, 'save_cost_code', { label: '6100 zztest SALARIES' }))).message).toMatch(/there already/);
    const { line } = await a.signedNote((await a.member()).member.id); expect(line!.cost_code).toBe(value);
    await a.act(a.ctx, 'save_cost_code', { value, label: '6100 ZZTEST salaries', active: false });
    const second = (await a.signedNote((await a.member()).member.id)).line!; expect(second.cost_code ?? null).toBeNull();
    expect((await error(() => a.act(a.ctx, 'set_charge_cost_code', { charge_id: second.id, cost_code: value }))).statusCode).toBe(400);
    await a.act(a.ctx, 'set_charge_cost_code', { charge_id: line!.id, cost_code: value }); expect((await a.read('service_line', line!.id)).cost_code).toBe(value);
    await a.act(a.ctx, 'set_charge_cost_code', { charge_id: line!.id, cost_code: null }); expect((await a.read('service_line', line!.id)).cost_code ?? null).toBeNull();
  });

  it('gives each plan one funding source that carries its name and cannot be added by hand', async () => {
    const plan = await a.make('payer', { name: 'ZZTEST Harbor Health Plan', type: 'medi_cal_mcp', status: 'active' });
    const source = async () => a.sql(`select name, payer_id from o_funding_source where agency_id = $1 and payer_id = $2 and deleted_at is null`, [a.ctx.agency.id, plan.id]);
    await expect.poll(async () => (await source()).map((s) => s.name)).toEqual(['ZZTEST Harbor Health Plan']);
    await a.engine.updateRecord(a.ctx, 'payer', plan.id, { name: 'ZZTEST Bay Health Plan' }, { system: true }); await expect.poll(async () => (await source()).map((s) => s.name)).toEqual(['ZZTEST Bay Health Plan']);
    expect((await error(() => a.engine.createRecord(a.ctx, 'funding_source', { name: 'ZZTEST second', type: 'medi_cal_plan', payer_id: plan.id }))).message).toMatch(/added by itself/);
  });

  it('checks the held charges again when the provider’s enrollment starts', async () => {
    const before = (await a.signedNote((await a.member()).member.id)).line!; const at = async () => a.read('service_line', before.id);
    const e = await a.make('payer_enrollment', { payer_id: a.payer.id, kind: 'individual', user_id: before.rendering_user_id, status: 'denied', effective_date: null });
    await expect.poll(async () => JSON.stringify((await at()).check_results)).toMatch(/not_enrolled/);
    await a.engine.updateRecord(a.ctx, 'payer_enrollment', e.id, { status: 'approved', effective_date: '2026-01-01' }, { system: true });
    await expect.poll(async () => a.findings(await at()).join(' ')).not.toMatch(/not_enrolled/);
  });
});
