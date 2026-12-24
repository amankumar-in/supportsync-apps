// Prescribing end to end with fictional people: the agency records its agreements, a nurse prepares, the prescriber approves,
// the medication list says the same, pharmacy requests are answered, and a controlled substance needs two people, the right
// DEA registration and a second factor.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RxInput } from '../../src/modules/rx/service.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('prescribing', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let rx: typeof import('../../src/modules/rx/service.js'); let settings: typeof import('../../src/modules/rx/settings.js'); let prescribers: typeof import('../../src/modules/rx/prescribers.js'); let net: typeof import('../../src/modules/rx/network.js'); let reports: typeof import('../../src/modules/rx/reports.js'); let views: typeof import('../../src/modules/rx/views.js'); let favorites: typeof import('../../src/modules/rx/favorites.js'); let print: typeof import('../../src/modules/rx/print.js');
  let admin: Ctx; let boss: Ctx; let doctor: Ctx; let other: Ctx; let nurse: Ctx; let worker: Ctx; let agencyId: string; let member: string; let second: string; let site: string; let pharmacy: string; let first: string;
  const get = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const task = async (key: string) => (await db.query<{ status: string; assignee_id: string }>(`select status, assignee_id from o_task where agency_id = $1 and source_key = $2 order by created_at desc limit 1`, [agencyId, key]))[0];
  const base = (over: Partial<RxInput> = {}): RxInput => ({ member_id: member, prescriber_id: doctor.user.id, name: 'Zztestolol', strength: '10 mg', dose_amount: 1, dose_unit: 'tablet', route: 'by_mouth', frequency: 'daily', quantity: 30, quantity_unit: 'tablet', days_supply: 30, refills: 2, ...over });
  const signing = (fresh = true) => ({ fresh, verifyCode: async (code: string) => code === '123456' });
  const approve = (ctx: Ctx, id: string, over: Partial<{ route: string; override_reason: string; code: string }> = {}, s = signing()) => rx.approveRx(ctx, id, { route: 'print', ...over }, s);
  const listLines = (m: string) => db.query<{ id: string; name: string; dose: string; frequency: string; prescriber: string; pharmacy: string; erx_reference: string; status: string }>(`select id, name, dose, frequency, prescriber, pharmacy, erx_reference, status from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null order by name`, [agencyId, m]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    rx = await import('../../src/modules/rx/service.js'); settings = await import('../../src/modules/rx/settings.js'); prescribers = await import('../../src/modules/rx/prescribers.js'); net = await import('../../src/modules/rx/network.js'); reports = await import('../../src/modules/rx/reports.js'); views = await import('../../src/modules/rx/views.js'); favorites = await import('../../src/modules/rx/favorites.js'); print = await import('../../src/modules/rx/print.js');
    const { buildApp } = await import('../../src/app.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-rx-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Rx Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]); const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has(p), ip: '', userAgent: '' } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin'); boss = await person('Boss', 'supervisor'); doctor = await person('Doctor', 'prescriber'); other = await person('Other', 'prescriber'); nurse = await person('Nurse', 'nurse'); worker = await person('Worker', 'care_manager');
    clock.setClockOffset(new Date('2026-10-05T16:00:00Z').getTime() - Date.now());
    const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true }).then((r) => r.id);
    const license = await make('staff_credential', { subject: 'staff', user_id: doctor.user.id, type: 'professional_license', name: 'ZZTEST physician license', license_type: 'physician', license_standing: 'licensed', expiry_date: '2028-01-31' }); await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [license]);
    member = await make('member', { first_name: 'Zztest', last_name: 'Adult', date_of_birth: '1980-01-01', street: '1 Example Street', city: 'Exampleville', care_manager_id: worker.user.id });
    second = await make('member', { first_name: 'Zztest', last_name: 'Second', date_of_birth: '1990-01-01', care_manager_id: worker.user.id });
    site = await make('site', { name: 'ZZTEST North office', state: 'CA' });
    pharmacy = await make('rx_pharmacy', { name: 'ZZTEST Pharmacy', fax: '(805) 555-0100', zip: '93454', open_24_hours: true });
  }, 180_000);
  afterAll(async () => { net?.setNetwork(net.noNetwork); clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('is off until the contract and business associate agreement are on record', async () => {
    await expect(rx.prepareRx(nurse, base())).rejects.toThrow(/Prescribing is off/);
    await engine.createRecord(admin, 'allergy', { member_id: member, allergen: 'Penicillin', reaction: 'rash' }, { system: true });
    await expect(settings.saveRxSettings(boss, { on: true })).rejects.toThrow(/administrator/);
    await expect(settings.saveRxSettings(admin, { on: true, vendor_name: 'ZZTEST vendor', vendor_certification: 'Certified', contract_signed_on: '2026-09-01' })).rejects.toThrow(/Business associate/);
    expect(await settings.saveRxSettings(admin, { on: true, vendor_name: 'ZZTEST vendor', vendor_certification: 'Certified', contract_signed_on: '2026-09-01', baa_signed_on: '2026-09-01' })).toMatchObject({ on: true });
    expect(admin.can('rx.prescribe')).toBe(false); expect(nurse.can('rx.prepare')).toBe(true); expect(worker.can('rx.prepare')).toBe(false);
  });

  it('lets an agent prepare and only the named prescriber approve, in their own session', async () => {
    await expect(rx.prepareRx(worker, base())).rejects.toThrow(/role/);
    await expect(rx.prepareRx(nurse, base({ prescriber_id: nurse.user.id }))).rejects.toThrow(/prescriber/);
    await expect(rx.prepareRx(nurse, base({ refills: 13 }))).rejects.toThrow(/0 to 12/);
    await expect(rx.prepareRx(nurse, base({ frequency: null }))).rejects.toThrow(/Directions/);
    const r = await rx.prepareRx(nurse, base({ pharmacy_id: pharmacy, pharmacy_note: 'Blister pack please', earliest_fill_on: '2026-10-06', daw: true })); first = r.id;
    expect(r).toMatchObject({ status: 'pending', directions: '1 tablet, by mouth, once a day', daw: true });
    expect(await task(`prescription:${r.id}:approve`)).toMatchObject({ assignee_id: doctor.user.id });
    await expect(approve(nurse, r.id)).rejects.toThrow(/role/); await expect(approve(other, r.id)).rejects.toThrow(/own session/);
    await expect(approve(doctor, r.id, { route: 'electronic' })).rejects.toThrow(/not connected/);
    await expect(engine.updateRecord(admin, 'prescription', r.id, { quantity: 90 })).rejects.toThrow(/cannot be changed/); await expect(engine.deleteRecord(admin, 'prescription', r.id)).rejects.toThrow(/can’t be deleted/);
    const signed = await approve(doctor, r.id);
    expect(signed).toMatchObject({ status: 'signed', prescriber_name: 'Zztest Doctor', route_chosen: 'print', second_factor_at: null });
    expect(await task(`prescription:${r.id}:approve`)).toMatchObject({ status: 'done' });
    expect(await listLines(member)).toMatchObject([{ name: 'Zztestolol', dose: '10 mg, 1 tablet', frequency: 'once a day', prescriber: 'Zztest Doctor', pharmacy: 'ZZTEST Pharmacy', erx_reference: signed.number, status: 'active' }]);
    expect((await print.prescriptionPdf(admin, signed)).subarray(0, 4).toString()).toBe('%PDF');
    expect(await rx.recordDelivery(nurse, r.id, { method: 'print', to: 'the member' })).toMatchObject({ status: 'printed' });
  });

  it('is signed only by somebody whose license may prescribe', async () => {
    const r = await rx.prepareRx(nurse, base({ name: 'Zztestazole', prescriber_id: other.user.id })); await expect(approve(other, r.id)).rejects.toThrow(/license with prescriptive authority. No professional license/);
    const id = (await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: other.user.id, type: 'professional_license', name: 'ZZTEST counselor license', license_type: 'lpcc', license_standing: 'licensed', expiry_date: '2028-01-31' }, { system: true })).id; await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [id]);
    await expect(approve(other, r.id)).rejects.toThrow(/Licensed Professional Clinical Counselor isn’t an accepted license type for this/); await db.query(`update o_staff_credential set license_type = 'np' where id = $1`, [id]); expect(await approve(other, r.id)).toMatchObject({ status: 'signed' });
  });

  it('returns a prescription to the preparer with a reason', async () => {
    const r = await rx.prepareRx(nurse, base({ name: 'Zztestamine' }));
    await expect(rx.returnRx(doctor, r.id, ' ')).rejects.toThrow(/Reason/);
    expect(await rx.returnRx(doctor, r.id, 'Change the dose')).toMatchObject({ status: 'draft', return_reason: 'Change the dose' });
    expect(await rx.updateRx(nurse, r.id, base({ name: 'Zztestamine', dose_amount: 2 }))).toMatchObject({ directions: '2 tablets, by mouth, once a day' });
    expect(await rx.submitRx(nurse, r.id)).toMatchObject({ status: 'pending' });
    expect(await rx.cancelRx(nurse, r.id, { reason: 'Not needed' })).toMatchObject({ status: 'cancelled' });
  });

  it('asks for a reason past an allergy or a duplicate, and adds to the chart without sending', async () => {
    const r = await rx.prepareRx(doctor, base({ name: 'Penicillin V' }));
    await expect(approve(doctor, r.id, { route: 'chart' })).rejects.toThrow(/Allergy on the chart: Penicillin/);
    expect(await approve(doctor, r.id, { route: 'chart', override_reason: 'Tolerated last year' })).toMatchObject({ status: 'on_chart', override_reason: 'Tolerated last year' });
    const again = await rx.prepareRx(nurse, base({ name: 'Penicillin V' }));
    expect((again.warnings as Array<{ kind: string }>).map((w) => w.kind).sort()).toEqual(['allergy', 'duplicate']);
    await rx.cancelRx(doctor, again.id, { reason: 'Entered twice' });
  });

  it('keeps one member’s records together', async () => {
    const [line] = await listLines(member);
    await expect(rx.prepareRx(nurse, base({ member_id: second, medication_id: line!.id }))).rejects.toThrow(/another member/);
    await expect(rx.recordRequest(nurse, { member_id: second, kind: 'renewal', prescription_id: first, prescriber_id: doctor.user.id, received_on: '2026-10-05', received_how: 'phone', message: 'Renew' })).rejects.toThrow(/another member/);
    await expect(rx.renewMedications(nurse, { member_id: second, medication_ids: [line!.id], prescriber_id: doctor.user.id })).rejects.toThrow(/another member/);
  });

  it('works the pharmacy request queue: approve, deny with a reason, replace', async () => {
    const line = (await listLines(member)).find((l) => l.name === 'Zztestolol')!;
    const ask = () => rx.recordRequest(nurse, { member_id: member, kind: 'renewal', medication_id: line.id, prescriber_id: doctor.user.id, received_on: '2026-10-05', received_how: 'fax', message: 'Refills used up' });
    const q = await ask(); expect(await task(`rx_request:${q.id}:answer`)).toMatchObject({ assignee_id: doctor.user.id });
    const renewal = await rx.answerWithPrescription(doctor, q.id, false); expect(renewal).toMatchObject({ status: 'pending', request_id: q.id, replaces_id: first });
    await approve(doctor, renewal.id);
    expect(await get('rx_request', q.id)).toMatchObject({ status: 'approved', result_id: renewal.id });
    expect((await listLines(member)).filter((l) => l.name === 'Zztestolol')).toHaveLength(1);

    const denied = await ask(); await expect(rx.denyRequest(nurse, denied.id, 'No')).rejects.toThrow(/prescriber/);
    expect(await rx.denyRequest(doctor, denied.id, 'Visit first')).toMatchObject({ status: 'denied', deny_reason: 'Visit first' });
    expect(await task(`rx_request:${denied.id}:tell_pharmacy`)).toMatchObject({ status: 'open' });
    await expect(rx.denyRequest(doctor, denied.id, 'Again')).rejects.toThrow(/already answered/);

    const change = await ask(); const draft = await rx.answerWithPrescription(doctor, change.id, true); expect(draft.status).toBe('draft');
    await rx.updateRx(doctor, draft.id, { ...rx.inputFrom(draft) as RxInput, strength: '20 mg' });
    await approve(doctor, draft.id);
    expect(await get('rx_request', change.id)).toMatchObject({ status: 'replaced' });
  });

  it('renews chosen current medications in one step', async () => {
    const lines = await listLines(member);
    await engine.createRecord(admin, 'medication', { member_id: member, name: 'Zztest vitamin', source: 'member' }, { system: true });
    const vitamin = (await listLines(member)).find((l) => l.name === 'Zztest vitamin')!;
    const done = await rx.renewMedications(nurse, { member_id: member, medication_ids: [lines.find((l) => l.name === 'Zztestolol')!.id, vitamin.id], prescriber_id: doctor.user.id });
    expect(done.prepared).toHaveLength(1); expect(done.without).toEqual(['Zztest vitamin']);
    await rx.cancelRx(doctor, done.prepared[0]!.id, { reason: 'Not yet due' });
  });

  it('saves favorites and agency order sets', async () => {
    await expect(favorites.saveFavorite(nurse, { prescription_id: first, name: 'Set', set_name: 'Intake' })).rejects.toThrow(/manages prescribing/);
    await favorites.saveFavorite(doctor, { prescription_id: first, name: 'My usual' });
    await favorites.saveFavorite(boss, { prescription_id: first, name: 'Start', set_name: 'Intake' });
    expect((await views.searchDrugs(doctor, { q: 'zzt' })).results.map((r) => r.name).sort()).toEqual(['My usual', 'Start']);
    expect((await views.searchDrugs(nurse, { q: 'zzt' })).results.map((r) => r.name)).toEqual(['Start']);
    expect((await views.searchDrugs(nurse, { q: 'zz' })).results).toEqual([]);
    const made = await favorites.prepareOrderSet(nurse, { member_id: second, prescriber_id: doctor.user.id, set_name: 'Intake' });
    expect(made.records).toMatchObject([{ name: 'Zztestolol', status: 'pending', member_id: second, pharmacy_id: null }]);
    await rx.setMemberPharmacy(nurse, { member_id: second, pharmacy_id: pharmacy });
    expect((await views.forMember(nurse, second)).pharmacies).toMatchObject([{ name: 'ZZTEST Pharmacy', is_primary: true }]);
  });

  it('refuses a controlled substance until two people granted access, the registration matches and a second factor passed', async () => {
    const controlled = await rx.prepareRx(nurse, base({ name: 'Zztestadone', controlled_schedule: '2', refills: 0, site_id: site }));
    await expect(rx.prepareRx(nurse, base({ name: 'Zztestadone', controlled_schedule: '2', refills: 1 }))).rejects.toThrow(/Schedule II/);
    await expect(approve(doctor, controlled.id, { code: '123456' })).rejects.toThrow(/access has not been granted/);
    await expect(prescribers.setUpAccess(doctor, { user_id: doctor.user.id, proofed_on: '2026-10-01', proofed_by: 'ZZTEST proofing' })).rejects.toThrow(/role/);
    const access = await prescribers.setUpAccess(admin, { user_id: doctor.user.id, proofed_on: '2026-10-01', proofed_by: 'ZZTEST proofing' });
    await expect(prescribers.grantAccess(admin, access.id)).rejects.toThrow(/second person/);
    await expect(prescribers.grantAccess(boss, access.id)).rejects.toThrow(/two-step/);
    await db.query(`update "user" set two_factor_enabled = true where id = $1`, [doctor.user.id]);
    expect(await prescribers.grantAccess(boss, access.id)).toMatchObject({ status: 'active', granted_by: boss.user.id });
    await expect(approve(doctor, controlled.id, { code: '123456' })).rejects.toThrow(/No DEA registration/);
    await engine.createRecord(admin, 'staff_credential', { user_id: doctor.user.id, type: 'dea', name: 'DEA', identifier: 'ZZ0000001', site_id: site, expiry_date: '2027-01-01' }, { system: true });
    await engine.createRecord(admin, 'staff_credential', { user_id: doctor.user.id, type: 'professional_license', name: 'License', identifier: 'ZZLIC', state: 'CA', expiry_date: '2027-01-01' }, { system: true });
    await expect(approve(doctor, controlled.id, { code: '123456' })).rejects.toThrow(/DEA has not been verified/);
    await db.query(`update o_staff_credential set verification_status = 'verified' where agency_id = $1 and user_id = $2 and type = 'dea'`, [admin.agency.id, doctor.user.id]);
    await db.query(`update o_staff_credential set verification_status = 'verified' where agency_id = $1 and user_id = $2 and type = 'professional_license'`, [admin.agency.id, doctor.user.id]);
    await expect(approve(doctor, controlled.id, { code: '123456' }, signing(false))).rejects.toMatchObject({ code: 'identity_needed' });
    await expect(approve(doctor, controlled.id)).rejects.toThrow(/Authenticator code/);
    await expect(approve(doctor, controlled.id, { code: '000000' })).rejects.toThrow(/Incorrect code/);
    expect(await approve(doctor, controlled.id, { code: '123456' })).toMatchObject({ status: 'signed', dea_number: 'ZZ0000001', license_number: 'ZZLIC' });
  });

  it('writes several Schedule II prescriptions with earliest fill dates', async () => {
    const out = await rx.prepareSeries(nurse, base({ name: 'Zztestidate', controlled_schedule: '2', refills: 0, site_id: site }), [{ days_supply: 30, quantity: 30, earliest_fill_on: null }, { days_supply: 30, quantity: 30, earliest_fill_on: '2026-11-03' }]);
    expect(out.map((r) => [r.series_no, r.refills, r.status])).toEqual([[1, 0, 'pending'], [2, 0, 'pending']]);
    expect(new Set(out.map((r) => r.series_id)).size).toBe(1);
    await expect(rx.updateRx(doctor, out[1]!.id, { ...rx.inputFrom(out[1]!) as RxInput, days_supply: 90 })).rejects.toThrow(/90 days/);
  });

  it('records the monitoring database check and reports controlled prescribing to the prescriber', async () => {
    const [row] = await db.query<{ id: string }>(`select id from o_prescription where agency_id = $1 and name = 'Zztestadone' and status = 'signed'`, [agencyId]);
    expect(await rx.recordPdmpCheck(doctor, row!.id, 'No other prescriber')).toMatchObject({ pdmp_checked_by: doctor.user.id });
    const report = await reports.controlledReport(doctor, { from: '2026-10-05', to: '2026-10-05' });
    expect(report.prescriptions.map((p) => p.name)).toContain('Zztestadone 10 mg');
    expect((await reports.controlledReport(doctor, { from: '2026-10-05', to: '2026-10-05', incidents_only: true })).events.map((e) => e.kind).sort()).toEqual(['second_factor_failed', 'sign_refused', 'sign_refused', 'sign_refused']);
    await expect(reports.controlledReport(other, { from: '2026-10-05', to: '2026-10-05', prescriber_id: doctor.user.id })).rejects.toThrow(/own/);
    await expect(reports.controlledReport(nurse, { from: '2026-10-05', to: '2026-10-05' })).rejects.toThrow(/own/);
    clock.setClockOffset(new Date('2026-10-06T16:00:00Z').getTime() - Date.now());
    await reports.runRxDay(agencyId); await reports.runRxDay(agencyId);
    expect(await task(`rx_incident:2026-10-05:${doctor.user.id}`)).toMatchObject({ assignee_id: doctor.user.id });
    clock.setClockOffset(new Date('2026-10-05T16:00:00Z').getTime() - Date.now());
  });

  it('lists a failed transmission until it is sent another way, and takes the network’s answers', async () => {
    let fail = true; const sent: string[] = [];
    net.setNetwork({ ...net.noNetwork, name: 'ZZTEST network', connected: true, send: async (r) => { if (fail) throw new Error('The network did not answer.'); sent.push(r.prescriptionId); return { reference: `REF-${r.prescriptionId.slice(0, 8)}` }; }, cancel: async () => undefined, drugWarnings: async (r) => (r.name === 'Zztestin' ? [{ kind: 'interaction', severity: 'Major', text: 'ZZTEST interaction' }] : []), medicationHistory: async () => [{ name: 'Zztest outside', dose: '5 mg', frequency: 'once a day', prescriber: 'Outside Prescriber', pharmacy: 'ZZTEST Pharmacy', filled_on: '2026-09-01' }] });
    const r = await rx.prepareRx(doctor, base({ name: 'Zztestin', pharmacy_id: pharmacy }));
    // A demo agency reaches nobody: the vendor's checks could not be run, which is said, and the send fails.
    await expect(approve(doctor, r.id, { route: 'electronic' })).rejects.toThrow(/could not be run/);
    expect(await approve(doctor, r.id, { route: 'electronic', override_reason: 'Checked by hand' })).toMatchObject({ status: 'error' });
    expect((await views.list(doctor, { tab: 'failed' })).rows.map((x) => x.id)).toContain(r.id);
    const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); await patchPlatformInfo(agencyId, { kind: 'production', baaReference: 'ZZTEST BAA' });
    fail = false; await expect(rx.resendRx(nurse, r.id)).resolves.toMatchObject({ status: 'error' }); await (await import('../approve-service.js')).approveService('prescribing', 'ZZTEST network');
    expect(await rx.resendRx(nurse, r.id)).toMatchObject({ status: 'sent', sent_to: 'ZZTEST Pharmacy' });
    expect(await task(`prescription:${r.id}:error`)).toMatchObject({ status: 'done' });
    expect((await views.detail(doctor, (await rx.prepareRx(doctor, base({ name: 'Zztestin' }))).id)).warnings).toContainEqual(expect.objectContaining({ kind: 'interaction', severity: 'Major' }));
    await rx.applyNetworkStatus(agencyId, `REF-${r.id.slice(0, 8)}`, 'verified');
    expect(await get('prescription', r.id)).toMatchObject({ status: 'verified' });
    expect(await rx.cancelRx(doctor, r.id, { reason: 'Changed plan', stop_on_list: true })).toMatchObject({ status: 'cancelled' });
    expect((await listLines(member)).find((l) => l.name === 'Zztestin')).toMatchObject({ status: 'stopped' });
    expect(sent).toEqual([r.id]);

    await expect(rx.pullHistory(nurse, member)).rejects.toThrow(/consent/);
    await db.query(`insert into o_consent (agency_id, member_id, type, method, signed_on, status, created_at, updated_at) values ($1, $2, 'medication_history', 'written', '2026-10-01', 'active', now(), now())`, [agencyId, member]);
    const { lines } = await rx.pullHistory(nurse, member);
    expect((await listLines(member)).some((l) => l.name === 'Zztest outside')).toBe(false);
    await rx.acceptHistoryLine(nurse, member, lines[0]!);
    expect((await listLines(member)).find((l) => l.name === 'Zztest outside')).toMatchObject({ prescriber: 'Outside Prescriber' });
    net.setNetwork(net.noNetwork);
  });

  it('shows the next long-acting injection, reminds ahead, and watches listed medications by the agency’s rules', async () => {
    const work = await import('../../src/modules/meds/work.js');
    const line = await engine.createRecord(admin, 'medication', { member_id: second, name: 'Zztest depot', source: 'member', start_date: '2026-09-01', injection_every_days: 28, injection_last_on: '2026-09-10' });
    expect(line).toMatchObject({ long_acting: true }); expect(String((await get('medication', line.id)).injection_next_on).slice(0, 10)).toContain('2026-10-0');
    await engine.createRecord(admin, 'med_monitoring', { name: 'ZZTEST labs', medications: 'depot', kind: 'lab', what: 'Zztest level', first_days: 30, repeat_days: 90, source: 'ZZTEST prescriber' });
    await work.runMedsDay(agencyId); await work.runMedsDay(agencyId);
    expect(await task(`injection:${line.id}`)).toMatchObject({ status: 'open', assignee_id: worker.user.id });
    const [watch] = await db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and member_id = $2 and source_key like 'med_monitoring:%'`, [agencyId, second]);
    expect(watch!.n).toBe(1);
    await engine.updateRecord(admin, 'medication', line.id, { injection_last_on: '2026-10-05' });
    await expect.poll(async () => (await task(`injection:${line.id}`))?.status).toBe('done');
    expect(await get('medication', line.id)).toMatchObject({ long_acting: true });
  });
});
