// Programs by health plan: rules with their source, contracted services, deliveries, transfers, release from custody, county referrals and what they send. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('programs and health plans', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: import('../../src/lib/context.js').Ctx; let second: import('../../src/lib/context.js').Ctx; let act: (name: string, input: unknown, as?: any) => Promise<any>; let today: string; let n = 0;
  const id: Record<string, string> = {}; const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
  const make = async (object: string, data: Record<string, unknown>, hooks = true): Promise<any> => engine.createRecord(ctx, object, data, hooks ? {} : { system: true, skipHooks: true, incomplete: true });
  const read = (o: string, x: unknown): Promise<any> => engine.getRecord(ctx, o, String(x), { system: true });
  const person = async (more: Record<string, unknown> = {}) => { n += 1; return make('member', { first_name: 'ZZTEST', last_name: `Plan${n}`, date_of_birth: '1980-01-01', county: 'santa_barbara', ...more }); };
  const caseIn = async (program: string, more: Record<string, unknown> = {}) => { const m = await person(); return make('episode', { member_id: m.id, program_id: id[program], payer_id: id.plan, stage: 'outreach', care_manager_id: ctx.user.id, ...more }, false); };
  const tasks = (key: string) => db.query<{ subject: string; status: string; due: string | null }>(`select subject, status, to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and source_key like $2 and deleted_at is null order by created_at`, [ctx.agency.id, key]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-programs-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Programs by plan', slug, timezone: 'America/Los_Angeles' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const user = async (role: string, name: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!; ctx = await user('agency_admin', 'Avery Admin'); second = await user('supervisor', 'Sam Supervisor');
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, as = ctx) => runAction(as, name, input); today = (await import('../../src/lib/agency-date.js')).agencyToday(ctx);
    for (const type of ['ecm', 'cs', 'ccm', 'chw', 'capts', 'reentry']) id[type] = (await make('program', { name: `ZZTEST ${type}`, type }, false)).id;
    id.plan = (await make('payer', { name: 'ZZTEST Plan A', type: 'medi_cal_mcp' }, false)).id; id.other = (await make('payer', { name: 'ZZTEST Plan B', type: 'medi_cal_mcp' }, false)).id; id.county = (await make('payer', { name: 'ZZTEST County', type: 'county' }, false)).id;
    id.contract = (await make('payer_contract', { name: 'ZZTEST contract', payer_id: id.plan, effective_from: '2026-01-01', status: 'active' }, false)).id; id.paper = (await make('document', { name: 'ZZTEST county letter.pdf' }, false)).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  describe('rules', () => {
    it('starts from the published value as not confirmed, and only for the program it was published for', async () => {
      const ecm = await act('view_program_rules', { program_id: id.ecm, payer_id: id.plan }); expect(ecm.rules.find((r: any) => r.key === 'outreach_attempts')).toMatchObject({ value: '3', confirmed: false, from: 'start', sourceLabel: 'TV' });
      const cs = await act('view_program_rules', { program_id: id.cs, payer_id: id.plan }); expect(cs.rules.find((r: any) => r.key === 'outreach_attempts')).toMatchObject({ value: null, text: 'Not known' }); expect(cs.rules.some((r: any) => r.key === 'monthly_contacts')).toBe(false);
    });
    it('confirms a value only with its document, keeps each plan apart, and keeps the old value when a new one follows later', async () => {
      await expect(act('set_program_rule', { program_id: id.ecm, payer_id: id.plan, rule_key: 'outreach_attempts', value: '5', confirmed: true })).rejects.toThrow(/Source document/); await expect(act('set_program_rule', { program_id: id.ecm, rule_key: 'outreach_attempts', value: 'many' })).rejects.toThrow(/whole number/);
      await expect(act('set_program_rule', { program_id: id.ecm, rule_key: 'chw_warn_units', value: '9' })).rejects.toThrow(/does not belong/);
      await act('set_program_rule', { program_id: id.ecm, payer_id: id.plan, rule_key: 'outreach_attempts', value: '5', confirmed: true, source_document: 'ZZTEST Contract', source_page: '12' });
      const { ruleFor } = await import('../../src/modules/programs/rules.js'); const at = (payer: string, on: string) => ruleFor(db.query as any, ctx.agency.id, { program_id: id.ecm, payer_id: payer }, 'outreach_attempts', on);
      expect(await at(id.plan!, today)).toMatchObject({ value: '5', confirmed: true, from: 'plan', source: 'ZZTEST Contract, 12', confirmed_by: ctx.user.id }); expect(await at(id.other!, today)).toMatchObject({ value: '3', from: 'start' });
      const later = addDays(today, 30); await act('set_program_rule', { program_id: id.ecm, payer_id: id.plan, rule_key: 'outreach_attempts', value: '6', confirmed: true, source_document: 'ZZTEST Amendment', effective_from: later });
      expect((await at(id.plan!, addDays(later, -1)))!.value).toBe('5'); expect((await at(id.plan!, later))!.value).toBe('6');
    });
    it('the outreach minimum of a case follows its plan, and different methods count where the plan asks for them', async () => {
      const e = await caseIn('ecm'); const { onOutreach } = await import('../../src/modules/casework/engine.js'); const call = async (method: string) => onOutreach(ctx, await make('outreach_attempt', { member_id: e.member_id, episode_id: e.id, attempted_at: `${addDays(today, -2)}T18:00:00Z`, method, outcome: 'no_answer' }, false));
      await call('phone'); expect(await read('episode', e.id)).toMatchObject({ outreach_attempts_required: 5, outreach_minimum_met: false }); for (const m of ['phone', 'phone', 'phone', 'in_person']) await call(m); expect((await read('episode', e.id)).outreach_minimum_met).toBe(true);
      await act('set_program_rule', { program_id: id.ecm, payer_id: id.plan, rule_key: 'outreach_methods', value: '3' }); await call('phone'); expect((await read('episode', e.id)).outreach_minimum_met).toBe(false); await call('mail'); expect((await read('episode', e.id)).outreach_minimum_met).toBe(true);
    });
  });

  describe('contracted services', () => {
    it('refers out what no contract names, and never takes the plan’s list for a contract', async () => {
      await make('program_service', { service: 'housing_navigation', payer_id: id.plan, mode: 'referral_only', offer: 'offered', offer_text: 'Yes', offer_source: 'ZZTEST election list', offer_date: '2026-10-01' }); const { serviceAnswer } = await import('../../src/modules/programs/services.js');
      const ask = (more: Record<string, unknown> = {}) => serviceAnswer(db.query as any, ctx.agency.id, { service: 'housing_navigation', programType: 'cs', payer_id: id.plan!, county: 'santa_barbara', on: today, ...more } as any); expect(await ask()).toMatchObject({ ok: false, why: expect.stringContaining('can be referred out') });
      await expect(make('program_service', { service: 'housing_navigation', payer_id: id.plan, mode: 'direct', effective_from: '2026-01-01', contract_evidence: 'Exhibit B' })).rejects.toThrow(/Contract is required/); await expect(make('program_service', { service: 'housing_navigation', payer_id: id.other, mode: 'direct', contract_id: id.contract, effective_from: '2026-01-01', contract_evidence: 'Exhibit B' })).rejects.toThrow(/another payer/);
      await make('program_service', { service: 'housing_navigation', payer_id: id.plan, mode: 'direct', counties: ['santa_barbara'], contract_id: id.contract, contract_evidence: 'Exhibit B', effective_from: '2026-01-01' });
      expect(await ask()).toMatchObject({ ok: true }); expect((await ask({ county: 'ventura' })).why).toContain('county'); expect((await ask({ county: null })).why).toContain('not recorded'); expect((await ask({ on: '2025-12-31' })).why).toContain('not in effect'); expect((await ask({ payer_id: id.other })).ok).toBe(false);
    });
    it('blocks an authorization without the contract, asks for the units, and keeps the Community Supports standing in step', async () => {
      const e = await caseIn('cs', { service_key: 'respite' }); await expect(make('authorization', { member_id: e.member_id, episode_id: e.id, payer_id: id.plan, program_id: id.cs, status: 'draft' })).rejects.toThrow(/contract record is needed/);
      const ok = await caseIn('cs', { service_key: 'housing_navigation' }); const a = await make('authorization', { member_id: ok.member_id, episode_id: ok.id, payer_id: id.plan, program_id: id.cs, status: 'draft', type: 'community_supports' });
      await expect(engine.updateRecord(ctx, 'authorization', a.id, { status: 'approved', decision_on: today })).rejects.toThrow(/Units approved/); const m = await person(); const fresh = await make('episode', { member_id: m.id, program_id: id.cs, payer_id: id.plan, service_key: 'housing_navigation', stage: 'referral' }); expect(fresh.cs_status).toBe('pending');
      await expect(make('episode', { member_id: m.id, program_id: id.ecm, payer_id: id.plan, service_key: 'housing_navigation', stage: 'referral' })).rejects.toThrow(/another program/);
    });
    it('a delivery says what was given with its evidence; a canceled one leaves the need open without units', async () => {
      const e = await caseIn('cs', { service_key: 'housing_navigation' }); const base = { member_id: e.member_id, episode_id: e.id, delivered_on: today };
      await expect(make('service_delivery', { ...base, quantity: 2, unit: 'visit' })).rejects.toThrow(/Evidence/); await expect(make('service_delivery', { ...base, delivered_on: addDays(today, 1), quantity: 1, unit: 'visit', evidence: 'x' })).rejects.toThrow(/future/);
      const d = await make('service_delivery', { ...base, quantity: 2, unit: 'visit', cost: 80, evidence: 'ZZTEST two landlord visits' }); expect(d).toMatchObject({ service: 'housing_navigation', need_open: false });
      const c = await make('service_delivery', { ...base, outcome: 'cancelled', quantity: 3, unit: 'visit', reason: 'ZZTEST landlord canceled' }); expect(c).toMatchObject({ need_open: true }); expect(c.quantity ?? null).toBeNull();
      const { housingUse } = await import('../../src/modules/programs/deliveries.js'); expect(await housingUse(ctx, String(e.member_id))).toMatchObject([{ service: 'housing_navigation', entries: 1, quantity: [{ unit: 'visit', amount: 2 }], cost: 80 }]);
    });
  });

  it('a transfer waits for the plan’s written acceptance, never leaves two live cases, and a refusal keeps the first', async () => {
    const e = await caseIn('ecm', { stage: 'enrolled', enrolled_on: '2026-08-01' }); await expect(make('episode', { member_id: e.member_id, program_id: id.ccm, payer_id: id.plan, stage: 'referral' })).rejects.toThrow(/can’t have both/);
    const ask = (x: any) => act('request_program_transfer', { episode_id: x.id, to_program_id: id.ccm, reason: 'ZZTEST needs less', owner_user_id: ctx.user.id }); const t = await ask(e); await expect(ask(e)).rejects.toThrow(/already open/);
    await expect(act('decide_program_transfer', { transfer_id: t.id, accepted: true, reference: 'ZZTEST letter', effective_on: addDays(today, -1) })).rejects.toThrow(/past/); const later = await act('decide_program_transfer', { transfer_id: t.id, accepted: true, reference: 'ZZTEST letter', effective_on: addDays(today, 5) }); expect(later.status).toBe('accepted'); expect((await read('episode', e.id)).stage).toBe('enrolled');
    await db.query(`update o_care_transfer set effective_on = $2 where id = $1`, [t.id, today]); const { runDueTransfers } = await import('../../src/modules/programs/transfers.js'); expect(await runDueTransfers()).toBeGreaterThan(0); const done = await read('care_transfer', t.id); expect(done.status).toBe('done');
    const live = await db.query<{ type: string }>(`select p.type from o_episode e join o_program p on p.id = e.program_id where e.member_id = $1 and e.stage <> 'closed' and e.deleted_at is null`, [e.member_id]); expect(live).toEqual([{ type: 'ccm' }]); expect(await read('episode', done.to_episode_id)).toMatchObject({ prior_episode_id: e.id });
    const f = await caseIn('ecm', { stage: 'enrolled', enrolled_on: '2026-08-01' }); const no = await ask(f); expect(await act('decide_program_transfer', { transfer_id: no.id, accepted: false, reference: 'ZZTEST call', reason: 'ZZTEST not eligible' })).toMatchObject({ status: 'restored' }); expect((await read('episode', f.id)).stage).toBe('enrolled'); expect(await tasks(`transfer:${no.id}:review`)).toHaveLength(1);
  });

  it('counts the meetings after a release from the release date, only with pre-release services, and never moves them back', async () => {
    const e = await caseIn('ecm'); const stay = await make('custody_stay', { member_id: e.member_id, facility_name: 'ZZTEST County Jail', facility_type: 'jail', booked_on: addDays(today, -90), expected_release_on: addDays(today, 20), source: 'ZZTEST facility call' }); expect(String(stay.handoff_due).slice(0, 10)).toBe(addDays(today, 6)); await expect.poll(async () => (await tasks(`custody:${stay.id}:handoff`)).length).toBe(1);
    await expect(make('custody_stay', { member_id: e.member_id, facility_name: 'ZZTEST Prison', facility_type: 'prison', source: 'x' })).rejects.toThrow(/already says/);
    const out = await engine.updateRecord(ctx, 'custody_stay', stay.id, { released_on: addDays(today, -10), notice_received_on: addDays(today, -1) }); expect(out).toMatchObject({ status: 'released' }); expect(out.first_meeting_due ?? null).toBeNull(); await expect.poll(async () => (await tasks(`custody:${stay.id}:prerelease`)).length).toBe(1);
    const yes = await engine.updateRecord(ctx, 'custody_stay', stay.id, { prerelease_services: 'yes' }); expect([yes.first_meeting_due, yes.second_meeting_due].map((x) => String(x).slice(0, 10))).toEqual([addDays(today, -8), addDays(today, -3)]); expect(yes.recovery_due ?? null).toBeNull(); await expect.poll(async () => (await read('episode', e.id)).prerelease_services).toBe('yes');
    await act('set_program_rule', { program_id: id.ecm, payer_id: id.plan, rule_key: 'reentry_notice_recovery_days', value: '2', confirmed: true, source_document: 'ZZTEST agreement' }); const again = await engine.updateRecord(ctx, 'custody_stay', stay.id, { notes: 'ZZTEST' }); expect(String(again.recovery_due).slice(0, 10)).toBe(addDays(today, 1)); expect(String(again.first_meeting_due).slice(0, 10)).toBe(addDays(today, -8));
    await expect(engine.updateRecord(ctx, 'custody_stay', stay.id, { status: 'in_custody' })).rejects.toThrow(/new record/); expect((await make('custody_stay', { member_id: e.member_id, facility_name: 'ZZTEST County Jail', facility_type: 'jail', source: 'x' })).id).not.toBe(stay.id); expect((await read('episode', e.id)).stage).toBe('outreach');
  });

  describe('county referrals', () => {
    let m: any; let r: any; let sessions: string[] = [];
    it('is used only after a person compared it with the original, and a change is a new version', async () => {
      m = await person(); r = await make('county_authorization', { program_id: id.capts, payer_id: id.county, service: 'parenting_class', source: 'ZZTEST county email', received_at: new Date().toISOString(), referral_number: 'ZZ-1', people: 'One parent', start_date: addDays(today, -60), end_date: addDays(today, 60), units: 3 }); expect(r).toMatchObject({ status: 'received', version: 1 }); expect(r.contact_due ?? null).toBeNull();
      await expect(act('verify_county_referral', { id: r.id, member_id: m.id, confirmed: ['service', 'people', 'dates', 'units'] })).rejects.toThrow(/original document/); await engine.updateRecord(ctx, 'county_authorization', r.id, { document_id: id.paper }); await expect(act('verify_county_referral', { id: r.id, member_id: m.id, confirmed: ['service', 'people'] })).rejects.toThrow(/dates, units/);
      const v = await act('verify_county_referral', { id: r.id, member_id: m.id, confirmed: ['service', 'people', 'dates', 'units'] }); expect(v.episode_id).toBeTruthy(); await expect(engine.updateRecord(ctx, 'county_authorization', r.id, { units: 30 })).rejects.toThrow(/new version/);
    });
    it('keeps attendance, units and the invoice apart, and a no-show uses nothing until the contract says so', async () => {
      const cal = await make('calendar', { name: 'ZZTEST classes', type: 'team' }, false); const roll = (attendance: string | null, more = {}) => [{ member_id: m.id, status: 'enrolled', attendance, added_at: new Date().toISOString(), ...more }];
      for (const [k, a] of [[-20, 'attended'], [-10, 'absent'], [-5, 'attended'], [-70, 'attended']] as const) sessions.push((await make('calendar_event', { title: `ZZTEST class ${k}`, kind: 'appointment', calendar_id: cal.id, is_group: true, program_id: id.capts, start_at: `${addDays(today, k)}T19:00:00Z`, end_at: `${addDays(today, k)}T20:00:00Z`, status: 'completed', roster: roll(a, a === 'attended' ? { evidence: 'signature' } : {}) }, false)).id);
      const v = await act('view_county_ledger', { id: r.id }); expect(v).toMatchObject({ authorized: 3, used: 0, remaining: 3 }); const line = (x: string) => v.sessions.find((s: any) => s.event_id === x); expect(line(sessions[0]!)).toMatchObject({ suggested: 1, units: null, invoice: null }); expect(line(sessions[1]!)).toMatchObject({ suggested: 0, why: 'Contract rule not confirmed' }); expect(line(sessions[3]!).outside_dates).toBe(true);
      const set = (event_id: string, more: object) => act('set_county_session', { id: r.id, event_id, ...more }); expect(await set(sessions[0]!, { units: 1 })).toEqual({ used: 1, remaining: 2 }); expect((await act('view_county_ledger', { id: r.id })).sessions.find((s: any) => s.event_id === sessions[0]).invoice).toBeNull();
      await set(sessions[0]!, { invoice: true }); await expect(set(sessions[2]!, { units: 9 })).rejects.toThrow(/2 units left/); await expect(set(sessions[3]!, { invoice: true })).rejects.toThrow(/outside/); await set(sessions[3]!, { units: 1 }); expect(await tasks(`county:${r.id}:outside:%`)).toHaveLength(1);
    });
    it('an extension adds nothing until the county approves, and the units go on counting', async () => {
      await act('request_county_extension', { id: r.id, units: 4 }); expect(Number((await read('county_authorization', r.id)).units)).toBe(3); const { version_id } = await act('record_county_extension_answer', { id: r.id, approved: true, reference: 'ZZTEST county letter', document_id: id.paper }); expect((await read('county_authorization', r.id)).status).toBe('active');
      await act('verify_county_referral', { id: version_id, confirmed: ['service', 'people', 'dates', 'units'] }); expect((await read('county_authorization', r.id)).status).toBe('superseded'); const view = await act('view_county_referral', { id: version_id }); expect(view.ledger).toMatchObject({ authorized: 7, used: 2, remaining: 5 }); expect(view.versions).toHaveLength(2); r = view.record;
    });
    it('puts three outputs on the schedule of required reports, with the figures from the sessions', async () => {
      expect((await act('start_county_reports', { program_id: id.capts, payer_id: id.county })).made).toBe(3); expect((await act('start_county_reports', { program_id: id.capts, payer_id: id.county })).made).toBe(0); const { figuresFor, figureRows } = await import('../../src/modules/reports/required-figures.js'); const span = { from: addDays(today, -30), to: today, payerId: id.county! };
      expect(await figuresFor(ctx, 'county_attendance', span)).toMatchObject({ attended: 2, signed: 2, unsigned: 0, missed: 1 }); expect(await figuresFor(ctx, 'county_invoice', span)).toMatchObject({ lines: 1, participants: 1 }); expect(await figuresFor(ctx, 'county_progress', span)).toMatchObject({ participants: 1, attended: 2, missed: 1 }); expect(await figureRows(ctx, 'county_invoice', 'lines', span)).toHaveLength(1);
      const list = await act('list_required_reports', {}); expect(list.due.filter((x: any) => x.goes_to === 'ZZTEST County').every((x: any) => x.confirmed === false)).toBe(true);
    });
    it('closes with the agency’s checklist and does not start the units again', async () => {
      await expect(act('close_county_referral', { id: r.id, done: [] })).rejects.toThrow(/Still open/); const { closing } = await act('view_county_referral', { id: r.id }); await act('close_county_referral', { id: r.id, done: closing }); expect(await read('county_authorization', r.id)).toMatchObject({ status: 'closed', units_used: 2 }); await expect(act('set_county_session', { id: r.id, event_id: sessions[2], units: 1 })).rejects.toThrow(/closed/);
    });
    it('hides domestic violence groups from people without the permission, and never mixes the two', async () => {
      const x = await person(); const dv = await make('county_authorization', { member_id: x.id, program_id: id.capts, payer_id: id.county, service: 'dv_survivor', source: 'ZZTEST', received_at: new Date().toISOString(), referral_number: 'ZZ-2', people: 'One', start_date: today, end_date: addDays(today, 60), units: 5, document_id: id.paper }); await act('verify_county_referral', { id: dv.id, confirmed: ['service', 'people', 'dates', 'units'] });
      await expect(engine.getRecord(second, 'county_authorization', dv.id)).rejects.toThrow(); const { dvContactProblem, dvGroupProblem } = await import('../../src/modules/programs/county.js'); expect(await dvGroupProblem(db.query as any, ctx.agency.id, [x.id], 'dv_accountability')).toContain('never mixed'); expect(await dvGroupProblem(db.query as any, ctx.agency.id, [x.id], 'dv_survivor')).toBeNull();
      expect(await dvContactProblem(db.query as any, ctx.agency.id, x.id, today)).toContain('Safe contact'); await act('confirm_safe_contact', { id: dv.id, safe: true }); expect(await dvContactProblem(db.query as any, ctx.agency.id, x.id, today)).toBeNull();
    });
  });

  it('a denial or a transition starts the closing with its origin, and a closed case takes only amendments', async () => {
    const e = await caseIn('ecm', { stage: 'enrolled', enrolled_on: '2026-08-01', engagement_status: 'accepted' }); const a = await make('authorization', { member_id: e.member_id, episode_id: e.id, payer_id: id.plan, program_id: id.ecm, status: 'denied', decision_on: today }, false); const out = await act('close_after_denial', { authorization_id: a.id, reason: 'ZZTEST the plan will not change it' }); expect(out.path).toBe(`/closing/${e.id}`);
    const { closingView } = await import('../../src/modules/casework/closing.js'); expect((await closingView(ctx, String(e.id))).closing).toMatchObject({ status: 'in_progress', dhcs_reason: '13', started_from: expect.stringContaining('was denied') });
    const f = await caseIn('ecm', { stage: 'enrolled', enrolled_on: '2026-08-01' }); const t = await make('transition_event', { member_id: f.member_id, episode_id: f.id, type: 'plan_change', admit_date: today, source: 'staff' }, false); const moved = await act('decide_after_transition', { transition_id: t.id, ends: true, reason: 'ZZTEST now with another plan', new_payer_id: id.other }); expect((await read('referral', moved.referral_id))).toMatchObject({ payer_id: id.other, member_id: f.member_id }); expect(await read('transition_event', t.id)).toMatchObject({ case_decision: 'ends' });
    await db.query(`update o_episode set stage = 'closed', closed_on = $2, closure_reason = '9' where id = $1`, [f.id, today]); await expect(engine.updateRecord(ctx, 'episode', f.id, { summary: 'ZZTEST changed' })).rejects.toThrow(/Add amendment/); await engine.updateRecord(ctx, 'episode', f.id, { plan_notice_learned_on: today });
    await act('amend_closed_episode', { episode_id: f.id, text: 'ZZTEST late letter', reason: 'It came after closing' }); const { amendmentsOf } = await import('../../src/modules/casework/amendments.js'); expect(await amendmentsOf(ctx.agency.id, f.id)).toMatchObject([{ text: 'ZZTEST late letter', by: 'Avery Admin' }]);
    const back = await make('episode', { member_id: f.member_id, program_id: id.ecm, payer_id: id.plan, stage: 'referral' }); expect(back.prior_episode_id).toBe(f.id);
  });

  it('says on the case what the program and plan still leave open, and asks once at 21 and once for a missing workflow', async () => {
    const e = await caseIn('ecm', { stage: 'enrolled', enrolled_on: addDays(today, -100), backup_care_manager_id: null }); const { caseOverview } = await import('../../src/modules/casework/overview.js'); const o = await caseOverview(ctx, String(e.member_id)); expect(o.program).toMatchObject({ type: 'ecm', contacts: { least: 3, average: 0, low: true }, outreach: { attempts: 5, confirmed: true } }); expect(o.holds.map((h) => h.reason)).toEqual(expect.arrayContaining(['No backup care manager.', 'Plan not verified: coverage has not been checked.']));
    const born = addDays(today, 40); const young = await person({ date_of_birth: `${Number(born.slice(0, 4)) - 21}${born.slice(4)}` }); const y = await make('episode', { member_id: young.id, program_id: id.ecm, payer_id: id.plan, stage: 'enrolled', care_manager_id: ctx.user.id }, false); const { askAtAge21 } = await import('../../src/modules/programs/milestones.js'); await askAtAge21(ctx.agency.id); await askAtAge21(ctx.agency.id); expect(await tasks(`episode:${y.id}:age21`)).toHaveLength(1);
    const m1 = await person(); const m2 = await person(); for (const m of [m1, m2]) await make('episode', { member_id: m.id, program_id: id.reentry, payer_id: id.plan, stage: 'referral' }); await expect.poll(async () => (await tasks(`program:${id.reentry}:%`)).length).toBe(1);
  });
});
