// A new order is compared with everything on the chart, also with what the person who orders may not open. They get neutral words, give a reason,
// and nobody else is told. Every person and medication is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { OrderInput } from '../../src/modules/meds/med-orders.js';
import type { RxInput } from '../../src/modules/rx/service.js';

const url = process.env.TEST_DATABASE_URL; const NEUTRAL = 'Restricted information on this chart matters for this order. Review it before you continue.';
describe.skipIf(!url)('a new order that meets restricted information', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let med: typeof import('../../src/modules/meds/med-orders.js'); let rx: typeof import('../../src/modules/rx/service.js'); let views: typeof import('../../src/modules/rx/views.js');
  let admin: Ctx; let nurse: Ctx; let doctor: Ctx; let open: Ctx; let worker: Ctx; let agencyId: string; let member: string; let other: string; let program: string;
  const order = (over: Partial<OrderInput> = {}): OrderInput => ({ member_id: member, program_id: program, name: 'Zztestorphine', strength: '10 mg', route: 'by_mouth', dose_amount: 1, dose_unit: 'tablet', indication: 'Pain', schedule: 'scheduled', times: ['08:00'], repeat: 'daily', start_at: new Date().toISOString(), method: 'staff', origin: 'staff', prescriber_id: doctor.user.id, ordered_on: new Date().toISOString().slice(0, 10), ...over } as OrderInput);
  const script = (over: Partial<RxInput> = {}): RxInput => ({ member_id: member, prescriber_id: doctor.user.id, name: 'Zztestorphine', strength: '10 mg', dose_amount: 1, dose_unit: 'tablet', route: 'by_mouth', frequency: 'daily', quantity: 30, quantity_unit: 'tablet', days_supply: 30, refills: 0, ...over });
  const approve = (id: string, over: Record<string, string> = {}) => rx.approveRx(doctor, id, { route: 'chart', ...over }, { fresh: true, verifyCode: async () => true });
  const log = (user: Ctx) => db.query<{ object: string; record_id: string; summary: string; reason: string | null }>(`select object, record_id, summary, reason from audit_log where agency_id = $1 and user_id = $2 and action = 'restricted_match' order by id`, [agencyId, user.user.id]);
  const line = (name: string, sensitive: boolean, who = member) => engine.createRecord(admin, 'medication', { member_id: who, name, status: 'active', sensitive, ...(sensitive ? { restriction_reason: 'other' } : {}) }, { system: true }).then((r) => r.id);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    med = await import('../../src/modules/meds/med-orders.js'); rx = await import('../../src/modules/rx/service.js'); views = await import('../../src/modules/rx/views.js');
    const { buildApp } = await import('../../src/app.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await syncObjectTables(); await buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-match-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Match Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string, sensitive: boolean): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<Ctx['role'] & { permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]); const permissions = new Set(r!.permissions); if (!sensitive) permissions.delete('phi.sensitive');
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin', false); nurse = await person('Nurse', 'nurse', false); doctor = await person('Doctor', 'prescriber', false); open = await person('Open', 'nurse', true); worker = await person('Worker', 'care_manager', false);
    const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true }).then((r) => r.id);
    const license = await make('staff_credential', { subject: 'staff', user_id: doctor.user.id, type: 'professional_license', name: 'ZZTEST physician license', license_type: 'physician', license_standing: 'licensed', expiry_date: '2030-01-31' }); await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [license]);
    program = await make('program', { name: 'ZZTEST Residential', code: 'ZZRES', type: 'other' });
    member = await make('member', { first_name: 'Zztest', last_name: 'Adult', date_of_birth: '1980-01-01', care_manager_id: worker.user.id }); other = await make('member', { first_name: 'Zztest', last_name: 'Second', date_of_birth: '1980-01-01', care_manager_id: worker.user.id });
    await (await import('../../src/modules/meds/settings.js')).saveMeds(admin, { on: true, programs: [program], before_minutes: 60, after_minutes: 60, follow_up_minutes: 60, phone_sign_days: 5 });
    await (await import('../../src/modules/rx/settings.js')).saveRxSettings(admin, { on: true, vendor_name: 'ZZTEST vendor', vendor_certification: 'Certified', contract_signed_on: '2026-09-01', baa_signed_on: '2026-09-01' });
  }, 180_000);
  afterAll(async () => { if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('says so in neutral words to who orders, and names it only to who may open it', async () => {
    const id = await line('Zztestorphine', true);
    const told = await med.checkMedication(nurse, member, 'zztestorphine 20 mg', {}); expect(told).toEqual([{ kind: 'restricted', text: NEUTRAL, restricted: true }]);
    expect(await med.checkMedication(open, member, 'Zztestorphine', {})).toEqual([expect.objectContaining({ kind: 'duplicate', text: 'Already on the medication list: Zztestorphine' })]);
    expect(await med.checkMedication(nurse, member, 'Zztestunrelated', {})).toEqual([]); expect(await med.checkMedication(nurse, other, 'Zztestorphine', {})).toEqual([]);
    await expect(med.checkMedication(worker, member, 'Zztestorphine', {})).rejects.toThrow(/role/);
    const kept = await log(nurse); expect(kept).toEqual([{ object: 'member', record_id: member, summary: expect.any(String), reason: null }]); expect(JSON.stringify(kept)).not.toMatch(/orphine/i);
    expect(JSON.stringify(await db.query(`select * from restricted_match where agency_id = $1`, [agencyId]))).not.toMatch(/orphine/i);
    expect(await log(open)).toEqual([]); expect(id).toBeTruthy();
  });

  it('needs a reason, keeps it off the order, and leaves the restriction on the list', async () => {
    await expect(med.createMedOrder(nurse, order())).rejects.toThrow(/Restricted information/);
    const made = await med.createMedOrder(nurse, order({ override_reason: 'Prescriber was asked by phone' }));
    const [row] = await db.query<{ warnings: unknown; override_reason: string | null }>(`select warnings, override_reason from o_med_order where id = $1`, [made.id]); expect(row).toEqual({ warnings: [], override_reason: null });
    expect((await log(nurse)).at(-1)).toMatchObject({ object: 'med_order', record_id: made.id, reason: 'Prescriber was asked by phone' });
    expect(await db.query(`select sensitive from o_medication where agency_id = $1 and name = 'Zztestorphine'`, [agencyId])).toEqual([{ sensitive: true }]);
    await db.query(`delete from o_med_order where id = $1`, [made.id]);
  });

  it('does the same for a prescription, and an ordinary one never takes the restriction off', async () => {
    const r = await rx.prepareRx(nurse, script()); expect(JSON.stringify(r.warnings)).not.toContain('Restricted');
    const seen = async (who: Ctx) => ((await views.detail(who, r.id)).warnings as Array<{ text: string; reason?: string }>);
    expect(await seen(doctor)).toContainEqual(expect.objectContaining({ text: NEUTRAL }));
    await expect(approve(r.id)).rejects.toThrow(/Restricted information/); await approve(r.id, { override_reason: 'Reviewed with the member' });
    expect(await seen(doctor)).toEqual([expect.objectContaining({ text: NEUTRAL, reason: 'Reviewed with the member' })]);
    const [row] = await db.query<{ warnings: unknown[]; override_reason: string | null }>(`select warnings, override_reason from o_prescription where id = $1`, [r.id]); expect(row).toEqual({ warnings: [], override_reason: null });
    expect(await db.query(`select count(*)::int as n from o_medication where agency_id = $1 and name = 'Zztestorphine' and sensitive is true`, [agencyId])).toEqual([{ n: 1 }]);
  });

  it('finds a restricted order and a restricted prescription, not only the medication list', async () => {
    const hide = (table: string, id: string) => db.query(`update ${table} set sensitive = true, created_by = $2 where id = $1`, [id, admin.user.id]);
    const o = await med.createMedOrder(nurse, order({ name: 'Zztestalol', member_id: other })); await hide('o_med_order', o.id);
    const p = await rx.prepareRx(nurse, script({ name: 'Zztestipine', member_id: other })); await hide('o_prescription', p.id);
    for (const name of ['Zztestalol', 'Zztestipine']) expect(await med.checkMedication(nurse, other, name, {})).toEqual([{ kind: 'restricted', text: NEUTRAL, restricted: true }]);
  });

  it('tells the privacy officer after several names tried for one member, once, without a name', async () => {
    const signals = () => db.query<{ user_id: string; facts: unknown }>(`select user_id, facts from privacy_signal where agency_id = $1 and kind = 'restricted_matches'`, [agencyId]);
    expect(await signals()).toEqual([]); await line('Zztestazine', true, other);
    for (const name of ['Zztestazine', 'zztestazine', 'Zztestazine']) await med.checkMedication(nurse, other, name, {});
    await expect.poll(signals).toEqual([{ user_id: nurse.user.id, facts: [{ name: 'Medications tried for one member today', value: 3 }] }]);
  });
});
