// What a role may not see, it cannot find either: through a picker, a search, a filter, a total, a linked name, an export or any page that answers with a member of someone else. Every person is fictional.
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
/** get_care_plan asks for a care plan. */
const getNoun = (action: string) => action.replace(/^[a-z]+_/, '').replace(/s$/, '');
const SECOND = process.env.CASELOAD_HALF === 'restricted'; const whole = it; const other = it.skipIf(Boolean(process.env.CASELOAD_HALF));
describe.skipIf(!url)('members outside the caseload', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId: string; let sys: any; let n = 0;
  const people: Record<string, { id: string; cookie: string }> = {}; const MARK = `Quillfeather${Date.now().toString(36)}`; const ids: Record<string, string> = {}; let mine = '';
  const call = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = JSON.parse(r.payload); } catch { /* a file */ } return { s: r.statusCode, b, text: r.payload }; };
  const make = async (object: string, data: Record<string, unknown>) => (ids[object] = (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id);
  const find = async (who: string, object: string, q: string, more: Record<string, unknown> = {}) => (await call(who, 'POST', `/api/o/${object}/lookup`, { q, ...more })).b.options as Array<{ id: string; name: string; subtitle: string | null }>;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-case-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Caseload Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    // The front desk is a role an agency makes itself: its own work only, and it books for everyone.
    const [desk] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, record_access, permissions) select agency_id, 'front_desk', 'Front Desk', 'own', permissions || array['scheduling.manage_others'] from role where id = $1 returning id`, [agency.roles.trainee]);
    // A biller of one team or caseload, also an agency's own role: everything a billing specialist may do, for their own members.
    const [part] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, record_access, permissions) select agency_id, 'part_biller', 'Part Biller', 'own', permissions || array['reports.view', 'billing.approve', 'billing.write_off'] from role where id = $1 returning id`, [agency.roles.billing_specialist]);
    for (const [key, name, role] of [['admin', 'Avery Quill', agency.roles.agency_admin], ['ana', 'Ana Ortiz', agency.roles.care_manager], ['nell', 'Nell Ford', agency.roles.care_manager], ['rory', 'Rory Hale', agency.roles.care_manager], ['trainee', 'Theo Lane', agency.roles.trainee], ['outreach', 'Olga Reed', agency.roles.outreach_marketing], ['billing', 'Bo Tran', agency.roles.billing_specialist], ['desk', 'Dee Marsh', desk!.id], ['part', 'Pat Vale', part!.id], ['auditor', 'Una Reyes', agency.roles.auditor]] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: role!, name: `ZZTEST ${name}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; expect(people[key]!.cookie).toContain('session');
    }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const admin = people.admin!.id;
    mine = (await engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: 'Ownwell', date_of_birth: '1970-02-03', care_manager_id: people.ana!.id, status: 'active' }, { system: true })).id;
    const m = await make('member', { first_name: 'ZZTEST', last_name: MARK, date_of_birth: '1981-04-09', ssn: '123456789', cin: '91234567A', care_manager_id: admin, owner_id: admin, status: 'active' }); const own = { member_id: m, owner_id: admin };
    const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); const episode = await make('episode', { ...own, program_id: program, payer_id: payer, stage: 'enrolled', care_manager_id: admin });
    const wrong: string[] = []; const calendar = await make('calendar', { name: 'ZZTEST Admin', owner_id: admin }); const at = new Date(Date.now() + 86_400_000).toISOString(); const end = new Date(Date.now() + 90_000_000).toISOString();
    for (const [object, data] of [['coverage', { payer_id: payer, member_plan_id: MARK, status: 'active' }], ['task', { subject: `${MARK} call`, assignee_id: admin, status: 'open', due_date: '2026-01-02' }], ['note', { type: 'care_coordination', status: 'draft', narrative: `${MARK} narrative`, author_id: admin, episode_id: episode, service_date: '2026-01-02' }], ['calendar_event', { calendar_id: calendar, title: `${MARK} visit`, kind: 'appointment', start_at: at, end_at: end, staff_id: admin, organizer_id: admin, episode_id: episode }],
      ['consent', { type: 'release_of_information', method: 'written', status: 'active' }], ['diagnosis', { code: 'E11.9', description: `${MARK} condition`, status: 'active' }], ['medication', { name: `${MARK} tablets`, status: 'active' }], ['care_plan', { episode_id: episode, status: 'draft', title: MARK }], ['authorization', { payer_id: payer, episode_id: episode, number: MARK, status: 'approved' }], ['member_contact', { first_name: 'ZZTEST', last_name: MARK }], ['claim', { payer_id: payer, status: 'draft' }], ['service_line', { payer_id: payer, status: 'held', units: 1, service_date: '2026-01-02' }], ['referral_out', { need: MARK, service: 'housing_navigation', consent_basis: 'treatment', status: 'draft' }], ['grievance', { kind: 'grievance', priority: 'standard', received_on: '2026-01-02', method: 'mail', own_words: MARK, category: 'staff_conduct', status: 'received' }], ['document', { name: `${MARK}.pdf`, category: 'other' }], ['referral', { program_id: program, person_first_name: 'ZZTEST', person_last_name: MARK }], ['lead', { source: 'phone_call', first_name: 'ZZTEST', last_name: 'Newlead' }]] as const)
      await make(object, { ...own, ...data }).catch((e: Error) => { wrong.push(`${object}: ${e.message}`); });
    // A broadcast that reached the member: its results name only people the reader may open.
    const cast = await make('broadcast', { template_id: (await engine.createRecord(sys, 'message_template', { name: 'ZZTEST notice', channel: 'email', purpose: 'operational', subject: 'Hours', body: 'We are open.' }, { system: true, skipHooks: true })).id, name: 'ZZTEST notice', status: 'sent', audience: 'member', channel: 'email', owner_id: admin }).catch((e: Error) => { wrong.push(`broadcast: ${e.message}`); return ''; }); if (cast) await db.query(`insert into msg_broadcast_recipient (agency_id, broadcast_id, person_object, person_id, name, status, reasons, body) values ($1, $2, 'member', $3, $4, 'sent', '[]', $4)`, [agencyId, cast, m, `ZZTEST ${MARK}`]);
    expect(wrong).toEqual([]);
    await db.query(`insert into activity (agency_id, object, record_id, type, subject, body, occurred_at, user_id) values ($1, 'member', $2, 'note', $3, $3, now(), $4)`, [agencyId, m, `${MARK} said`, admin]);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  other('offers in a picker only what the role may open', async () => {
    expect((await find('admin', 'member', MARK)).map((o) => o.name)).toHaveLength(1); expect((await find('billing', 'member', MARK))).toHaveLength(1);
    for (const who of ['ana', 'trainee', 'outreach', 'desk']) { expect(await find(who, 'member', MARK), who).toEqual([]); expect(JSON.stringify(await find(who, 'member', '')), who).not.toContain(MARK); }
    for (const object of ['episode', 'note', 'task', 'claim', 'service_line', 'authorization', 'referral', 'calendar_event', 'document', 'member_contact', 'grievance']) for (const who of ['ana', 'trainee', 'outreach']) expect(JSON.stringify((await call(who, 'POST', `/api/o/${object}/lookup`, { q: '' })).b), `${who} ${object}`).not.toContain(MARK);
    expect((await find('ana', 'member', 'Ownwell')).map((o) => o.id)).toEqual([mine]); expect(await find('billing', 'note', '')).toEqual([]);
    // A trainee has no page for payers and still chooses one on a coverage. Someone who fills in nothing with a retention rule is offered none.
    expect((await find('trainee', 'payer', 'ZZTEST')).map((o) => o.name)).toEqual(['ZZTEST Plan']); expect((await call('ana', 'GET', `/api/o/member/lookup?q=${MARK}`)).b.options).toEqual([]);
  });
  other('names a chosen record only to someone who may see it', async () => {
    expect((await find('ana', 'member', '', { ids: [ids.member] }))[0]!.name).toBe('Restricted'); expect((await find('admin', 'member', '', { ids: [ids.member] }))[0]!.name).toContain(MARK); expect((await find('trainee', 'payer', '', { ids: [ids.payer] }))[0]!.name).toBe('ZZTEST Plan');
    // Billing sees the charge, and not the title of the clinical note behind it.
    await db.query(`update o_service_line set note_id = $2 where id = $1`, [ids.service_line, ids.note]); expect((await call('billing', 'GET', `/api/o/service_line/${ids.service_line}`)).b._labels).toMatchObject({ note_id: 'Restricted', member_id: expect.stringContaining(MARK) });
  });
  other('finds a member outside the caseload for a named purpose only, and writes it down', async () => {
    expect(await find('ana', 'member', MARK, { purpose: 'booking' })).toEqual([]); expect(await find('ana', 'member', MARK, { purpose: 'intake' })).toEqual([]);
    const seen = await find('ana', 'member', `${MARK} 4/9/1981`, { purpose: 'intake' }); expect(seen).toEqual([{ id: ids.member, name: expect.stringContaining(MARK), subtitle: expect.stringContaining('Outside your caseload') }]);
    expect(await find('ana', 'member', `${MARK} 4/8/1981`, { purpose: 'intake' })).toEqual([]); expect(await find('ana', 'member', '91234567a', { purpose: 'filing' })).toHaveLength(1); expect(await find('ana', 'member', '9123', { purpose: 'filing' })).toEqual([]);
    expect(await find('desk', 'member', MARK.slice(0, 6), { purpose: 'booking' })).toHaveLength(1); expect(await find('desk', 'member', 'Qu', { purpose: 'booking' })).toEqual([]); expect(await find('outreach', 'member', MARK, { purpose: 'booking' })).toEqual([]);
    const log = await db.query<{ user_id: string; summary: string; changes: any }>(`select user_id, summary, changes from audit_log where agency_id = $1 and action = 'search' and changes is not null order by at`, [agencyId]);
    expect(log.map((l) => l.user_id)).toEqual([people.ana!.id, people.ana!.id, people.desk!.id]); expect(JSON.stringify(log)).not.toContain(MARK); expect(log[0]!.changes.found.to).toEqual([ids.member]);
  });
  other('proposes a member outside the caseload as a match only when the facts already identify them', async () => {
    const ref = (await engine.createRecord(sys, 'referral', { program_id: ids.program, person_first_name: 'ZZTEST', person_last_name: MARK, owner_id: people.ana!.id }, { system: true })).id; const matches = async (who: string) => (await call(who, 'GET', `/api/intake/referrals/${ref}`)).b.matches as any[];
    await db.query(`update o_member set phone = '+18055550147', city = 'Goleta' where id = $1`, [ids.member]); expect(await matches('admin')).toHaveLength(1); expect(await matches('ana')).toEqual([]);
    await db.query(`update o_referral set person_dob = '1981-04-09' where id = $1`, [ref]); expect(await matches('ana')).toEqual([expect.objectContaining({ id: ids.member, phone: null, cin: null, city: null, strong: true })]); expect((await matches('admin'))[0].city).toBe('Goleta');
    await engine.deleteRecord(sys, 'referral', ref, { system: true }); await expect.poll(async () => (await db.query(`select 1 from o_task where source_key = $1 and referral_id is not null`, [`referral:${ref}:missing`])).length).toBe(0);
  });
  other('puts a member on a record only for someone who may choose them', async () => {
    for (const [object, data] of [['task', { subject: 'ZZTEST' }], ['care_team_member', { name: 'ZZTEST', role: 'other', user_id: people.ana!.id, active: true }], ['episode', { program_id: ids.program, care_manager_id: people.ana!.id }]] as const) { const r = await call('ana', 'POST', `/api/o/${object}`, { ...data, member_id: ids.member }); expect(r.s, object).toBe(400); expect(r.b.message ?? r.text).toContain('outside your caseload'); }
    expect((await call('ana', 'POST', '/api/o/task', { subject: 'ZZTEST', member_id: mine })).s).toBe(201); expect((await call('ana', 'GET', `/api/o/member/${ids.member}`)).s).toBe(404);
  });
  other('refuses a member outside the caseload wherever a step saves by itself', async () => {
    const at = (h: number) => new Date(Date.now() + 5 * 86_400_000 + h * 3_600_000).toISOString(); const time = { start_at: at(0), end_at: at(1) }; const theirs = ids.member!; const reason = { override: { reason: 'ZZTEST' }, override_reason: 'ZZTEST' };
    const visit = await call('ana', 'POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST own', member_id: mine, staff_id: people.ana!.id, ...time }, ...reason }); expect(visit.s, visit.text.slice(0, 300)).toBe(201);
    const group = await call('ana', 'POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST group', is_group: true, staff_id: people.ana!.id, roster: [{ member_id: mine }], start_at: at(3), end_at: at(4) }, ...reason }); expect(group.s, group.text.slice(0, 300)).toBe(201);
    const template = await engine.createRecord(sys, 'document_template', { name: 'ZZTEST letter', kind: 'letter', status: 'active', body: 'Hello {{member.first_name}}' }, { system: true, skipHooks: true }); const v = visit.b.event.id; const g = group.b.event.id;
    const tries: Array<[string, string, string, unknown]> = [
      ['booking', 'POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST', member_id: theirs, staff_id: people.ana!.id, ...time }, ...reason }],
      ['event with others', 'POST', '/api/calendar/events', { event: { kind: 'event', title: 'ZZTEST', member_id: theirs, ...time }, ...reason }],
      ['new group', 'POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST', is_group: true, roster: [{ member_id: theirs }], start_at: at(5), end_at: at(6) }, ...reason }],
      ['another member on a visit', 'PATCH', `/api/calendar/events/${v}`, { changes: { member_id: theirs }, ...reason }],
      ['roster', 'POST', `/api/calendar/events/${g}/roster`, { add: [theirs] }], ['class', 'POST', `/api/calendar/events/${g}/class/register`, { member_ids: [theirs] }],
      ['letter', 'POST', `/api/documents/templates/${template.id}/generate`, { member_id: theirs }], ['form', 'POST', `/api/documents/templates/${template.id}/drafts`, { member_id: theirs }], ['eligibility', 'POST', '/api/eligibility/checks', { memberId: theirs }], ['signature', 'POST', '/api/esign/requests', { template_id: template.id, member_id: theirs, signers: [{ kind: 'outside', name: 'ZZTEST Someone' }] }],
    ];
    const wrong: string[] = []; for (const [name, method, path, body] of tries) { const r = await call('ana', method, path, body); if (r.s < 400 || r.s >= 500 || r.text.includes(MARK) || /Route .* not found/i.test(r.text)) wrong.push(`${name}: ${r.s} ${r.text.slice(0, 200)}`); else if (r.s !== 404 && !/outside your caseload/.test(r.text)) wrong.push(`${name}: refused for another reason: ${r.text.slice(0, 200)}`); }
    expect(wrong).toEqual([]);
    expect((await db.query(`select 1 from o_calendar_event where agency_id = $1 and staff_id = $2 and (member_id = $3 or roster::text like '%' || $3::text || '%')`, [agencyId, people.ana!.id, theirs])).length).toBe(0);
    await db.query(`update o_calendar_event set deleted_at = now() where id = any($1::uuid[])`, [[v, g]]);
  });
  other('lets the three kinds of work finish with a member outside the caseload', async () => {
    const at = (h: number) => new Date(Date.now() + 3 * 86_400_000 + h * 3_600_000).toISOString();
    const booked = await call('desk', 'POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST visit', member_id: ids.member, staff_id: people.desk!.id, start_at: at(0), end_at: at(1) }, override: { reason: 'ZZTEST' } }); expect(booked.s, booked.text.slice(0, 300)).toBeLessThan(300);
    const referral = await engine.createRecord(sys, 'referral', { program_id: ids.program, person_first_name: 'ZZTEST', person_last_name: 'Someone', person_cin: '91234567A', owner_id: people.ana!.id }, { system: true }); const linked = await call('ana', 'POST', `/api/intake/referrals/${referral.id}/member`, { memberId: ids.member }); expect(linked.s, linked.text.slice(0, 300)).toBe(200);
    const [letter] = await db.query<{ id: string }>(`insert into o_document (agency_id, name, category, created_by, owner_id) values ($1, 'ZZTEST letter.pdf', 'other', $2, $2) returning id`, [agencyId, people.ana!.id]); const filed = await call('ana', 'POST', `/api/documents/${letter!.id}/links`, { object: 'member', record_id: ids.member }); expect(filed.s, filed.text.slice(0, 300)).toBeLessThan(300);
    // Anyone who may report does so about any member, and the form says how to find them. Work somebody else gave them, an appointment or a task, may name its member too; a place on the care team may not.
    const meta = (await call('ana', 'GET', '/api/meta')).b.objects as any[]; const purpose = (o: string) => meta.find((x) => x.key === o).fields.find((f: any) => f.key === 'member_id').purpose; expect([purpose('grievance'), purpose('incident_report'), purpose('note')]).toEqual(['reporting', 'reporting', undefined]);
    // Rory writes it, because the sweep below asks as Ana, who would rightly see a report of her own.
    const report = await call('rory', 'POST', '/api/o/incident_report', { member_id: ids.member, type: 'fall_or_injury', severity: 'moderate', occurred_at: at(-80), place: 'community', description: 'ZZTEST', immediate_action: 'ZZTEST' }); expect(report.s, report.text.slice(0, 300)).toBe(201);
    const note = () => call('ana', 'POST', '/api/o/note', { member_id: ids.member, type: 'care_coordination', service_date: at(-73).slice(0, 10) }); expect((await note()).text).toContain('outside your caseload');
    const given = await engine.createRecord(sys, 'task', { subject: 'ZZTEST Call them', member_id: ids.member, assignee_id: people.ana!.id, status: 'open' }, { system: true, skipHooks: true }); const written = await note(); expect(written.s, written.text.slice(0, 300)).toBe(201);
    expect((await call('ana', 'POST', '/api/o/care_team_member', { name: 'ZZTEST', role: 'other', user_id: people.ana!.id, active: true, member_id: ids.member })).text).toContain('outside your caseload'); await db.query(`delete from o_task where id = $1`, [given.id]); await db.query(`delete from o_note where id = $1`, [written.b.id]); // A note she wrote herself names its member to her, as it should.
    // Each choice stands in the audit trail of the member, once, without a name. The note for given work is not one of them.
    const used = await db.query<{ user_id: string; summary: string; changes: Record<string, unknown> }>(`select user_id, summary, changes from audit_log where agency_id = $1 and action = 'chosen_outside' and record_id = $2 order by at`, [agencyId, ids.member]);
    expect(used.map((u) => [u.user_id, Object.keys(u.changes)[0], u.summary])).toEqual([[people.desk!.id, 'calendar_event', 'Chose a member outside the caseload to book an appointment'], [people.ana!.id, 'referral', 'Chose a member outside the caseload to match a referral'],
      [people.ana!.id, 'document', 'Chose a member outside the caseload to file a document'], [people.rory!.id, 'incident_report', 'Chose a member outside the caseload to file a grievance or an incident']]);
    // None of it opens the member.
    for (const who of ['ana', 'desk']) expect((await call(who, 'GET', `/api/o/member/${ids.member}`)).s).toBe(404);
    await db.query(`delete from doc_link where document_id = $1`, [letter!.id]); await db.query(`delete from o_document where id = $1`, [letter!.id]); await db.query(`update o_referral set deleted_at = now() where id = $1`, [referral.id]); await db.query(`update o_task set deleted_at = now() where referral_id = $1`, [referral.id]);
  });
  other('keeps every billing list, and every billing record asked for by its ID, to the caseload', async () => {
    const admin = people.admin!.id; const day = '2026-01-02'; const theirs: Record<string, string> = {}; const own: Record<string, string> = {}; const NEAR = 'Ownbilled';
    expect((await call('admin', 'PUT', '/api/billing/member-billing/settings', { on: true, classes: ['self_pay'] })).s).toBe(200);
    const near = (await engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: NEAR, date_of_birth: '1970-02-03', care_manager_id: people.part!.id, status: 'active' }, { system: true })).id;
    const batch = (await engine.createRecord(sys, 'billing_batch', { payer_id: ids.payer, file_name: 'zztest-837P.txt', file_content: MARK, owner_id: people.part!.id }, { system: true, skipHooks: true })).id;
    const remittance = (await engine.createRecord(sys, 'remittance', { payer_id: ids.payer, total_paid: 20, payment_date: day, owner_id: people.part!.id }, { system: true, skipHooks: true })).id;
    const deposit = (await engine.createRecord(sys, 'payment_batch', { name: 'ZZTEST mail', status: 'open', deposit_date: day, control_total: 20, owner_id: people.part!.id }, { system: true, skipHooks: true })).id;
    for (const [made, member] of [[theirs, ids.member!], [own, near]] as const) {
      const add = async (object: string, data: Record<string, unknown>) => { made[object] = (await engine.createRecord(sys, object, { ...(object === 'claim_submission' ? {} : { member_id: member }), owner_id: admin, ...data }, { system: true, skipHooks: true })).id; };
      await add('service_line', { payer_id: ids.payer, program_id: ids.program, status: 'held', hold_reason: 'other', units: 1, charge: 10, service_date: day, service_code: 'G9012', rendering_user_id: people.part!.id, self_pay: true, patient_responsibility: 10, balance: 10 });
      const held = made.service_line!; await add('service_line', { payer_id: ids.payer, program_id: ids.program, status: 'non_billable', units: 1, service_date: day, service_code: 'G9012', non_billable_reason: 'ZZTEST', non_billable_by: admin, non_billable_at: '2026-01-05T18:00:00Z' }); made.not_billable = made.service_line!; made.service_line = held;
      await add('service_line', { payer_id: ids.payer, status: 'member_bill', units: 1, charge: 10, balance: 10, service_date: day, service_code: 'G9012' }); made.member_bill = made.service_line!; made.service_line = held;
      await add('note', { type: 'care_coordination', status: 'signed', billable: false, author_id: admin, service_date: day }); await db.query(`update o_note set billable = true where id = $1`, [made.note]); await add('billing_transaction', { type: 'member_credit', status: 'posted', amount: 5, posted_on: day }); await add('authorization', { payer_id: ids.payer, program_id: ids.program, service_code: 'G9012', units_authorized: 10, status: 'approved', start_date: day });
      await add('claim', { payer_id: ids.payer, status: 'draft', total_charge: 10, service_from: day, service_to: day }); await add('claim_submission', { claim_id: made.claim, batch_record_id: batch });
      await add('member_receipt', { amount: 5, method: 'cash', received_on: day, received_by: admin, status: 'issued' }); await add('member_statement', { statement_date: day, balance: 10, status: 'ready', content: { mail_note: member === near ? NEAR : MARK } });
      await add('processor_transaction', { amount: 5, amount_due: 5, status: 'succeeded', source: 'staff', started_at: '2026-01-02T18:00:00Z' }); await add('remittance_line', { remittance_id: remittance, claim_id: made.claim, service_line_id: held, paid: 10 });
      await add('work_item', { claim_id: made.claim, type: 'denial', status: 'open', received_on: day }); await add('payment_batch_item', { batch_id: deposit, amount: 10, kind: 'member', method: 'check', payment_date: day });
    }
    const act = (name: string, input: unknown = {}) => ['POST', `/api/actions/${name}`, input] as const; const get = (path: string) => ['GET', `/api/billing/${path}`] as const;
    // One line for each list: the way it is asked, and where the rows are in the answer.
    const lists: Array<[string, readonly [string, string, unknown?], (b: any) => any[]]> = [
      ['receipts', get('receipts'), (b) => b.receipts], ['statements', get('statements'), (b) => b.statements], ['payment log', get('payments/log'), (b) => b.transactions], ['member accounts', get('member-accounts'), (b) => b.accounts],
      ['open balances', act('list_open_balances'), (b) => b.balances], ['missing charges', act('get_missing_charges', { from: '2025-12-01', to: '2026-01-31' }), (b) => b.notes], ['not billable decisions', act('get_not_billable_decisions', { month: '2026-01' }), (b) => b.decisions],
      ['services of a staff member', act('get_staff_service_review', { month: '2026-01', user_id: people.part!.id }), (b) => b.services], ['claims of a batch', get(`batches/${batch}`), (b) => b.claims], ['lines of a remittance', get(`remittances/${remittance}`), (b) => b.lines],
    ];
    const wrong: string[] = []; const idsIn = (list: any[]) => new Set(list.flatMap((r) => [r.id, r.member_id, r.claim_id].filter(Boolean)));
    for (const [name, [method, path, body], rowsOf] of lists) {
      const all = await call('billing', method, path, body); const some = await call('part', method, path, body); if (all.s !== 200 || some.s !== 200) { wrong.push(`${name}: ${all.s} ${some.s} ${(all.s === 200 ? some : all).text.slice(0, 160)}`); continue; }
      const full = idsIn(rowsOf(all.b)); const seen = idsIn(rowsOf(some.b)); const has = (set: Set<string>, side: Record<string, string>, member: string) => [member, ...Object.values(side)].some((x) => set.has(x));
      if (!has(full, theirs, ids.member!) || !has(full, own, near)) wrong.push(`${name}: a biller who sees every member misses one`);
      if (has(seen, theirs, ids.member!) || some.text.includes(MARK)) wrong.push(`${name}: shows a member outside the caseload`); if (!has(seen, own, near)) wrong.push(`${name}: misses the person's own member`);
    }
    // A payment batch and a remittance belong to the agency: the other lines are counted or stand there without a name.
    expect((await call('part', 'GET', `/api/billing/remittances/${remittance}`)).b.hidden).toBe(1); expect((await call('part', ...act('get_payment_batch', { batch_id: deposit }))).b.items.map((i: any) => i.member_name).sort()).toEqual(['Restricted', `ZZTEST ${NEAR}`]);
    // By its ID, in the address or in what is sent: not found for the others, and the same request reaches the person's own.
    const byId: Array<[string, (side: Record<string, string>, member: string) => readonly [string, string, unknown?]]> = [
      ['charge', (x) => ['POST', `/api/billing/charges/${x.service_line}/recheck`, {}]], ['claim', (x) => get(`claims/${x.claim}`)], ['member account', (_x, m) => get(`member-accounts/${m}`)], ['member balance', (_x, m) => get(`members/${m}/balance`)], ['superbill', (_x, m) => get(`member-accounts/${m}/superbill?from=${day}&to=${day}`)],
      ['statement', (x) => get(`statements/${x.member_statement}`)], ['receipt', (x) => get(`receipts/${x.member_receipt}/pdf`)], ['statement as a file', (x) => get(`statements/${x.member_statement}/pdf`)], ['superbill as a file', (_x, m) => get(`member-accounts/${m}/superbill/pdf?from=${day}&to=${day}`)], ['statement before it is made', (_x, m) => get(`member-accounts/${m}/statement-preview/pdf`)],
      ['refunds of a member', (_x, m) => act('list_member_refunds', { member_id: m })], ['sliding fees of a member', (_x, m) => act('list_member_sliding_fees', { member_id: m })], ['follow-up item', (x) => get(`follow-up/${x.work_item}/work`)], ['receipt for a member', (_x, m) => ['POST', '/api/billing/receipts', { member_id: m, amount: 1, method: 'check', reference: '1' }]],
      ['hold on a charge', (x) => act('hold_charge', { charge_id: x.service_line, reason: 'other' })], ['history of a claim', (x) => act('get_claim_history', { claim_id: x.claim })], ['coding of a note', (x) => act('get_note_coding', { note_id: x.note })], ['services of the same day', (x) => act('get_same_day_services', { charge_id: x.service_line })],
    ];
    for (const [name, ask] of byId) { const no = await call('part', ...ask(theirs, ids.member!)); if (no.s !== 404) wrong.push(`${name}: ${no.s} for a member outside the caseload`); const yes = await call('part', ...ask(own, near)); if (yes.s === 404 || yes.s >= 500) wrong.push(`${name}: ${yes.s} for the person's own member ${yes.text.slice(0, 160)}`); }
    for (const path of [`batches/${batch}/file`, `payer-files/batch/${batch}`]) { if ((await call('part', ...get(path))).s !== 403) wrong.push(`${path}: a whole file for a part of the members`); if ((await call('billing', ...get(path))).s !== 200) wrong.push(`${path}: closed to a biller who sees every member`); }
    expect(wrong).toEqual([]);
  }, 60_000);
  other('counts the recipients of a broadcast outside the caseload and does not name them', async () => {
    await db.query(`update role set permissions = permissions || array['broadcast.view'] where agency_id = $1 and key = 'care_manager'`, [agencyId]); const see = async (who: string) => (await call(who, 'GET', `/api/messaging/broadcasts/${ids.broadcast}`)).b;
    expect((await see('admin')).recipients).toHaveLength(1); const ana = await see('ana'); expect(ana).toMatchObject({ recipients: [], hidden: 1 }); expect(JSON.stringify(ana)).not.toContain(MARK);
  });
  other('does not give away a masked value through a filter, a sort order or a total', async () => {
    const ssn = { filters: [{ field: 'ssn', op: 'eq', value: '123-45-6789' }] };
    for (const who of ['billing', 'ana']) for (const [path, body] of [['query', ssn], ['query', { sort: [{ field: 'ssn', dir: 'asc' }] }], ['aggregate', { groupBy: ['ssn'] }], ['aggregate', ssn], ['lookup', { q: '', ...ssn }]] as const) { const r = await call(who, 'POST', `/api/o/member/${path}`, body); expect([400, 403], `${who} ${path}`).toContain(r.s); expect(r.text).not.toContain('123456789'); }
    // The number is stored encrypted, so nobody filters by a part of it, not even somebody who may read it.
    const all = await call('admin', 'POST', '/api/o/member/query', ssn); expect(all.s, all.text).toBeGreaterThanOrEqual(400); expect(all.text).not.toContain('123456789');
  });
  /** What the addresses asked with a body are asked here. The catalog of the assistant says of each whether it reads or writes; one that reads must be here, or below with the reason why it names no member. */
  const ASKED: Record<string, () => unknown[]> = {
    '/api/calendar/search': () => [{ q: MARK }], '/api/duplicates/check': () => [{ object: 'member', values: { first_name: 'ZZTEST', last_name: MARK, date_of_birth: '1981-04-09' } }],
    '/api/messaging/threads/query': () => [{}, { q: MARK }], '/api/audit/query': () => [{}, { q: MARK }], '/api/audit/export': () => [{}, { q: MARK }], '/api/meds/check': () => [{ member_id: ids.member, name: 'ZZTEST' }],
    '/api/calendar/find-time': () => [{ from: VISIT.start, to: VISIT.end, required_staff_ids: [people.admin!.id], duration_minutes: 30 }], '/api/messaging/broadcasts/preview': () => [{ audience: 'member', channel: 'sms', templateId: ids.message_template }, { audience: 'lead', channel: 'email', templateId: ids.message_template }],
    '/api/clinical/disclosures/check': () => [{ memberId: ids.member, categories: ['general_medical'] }], '/api/documents/templates/preview': () => [{ body: WORDS, member_id: ids.member }, { body: WORDS, object: 'task', record_id: ids.task }], '/api/documents/templates/preview-pdf': () => [{ body: WORDS, member_id: ids.member }],
    '/api/authorizations/:id/packet': () => [{ documentIds: [] }, { documentIds: [ids.document], reason: 'ZZTEST' }], '/api/clinical/forms/:id/preview': () => [{ member_id: ids.member }], '/api/health-exchange/members/:id/preview': () => [{ kinds: ['problem', 'medication'], recipient: { kind: 'member' } }], '/api/compliance/privacy/:id/find': () => [{ ...SPAN, object: 'member' }], '/api/funding/grants/:id/check': () => [{}],
    '/api/calendar/conflicts': () => [{ event: { kind: 'appointment', title: 'ZZTEST', member_id: ids.member, staff_id: people.admin!.id, start_at: VISIT.start, end_at: VISIT.end } }], '/api/calendar/free-busy': () => [{ from: VISIT.start, to: VISIT.end, staff_ids: [people.admin!.id] }],
    '/api/messaging/compose/options': () => [{ person: { object: 'member', id: ids.member } }, { person: { object: 'lead', id: ids.lead } }], '/api/messaging/templates/render': () => [{ text: 'Hello {{member.first_name}} {{member.last_name}} {{person.last_name}}', channel: 'sms', person: { object: 'member', id: ids.member } }],
    '/api/automation/test': () => [{ object: 'member', recordId: ids.member, body: { trigger: { type: 'record_created' }, actions: [{ type: 'create_task', subject: 'ZZTEST {{last_name}}' }] } }], '/api/automation/rules/:id/test': () => [{ recordId: ids.member }],
    '/api/reports/how-counted': () => [...REPORTS.map((definition) => ({ definition })), { definition: { ...REPORTS[1], filters: [{ field: 'member_id', op: 'eq', value: ids.member }] } }], '/api/compliance/reports/grievance-log': () => [SPAN], '/api/compliance/downtime-kit': () => [{ parts: ['due'], sheets: 1 }],
    '/api/clinical/members/:id/chart-paper': () => [{ parts: ['summary', 'care_plans', 'notes', 'assessments'] }], '/api/dashboards/run-widget': () => [{ dashboardId: ids.dashboard, widgetId: 'w1' }, ...REPORTS.map((definition, i) => ({ widget: { id: `w${i}`, kind: 'report', definition, x: 0, y: 0, w: 6, h: 6 } }))],
    '/api/reports/run': () => REPORTS.map((definition) => ({ definition })), '/api/reports/:id/run': () => [{}], '/api/reports/ecm-summary': () => [SPAN], '/api/reports/export': () => REPORTS.map((definition) => ({ definition, format: 'csv' })), '/api/reports/:id/export': () => [{ format: 'csv' }], '/api/reports/ecm-summary/export': () => [{ ...SPAN, format: 'xlsx' }], '/api/dashboards/:id/export': () => [{}], 
    '/api/calendar/booked-time/export': () => [{ ...SPAN, format: 'csv' }], '/api/reports/required/:id/file': () => [{}],
    '/api/documents/zip': () => [{ ids: [ids.document] }], '/api/billing/statements/mail-file': () => [{ ids: [ids.member_statement ?? ids.member] }], '/api/o/:object/export': () => [{ format: 'csv' }, { format: 'csv', q: MARK }], ...Object.fromEntries(['open-balances', 'member-accounts', 'expected-charges'].map((list) => [`/api/billing/lists/${list}/file`, () => [{ format: 'csv' }]])), '/api/billing/months/2099-12/file': () => [{ kind: 'unbilled', format: 'csv' }], '/api/foster/homes/:id/licensing-file': () => [{ ...SPAN, reason: 'ZZTEST' }], '/api/compliance/privacy/:id/affected/report': () => [{}], '/api/compliance/privacy/:id/evidence/:row': () => [{}],
  };
  const REPORTS = ['member', 'task', 'note', 'claim'].map((object) => ({ object, type: 'detail', columns: [{ field: object === 'member' ? 'last_name' : 'member_id' }], filters: [] })); const SPAN = { from: '2026-01-01', to: '2026-12-31' }; const VISIT = { start: '', end: '' }; const WORDS = '<p>{{member.first_name}} {{member.last_name}}</p>';
  const NAMES_NOBODY: Record<string, string> = {
    '/api/forms/:id/print-sample': 'A blank form', '/api/forms/:id/pdf-sample': 'Sample answers that were sent along',
      '/api/workforce/rosters/file': 'staff who are enrolled with a payer, no member',
    '/api/calendar/recurrence/preview': 'Dates only', '/api/reports/schedules/preview': 'Dates only', '/api/billing/units/preview': 'Units and money for minutes that were sent along', '/api/dashboards/period-text': 'Dates only', '/api/exchange/recognize': 'Which health plan and kind of file a file name belongs to', '/api/billing/payment-plans/consent-text': 'Wording for amounts and dates that were sent along', '/api/clinical/consents/ascmi-form': 'Which edition of a form fits three answers',
    '/api/billing/edi/parse': 'Only the text that was pasted', '/api/eligibility/parse': 'Only the text that was pasted', '/api/reports/schedules/recipients': 'Staff who may not open the report', '/api/meds/directions': 'Words for the dose that was sent along', '/api/crm/lead-forms/test': 'Only the answers that were sent along',
  };
  /** The long question is asked in five files that run beside each other: the lists in three thirds of the addresses (here, caseload-lists-2 and -3), the restricted case in two halves (caseload-restricted and -2). Together they ask every address. */
  whole('shows nothing about the member in any list, whichever way it is asked', async () => {
    const { allObjects } = await import('../../src/platform/registry.js'); const { allActions } = await import('../../src/platform/actions.js'); const { oneOfEach } = await import('./one-of-each.js');
    // Every part of the product is switched on, and the agency has what it makes itself: a report, a dashboard, a rule and a template.
    await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [agencyId, JSON.stringify({ foster: { on: true }, time: { on: true }, meds: { on: true, programs: [ids.program] }, messaging: { broadcastTo: ['member', 'lead'] } })]); await make('message_template', { name: 'ZZTEST', channel: 'any', body: 'Hello {{member.first_name}} {{member.last_name}}' });
    const setup = async (key: string, path: string, body: unknown) => { const r = await call('admin', 'POST', path, body); const id = r.b?.[key]?.id ?? r.b?.id; expect(id, `${key}: ${r.text.slice(0, 300)}`).toBeTruthy(); ids[key] = id; };
    await setup('report', '/api/reports', { name: 'ZZTEST', definition: REPORTS[0], visibility: 'shared' }); await setup('dashboard', '/api/dashboards', { name: 'ZZTEST', visibility: 'shared', definition: { widgets: [{ id: 'w1', kind: 'report', reportId: ids.report, x: 0, y: 0, w: 6, h: 6 }], filters: {} } });
    await setup('rule', '/api/automation/rules', { name: 'ZZTEST', object: 'member', body: { trigger: { type: 'record_created' }, actions: [{ type: 'create_task', subject: 'ZZTEST {{last_name}}' }] } });
    const { all, failed } = await oneOfEach(sys, ids, people.admin!.id, MARK); expect(failed).toEqual([]); expect(Object.entries(all).filter(([, v]) => !v.length)).toEqual([]);
    const routes: Array<[string, string]> = []; const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if ((m === 'GET' && !(r as { websocket?: boolean }).websocket) || m === 'POST') routes.push([m, r.url]); });
    await list.register((await import('@fastify/websocket')).default as any); await list.register((await import('@fastify/multipart')).default as any); await list.register((await import('../../src/platform/routes.js')).platformRoutes); await list.register((await import('../../src/routes/index.js')).moduleRoutes); await list.close(); const { addDays } = await import('../../src/lib/agency-date.js'); expect(routes.length).toBeGreaterThan(300);
    // /api/v1 answers a key of the agency's API, not a signed-in person; its own test asks it with a key of limited access.
    const elsewhere = /^\/fhir\/|^\/api\/(console|public|portal|auth|v1)\b|stream|events\/live/; const generic = /^\/api\/o\/:object\/(query|aggregate|lookup)$|^\/api\/o\/document\/(query|lookup)$/;
    await import('../../src/modules/assistant/catalog/index.js'); const { routeActions, routeSkips } = await import('../../src/modules/assistant/catalog.js');
    const own = /^\/api\/assistant\//; /* The assistant's own conversation: it writes, and what it reads goes through the other addresses. */ const says = new Map<string, string>([...routeActions.map((a) => [`${a.method} ${a.path}`, /* A step that opens a page asks for nothing here, and a file behind a password is not a list: its own rule is tested with it. */ a.effect === 'read' && !a.card?.page && !a.card?.asks?.some((x) => x.kind === 'secret') ? 'reads' : 'writes'] as const), ...routeSkips.map((k) => [`${k.method} ${k.path}`, /* What the assistant reads in another way. The other reasons are signals and steps, which answer with no list. */ k.why === 'own_way' ? 'reads' : 'writes'] as const)]);
    const unsaid = routes.filter(([m, r]) => m === 'POST' && !elsewhere.test(r) && !generic.test(r) && !own.test(r)).flatMap(([, r]) => { const is = says.get(`POST ${r}`) ?? 'not in the catalog'; return is === 'writes' || (is === 'reads' && (ASKED[r.replace(':list', 'open-balances').replace(':period', '2099-12')] || NAMES_NOBODY[r] || /^\/api\/(o\/|actions\/)/.test(r))) ? [] : [`${r} ${is}`]; }); expect(unsaid).toEqual([]);
    await db.query(`update o_document set mime = 'text/plain' where agency_id = $1 and mime is null`, [agencyId]); await db.query(`update o_member_statement set content = $2 where agency_id = $1 and member_id = $3`, [agencyId, JSON.stringify({ mail_to: { lines: [`ZZTEST ${MARK}`, '1 Test St', 'Test, CA 93000'] }, statement_date: '2026-01-02', balance: 1 }), ids.member]);
    const [visit] = await db.query<{ start_at: Date; end_at: Date }>(`select start_at, end_at from o_calendar_event where id = $1`, [ids.calendar_event]); Object.assign(VISIT, { start: new Date(visit!.start_at).toISOString(), end: new Date(visit!.end_at).toISOString() });
    const objects = allObjects().map((o) => o.key);
    // Where there is one ID, it is asked for every record there is; the rest of the address is the record's type.
    const questions = Object.entries(ASKED).flatMap(([route, bodies]) => bodies().flatMap((body) => (route.includes(':object') ? objects : ['']).flatMap((object) => (route.includes(':id') ? (/members\/:id/.test(route) ? [ids.member!] : [...new Set(Object.values(ids))]) : ['']).map((id) => ({ route, body, path: route.replace(':object', object).replace(/:[a-zA-Z]+/g, id) })))));
    // These stop the administrator only after the person's right to the record is settled, or ask for a password before anything else.
    const STOPS: Record<string, string> = { '/api/documents/zip': 'file_missing', '/api/authorizations/:id/packet': 'file_missing', '/api/compliance/reports/grievance-log': 'identity_needed', '/api/compliance/privacy/:id/affected/report': 'identity_needed', '/api/compliance/privacy/:id/evidence/:row': 'identity_needed' };
    // The audit log asks everybody for a reason first; it is given here, so that the log itself is asked too.
    for (const p of Object.keys(people)) await call(p, 'POST', '/api/actions/open_audit_log', { reason: 'ZZTEST list check' });
    const never: string[] = []; for (const route of Object.keys(ASKED)) { let best = 999, why = ''; for (const q of questions.filter((t) => t.route === route).slice(0, 400)) { const r = await call('admin', 'POST', q.path, q.body); if (r.s < best) { best = r.s; why = r.text.slice(0, 200); } if (r.s < 300) break; } if (best >= 300 && !(STOPS[route] && why.includes(STOPS[route]!))) never.push(`${route} ${best} ${why}`); }
    // A page that wants dates or a program is asked with them: the first way that gives the administrator an answer is the way everybody is asked, besides the two plain ones.
    const member = `member_id=${ids.member}&memberId=${ids.member}&member=${ids.member}`; const day = VISIT.start.slice(0, 10); const month = day.slice(0, 7); const rest = `date=${day}&day=${day}&month=${month}&year=${day.slice(0, 4)}&test=${MARK}&conversation_id=${ids.member}`;
    const program = `program_id=${ids.program}&programId=${ids.program}&program=${ids.program}&payer_id=${ids.payer}`;
    const WAYS = ['', '?lang=es', `?${member}&q=${MARK}&search=${MARK}`, `?from=${addDays(day, -300)}&to=${addDays(day, 60)}&${rest}&period=${month}`, `?from=${VISIT.start}&to=${VISIT.end}&start=${VISIT.start}&end=${VISIT.end}&${rest}&period=${day}`, `?${program}&from=${month}-01&to=${day}&${rest}&period=${month}`, `?format=csv&${program}`, `?${member}&${program}&category=other`, `?${program}`, `?format=pdf&from=${month}-01&to=${day}`, '?from=1&to=1'];
    const PART: Record<string, string> = { side: 'front', version: '1', format: 'csv', userId: people.admin!.id }; const at = (route: string, id: string) => route.replace(/:([a-zA-Z]+)/g, (_, k: string) => PART[k] ?? id);
    const wayOf = new Map<string, string>(); const silent: string[] = [];
    for (const [method, route] of routes) {
      if (method !== 'GET' || elsewhere.test(route) || route.includes(':object')) continue; let best = 0; let why = '';
      for (const id of route.includes(':') ? [...new Set(Object.values(ids))] : ['']) {
        for (const way of WAYS) { const r = await call('admin', 'GET', at(route, id) + way); if (r.s < 300) { wayOf.set(route, way); break; } if (r.s !== 404 || !best) { best = r.s; why = r.text.slice(0, 170); } if (r.s === 404) break; }
        if (wayOf.has(route)) break;
      }
      if (!wayOf.has(route)) silent.push(`${route} ${best} ${why}`);
    }
    // Every list must have answered the administrator, or nothing is proven about it. An address of one record (:id) may stay without an answer: the record made here can lack what it prints.
    expect(silent.filter((x) => !x.split(' ')[0]!.includes(':') && !x.startsWith('/api/o/document/*'))).toEqual([]);
    expect(never).toEqual([]);
    const told: string[] = []; const broken: string[] = []; const asked = new Set<string>(); let answered = 0; const known = Object.keys(ids);
    // LISTS_PART=2/3 asks the second third of the addresses; 1/1 asks all of them in one run.
    const [part, parts] = (process.env.LISTS_PART ?? '1/3').split('/').map(Number) as [number, number]; const mine = (name: string) => [...(name.startsWith('/') ? name.split(/[ ?]/)[0]! : name)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % parts === part - 1;
    const ask = async (who: string, method: string, path: string, name: string, body?: unknown) => { if (!mine(name)) return; const k = `${who} ${method} ${path}${JSON.stringify(body)}`; if (asked.has(k)) return; asked.add(k); const r = await call(who, method, path, body); if (r.s < 300) answered += 1; if (r.s >= 500) broken.push(`${name}: ${r.b?.message ?? r.s}`); if (r.text.includes(MARK)) told.push(`${who}: ${name}`); };
    const inParallel = async (jobs: Array<() => Promise<void>>) => { let i = 0; await Promise.all(Array.from({ length: 12 }, async () => { while (i < jobs.length) await jobs[i++]!(); })); };
    // An address with an ID is tried with the ID of every record by the administrator alone. Where even they hear "not found", it is another kind of record, and nobody else needs to ask.
    const fits = new Map<string, string[]>(); const first: Array<() => Promise<void>> = []; const tryIt = (route: string, id: string, ask: () => Promise<{ s: number }>) => first.push(async () => { if ((await ask()).s !== 404) { const l = fits.get(route) ?? []; if (!l.includes(id)) l.push(id); fits.set(route, l); } });
    for (const [method, route] of routes) if (method === 'GET' && !elsewhere.test(route) && !route.includes(':object') && route.includes(':') && !/members?\/:|:memberId/.test(route) && mine(route)) for (const id of new Set(known.map((o) => ids[o]!))) for (const extra of new Set(['', wayOf.get(route) ?? ''])) tryIt(route, id, () => call('admin', 'GET', at(route, id) + extra));
    const askable = questions.filter((q) => !q.route.includes(':id') || /members\/:id/.test(q.route)); const single = questions.filter((q) => !askable.includes(q)); for (const q of single.filter((x) => mine(x.route))) first.push(async () => { if ((await call('admin', 'POST', q.path, q.body)).s !== 404) askable.push(q); });
    await inParallel(first);
    // Nell has no cases at all, Ana has another member, and the auditor was approved for a program in which this member has no case.
    const other = (await engine.createRecord(sys, 'program', { name: 'ZZTEST other program', type: 'ecm' }, { system: true, skipHooks: true })).id;
    await (await import('../auditor.js')).approveAuditor(agencyId, people.auditor!.id, [other]);
    for (const who of SECOND ? [] : ['nell', 'ana', 'trainee', 'outreach', 'part', 'auditor']) {
      const jobs: Array<() => Promise<void>> = [];
      for (const [method, route] of routes) { if (method !== 'GET' || elsewhere.test(route)) continue;
        for (const object of route.includes(':object') ? objects : ['']) for (const id of route.includes(':') ? (object ? [ids[object] ?? ids.member!] : /members?\/:|:memberId/.test(route) ? [ids.member!] : fits.get(route) ?? []) : [''])
          for (const extra of new Set(route.includes(':') ? ['', wayOf.get(route) ?? ''] : ['', WAYS[1]!, wayOf.get(route) ?? ''])) jobs.push(() => ask(who, 'GET', at(route.replace(':object', object), id) + extra, route + (object ? ` (${object})` : '') + (extra === WAYS[1] ? ' with the member' : extra ? ' with dates' : ''))); }
      for (const object of objects) for (const [path, body] of [['query', { q: MARK }], ['query', {}], ['lookup', { q: '' }], ['lookup', { q: MARK }], ['aggregate', { groupBy: ['member_id'] }], ['aggregate', { groupBy: ['last_name'] }]] as const) jobs.push(() => ask(who, 'POST', `/api/o/${object}/${path}`, `${object} ${path}`, body));
      for (const q of askable) jobs.push(() => ask(who, 'POST', q.path, q.route, q.body));
      for (const a of allActions()) { if (a.effect !== 'read') continue; const shape = a.input.shape as Record<string, any>;
        // Every ID an action asks for is the one of the record with that name, and a question is about the member's name.
        const input = Object.fromEntries(Object.keys(shape).flatMap((k) => { const v = /^(member|memberId|member_id)$/.test(k) ? ids.member : ids[k.replace(/_?id$/i, '')] ?? (/^(q|query|search|text)$/.test(k) ? MARK : k === 'id' ? ids[(getNoun(a.name))] : k === 'object' ? 'member' : k === 'record_id' ? ids.member : undefined); return v && shape[k].safeParse(v).success ? [[k, v]] : []; }));
        for (const body of [{}, input]) jobs.push(() => ask(who, 'POST', `/api/actions/${a.name}`, `action ${a.name}`, body)); }
      await inParallel(jobs);
    }
    if (!SECOND) { expect(answered).toBeGreaterThan(1000 / parts); expect({ told: [...new Set(told)].sort(), broken: [...new Set(broken)].sort() }).toEqual({ told: [], broken: [] }); return; }

    // A second member has a case in a program with a sensitive tag, and one record of every type that hangs on it. The administrator opens every member and has not opened these: no answer that tells who the
    // member is names the program, by name or ID, and no answer at all holds a word of a record that is closed with the case.
    const { getObject } = await import('../../src/platform/registry.js'); const SAFE = `Lanternfold${MARK.slice(11)}`; const WHO = `Brindlewick${MARK.slice(11)}`; const SHUT = `Hushwords${MARK.slice(11)}`;
    const add = async (object: string, data: Record<string, unknown>) => (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id; const admin = people.admin!.id; const second = await add('member', { first_name: 'ZZTEST', last_name: WHO, date_of_birth: '1984-03-02', care_manager_id: admin, owner_id: admin, status: 'active' }); const safe = await add('program', { name: SAFE, type: 'ecm', status: 'active', record_tag: 'sensitive_service' });
    const seal: Record<string, string> = { member: second, program: safe, payer: ids.payer!, calendar: ids.calendar!, episode: await add('episode', { member_id: second, owner_id: admin, program_id: safe, payer_id: ids.payer, stage: 'enrolled', care_manager_id: admin }) };
    // What an agency sets up once (a list of needs, a payer) serves both members.
    for (const { key, fields } of allObjects()) if (ids[key] && !seal[key] && !fields.some((f) => ['member', 'episode', 'program', 'referral', 'lead'].includes(f.ref ?? ''))) seal[key] = ids[key]!;
    // The consents made here are about the whole member (the first kind of the list): they stay readable without the case. Those of a case are in sensitive-tags.db.test.ts.
    const closed = await oneOfEach(sys, seal, admin, (object) => (object !== 'consent' && getObject(object)?.fields.some((f) => f.key === 'sensitive_tags') && (getObject(object)!.fields.some((f) => f.ref === 'episode' || f.ref === 'program')) ? SHUT : 'ZZTEST')); expect(closed.failed).toEqual([]);
    // In a file each line is an answer of its own: a task of setting up the program names it and nobody.
    const named = new Set<string>(); const spoken = new Set<string>(); const hear = async (method: string, path: string, name: string, body?: unknown, share = name) => { if (!mine(share)) return; const r = await call('admin', method, path, body); if (r.s >= 300) return;
      // The programs a new referral can go to: a restricted case is not counted there, so the program stands in the list for every member and tells nothing.
      const text = name === '/api/members/:id/contact' ? JSON.stringify({ ...r.b, startable: [] }) : r.text;
      for (const part of name.endsWith('/export') ? text.split('\n') : [text]) if ((part.includes(SAFE) || part.includes(safe)) && (part.includes(WHO) || part.includes(second))) named.add(name); if (r.text.includes(SHUT)) spoken.add(name); };
    const swap = (text: string) => Object.entries(ids).reduce((t, [k, v]) => (v && seal[k] ? t.replaceAll(v, seal[k]!) : t), text).replaceAll(MARK, WHO); const last: Array<() => Promise<void>> = [];
    for (const [method, route] of routes) { if (method !== 'GET' || elsewhere.test(route)) continue; const by = /members?\/:|:memberId/.test(route) ? [second] : [...new Set((fits.get(route) ?? []).map(swap))];
      for (const object of route.includes(':object') ? objects : ['']) for (const id of route.includes(':') ? (object ? [seal[object] ?? second] : by) : ['']) for (const extra of new Set(['', swap(WAYS[1]!), swap(wayOf.get(route) ?? '')])) last.push(() => hear('GET', at(route.replace(':object', object), id) + extra, route + (object ? ` (${object})` : ''))); }
    for (const object of objects) for (const [path, body] of [['query', {}], ['query', { q: SHUT }], ['lookup', { q: '' }], ['aggregate', { groupBy: ['program_id'] }], ['aggregate', { groupBy: ['member_id'] }]] as const) last.push(() => hear('POST', `/api/o/${object}/${path}`, `${object} ${path}`, body));
    for (const q of askable) last.push(() => hear('POST', swap(q.path), q.route.includes(':object') ? q.path : q.route, JSON.parse(swap(JSON.stringify(q.body ?? {}))), q.route));
    for (const a of allActions()) if (a.effect === 'read') { const shape = a.input.shape as Record<string, any>; const input = Object.fromEntries(Object.keys(shape).flatMap((k) => { const v = /^(member|memberId|member_id)$/.test(k) ? second : seal[k.replace(/_?id$/i, '')] ?? (k === 'id' ? seal[getNoun(a.name)] : k === 'object' ? 'member' : k === 'record_id' ? second : undefined); return v && shape[k].safeParse(v).success ? [[k, v]] : []; })); for (const body of [{}, input]) last.push(() => hear('POST', `/api/actions/${a.name}`, `action ${a.name}`, body)); }
    await inParallel(last); expect({ told: [...new Set(told)].sort(), broken: [...new Set(broken)].sort(), named: [...named].sort(), spoken: [...spoken].sort() }).toEqual({ told: [], broken: [], named: [], spoken: [] });
  }, Number(process.env.LONG_TEST_MINUTES ?? 15) * 60_000);
  other('lists waiting tasks and the note a task came from only for who may open them', async () => {
    await import('../../src/modules/tasks/actions.js');
    const blocked = await engine.createRecord(sys, 'task', { subject: `${MARK} waits`, member_id: ids.member, assignee_id: people.admin!.id, status: 'open', blocked_by_id: ids.task }, { system: true, skipHooks: true });
    const listed = async (who: string) => (await call(who, 'POST', '/api/actions/list_waiting_tasks', {}));
    expect((await listed('admin')).text).toContain(blocked.id);
    for (const who of ['ana', 'trainee', 'outreach']) { const r = await listed(who); expect(r.text, who).not.toContain(blocked.id); expect(r.text, who).not.toContain(MARK); expect((await call(who, 'POST', '/api/actions/get_step_note', { task_id: blocked.id })).s, who).toBe(404); }
    await db.query(`delete from o_task where id = $1`, [blocked.id]);
  });
});
