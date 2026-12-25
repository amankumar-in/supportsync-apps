// Copies of facts follow their source (src/platform/facts.ts): after a change, after a correction, after an import that told nobody, and for what was on file before. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('copies of facts', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let facts: typeof import('../../src/platform/facts.js'); let ctx: Ctx; let ecm: any; let plan: any; let n = 0;
  const make = async (object: string, data: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<any> => (tick(), engine.createRecord(ctx, object, data, { system: true, skipHooks: true, incomplete: true, ...more } as any));
  // Each step takes a second, or what came first can't be told.
  const tick = () => { if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1000); };
  const change = (object: string, id: string, data: Record<string, unknown>, more: Record<string, unknown> = {}) => (tick(), engine.updateRecord(ctx, object, id, data, { system: true, skipHooks: true, ...more } as any));
  const kase = async (e: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Fact${n}`, status: 'active' }); return make('episode', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, stage: 'enrolled', care_manager_id: ctx.user.id, ...e }, { skipHooks: false, ...more }); };
  const note = (e: any, on: string, more: Record<string, unknown> = {}, how: Record<string, unknown> = {}) => make('note', { member_id: e.member_id, episode_id: e.id, program_id: e.program_id, type: 'care_coordination', service_date: on, status: 'signed', contact_method: 'phone', author_id: ctx.user.id, ...more }, how);
  const attempt = (e: any, on: string, more: Record<string, unknown> = {}) => make('outreach_attempt', { member_id: e.member_id, episode_id: e.id, attempted_at: `${on}T18:00:00Z`, method: 'phone', outcome: 'no_answer', ...more });
  const read = async (id: string, object = 'episode') => engine.getRecord(ctx, object, id, { system: true }) as Promise<any>;
  const kept = async (id: string, ...keys: string[]) => { const e = await read(id); return keys.map((k) => e[k] ?? null); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); facts = await import('../../src/platform/facts.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const store = await import('../../src/modules/reports/store.js'); const slug = `zztest-facts-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Facts', slug, timezone: 'America/Los_Angeles' });
    ctx = (await store.ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Fay Facts', email: `fay@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T19:00:00Z') });
    ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active', contact_days_high: 7 }); plan = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' });
  }, 180_000);
  afterAll(async () => { vi.useRealTimers(); await db?.pool.end(); });

  it('the last contact and the next one follow the notes, also when a note is taken back', async () => {
    const e = await kase(); await note(e, '2026-06-01'); const wrong = await note(e, '2026-06-10'); expect(await kept(e.id, 'last_contact_on', 'next_contact_due')).toEqual(['2026-06-10', '2026-07-10']);
    await change('note', wrong.id, { status: 'entered_in_error' }); expect(await kept(e.id, 'last_contact_on', 'next_contact_due')).toEqual(['2026-06-01', '2026-07-01']);
    // Another acuity, and another number of days on the program.
    await change('episode', e.id, { acuity: 'high' }); expect(await kept(e.id, 'next_contact_due')).toEqual(['2026-06-08']); await change('program', ecm.id, { contact_days_high: 10 }); expect(await kept(e.id, 'next_contact_due')).toEqual(['2026-06-11']);
  });
  it('a next contact that a person chose stands until the member was seen after it', async () => {
    const e = await kase(); await note(e, '2026-06-01'); await engine.updateRecord(ctx, 'episode', e.id, { next_contact_due: '2026-06-15' }); expect(await kept(e.id, 'next_contact_due', 'next_contact_set')).toEqual(['2026-06-15', '2026-06-15']);
    await note(e, '2026-06-05'); expect(await kept(e.id, 'next_contact_due')).toEqual(['2026-06-15']); await note(e, '2026-06-15'); expect(await kept(e.id, 'last_contact_on', 'next_contact_due')).toEqual(['2026-06-15', '2026-07-15']);
  });
  it('outreach is counted from the attempts that count', async () => {
    const e = await kase({ stage: 'outreach' }); await attempt(e, '2026-06-02'); const b = await attempt(e, '2026-06-04', { method: 'in_person', outcome: 'reached' }); await attempt(e, '2026-06-05', { method: 'mass' });
    expect(await kept(e.id, 'outreach_attempts', 'outreach_in_person', 'outreach_started_on', 'last_contact_on')).toEqual([2, 1, '2026-06-02', '2026-06-04']);
    await attempt(e, '2026-06-04', { method: 'phone', outcome: 'no_answer', corrects_id: b.id }); expect(await kept(e.id, 'outreach_attempts', 'outreach_in_person', 'last_contact_on')).toEqual([2, 0, null]);
  });
  it('a consent that was withdrawn and a newer answer about coverage take the copy away', async () => {
    const e = await kase(); const c = await make('consent', { member_id: e.member_id, type: 'ascmi_ab133', status: 'active', signed_on: '2026-06-03' }); expect(await kept(e.id, 'consent_status', 'consent_recorded_on')).toEqual(['signed', '2026-06-03']);
    await change('consent', c.id, { status: 'revoked' }); expect(await kept(e.id, 'consent_status', 'consent_recorded_on')).toEqual([null, null]);
    const check = (active: boolean, at: string) => make('eligibility_check', { member_id: e.member_id, payer_id: plan.id, active, status: active ? 'active' : 'inactive', run_at: at }); await check(true, '2026-06-04T18:00:00Z'); expect(await kept(e.id, 'eligibility_verified_on')).toEqual(['2026-06-04']);
    await check(false, '2026-06-09T18:00:00Z'); expect(await kept(e.id, 'eligibility_verified_on')).toEqual([null]);
  });
  it('units used are the charges that count and what was used before', async () => {
    const e = await kase(); const a = await make('authorization', { member_id: e.member_id, episode_id: e.id, payer_id: plan.id, status: 'approved', units_authorized: 20, units_used_prior: 3 }); const used = async () => Number((await read(a.id, 'authorization')).units_used); expect(await used()).toBe(3);
    const l = await make('service_line', { member_id: e.member_id, episode_id: e.id, payer_id: plan.id, authorization_id: a.id, units: 4, auth_counted: true, status: 'on_claim', claim_id: null, service_date: '2026-06-01' }, { quiet: true }); await facts.settleAgency(ctx); expect(await used()).toBe(7);
    await db.query(`update o_service_line set deleted_at = now() where id = $1`, [l.id]); await facts.settleAgency(ctx); expect(await used()).toBe(3);
  });
  it('an import tells nobody and is caught up with; what was wrong on file is put right, and what a person entered stays', async () => {
    const e = await kase({ assessment_done: '2025-11-02' }, { quiet: true }); await note(e, '2026-06-07', {}, { quiet: true }); expect(await kept(e.id, 'last_contact_on')).toEqual([null]); expect(await facts.settleAgency(ctx)).toBeGreaterThan(0); expect(await kept(e.id, 'last_contact_on', 'assessment_done')).toEqual(['2026-06-07', '2025-11-02']);
    await db.query(`update o_episode set last_contact_on = '2026-06-18', outreach_attempts = 9, assessment_set = null, care_plan_done = '2025-12-01' where id = $1`, [e.id]);
    await db.query(`update agency set settings = settings - 'case_facts' where id = $1`, [ctx.agency.id]);
    // While the dates that a person entered cannot be kept, nothing of the agency is worked out again: neither at the start and at night, nor after a change of one record.
    const copy = facts.allCopies().filter((c) => c.first); const first = copy.map((c) => c.first!); for (const c of copy) c.first = async () => { throw new Error('ZZTEST not kept'); };
    await expect(facts.settleEverywhere()).rejects.toThrow('ZZTEST not kept'); await expect(facts.settle(ctx, 'case_done', [e.id])).rejects.toThrow('ZZTEST not kept'); expect(await kept(e.id, 'care_plan_done')).toEqual(['2025-12-01']); copy.forEach((c, n) => { c.first = first[n]; });
    await facts.settleAgency(ctx); expect(await kept(e.id, 'last_contact_on', 'outreach_attempts', 'assessment_done', 'care_plan_done')).toEqual(['2026-06-07', 0, '2025-11-02', '2025-12-01']);
    expect(await facts.settleAgency(ctx)).toBe(0);
  });
  it('a closed case is due for no contact, and has its date again when it is reopened', async () => {
    const e = await kase(); await note(e, '2026-06-05'); const [due] = await kept(e.id, 'next_contact_due'); expect(due).toBeTruthy();
    await db.query(`update o_episode set stage = 'closed' where id = $1`, [e.id]); await facts.settle(ctx, 'case_contact', [e.id]); expect(await kept(e.id, 'last_contact_on', 'next_contact_due')).toEqual(['2026-06-05', null]);
    await db.query(`update o_episode set stage = 'enrolled' where id = $1`, [e.id]); await facts.settle(ctx, 'case_contact', [e.id]); expect(await kept(e.id, 'next_contact_due')).toEqual([due]);
  });
  it('the first approved assessment is the one that counts, not the last', async () => {
    const e = await kase(); const form = (on: string, review: string) => make('form_response', { member_id: e.member_id, episode_id: e.id, category: 'assessment', form_name: 'ZZTEST Assessment', status: 'signed', review_status: review, administered_on: on });
    await form('2026-06-02', 'pending'); expect(await kept(e.id, 'assessment_done')).toEqual([null]); await form('2026-06-03', 'approved'); await form('2026-06-19', 'approved'); expect(await kept(e.id, 'assessment_done')).toEqual(['2026-06-03']);
  });
  it('stage, engagement, member and referral tell one story, after a step and after an import', async () => {
    const m = await make('member', { first_name: 'ZZTEST', last_name: 'Story', status: 'prospect' }); const r = await make('referral', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, direction: 'in', status: 'new', received_at: '2026-06-01T18:00:00Z' });
    const other = await make('referral', { member_id: m.id, direction: 'out', status: 'new', received_at: '2026-06-01T18:00:00Z' });
    const e = await make('episode', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, stage: 'outreach', engagement_status: 'pending' });
    const referral = await read(r.id, 'referral'); expect([referral.status, referral.episode_id, Boolean(referral.decided_at)]).toEqual(['converted', e.id, true]); expect((await read(other.id, 'referral')).status).toBe('new');
    await change('episode', e.id, { stage: 'enrolled', enrolled_on: '2026-06-10' }, { quiet: true }); await facts.settleAgency(ctx);
    expect(await kept(e.id, 'engagement_status', 'engagement_status_date')).toEqual(['accepted', '2026-06-10']); expect((await read(m.id, 'member')).status).toBe('active');
    await change('episode', e.id, { stage: 'closed', closed_on: '2026-06-18', closure_reason: 'moved' }); const gone = await read(m.id, 'member'); expect([gone.status, gone.inactive_on]).toEqual(['inactive', '2026-06-18']);
    await make('episode', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, stage: 'referral' }); expect((await read(m.id, 'member')).status).toBe('prospect');
  });
  it('a status that a person set stands: inactive since a day before the case was entered, and active again after the last case closed', async () => {
    const e = await kase(); await change('episode', e.id, { stage: 'enrolled', enrolled_on: '2026-06-01' }); await change('member', e.member_id, { status: 'inactive', inactive_on: '2020-01-15', inactive_reason: 'moved' });
    await facts.settleAgency(ctx); const m = await read(e.member_id, 'member'); expect([m.status, m.inactive_on, m.inactive_reason]).toEqual(['inactive', '2020-01-15', 'moved']);
    const b = await kase(); await change('episode', b.id, { stage: 'closed', closed_on: '2026-06-18', closure_reason: 'moved' }); expect((await read(b.member_id, 'member')).status).toBe('inactive');
    await change('member', b.member_id, { status: 'active' }); await facts.settleAgency(ctx); expect((await read(b.member_id, 'member')).status).toBe('active');
  });
  it('a check of another payer does not touch the coverage of the case', async () => {
    const e = await kase(); const partB = await make('payer', { name: 'ZZTEST Medicare Part B', type: 'medicare_b' }); const medical = await make('payer', { name: 'ZZTEST Medi-Cal', type: 'medi_cal_ffs' });
    const check = (payer: string, active: boolean, at: string) => make('eligibility_check', { member_id: e.member_id, payer_id: payer, active, status: active ? 'active' : 'inactive', run_at: at });
    await check(plan.id, true, '2026-06-04T18:00:00Z'); await check(partB.id, false, '2026-06-08T18:00:00Z'); expect(await kept(e.id, 'eligibility_verified_on')).toEqual(['2026-06-04']);
    // Medi-Cal itself speaks about the same coverage as the Medi-Cal plan.
    await check(medical.id, false, '2026-06-09T18:00:00Z'); expect(await kept(e.id, 'eligibility_verified_on')).toEqual([null]);
  });
  it('a member whom a person marked inactive stays so while no new case is opened, and a death stands', async () => {
    const e = await kase(); await change('member', e.member_id, { status: 'inactive', inactive_on: '2026-06-20', inactive_reason: 'moved' }); await facts.settleAgency(ctx); expect((await read(e.member_id, 'member')).status).toBe('inactive');
    const d = await kase(); await change('member', d.member_id, { status: 'deceased', date_of_death: '2026-06-19' }); await facts.settleAgency(ctx); expect((await read(d.member_id, 'member')).status).toBe('deceased');
  });
  it('a coverage is verified by the newest answer about it, and a corrected check gives the day back', async () => {
    const m = await make('member', { first_name: 'ZZTEST', last_name: 'Covered', status: 'active' }); const c = await make('coverage', { member_id: m.id, payer_id: plan.id, status: 'active', last_verified_on: '2026-06-03', last_verified_result: 'Active' });
    const check = (on: string, status: string, more: Record<string, unknown> = {}) => make('eligibility_check', { member_id: m.id, payer_id: plan.id, run_at: `${on}T18:00:00Z`, status, active: status === 'active' ? true : status === 'inactive' ? false : null, method: 'manual_portal', ...more });
    const seen = async () => { const x = await read(c.id, 'coverage'); return [x.last_verified_on, x.last_check_id]; };
    await check('2026-06-01', 'active'); expect(await seen()).toEqual(['2026-06-03', null]); const a = await check('2026-06-05', 'active'); expect(await seen()).toEqual(['2026-06-05', a.id]);
    await check('2026-06-08', 'error'); await check('2026-06-09', 'active', { test_check: true }); expect(await seen()).toEqual(['2026-06-05', a.id]);
    const b = await check('2026-06-10', 'inactive'); expect(await seen()).toEqual(['2026-06-10', b.id]); await change('eligibility_check', b.id, { replaced_by_id: a.id }); expect(await seen()).toEqual(['2026-06-05', a.id]);
  });
});
