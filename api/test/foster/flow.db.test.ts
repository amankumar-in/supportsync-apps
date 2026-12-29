// Foster care end to end with fictional people: a home is approved, a child is matched, placed, moved and leaves, and the month is paid.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { FosterStep } from '../../src/modules/foster/homes.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('foster care', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let homes: typeof import('../../src/modules/foster/homes.js'); let pl: typeof import('../../src/modules/foster/placements.js'); let money: typeof import('../../src/modules/foster/money.js'); let work: typeof import('../../src/modules/foster/work.js'); let settings: typeof import('../../src/modules/foster/settings.js');
  let admin: Ctx; let boss: Ctx; let worker: Ctx; let other: Ctx; let biller: Ctx; let agencyId: string; let org: string; let child: string; let homeA: string; let homeB: string; let placementA: string; let placementB: string;
  const STEPS = (): Record<string, FosterStep[]> => ({ foster_home: homes.homeSteps, foster_request: pl.requestSteps, foster_placement: pl.placementSteps, foster_plan: homes.planSteps, foster_statement: money.statementSteps });
  const step = async (ctx: Ctx, object: string, id: string, key: string, input: Record<string, unknown> = {}) => homes.runFosterStep(ctx, object, STEPS()[object]!, id, key, input);
  const get = (object: string, id: string) => engine.getRecord(boss, object, id, { system: true });
  const day = (iso: string) => clock.setClockOffset(new Date(`${iso}T18:00:00Z`).getTime() - Date.now());
  const none = { reference: null, note: null, expires_on: null };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    homes = await import('../../src/modules/foster/homes.js'); pl = await import('../../src/modules/foster/placements.js'); money = await import('../../src/modules/foster/money.js'); work = await import('../../src/modules/foster/work.js'); settings = await import('../../src/modules/foster/settings.js');
    const { buildApp } = await import('../../src/app.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-foster-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Foster Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]);
      const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin'); boss = await person('Boss', 'supervisor'); worker = await person('Worker', 'care_manager'); other = await person('Other', 'care_manager'); biller = await person('Biller', 'billing_specialist');
    day('2026-10-01');
    org = (await engine.createRecord(admin, 'organization', { name: 'ZZTEST County' }, { system: true })).id;
    child = (await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Kid', date_of_birth: '2017-05-01', care_manager_id: worker.user.id }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  const makeHome = async (name: string) => {
    const h = await engine.createRecord(worker, 'foster_home', { name, worker_id: worker.user.id, applied_on: '2026-09-01', requested_capacity: 2, street: '1 Test St', city: 'Santa Maria', state: 'CA', zip: '93454', phone: '8055550100', pets: true });
    const parent = await engine.createRecord(worker, 'foster_person', { home_id: h.id, first_name: 'Zztest', last_name: `${name} Parent`, date_of_birth: '1980-01-01', role: 'applicant', drives: true });
    await expect.poll(async () => (await homes.requirementsOf(agencyId, 'home_id', h.id)).length).toBeGreaterThan(12);
    return { home: h.id, parent: parent.id };
  };
  const finishHome = async (home: string, parent: string) => {
    for (const r of await homes.requirementsOf(agencyId, 'home_id', home)) if (r.blocks && r.rule !== 'preapproval_training') await homes.decideRequirement(worker, r.id, { ...none, reference: r.needs_reference ? 'ZZ-1' : null, result: 'complete', done_on: '2026-09-20' });
    await engine.createRecord(worker, 'foster_training', { home_id: home, person_id: parent, topic: 'Pre-approval', kind: 'preapproval', hours: 8, completed_on: '2026-09-10' });
    await engine.createRecord(worker, 'foster_training', { home_id: home, person_id: parent, topic: 'Pre-approval 2', kind: 'preapproval', hours: 4, completed_on: '2026-09-12' });
    await expect.poll(async () => homes.openBlocks(await homes.requirementsOf(agencyId, 'home_id', home))).toEqual([]);
  };

  it('stays off until the agency records its license', async () => {
    await expect(engine.createRecord(worker, 'foster_home', { name: 'ZZTEST Early', worker_id: worker.user.id, applied_on: '2026-09-01' })).rejects.toThrow(/off|turn/i);
    const license = { license_number: 'ZZTEST-1', license_name: 'ZZTEST Foster Agency', license_from: '2020-01-01', licensing_office: null };
    await expect(settings.turnOn(boss, { ...license, confirmed: true })).rejects.toThrow(/administrator/); await expect(settings.turnOn(admin, { ...license, confirmed: false })).rejects.toThrow(/Confirm/);
    expect(await settings.turnOn(admin, { ...license, confirmed: true })).toMatchObject({ on: true, confirmed_by: admin.user.id });
  });

  it('approves a home only when every check is on file, and by another person', async () => {
    const a = await makeHome('ZZTEST Alder'); homeA = a.home;
    await expect(step(boss, 'foster_home', homeA, 'approve', { approved_on: '2026-10-01', capacity: 2 })).rejects.toThrow(/Still needed/);
    const training = (await homes.requirementsOf(agencyId, 'home_id', homeA)).find((r) => r.rule === 'preapproval_training')!;
    await expect(homes.decideRequirement(worker, training.id, { ...none, result: 'complete', done_on: '2026-09-20' })).rejects.toThrow(/hours/);
    const first = (await homes.requirementsOf(agencyId, 'home_id', homeA)).find((r) => r.rule === 'criminal_record')!;
    await expect(homes.decideRequirement(worker, first.id, { ...none, result: 'not_applicable', done_on: null, note: 'x' })).rejects.toThrow(/supervisor/i);
    await finishHome(homeA, a.parent);
    await expect(step(worker, 'foster_home', homeA, 'approve', { approved_on: '2026-10-01', capacity: 2 })).rejects.toThrow(/not open/);
    await engine.updateRecord(worker, 'foster_home', homeA, { status: 'approved', capacity: 6 }).catch(() => undefined); expect(await get('foster_home', homeA)).toMatchObject({ status: 'applicant', capacity: null });
    await expect(step(boss, 'foster_home', homeA, 'approve', { approved_on: '2026-10-01', capacity: 1 })).rejects.toThrow(/asked for a capacity of 2/);
    await step(boss, 'foster_home', homeA, 'approve', { approved_on: '2026-10-01', capacity: 2 });
    expect(await get('foster_home', homeA)).toMatchObject({ status: 'approved', capacity: 2 }); expect(homes.day((await get('foster_home', homeA)).update_due)).toBe('2028-10-01');
    await expect.poll(async () => (await homes.requirementsOf(agencyId, 'home_id', homeA)).find((r) => r.rule === 'first_aid')?.due_on).toBe('2026-12-30');
    const docs = await db.query<{ name: string }>(`select d.name from o_document d join doc_link l on l.document_id = d.id where l.object = 'foster_home' and l.record_id = $1`, [homeA]); expect(docs).toHaveLength(1);
    const b = await makeHome('ZZTEST Birch'); homeB = b.home; await finishHome(homeB, b.parent); await step(boss, 'foster_home', homeB, 'approve', { approved_on: '2026-10-01', capacity: 2 });
    // Another worker does not see homes that are not theirs.
    await expect(engine.getRecord(other, 'foster_home', homeA)).rejects.toThrow();
  });

  it('matches, asks, and places a child, and opens the case from the placement', async () => {
    const r = await engine.createRecord(worker, 'foster_request', { member_id: child, urgency: 'planned', needed_by: '2026-10-05', worker_id: worker.user.id, placing_agency_id: org, reason: 'ZZTEST', no_pets: true, external_id: 'ZZ-77' });
    await expect.poll(async () => (await get('foster_request', r.id)).episode_id).toBeTruthy();
    const m = await pl.matchesFor(worker, await get('foster_request', r.id)); expect(m.map((x) => x.name).sort()).toEqual(['ZZTEST Alder', 'ZZTEST Birch']); expect(m[0]!.conflicts).toHaveLength(1);
    await expect(pl.askHome(worker, r.id, homeA, 'ok')).rejects.toThrow(/supervisor/i); await expect(pl.askHome(boss, r.id, homeA, null)).rejects.toThrow(/Reason/);
    await pl.askHome(boss, r.id, homeA, 'The dog stays outside.'); const [offer] = await pl.offersOf(worker, r.id); await pl.answerOffer(worker, offer!.id, { status: 'accepted', decline_reason: null, note: null });
    day('2026-10-05');
    // No day before the home was approved, and an authority given after the start is said on purpose.
    const early = { start_on: '2026-09-30', worker_id: worker.user.id, authority: 'court_order', authority_on: '2026-09-29', representative: 'ZZTEST County', use_address: true };
    await expect(step(worker, 'foster_request', r.id, 'place', early)).rejects.toThrow(/approved on Oct 1, 2026/);
    await expect(step(worker, 'foster_request', r.id, 'place', { ...early, start_on: '2026-10-04', authority_on: '2026-10-05' })).rejects.toThrow(/after the start date/);
    const { go } = await step(worker, 'foster_request', r.id, 'place', { start_on: '2026-10-05', worker_id: worker.user.id, authority: 'court_order', authority_on: '2026-10-04', representative: 'ZZTEST County', use_address: true }); placementA = go!.split('/').pop()!;
    expect(await get('foster_placement', placementA)).toMatchObject({ status: 'placed', home_id: homeA }); expect(await get('foster_request', r.id)).toMatchObject({ status: 'placed' });
    const [episode] = await db.query<{ stage: string }>(`select stage from o_episode where member_id = $1`, [child]); expect(episode!.stage).toBe('enrolled');
    expect(await get('member', child)).toMatchObject({ street: '1 Test St', status: 'active' });
    const contacts = await db.query<{ relationship: string }>(`select relationship from o_member_contact where member_id = $1`, [child]); expect(contacts).toMatchObject([{ relationship: 'foster_parent' }]);
    const needs = await homes.requirementsOf(agencyId, 'placement_id', placementA); expect(needs.find((n) => n.rule === 'needs_plan')?.due_on).toBe('2026-11-04');
    const plan = needs.find((n) => n.rule === 'needs_plan')!; await homes.decideRequirement(worker, plan.id, { ...none, result: 'complete', done_on: '2026-10-05' });
    expect((await homes.requirementsOf(agencyId, 'placement_id', placementA)).filter((n) => n.rule === 'needs_plan').map((n) => n.due_on).sort()).toEqual(['2026-11-04', '2027-04-05']);
    // No outreach or care plan work of another program is asked for. Every enrolled case names a backup and offers the state's sharing form, this one too.
    const tasks = await db.query<{ subject: string }>(`select subject from o_task where member_id = $1 and deleted_at is null`, [child]); expect(tasks.every((t) => /placement|PL-|PR-|^Name a backup care manager$|sharing form/i.test(t.subject)), JSON.stringify(tasks)).toBe(true);
  });

  it('reports an absence and an incident the next business day', async () => {
    day('2026-10-20');
    await engine.createRecord(worker, 'foster_absence', { placement_id: placementA, member_id: child, type: 'unauthorized', from_at: '2026-10-20T17:00:00Z', to_at: '2026-10-22T17:00:00Z' });
    await expect.poll(async () => (await db.query(`select 1 from o_task where agency_id = $1 and source_key like 'foster_absence:%'`, [agencyId])).length).toBe(2);
    const ir = await engine.createRecord(worker, 'incident_report', { member_id: child, type: 'fall_or_injury', severity: 'moderate', occurred_at: '2026-10-20T17:00:00Z', place: 'community', description: 'ZZTEST', immediate_action: 'ZZTEST' });
    await expect.poll(async () => (await db.query<{ due: string }>(`select due_date::text as due from o_task where agency_id = $1 and source_key like $2 order by due_date`, [agencyId, `incident_report:${ir.id}:licensing%`])).map((t) => t.due)).toEqual(['2026-10-21', '2026-10-27']);
  });

  it('puts a visit on the calendar without a name', async () => {
    const v = await engine.createRecord(worker, 'foster_visit', { type: 'child', placement_id: placementA, start_at: '2026-10-28T18:00:00Z', worker_id: worker.user.id, place: '1 Test St' });
    await expect.poll(async () => (await get('foster_visit', v.id)).event_id).toBeTruthy();
    const event = await get('calendar_event', String((await get('foster_visit', v.id)).event_id)); expect(event.title).toBe('Visit with a child'); expect(event.member_id).toBeNull();
    await engine.updateRecord(worker, 'foster_visit', v.id, { status: 'cancelled', missed_reason: 'ZZTEST' }); await expect.poll(async () => (await get('calendar_event', event.id)).status).toMatch(/cancel/);
  });

  it('moves a child on one day, and gives nobody new access by itself', async () => {
    day('2026-11-11');
    const { go } = await step(worker, 'foster_placement', placementA, 'move', { urgency: 'planned', needed_by: '2026-11-11', reason: 'Closer to school', notice_on: '2026-11-01', notice_to: 'ZZTEST County' }); const request = go!.split('/').pop()!;
    await expect(step(worker, 'foster_placement', placementA, 'end', { end_on: '2026-11-11', end_reason: 'reunified', released_to: 'x', released_relationship: 'x', released_street: 'x', released_city: 'x', released_state: 'CA', released_zip: '93454', representative_told_on: '2026-11-11' })).rejects.toThrow(/first/);
    await expect(pl.askHome(boss, request, homeA, 'x')).rejects.toThrow(/cannot take/);
    await pl.askHome(boss, request, homeB, 'No other home.'); await pl.answerOffer(worker, (await pl.offersOf(worker, request))[0]!.id, { status: 'accepted', decline_reason: null, note: null });
    placementB = (await step(worker, 'foster_request', request, 'place', { start_on: '2026-11-11', worker_id: worker.user.id, authority: 'court_order', authority_on: '2026-10-04', representative: 'ZZTEST County', use_address: false })).go!.split('/').pop()!;
    const old = await get('foster_placement', placementA); expect(old).toMatchObject({ status: 'ended', end_reason: 'moved' }); expect(homes.day(old.end_on)).toBe('2026-11-11'); expect(await get('foster_placement', placementB)).toMatchObject({ status: 'placed', previous_id: placementA });
    expect(await db.query(`select 1 from o_member_contact where member_id = $1 and revoked_on is null`, [child])).toHaveLength(1);
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `foster_placement:${placementB}:access`])).toHaveLength(1);
    expect((await homes.requirementsOf(agencyId, 'placement_id', placementA)).some((r) => r.status === 'needed')).toBe(false);
  });

  it('pays the month only at a confirmed rate, after a second person approves', async () => {
    day('2026-12-02');
    await expect(money.prepare(worker, '2026-11')).rejects.toThrow(/role/); await expect(money.prepare(biller, '2026-12')).rejects.toThrow(/not over/);
    const rate = await engine.createRecord(biller, 'foster_rate', { name: 'ZZTEST Basic', unit: 'month', county_amount: 3000, family_amount: 1500, effective_from: '2026-01-01', source: 'ZZTEST letter' });
    await expect(engine.createRecord(worker, 'foster_rate', { name: 'x', unit: 'month', county_amount: 1, family_amount: 1, effective_from: '2026-01-01', source: 'x' })).rejects.toThrow();
    expect(await money.prepare(biller, '2026-11')).toMatchObject({ made: 3 });
    const list = await db.query<{ id: string; kind: string; home_id: string | null }>(`select id, kind, home_id from o_foster_statement where agency_id = $1`, [agencyId]); const county = list.find((s) => s.kind === 'county')!;
    await expect(step(biller, 'foster_statement', county.id, 'approve')).rejects.toThrow(/not open/); await expect(step(admin, 'foster_statement', county.id, 'approve')).rejects.toThrow(/not confirmed/);
    await money.confirmRate(admin, rate.id); await step(biller, 'foster_statement', county.id, 'recalculate'); await step(admin, 'foster_statement', county.id, 'approve');
    const paid = await get('foster_statement', county.id); expect(Number(paid.total)).toBe(3000); expect(Number(paid.days)).toBe(30); expect((paid.lines as unknown[])).toHaveLength(2); expect(JSON.stringify(paid.lines)).not.toContain('Kid');
    expect(Number((await get('foster_statement', list.find((s) => s.home_id === homeA)!.id)).days)).toBe(10); expect(Number((await get('foster_statement', list.find((s) => s.home_id === homeB)!.id)).days)).toBe(20);
    await step(biller, 'foster_statement', county.id, 'sent', { sent_on: '2026-12-02', how: 'Portal' }); await expect(step(biller, 'foster_statement', county.id, 'paid', { paid_on: '2026-10-30', paid_amount: 3000, reference: 'T1' })).rejects.toThrow(/before Nov 1, 2026/);
    await expect(step(biller, 'foster_statement', county.id, 'paid', { paid_on: '2026-12-02', paid_amount: 3000.01, reference: 'T1' })).rejects.toThrow(/Note/);
    // A short payment leaves the rest open, and a second payment closes it.
    await step(biller, 'foster_statement', county.id, 'paid', { paid_on: '2026-12-01', paid_amount: 1000.1, reference: 'T1' });
    expect(await get('foster_statement', county.id)).toMatchObject({ status: 'part_paid' }); expect(Number((await get('foster_statement', county.id)).balance)).toBe(1999.9);
    await step(biller, 'foster_statement', county.id, 'paid', { paid_on: '2026-12-02', paid_amount: 1999.9, reference: 'T2' });
    const settled = await get('foster_statement', county.id); expect(settled.status).toBe('paid'); expect(Number(settled.paid_amount)).toBe(3000); expect(Number(settled.balance)).toBe(0); expect(settled.payments as unknown[]).toHaveLength(2);
    // An absence found later is a correction on the next month, never a change to the paid one.
    await engine.createRecord(worker, 'foster_absence', { placement_id: placementB, member_id: child, type: 'hospital', from_at: '2026-11-20T20:00:00Z', to_at: '2026-11-23T20:00:00Z', paid: 'no', paid_basis: 'ZZTEST contract' });
    day('2027-01-04'); await money.prepare(biller, '2026-12'); const [next] = await db.query<{ total: string; lines: Array<{ adjustment: boolean; amount: number }> }>(`select total, lines from o_foster_statement where agency_id = $1 and kind = 'county' and period_from = '2026-12-01'`, [agencyId]);
    expect(next!.lines.find((l) => l.adjustment)?.amount).toBe(-300); expect(Number(next!.total)).toBe(2700); expect(Number((await get('foster_statement', county.id)).total)).toBe(3000);
  });

  it('finds what is due, reports the month and makes a licensing file without a child in it', async () => {
    await work.runFosterDay(agencyId); await work.runFosterDay(agencyId);
    const keys = await db.query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and source_key like 'foster_requirement:%'`, [agencyId]); expect(keys.length).toBeGreaterThan(0); expect(new Set(keys.map((k) => k.source_key)).size).toBe(keys.length);
    const report = await work.reports(boss, '2026-10-01', '2026-10-31'); expect(report.log.map((l) => l.event)).toEqual(['Approved', 'Approved']); expect(report.log_due).toBe('2026-11-10'); expect(report.capacity).toMatchObject({ homes: 2, capacity: 4, placed: 1 });
    // Over the turn of the year December's log is due in January, and once it is done it is not asked for again.
    expect(await work.reports(boss, '2026-12-01', '2026-12-31')).toMatchObject({ log_month: '2026-12-01', log_due: '2027-01-10' });
    const december = async () => db.query<{ id: string; status: string }>(`select id, status from o_task where agency_id = $1 and source_key = 'foster_log:2026-12-01:send'`, [agencyId]);
    await engine.updateRecord(admin, 'task', (await december())[0]!.id, { status: 'done' }, { system: true }); await work.runFosterDay(agencyId); expect(await december()).toHaveLength(1);
    expect((await work.reports(boss, '2026-12-01', '2026-12-31')).log_sent).toBeTruthy();
    expect((await work.dueList(boss)).some((i) => /first aid/.test(i.what))).toBe(true); expect(await work.dueList(other)).toEqual([]);
    await expect(work.licensingFile(worker, homeA, '2026-10-01', '2026-12-31', 'x')).rejects.toThrow(/supervisor/);
    const file = await work.licensingFile(boss, homeA, '2026-10-01', '2026-12-31', 'ZZTEST review'); const { inflateRawSync } = await import('node:zlib');
    let at = 0; let all = ''; while (file.data.readUInt32LE(at) === 0x04034b50) { const size = file.data.readUInt32LE(at + 18); const start = at + 30 + file.data.readUInt16LE(at + 26) + file.data.readUInt16LE(at + 28); all += file.data.subarray(at + 30, start).toString() + (file.data.readUInt16LE(at + 8) ? inflateRawSync(file.data.subarray(start, start + size)) : file.data.subarray(start, start + size)).toString('latin1'); at = start + size; }
    expect(all).toContain('ZZTEST-1'); expect(all).not.toMatch(/\bKid\b/); expect(await db.query(`select 1 from audit_log where agency_id = $1 and action = 'export' and record_id::text = $2`, [agencyId, homeA])).toHaveLength(1);
  });

  it('ends a placement with who the child went to, and then lets the approval end', async () => {
    await expect(step(boss, 'foster_home', homeB, 'inactive', { inactive_from: '2027-01-04', inactive_until: '2027-03-01', inactive_reason: 'x' })).rejects.toThrow(/current or planned placement/);
    await expect(step(worker, 'foster_placement', placementB, 'end', { end_on: '2027-01-04', end_reason: 'reunified', representative_told_on: '2027-01-04' })).rejects.toThrow(/Released to/);
    await step(worker, 'foster_placement', placementB, 'end', { end_on: '2027-01-04', end_reason: 'reunified', released_to: 'Zztest Parent', released_relationship: 'Mother', released_street: '2 Test Ave', released_city: 'Lompoc', released_state: 'CA', released_zip: '93436', representative_told_on: '2027-01-03' });
    // Letters go where the child went.
    expect(await get('member', child)).toMatchObject({ street: '2 Test Ave', city: 'Lompoc', zip: '93436' }); expect((await get('foster_placement', placementB)).released_address).toBe('2 Test Ave, Lompoc, CA 93436');
    expect(await db.query(`select 1 from o_member_contact where member_id = $1 and revoked_on is null`, [child])).toHaveLength(0);
    await step(boss, 'foster_home', homeB, 'inactive', { inactive_from: '2027-01-04', inactive_until: '2027-03-01', inactive_reason: 'Travel' }); await step(boss, 'foster_home', homeB, 'reactivate', { active_on: '2027-01-04' });
    await step(boss, 'foster_home', homeA, 'end', { how: 'rescinded', ended_on: '2027-01-04', ended_reason: 'ZZTEST' }); expect((await get('foster_home', homeA)).status).toBe('rescinded'); expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `foster_home:${homeA}:rescinded`])).toHaveLength(1);
  });
});
