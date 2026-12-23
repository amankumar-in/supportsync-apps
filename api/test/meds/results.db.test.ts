// Results that arrive electronically, the lab agreement, and what the member sees of a result, with fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('lab results and agreements', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let orders: typeof import('../../src/modules/meds/clinical-orders.js'); let settings: typeof import('../../src/modules/meds/settings.js'); let receive: typeof import('../../src/modules/health-exchange/receive.js');
  let admin: Ctx; let doctor: Ctx; let worker: Ctx; let agencyId: string; let adult: string; let other: string; let lab: string;
  const time = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const order = async (member: string, over: Record<string, unknown> = {}) => {
    const o = await orders.createOrder(worker, { member_id: member, type: 'lab', priority: 'routine', items: [{ name: 'ZZ Glucose' }], diagnosis_ids: [], fasting: false, ordered_by: doctor.user.id, ordered_on: '2026-10-10', responsible_id: worker.user.id, collect_here: false, organization_id: lab, ...over });
    return (await orders.runOrderStep(doctor, o.id, 'sign', {})).record;
  };
  let control = 0;
  /** A lab's result message. `number` is our order number as the lab sends it back. */
  const oru = (who: { last: string; first: string; born: string }, number: string, test = 'ZZ Glucose', value = '88', status = 'F') => Buffer.from([`MSH|^~\\&|ZZLAB|ZZTEST LAB|SS|ZZ|20261012100000||ORU^R01|ZZ${++control}|P|2.5.1`, `PID|1||ZZ${control}||${who.last}^${who.first}||${who.born}|F`, `ORC|RE|${number}`, `OBR|1|${number}||24323-8^Panel^LN|||20261011`, `OBX|1|NM|2345-7^${test}^LN||${value}|mg/dL|70-99|N|||${status}`].join('\r'));
  const send = async (file: Buffer) => (await receive.receiveRecord(worker, { data: file, fileName: `zz${control}.hl7` })).records[0]!;
  const results = (orderId: string) => db.query<{ value: string; review: string; released_at: Date | null; sensitive: boolean; source: string }>(`select value, review, released_at, sensitive, source from o_lab_result where order_id = $1 and deleted_at is null order by created_at`, [orderId]);
  const open = (recordId: string) => db.query<{ state: string }>(`select state from outside_item where record_id = $1 and kind = 'result'`, [recordId]);
  const adultHl7 = { last: 'Zztestadult', first: 'Ada', born: '19800101' };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    orders = await import('../../src/modules/meds/clinical-orders.js'); settings = await import('../../src/modules/meds/settings.js'); receive = await import('../../src/modules/health-exchange/receive.js');
    const { buildApp } = await import('../../src/app.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-results-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Results Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]); const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin'); doctor = await person('Doctor', 'prescriber'); worker = await person('Worker', 'care_manager');
    time('2026-10-12T18:00:00Z');
    adult = (await engine.createRecord(admin, 'member', { first_name: 'Ada', last_name: 'Zztestadult', date_of_birth: '1980-01-01', care_manager_id: worker.user.id, phone: '8055550123', confidential_phone: true }, { system: true })).id;
    other = (await engine.createRecord(admin, 'member', { first_name: 'Otto', last_name: 'Zztestother', date_of_birth: '1975-05-05', care_manager_id: worker.user.id }, { system: true })).id;
    lab = (await engine.createRecord(admin, 'organization', { name: 'ZZTEST LAB' }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('has no electronic connection with a lab, and records the agreement that one needs (CLIN-242)', async () => {
    expect(await orders.labLink(admin, lab)).toEqual({ connected: false, agreement: null });
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js');
    const file = await createDocumentFromBuffer(admin, Buffer.from('%PDF-1.4 zztest'), { name: 'ZZTEST agreement.pdf', mime: 'application/pdf', source: 'upload' });
    const agreement = { organization_id: lab, signed_on: '2026-10-01', signed_by: 'Zztest Director', document_id: file.id };
    for (const missing of ['organization_id', 'signed_on', 'signed_by', 'document_id']) await expect(engine.createRecord(admin, 'lab_agreement', { ...agreement, [missing]: null })).rejects.toThrow();
    await expect(engine.createRecord(worker, 'lab_agreement', agreement)).rejects.toThrow(/allow|Meds|meds/i);
    await expect(engine.createRecord(admin, 'lab_agreement', { ...agreement, signed_on: '2027-01-01' })).rejects.toThrow(/future/);
    await engine.createRecord(admin, 'lab_agreement', agreement);
    expect(await orders.labLink(admin, lab)).toEqual({ connected: false, agreement: { signed_on: '2026-10-01', signed_by: 'Zztest Director' } });
    // Orders and typed results work without any of it.
    const o = await order(other, { organization_id: null, performer_name: 'ZZTEST Other Lab' });
    await orders.enterResults(worker, o.id, { lines: [{ test_name: 'ZZ Glucose', value: '90', flag: 'normal' }], status: 'final', resulted_on: '2026-10-12' });
    expect(await results(o.id)).toMatchObject([{ source: 'other' }]);
  });

  it('files an electronic result with its order for the ordering provider to review (CLIN-247)', async () => {
    const o = await order(adult); const r = await send(oru(adultHl7, String(o.number)));
    expect(r).toMatchObject({ member_id: adult, status: 'done' }); expect(await open(r.id)).toEqual([{ state: 'added' }]);
    expect(await results(o.id)).toMatchObject([{ value: '88', review: 'needed', released_at: null, source: 'outside_record' }]);
    expect(await engine.getRecord(admin, 'clinical_order', o.id, { system: true })).toMatchObject({ status: 'final' });
    const [t] = await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [agencyId, `clinical_order:${o.id}:review`]); expect(t!.assignee_id).toBe(doctor.user.id);
    // Sent again as final: the order has its result, so it waits for a person.
    const again = await send(oru(adultHl7, String(o.number), 'ZZ Glucose', '91')); expect(await open(again.id)).toEqual([{ state: 'open' }]); expect(again.warnings).toContainEqual(expect.stringMatching(/already has its final result/));
    const corrected = await send(oru(adultHl7, String(o.number), 'ZZ Glucose', '95', 'C')); expect(await open(corrected.id)).toEqual([{ state: 'added' }]); expect((await results(o.id)).map((x) => x.value)).toEqual(['88', '95']);
  });

  it('files a result that a connected system sends, with nobody signed in', async () => {
    const { systemCtxFor } = await import('../../src/modules/workflow/store.js');
    const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const system = systemCtxFor(agency!);
    const o = await order(adult); const out = await receive.receiveRecord({ ...system, user: { ...system.user, name: 'ZZTEST Lab System' } }, { data: oru(adultHl7, String(o.number), 'ZZ Glucose', '77'), fileName: 'zzsys.hl7', connection: { id: 'zz', name: 'ZZTEST Lab System' } });
    expect(out.records[0]!.warnings ?? []).toEqual([]); expect(await results(o.id)).toMatchObject([{ value: '77', review: 'needed' }]);
    const [t] = await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [agencyId, `clinical_order:${o.id}:review`]); expect(t!.assignee_id).toBe(doctor.user.id);
  });

  it('never attaches by a guess', async () => {
    const mine = await order(adult); const theirs = await order(other);
    const noNumber = await send(oru(adultHl7, 'ORD-99999', 'ZZ Glucose', '61')); expect(noNumber).toMatchObject({ member_id: null, status: 'unmatched' }); expect(await open(noNumber.id)).toEqual([{ state: 'open' }]);
    const stranger = await send(oru({ last: 'Zztestnobody', first: 'Nia', born: '19990909' }, String(mine.number), 'ZZ Glucose', '62')); expect(stranger).toMatchObject({ member_id: null, status: 'unmatched' });
    const wrongBirth = await send(oru({ ...adultHl7, born: '19810101' }, String(mine.number), 'ZZ Glucose', '63')); expect(wrongBirth).toMatchObject({ member_id: null });
    const crossed = await send(oru(adultHl7, String(theirs.number), 'ZZ Glucose', '64')); expect(crossed.member_id).toBeNull();
    // Confirmed by a person as this member, the other member's order number is still not used.
    await receive.confirmMember(admin, crossed.id, adult, 'Checked by phone'); expect(await open(crossed.id)).toEqual([{ state: 'open' }]);
    expect(await results(mine.id)).toEqual([]); expect(await results(theirs.id)).toEqual([]);
    // A member confirmed by a person, with an order number that is theirs, is filed then.
    const later = await send(oru({ ...adultHl7, born: '19800102' }, String(mine.number), 'ZZ Glucose', '65')); expect(later.member_id).toBeNull();
    await receive.confirmMember(admin, later.id, adult, 'Lab corrected the birth date by phone'); expect((await results(mine.id)).map((x) => x.value)).toEqual(['65']);
  });

  it('releases by result type, and never by itself when restricted (CLIN-251)', async () => {
    await settings.saveMeds(admin, { result_release: 'after_review', result_release_by_type: { lab: 'immediate' } });
    const line = { test_name: 'ZZ Glucose', value: '90', flag: 'normal' };
    const enter = async (over: Record<string, unknown>) => { const o = await order(adult, over); await orders.enterResults(worker, o.id, { lines: [line], status: 'final', resulted_on: '2026-10-12' }); return (await results(o.id))[0]!; };
    expect((await enter({})).released_at).not.toBeNull();
    expect((await enter({ type: 'imaging' })).released_at).toBeNull();
    expect(await enter({ sensitive: true })).toMatchObject({ sensitive: true, released_at: null });
    // A protected kind arriving electronically is restricted and waits, though the order is not marked.
    const o = await order(adult, { items: [{ name: 'ZZ HIV antibody' }] }); await receive.receiveRecord(admin, { data: oru(adultHl7, String(o.number), 'HIV antibody', '1'), fileName: 'zzhiv.hl7' });
    expect(await results(o.id)).toMatchObject([{ sensitive: true, released_at: null }]);
    await settings.saveMeds(admin, { result_release_by_type: { lab: null } }); expect((await enter({})).released_at).toBeNull();
    await settings.saveMeds(admin, { result_release: 'immediate' }); expect((await enter({ type: 'imaging' })).released_at).not.toBeNull();
  });

  it('prints the requisition with the coverage billing would use, and no confidential number', async () => {
    const payer = async (name: string) => (await engine.createRecord(admin, 'payer', { name, type: 'medi_cal_mcp' }, { system: true })).id;
    const first = await payer('ZZTEST First Plan'); const second = await payer('ZZTEST Second Plan'); const ended = await payer('ZZTEST Ended Plan');
    for (const [payer_id, rank, over] of [[second, 2, {}], [first, 1, {}], [ended, 1, { end_date: '2026-01-31' }]] as const) await engine.createRecord(admin, 'coverage', { member_id: adult, payer_id, rank, effective_date: '2026-01-01', member_number_text: `ZZ${rank}${'end_date' in over ? 'E' : ''}`, ...over }, { system: true });
    const o = await order(adult); await orders.requisition(worker, o.id);
    const [doc] = await db.query<{ content: string }>(`select x.content from o_document d join doc_text x on x.document_id = d.id where d.agency_id = $1 and d.name = $2`, [agencyId, `Order ${o.number}.pdf`]);
    expect(doc!.content).toContain('Health plan: ZZTEST First Plan'); expect(doc!.content).toContain('Plan member number: ZZ1'); expect(doc!.content).not.toMatch(/ZZ1E|Ended|Second|8055550123|555-0123/);
  });
});
