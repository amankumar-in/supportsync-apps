// The status history of a plan's referral to the agency: dated entries by named people, only after the plan's decision;
// the plan's denial closes the loop; a correction keeps the first entry. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('referral status history', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let use: typeof import('../../src/modules/casework/auth-use.js'); let auth: typeof import('../../src/modules/casework/authorization.js'); let lines: typeof import('../../src/modules/billing/lines.js');
  let admin: Ctx; let cm: Ctx; let sup: Ctx; let bill: Ctx; let plan: string; let ecm: string; let n = 0;
  const at = (day: string) => clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now());
  const make = async (object: string, v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(admin, object, v); const read = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const act = async (ctx: Ctx, name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const person = async () => { n += 1; const m = await make('member', { first_name: 'Zztest', last_name: `Auth${n}`, date_of_birth: '1980-01-02', cin: `9${String(200_000 + n)}5A`, care_manager_id: cm.user.id, status: 'active' }); await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: `9${String(200_000 + n)}5A`, effective_date: '2026-01-01', rank: 1, status: 'active' }); const e = await make('episode', { member_id: m.id, program_id: ecm, payer_id: plan, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: sup.user.id, engagement_status: 'accepted', engagement_status_date: '2026-11-25', populations_confirmed: ['homeless_adult'], populations_evidence: 'ZZTEST shelter letter' }); return { member: m.id, episode: e.id }; };
  const authorization = (p: { member: string; episode: string }, v: Record<string, unknown>) => make('authorization', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, type: 'initial', status: 'approved', plan_reference: 'W1234567', ...v });
  const service = async (p: { member: string; episode: string }, day: string, units = 1) => { const note = await make('note', { member_id: p.member, episode_id: p.episode, program_id: ecm, type: 'care_coordination', service_date: day, narrative: 'ZZTEST' }); const l = await make('service_line', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, note_id: note.id, service_date: day, service_code: 'G9012', modifier_1: 'U2', units, status: 'held' }); return lines.recheckLine(admin, l.id); };
  const flags = (member: string) => db.query<{ id: string; state: string; why: string; authorization_id: string | null; service_line_id: string }>(`select id, state, why, authorization_id, service_line_id from o_auth_flag where agency_id = $1 and member_id = $2 order by service_date`, [admin.agency.id, member]);
  const reasons = async (id: string) => JSON.stringify((await read('service_line', id)).hold_reasons ?? []);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await import('../../src/modules/intake/loop.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); use = await import('../../src/modules/casework/auth-use.js'); auth = await import('../../src/modules/casework/authorization.js'); lines = await import('../../src/modules/billing/lines.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); at('2026-12-20');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-loop-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Authorizations Agency', slug }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p); return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx; };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); sup = await staff('Sol Reyes', 'supervisor'); bill = await staff('Bo Lind', 'billing_specialist');
    plan = (await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' })).id; ecm = (await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id;
    const contract = await make('payer_contract', { payer_id: plan, program_id: ecm, name: 'ZZTEST contract', status: 'active', effective_from: '2026-01-01', auth_required: true, terms_confirmed: true, unit_rule: 'encounter' }); await make('rate', { contract_id: contract.id, service_code: 'G9012', modifier_1: 'U2', payment_basis: 'per_unit', amount: 75, effective_from: '2026-01-01' });
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  const refer = async (member: string, v: Record<string, unknown> = {}) => (await make('referral', { direction: 'in', status: 'in_review', program_id: ecm, payer_id: plan, member_id: member, referral_date: '2026-11-02', received_at: '2026-11-02T18:00:00Z', person_first_name: 'Zztest', person_last_name: 'Loop', ...v })).id;
  const view = (id: string) => act(cm, 'get_referral_loop', { referral_id: id }); const record = (id: string, status: string, on: string, closure_reason?: string) => act(cm, 'record_referral_status', { referral_id: id, status, on, closure_reason });
  const state = async (id: string) => { const r = await read('referral', id); return [r.loop_status, String(r.loop_status_date ?? '').slice(0, 10), r.loop_closure_reason]; };

  it('takes no status before the plan decides, then keeps each one on its own date', async () => {
    at('2026-12-20'); const p = await person(); const id = await refer(p.member);
    await expect(record(id, 'accepted', '2026-11-05')).rejects.toThrow('needs the plan’s authorization'); expect((await view(id)).suggestion).toBeNull();
    await authorization(p, { decision_on: '2026-11-10', start_date: '2026-11-10', end_date: '2027-05-09' }); expect(await view(id)).toMatchObject({ tracked: true, decision: { needed: true, on: '2026-11-10' }, suggestion: { status: 'pending', on: '2026-11-10' } });
    await expect(record(id, 'accepted', '2026-11-05')).rejects.toThrow('before the plan’s authorization decision'); await expect(record(id, 'accepted', '2026-12-21')).rejects.toThrow('future');
    await record(id, 'accepted', '2026-11-11'); await expect(record(id, 'outreach_initiated', '2026-11-10')).rejects.toThrow('earlier than the previous entry'); await expect(record(id, 'outreach_initiated', '2026-11-12', '1')).rejects.toThrow('applies only to Declined'); await record(id, 'outreach_initiated', '2026-11-12');
    await expect(record(id, 'loop_closed', '2026-12-01')).rejects.toThrow('reason'); await expect(act(cm, 'record_referral_status', { referral_id: id, status: 'loop_closed', on: '2026-12-01', closure_reason: '7' })).rejects.toThrow(); await record(id, 'loop_closed', '2026-12-01', '3');
    expect((await view(id)).entries.map((e: any) => [e.status, e.on_date, e.by_name])).toEqual([['accepted', '2026-11-11', 'Ana Ortiz'], ['outreach_initiated', '2026-11-12', 'Ana Ortiz'], ['loop_closed', '2026-12-01', 'Ana Ortiz']]); expect(await state(id)).toEqual(['loop_closed', '2026-12-01', '3']); await expect(record(id, 'accepted', '2026-12-02')).rejects.toThrow('closed');
  });

  it('tracks a referral to the justice-involved ECM program like any ECM referral', async () => {
    const reentry = (await make('program', { name: 'ZZTEST Reentry ECM', type: 'reentry', status: 'active' })).id; const p = await person();
    const id = await refer(p.member, { program_id: reentry, needs_authorization: false });
    expect(await view(id)).toMatchObject({ tracked: true });
  });

  it('corrects the latest entry with a reason and keeps the first one', async () => {
    const p = await person(); const id = await refer(p.member, { needs_authorization: false }); await record(id, 'accepted', '2026-11-04'); await record(id, 'declined', '2026-11-06', '2'); const [first, last] = (await view(id)).entries;
    await expect(act(cm, 'correct_referral_status', { entry_id: first.id, status: 'accepted', on: '2026-11-03', reason: 'Wrong day' })).rejects.toThrow('latest entry first'); await act(cm, 'correct_referral_status', { entry_id: last.id, status: 'outreach_initiated', on: '2026-11-06', reason: 'Wrong status chosen' });
    const after = (await view(id)).entries; expect(after).toHaveLength(3); expect(after.filter((e: any) => e.replaced).map((e: any) => e.id)).toEqual([last.id]); expect(after.find((e: any) => e.corrects_id === last.id)).toMatchObject({ status: 'outreach_initiated', correction_reason: 'Wrong status chosen' }); expect(await state(id)).toEqual(['outreach_initiated', '2026-11-06', null]);
    await expect(act(cm, 'correct_referral_status', { entry_id: last.id, status: 'accepted', on: '2026-11-06', reason: 'Again' })).rejects.toThrow('already corrected');
  });

  it('takes the plan’s answer from staff, a dismissed suggestion stays away, and a closed referral is followed by a linked one', async () => {
    at('2026-12-20'); const p = await person(); const id = await refer(p.member); const said = (status: string, over: object = {}) => act(cm, 'record_plan_authorization_status', { object: 'referral', referral_id: id, status, received_on: '2026-11-12', source: 'Plan letter', ...over });
    await expect(said('approved')).rejects.toThrow('Decision date is required'); await said('under_review'); expect((await view(id)).decision.on).toBeNull(); await said('approved', { decision_on: '2026-11-11' }); const v = await view(id); expect(v.decision).toMatchObject({ on: '2026-11-11', denied: false }); expect(v.lines.map((l: any) => l.status)).toEqual(['approved', 'under_review']);
    await expect(act(cm, 'dismiss_referral_suggestion', { referral_id: id, key: v.suggestion.key, reason: '' })).rejects.toThrow(); await act(cm, 'dismiss_referral_suggestion', { referral_id: id, key: v.suggestion.key, reason: 'Already accepted by phone' }); expect((await view(id)).suggestion).toBeNull();
    await act(cm, 'record_plan_inquiry', { object: 'referral', referral_id: id, on: '2026-12-16', method: 'phone' }); expect((await view(id)).duties.find((d: any) => d.key === 'inquiry')).toMatchObject({ due: '2026-12-17', state: 'overdue' });
    await expect(act(cm, 'create_linked_referral', { referral_id: id, reason: 'New need' })).rejects.toThrow('still open'); await record(id, 'loop_closed', '2026-12-01', '5'); const made = await act(cm, 'create_linked_referral', { referral_id: id, reason: 'New need' }); expect(await read('referral', made.referral_id)).toMatchObject({ re_referral_of_id: id, member_id: p.member, status: 'new', loop_status: null }); expect((await view(id)).next.map((x: any) => x.id)).toEqual([made.referral_id]);
    const q = await person(); const second = await refer(q.member); await act(cm, 'record_plan_authorization_status', { object: 'referral', referral_id: second, status: 'denied', received_on: '2026-11-12', decision_on: '2026-11-11', source: 'Plan letter', denial_reason: 'Not eligible' }); expect(await state(second)).toEqual(['loop_closed', '2026-11-11', '7']);
  });
  it('asks once a day about what the plan owes and marks what nobody touched, and leaves Sobering Centers out', async () => {
    at('2026-12-20'); const p = await person(); const id = await refer(p.member); const { loopUpkeep } = await import('../../src/modules/intake/loop.js'); await loopUpkeep(admin); await loopUpkeep(admin); expect((await read('referral', id)).stale_since).toBeTruthy();
    expect(await db.query(`select subject, assignee_id is not null as somebody from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `referral:${id}:plan_decision`])).toEqual([{ subject: expect.stringContaining('Ask the plan for its authorization decision'), somebody: true }]);
    const sober = (await make('program', { name: 'ZZTEST Sobering', type: 'cs', status: 'active', services_offered: ['Sobering Centers'] })).id; expect(await view(await refer(p.member, { program_id: sober }))).toEqual({ tracked: false });
  });

  it('records how staff told a plan that takes no return file, once and with proof', async () => {
    at('2026-12-20'); const p = await person(); const id = await refer(p.member, { needs_authorization: false }); await record(id, 'accepted', '2026-11-04'); await engine.updateRecord(admin, 'payer', plan, { status_route: 'fax' }, { system: true }); const loop = await import('../../src/modules/intake/loop.js'); const file = { kind: 'ECM_RTF', payerId: plan, periodStart: '2026-11-01' };
    const [e] = (await view(id)).entries; expect(await view(id)).toMatchObject({ tell: { by_hand: true, route: 'fax' } }); const told = (over: object) => act(cm, 'record_referral_status_told', { entry_ids: [e.id], via: 'fax', on: '2026-11-05', ...over }); await expect(told({})).rejects.toThrow('Proof is required'); await expect(told({ reference: '1', on: '2026-11-03' })).rejects.toThrow('before the status date'); await expect(told({ reference: '1', on: '2026-12-21' })).rejects.toThrow('future');
    expect(await told({ reference: 'FAX-9' })).toEqual({ recorded: 1 }); await expect(told({ reference: '2' })).rejects.toThrow('already told'); expect((await view(id)).entries[0]).toMatchObject({ reported_via: 'fax', reported_ref: 'FAX-9', reported_by: 'Ana Ortiz' }); await expect(act(cm, 'correct_referral_status', { entry_id: e.id, status: 'accepted', on: '2026-11-05', reason: 'Wrong day' })).rejects.toThrow('already told');
    // The plan starts to take the file: what was told by hand stays out of it, what was not told yet goes in, and nothing more is told by hand.
    await record(id, 'outreach_initiated', '2026-11-12'); await record(id, 'loop_closed', '2026-11-20', '3'); expect((await act(cm, 'list_referral_loop_work', {})).rows.find((r: any) => r.id === id)).toMatchObject({ tell: 2 }); await engine.updateRecord(admin, 'payer', plan, { status_route: 'return_file' }, { system: true });
    const next = (await view(id)).entries[1]; await expect(act(cm, 'record_referral_status_told', { entry_ids: [next.id], via: 'fax', reference: '3' })).rejects.toThrow('monthly return file'); expect((await loop.entriesToReport(admin.agency.id, [id], '2026-11-30', file)).get(id)!.map((x) => x.status)).toEqual(['outreach_initiated', 'loop_closed']); await engine.updateRecord(admin, 'payer', plan, { status_route: null }, { system: true });
  });

  it('closes the loop when the plan denies, and never puts that on the return file', async () => {
    const p = await person(); const id = await refer(p.member); const a = await authorization(p, { status: 'submitted', start_date: null, end_date: null }); await engine.updateRecord(admin, 'authorization', a.id, { status: 'denied', decision_on: '2026-11-20', denial_reason: 'ZZTEST not eligible' }, { system: true });
    await expect.poll(() => state(id)).toEqual(['loop_closed', '2026-11-20', '7']); expect((await view(id)).entries).toMatchObject([{ source: 'plan', closure_reason: '7' }]); const loop = await import('../../src/modules/intake/loop.js');
    expect((await loop.entriesToReport(admin.agency.id, [id], '2026-11-30', { kind: 'ECM_RTF', payerId: plan, periodStart: '2026-11-01' })).size).toBe(0);
  });

  it('suggests the next status from the work on file, and a person records it', async () => {
    const p = await person(); await authorization(p, { decision_on: '2026-11-10', start_date: '2026-11-10', end_date: '2027-05-09' }); const id = await refer(p.member); await db.query(`update o_referral set status = 'converted', decided_at = '2026-11-11T18:00:00Z', episode_id = $2 where id = $1`, [id, p.episode]); await engine.updateRecord(admin, 'episode', p.episode, { referral_id: id }, { system: true });
    expect((await view(id)).suggestion).toMatchObject({ status: 'accepted', on: '2026-11-11' }); expect(await act(cm, 'accept_suggested_referral_statuses', { referral_ids: [id] })).toEqual({ recorded: 1, skipped: [] });
    await make('outreach_attempt', { member_id: p.member, episode_id: p.episode, attempted_at: '2026-11-13T18:00:00Z', method: 'phone', outcome: 'reached', staff_id: cm.user.id }); expect((await view(id)).suggestion).toMatchObject({ status: 'outreach_initiated', on: '2026-11-13' });
    const s = await service(p, '2026-12-03'); expect((await view(id)).suggestion).toMatchObject({ status: 'outreach_initiated' }); await db.query(`update o_note set status = 'signed' where id = $1`, [String((await read('service_line', s.id)).note_id)]);
    expect((await view(id)).suggestion).toMatchObject({ status: 'loop_closed', closure_reason: '1', on: '2026-12-03' }); expect((await act(cm, 'list_referral_loop_work', {})).rows.find((r: any) => r.id === id)).toMatchObject({ status: 'accepted', waiting: false }); expect(await act(cm, 'accept_suggested_referral_statuses', { referral_ids: [id] })).toMatchObject({ recorded: 1 }); expect(await state(id)).toEqual(['loop_closed', '2026-12-03', '1']);
  });
});
