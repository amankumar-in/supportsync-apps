// DRAFT, not to be joined yet: walks one made-up member over the real routes and prints each answer. Works from the referral to the sent claim.
// Next: answer the optional assessment questions as "not asked" (the `unanswered` list), sign in again before the payment day (the second day() signs in too soon after the clock moves), then payment, return file, website, closing,
// and turn each printed answer into a check that the same fact reads the same on the record, the lists, Home, reports, the website and the plan file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-1!';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('journey', () => {
  let app: any; let db: any; let engine: any; let clock: any; const who: Record<string, { id: string; headers: any }> = {}; const x: Record<string, any> = {};
  const call = async (as: string, method: string, path: string, payload?: unknown): Promise<{ s: number; b: any }> => { const r = await app.inject({ method, url: path, headers: who[as]!.headers, ...(payload === undefined ? {} : { payload }) }); let b: any; try { b = r.json(); } catch { b = r.body; } if (b?.code === 'identity_needed') { await app.inject({ method: 'POST', url: '/api/security/signing/check', headers: who[as]!.headers, payload: { secret: PASS } }); return call(as, method, path, payload); } return { s: r.statusCode, b }; };
  const ok = async (as: string, method: string, path: string, payload?: unknown) => { const r = await call(as, method, path, payload); if (r.s >= 300) throw new Error(`${as} ${method} ${path}: ${r.s} ${JSON.stringify(r.b).slice(0, 900)}`); return r.b; };
  const act = (as: string, name: string, input: unknown) => ok(as, 'POST', `/api/actions/${name}`, input);
  const show = (n: string, v: unknown, len = 1500) => console.log(`## ${n}`, JSON.stringify(v)?.slice(0, len));
  const day = async (iso: string) => { clock.setClockOffset(new Date(iso).getTime() - Date.now()); for (const k of Object.keys(who)) { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${k}@${x.slug}.test`, password: PASS } }); who[k]!.headers = { cookie: [r.headers['set-cookie']].flat().map((c: any) => String(c).split(';')[0]).join('; '), 'x-agency-id': x.agency }; } };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: '/tmp/zz-journey' });
    app = await (await import('../../src/app.js')).buildApp({ logger: false, pluginTimeout: 120_000 }); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    (await import('../../src/modules/casework/engine.js')).installCasework?.();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-way-${Date.now()}`;
    const a = await createAgency({ name: 'ZZTEST Way Agency', slug, legalName: 'ZZTEST Way Agency Inc', npi: '1234567893', timezone: 'America/Los_Angeles' }); x.agency = a.id;
    for (const [k, role, name] of [['admin', 'agency_admin', 'Avery Admin'], ['intake', 'intake_coordinator', 'Ines Intake'], ['cm', 'care_manager', 'Casey Caremanager'], ['sup', 'supervisor', 'Sam Supervisor'], ['bill', 'billing_specialist', 'Blake Biller']] as const) {
      const id = await addUserToAgency({ agencyId: a.id, roleId: a.roles[role]!, name, email: `${k}@${slug}.test`, password: PASS });
      who[k] = { id, headers: {} };
    }
    x.slug = slug; await day('2026-11-04T17:00:00Z');
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });
  it('runs', async () => {
    x.program = (await ok('admin', 'POST', '/api/o/program', { name: 'Enhanced Care Management', type: 'ecm', status: 'active' })); show('program', x.program, 300);
    x.payer = (await ok('admin', 'POST', '/api/o/payer', { name: 'ZZTEST Health Plan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZ9' })); show('payer', x.payer, 300);
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(x.agency); const make = (o: string, d: any) => engine.createRecord(sys, o, { ...d, [Symbol.for('supportsync.system_write')]: true }, { system: true });
    await make('staff_credential', { subject: 'staff', user_id: who.cm!.id, type: 'certification', name: 'Community health worker certificate', issue_date: '2020-01-01', expiry_date: '2030-12-31', verification_status: 'verified' });
    await db.query(`update o_staff_profile set staff_classification = 'non_clinical', npi = '1497758544', supervisor_id = $3 where agency_id = $1 and user_id = $2`, [x.agency, who.cm!.id, who.sup!.id]);
    const provider = await make('billing_provider', { legal_name: 'ZZTEST Way Agency Inc', npi: '1234567893', tax_id: '123456789', taxonomy: '251B00000X', street: '100 Test Street', city: 'Santa Maria', state: 'CA', zip: '93454-1234', phone: '8055550100', is_default: true });
    const contract = await make('payer_contract', { name: 'ZZTEST ECM contract', payer_id: x.payer.id, program_id: x.program.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: true, claim_form: '837p', terms_confirmed: true, filing_rule: 'months_after_service_month', filing_months: 6, dispute_days: 180, correction_days: 30, claim_grouping: 'member_month' });
    for (const [m1, m2] of [['U2', null], ['U2', 'GQ'], ['U8', null], ['U8', 'GQ']]) await make('rate', { contract_id: contract.id, service_code: 'G9012', modifier_1: m1, modifier_2: m2, staff_classification: 'non_clinical', payment_basis: 'per_unit', amount: 25, effective_from: '2026-01-01', telehealth: m2 === 'GQ', outreach: m1 === 'U8', contract_clause: 'Fictional rate' });
    const register = await import('../../src/modules/billing/route-register.js'); const ctxs = await import('../../src/modules/reports/store.js'); const one = (await ctxs.ctxForUser(x.agency, who.admin!.id))!; const two = (await ctxs.ctxForUser(x.agency, who.bill!.id))!;
    await db.query(`update agency set settings = settings || $2::jsonb where id = $1`, [x.agency, JSON.stringify({ billing: { autoPost: true, edi: { senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } })]);
    const route: any = (await register.listRoutes(one)).routes.find((r: any) => r.payer_id === x.payer.id && r.transaction === 'claims_out') ?? await register.addRoute(one, { payer_id: x.payer.id, transaction: 'claims_out', route_type: 'direct_edi' });
    await register.saveRoute(one, route.id, { route_type: 'direct_edi', owner_user_id: one.user.id, backup_user_id: two.user.id, enrollment_evidence: 'ZZTEST letter', agreement_reference: 'ZZTEST TPA-1', test_evidence: 'ZZTEST test accepted', payer_identifiers: 'Submitter ZZTESTSENDER' });
    for (const step of register.ONBOARDING) await register.setOnboardingStep(one, route.id, { key: step.key, done: true, on: '2026-01-20', reference: 'ZZTEST file' }); await register.approveRoute(two, route.id);
    const hospital = await make('organization', { name: 'ZZTEST Hospital', type: 'hospital' });
    x.ref = await ok('intake', 'POST', '/api/o/referral', { direction: 'in', status: 'new', origin: 'hospital', program_id: x.program.id ?? x.program.record?.id, payer_id: x.payer.id ?? x.payer.record?.id, received_at: clock.now().toISOString(), person_first_name: 'Zztest', person_last_name: 'Way', person_dob: '1980-02-02', person_cin: '91234567A', person_phone: '8055550123', person_address: '200 Sample Ave, Santa Maria, CA 93454', person_language: 'english', referral_date: '2026-11-03', populations: ['avoidable_utilization'], referrer_phone: '8055550124', reason: 'Two hospital stays', referrer_name: 'ZZ Social Worker', member_aware: 'yes', arrived_by: 'Fax', referral_type: 'community', referrer_relationship: 'Discharge planner', source_organization_id: hospital.id }); show('ref', x.ref);
    const id = x.ref.id ?? x.ref.record.id;
    const memberId = (await ok('intake', 'POST', `/api/intake/referrals/${id}/claim`, {}), await ok('intake', 'POST', `/api/intake/referrals/${id}/member`, { create: true })).member_id; x.m = memberId;
    show('elig', await call('intake', 'POST', '/api/eligibility/manual', { memberId, payerId: x.payer.id, serviceDate: '2026-11-04', result: 'active', source: 'portal', checkedOn: '2026-11-04', coverageStart: '2026-01-01', evidenceNote: 'ZZTEST plan portal shows active', evidenceReference: 'ZZ-1' }), 900);
    show('cov', (await call('admin', 'POST', '/api/o/coverage/query', { filters: [{ field: 'member_id', op: 'eq', value: memberId }] })).b, 1800);
    show('accept', await call('intake', 'POST', `/api/intake/referrals/${id}/accept`, { otherProgram: 'no', careManagerId: who.cm!.id }), 600);
    show('case', (await call('cm', 'GET', `/api/members/${memberId}/case`)).b, 3500);
    show('auth', (await call('cm', 'GET', `/api/members/${memberId}/authorization`)).b, 2500);
    show('contact', await call('cm', 'POST', `/api/members/${memberId}/contact`, { method: 'phone', outcome: 'reached', minutes: 15, agreed: 'yes', comment: 'ZZTEST agreed' }), 900);
    const ep = (await ok('cm', 'GET', `/api/members/${memberId}/case`)).episode; x.ep = ep.id;
    show('pof', (await call('sup', 'PATCH', `/api/o/episode/${ep.id}`, { populations_confirmed: ['avoidable_utilization'], populations_evidence: 'ZZTEST two hospital stays', backup_care_manager_id: who.sup!.id })), 300);
    const bd = 'zzb'; const form = [['member_id', memberId], ['category', 'consent']].map(([k, v]) => `--${bd}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') + `--${bd}\r\nContent-Disposition: form-data; name="file"; filename="signed.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\r\n--${bd}--\r\n`;
    const up = await app.inject({ method: 'POST', url: '/api/documents/upload', headers: { ...who.cm!.headers, 'content-type': `multipart/form-data; boundary=${bd}` }, payload: form }); show('up', up.json(), 700); const docId = up.json().results[0].document.id;
    show('consent', await call('cm', 'POST', '/api/clinical/consents', { member_id: memberId, episode_id: ep.id, type: 'ascmi_ab133', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, choices: { SUD_PART2: 'Yes', HOUSING: 'Yes' }, contact_choice: 'Text only', contact_phone: '8055550123', signers: ['member'], determined_by: who.cm!.id, method: 'written', document_id: docId, signed_on: '2026-11-04' }), 700);
    show('request', await call('cm', 'POST', `/api/members/${memberId}/authorization/request`, { route: 'portal', reference: 'ZZ-REQ-1', unitsRequested: 100, overrideReason: 'ZZTEST plan takes the request without the referral form' }), 900);
    const auth = (await ok('cm', 'GET', `/api/members/${memberId}/authorization`)); show('current', auth.current, 1500);
    show('decision', await call('cm', 'POST', `/api/authorizations/${auth.current?.id}/decision`, { decision: 'approved', decisionOn: '2026-11-04', planReference: 'W1000001', startDate: '2026-11-04', endDate: '2027-11-03', unitsAuthorized: 100, evidenceSource: 'portal' }), 900);
    await day('2026-11-05T19:00:00Z');
    
    const ev = await call('cm', 'POST', '/api/calendar/events', { event: { title: 'ZZTEST home visit', kind: 'appointment', member_id: memberId, episode_id: ep.id, staff_id: who.cm!.id, start_at: '2026-11-05T18:00:00Z', end_at: '2026-11-05T18:45:00Z', timezone: 'America/Los_Angeles', status: 'scheduled', location_type: 'member_home' } }); show('event', ev, 900); const evId = ev.b.id ?? ev.b.event?.id;
    for (const st of ['confirm', 'check_in', 'complete']) show('status ' + st, await call('cm', 'POST', `/api/calendar/events/${evId}/status`, { action: st }), 400);
    const n = await call('cm', 'POST', `/api/calendar/events/${evId}/note`, {}); show('note', n, 3500); x.note = n.b.id ?? n.b.note?.id ?? n.b.note_id;
    show('elig2', await call('intake', 'POST', '/api/eligibility/manual', { memberId, payerId: x.payer.id, serviceDate: '2026-11-05', result: 'active', source: 'portal', checkedOn: '2026-11-05', evidenceNote: 'ZZTEST plan portal shows active', evidenceReference: 'ZZ-2' }), 200);
    show('draft', await call('cm', 'PATCH', `/api/clinical/notes/${x.note}/draft`, { patch: { start_time: '10:00', end_time: '10:38', core_services: ['coordination'], narrative: 'ZZTEST talked about housing and the clinic visit.', plan: 'Call the clinic.', diagnosis_code: 'Z59.00' } }), 200);
    show('sign', await call('cm', 'POST', `/api/clinical/notes/${x.note}/sign`, {}), 700);
    show('enroll', await call('cm', 'POST', '/api/actions/confirm_enrollment', { episode_id: ep.id }), 700);
    const r = await call('cm', 'POST', '/api/clinical/responses', { formKey: 'ecm_comprehensive_assessment', memberId, episodeId: ep.id }); x.resp = r.b.response.id;
    const areas = ['physical', 'oral', 'behavioral', 'substance', 'medications', 'cognitive', 'palliative', 'food', 'transportation', 'income', 'legal', 'functional', 'social', 'caregiver', 'safety'];
    const answers = { ...r.b.response.answers, assessment_type: 'initial', method: 'in_person', member_priorities: 'A home', housing_situation: 'shelter', housing_need: 'yes', housing_summary: 'Sleeps in a shelter', ltss_before: 'yes', ltss_before_on: '2026-10-05', ltss_before_where: 'ZZTEST plan assessment, on file', strengths: 'Cooks well', member_goals: 'A place of my own', assessor_summary: 'ZZTEST housing first', ...Object.fromEntries(areas.map((a) => [`${a}_need`, 'no'])) };
    show('complete', await call('cm', 'POST', `/api/clinical/responses/${x.resp}/complete`, { answers }), 2500);
    show('sign resp', await call('cm', 'POST', `/api/clinical/responses/${x.resp}/sign`, {}), 1200);
    const p = await call('cm', 'POST', '/api/actions/propose_care_plan', { episode_id: ep.id, from: 'assessment' }); show('propose', p, 1200);
    const goals = (p.b.goals ?? []).map(({ key: _k, sources: _s, others: _o, ...g }: any) => g);
    const made = await call('cm', 'POST', '/api/actions/start_care_plan', { episode_id: ep.id, goals, no_need: (p.b.no_need ?? []).map((q: any) => q.domain), started_from: p.b.made_from }); show('plan', made, 900); x.plan = made.b.care_plan_id;
    show('problems', made.b.plan?.problems);
    show('submit', await call('cm', 'POST', `/api/clinical/care-plans/${x.plan}/submit`, { reviewerId: who.sup!.id }), 900);
    show('approve', await call('sup', 'POST', `/api/clinical/care-plans/${x.plan}/review`, { decision: 'approved' }), 900);
    show('case', (await call('cm', 'GET', `/api/members/${memberId}/case`)).b, 1500);
    const lines = (await call('bill', 'POST', '/api/o/service_line/query', { filters: [{ field: 'member_id', op: 'eq', value: memberId }] })).b.records; show('lines', lines?.map((l: any) => [l.number, l.status, l.hold_reasons, l.hold_detail, l.service_code, l.units, l.charge, l.balance, l.is_outreach, l.authorization_id]));
    const ready = lines.filter((l: any) => l.status === 'ready').map((l: any) => l.id); x.line = ready[0];
    show('member', (await call('cm', 'GET', `/api/o/member/${memberId}`)).b, 9000);
    show('address', await call('cm', 'PATCH', `/api/o/member/${memberId}`, { street: '200 Sample Ave', city: 'Santa Maria', state: 'CA', zip: '93454', sex_at_birth: 'F' }), 100);
    const b = await call('bill', 'POST', '/api/billing/claims/build', { lineIds: ready }); show('scrub', b.b.claims?.[0]?.scrub_results ?? b); x.claim = b.b.claims?.[0];
    show('approve claim', await call('admin', 'POST', `/api/billing/claims/${x.claim.id}/approve`, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' }), 400);
    const batch = await call('bill', 'POST', '/api/billing/batches', { claimIds: [x.claim.id] }); show('batch', batch, 500); show('transmit', await call('bill', 'POST', `/api/billing/batches/${batch.b.id ?? batch.b.batch?.id}/transmit`, {}), 700);
    const line = lines.find((l: any) => l.id === x.line);
    const era = ['ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261118*0900*^*00501*000000101*0*T*:~', 'GS*HP*953865941*ZZTESTSENDER*20261118*0900*101*X*005010X221A1~', 'ST*835*0001~', 'BPR*I*60*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*20261118~', 'TRN*1*EFT-1*1953865941~', 'DTM*405*20261117~', 'N1*PR*ZZTEST HEALTH PLAN~', 'REF*2U*ZZ9~', 'N1*PE*ZZTEST WAY AGENCY*XX*1234567893~', 'LX*1~',
      `CLP*${x.claim.number}*1*75*60*0*MC*PCN-1*11*1~`, 'SVC*HC:G9012:U2*75*60**3~', 'DTM*472*20261105~', 'CAS*CO*45*5~', `REF*6R*${line.number}~`, 'SE*0*0001~', 'GE*1*101~', 'IEA*1*000000101~'].join('\n');
    await day('2026-11-18T19:00:00Z');
    show('835', await call('bill', 'POST', '/api/billing/edi/parse', { content: era, fileName: 'zz.835', payerId: x.payer.id, post: true }), 1500);
    show('claim after', (({ status, balance, total_paid, total_adjusted }: any) => ({ status, balance, total_paid, total_adjusted }))((await call('bill', 'GET', `/api/o/claim/${x.claim.id}`)).b));
    show('profile', await call('admin', 'POST', '/api/exchange/profiles', { name: 'ZZTEST files', payerId: x.payer.id }), 300);
    const out = await call('admin', 'POST', '/api/exchange/outbound', { kind: 'ECM_RTF', payerId: x.payer.id, periodStart: '2026-11-01', periodEnd: '2026-11-30' }); show('rtf', out, 500); x.file = out.b.id ?? out.b.file?.id;
    show('rtf rows', (await call('admin', 'GET', `/api/exchange/files/${x.file}/rows`)).b, 4000);
    show('closing', await call('cm', 'POST', `/api/episodes/${ep.id}/closing`, {}), 1500);
    show('build', await call('bill', 'POST', '/api/billing/claims/build', { lineIds: ready }), 1500);
  });
});
