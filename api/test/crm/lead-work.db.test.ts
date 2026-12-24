// How a lead reaches a person and gets an answer: queues, accepting, assignment rules, response times, who may see it, whom nobody
// contacts, what automatic messages may say, and what stays of a closed lead.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('working on leads', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let queues: typeof import('../../src/modules/crm/queues.js'); let auto: typeof import('../../src/modules/workflow/automation.js');
  let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let ben: Ctx; let cleo: Ctx; let outreach: Ctx; let supervisor: Ctx;
  const at = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const person = async (agency: Ctx['agency'], roles: Record<string, string>, name: string, role: string): Promise<Ctx> => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const id = await addUserToAgency({ agencyId: agency.id, roleId: roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    const [r] = await db.query<{ record_access: Ctx['role']['record_access']; permissions: string[] }>(`select record_access, permissions from role where id = $1`, [roles[role]!]);
    const permissions = new Set(r!.permissions);
    return { user: { id, name, email: `${id}@x.test` }, agency, membership: { id: m!.id, role_id: roles[role]!, team_id: null, title: null, credentials: null, preferences: {} },
      role: { id: roles[role]!, key: role, name: role, record_access: r!.record_access, permissions: r!.permissions }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
  };
  let n = 0;
  const lead = (extra: Record<string, unknown> = {}) => { n++; return engine.createRecord(admin, 'lead', { first_name: 'ZZTEST Lead', last_name: `Number${n}`, phone: `805555${String(2000 + n)}`, email: `lead${n}@zztest.example`, source: 'phone_call', ...extra }); };
  const get = (id: string) => engine.getRecord(admin, 'lead', id, { system: true });
  const queue = (values: Record<string, unknown>) => engine.createRecord(admin, 'task_queue', { name: `ZZTEST Queue ${++n}`, active: true, ...values }, { system: true });
  const rule = async (name: string, conditions: unknown[], actions: unknown[], category = 'assignment') =>
    auto.saveRule(admin, null, { name, object: 'lead', category, enabled: true, body: { trigger: { type: 'record_created' }, conditions: { match: 'all', conditions }, actions } } as never);
  const told = async (userId: string, number: unknown) => (await db.query(`select 1 from notification where user_id = $1 and title like $2`, [userId, `Lead ${String(number)} %`])).length;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    queues = await import('../../src/modules/crm/queues.js'); auto = await import('../../src/modules/workflow/automation.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    const made = await createAgency({ name: 'ZZTEST Lead Work', slug: `zztest-work-${Date.now()}`, timezone: 'America/Los_Angeles' });
    await db.query(`delete from auto_rule where agency_id = $1`, [made.id]);
    const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    admin = await person(agency!, made.roles, 'ZZTEST Avery', 'agency_admin'); supervisor = await person(agency!, made.roles, 'ZZTEST Sam', 'supervisor');
    ana = await person(agency!, made.roles, 'ZZTEST Ana', 'intake_coordinator'); ben = await person(agency!, made.roles, 'ZZTEST Ben', 'intake_coordinator'); cleo = await person(agency!, made.roles, 'ZZTEST Cleo', 'intake_coordinator');
    outreach = await person(agency!, made.roles, 'ZZTEST Olga', 'outreach_marketing');
    at('2027-03-01T18:00:00Z');
  });
  afterAll(async () => { clock.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('shows a lead in a queue to the people of that queue only, and gives it to the first who accepts', async () => {
    const q = await queue({ member_ids: [ana.user.id, ben.user.id], owner_id: ana.user.id });
    const l = await lead({ queue_id: q.id });
    expect((await get(l.id)).owner_id).toBeNull();
    await expect(engine.getRecord(cleo, 'lead', l.id)).rejects.toMatchObject({ statusCode: 404 });
    const both = await Promise.allSettled([queues.acceptLead(ana, l.id), queues.acceptLead(ben, l.id)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(lost.reason.message)).toMatch(/^ZZTEST (Ana|Ben) already accepted this lead\.$/);
    expect([ana.user.id, ben.user.id]).toContain((await get(l.id)).owner_id);
  });

  it('opens no member record because a lead or a task about the member stands in a queue', async () => {
    const nell = await person(admin.agency, { care_manager: (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]))[0]!.id }, 'ZZTEST Nell', 'care_manager'); expect(nell.role.record_access).not.toBe('all');
    const q = await queue({ member_ids: [nell.user.id] });
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Behindqueue', date_of_birth: '1980-02-03', owner_id: admin.user.id }, { system: true });
    const t = await engine.createRecord(admin, 'task', { subject: 'ZZTEST call the member', queue_id: q.id, member_id: m.id }, { system: true });
    const l = await lead({ queue_id: q.id }); await engine.updateRecord(admin, 'lead', l.id, { converted_member_id: m.id } as never, { system: true, skipHooks: true });
    expect((await engine.getRecord(nell, 'task', t.id)).id).toBe(t.id);
    await expect(engine.getRecord(nell, 'member', m.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await engine.lookupSearch(nell, 'member', 'Behindqueue')).length).toBe(0);
  });

  it('lets only one person take the same task from a queue', async () => {
    const { takeTasks } = await import('../../src/modules/tasks/my.js');
    const q = await queue({ member_ids: [ana.user.id, ben.user.id] }); const t = await engine.createRecord(admin, 'task', { subject: 'ZZTEST call back', queue_id: q.id });
    const both = await Promise.all([takeTasks(ana, [t.id]), takeTasks(ben, [t.id])]);
    expect(both.reduce((sum, r) => sum + r.taken, 0)).toBe(1); expect(both.flatMap((r) => r.skipped)).toHaveLength(1);
  });

  it('tells the queue owner and backup once when nobody accepts in time, without a name', async () => {
    const { alertLateLeads } = await import('../../src/modules/crm/lead-response.js');
    const q = await queue({ member_ids: [ana.user.id], owner_id: ana.user.id, backup_user_id: ben.user.id, accept_hours: 4 }); const l = await lead({ queue_id: q.id });
    await alertLateLeads(); expect(await told(ana.user.id, l.number)).toBe(0);
    at('2027-03-01T23:00:00Z'); await alertLateLeads(); await alertLateLeads(); at('2027-03-01T18:00:00Z');
    expect([await told(ana.user.id, l.number), await told(ben.user.id, l.number)]).toEqual([1, 1]);
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where user_id = $1 and title like $2`, [ana.user.id, `Lead ${String(l.number)} %`]);
    expect(`${note!.title} ${note!.body}`).not.toContain('Number');
  });

  it('uses the first assignment rule that fits, skips people who are off, and names the rule on the lead', async () => {
    const q = await queue({ member_ids: [ana.user.id, ben.user.id, cleo.user.id] });
    await rule('ZZTEST Faxes to the queue', [{ field: 'source', op: 'eq', value: 'fax' }], [{ type: 'assign_queue', queueId: q.id }]);
    await rule('ZZTEST Everything in turn', [{ field: 'source', op: 'in', value: ['fax', 'walk_in'] }], [{ type: 'assign_owner', rule: { type: 'round_robin', pool: { queueId: q.id } } }]);
    const fax = await get((await lead({ source: 'fax' })).id);
    expect([fax.queue_id, fax.owner_id, fax.assigned_by]).toEqual([q.id, null, 'ZZTEST Faxes to the queue']);
    await db.query(`insert into msg_user_setting (agency_id, user_id, out_of_office) values ($1,$2,$3::jsonb) on conflict (agency_id, user_id) do update set out_of_office = excluded.out_of_office`, [admin.agency.id, ben.user.id, JSON.stringify({ from: '2027-02-28', until: '2027-03-05' })]);
    await db.query(`insert into o_time_off_request (agency_id, user_id, status, start_date, end_date, created_at, updated_at) values ($1,$2,'approved','2027-03-01','2027-03-02',now(),now())`, [admin.agency.id, cleo.user.id]);
    const owners = []; for (let i = 0; i < 3; i++) owners.push((await get((await lead({ source: 'walk_in' })).id)).owner_id);
    expect(owners).toEqual([ana.user.id, ana.user.id, ana.user.id]);
  });

  it('keeps leads about people from roles without access to members, and shows them partner inquiries', async () => {
    const care = await lead({ date_of_birth: '1980-01-01' }); const partner = await lead({ company: 'ZZTEST Clinic', interests: ['partnership'] });
    expect([care.type, partner.type]).toEqual(['member', 'partner']);
    await expect(engine.getRecord(outreach, 'lead', care.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await engine.getRecord(outreach, 'lead', partner.id)).id).toBe(partner.id);
    const seen = await engine.listRecords(outreach, 'lead', { pageSize: 200 } as never); expect(seen.records.every((r) => r.type === 'partner' || r.owner_id === outreach.user.id)).toBe(true);
    // How many there are is said from 11 up only.
    const { runAction } = await import('../../src/platform/actions.js'); const said = async (ctx: Ctx) => ((await runAction(ctx, 'get_hidden_lead_count', {})) as { count: number | null }).count;
    const hidden = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_lead where agency_id = $1 and type = 'member' and result = 'open' and deleted_at is null and owner_id is distinct from $2 and created_by is distinct from $2`, [admin.agency.id, outreach.user.id]))[0]!.n;
    let n = await hidden(); for (; n < 10; n++) await lead({ date_of_birth: '1980-01-01', last_name: `Count ${n}`, phone: null }); if (n === 10) expect(await said(outreach)).toBeNull();
    await lead({ date_of_birth: '1980-01-01', last_name: 'Count last', phone: null }); expect(await said(outreach)).toBe(await hidden()); expect(await said(admin)).toBeNull();
  });

  it('sets the response time by source and priority', async () => {
    const { saveCrm } = { saveCrm: (await import('../../src/platform/actions.js')).runAction };
    await saveCrm(admin, 'save_crm_settings', { lead_response_hours: 24, response_rules: [{ source: 'website_form', hours: 2 }, { priority: 'urgent', hours: 1 }], agreement_reminder_days: 60, closed_lead_months: 6 });
    const due = async (extra: Record<string, unknown>) => (new Date(String((await lead(extra)).response_due_at)).getTime() - clock.now().getTime()) / 3_600_000;
    expect(await due({ source: 'website_form' })).toBeCloseTo(2, 1); expect(await due({ rating: 'urgent' })).toBeCloseTo(1, 1); expect(await due({ source: 'phone_call' })).toBeCloseTo(24, 1);
  });

  it('contacts nobody who asked for that: no message, no planned call, no follow-up task', async () => {
    const l = await lead({ do_not_contact: true, consent_to_contact: true, sms_ok: true, next_follow_up: '2027-03-10' });
    const { sendToPerson } = await import('../../src/modules/messaging/send.js');
    const sent = await sendToPerson({ agencyId: admin.agency.id, userId: null, to: { person: { object: 'lead', id: l.id } }, channel: 'email', use: 'workflow_notice', subject: 'Hello', words: 'Hello', approved: true });
    expect(sent.sent).toBe(false); expect(sent.sent ? '' : sent.reasons.join(' ')).toContain('asked not to be contacted');
    await expect(engine.createRecord(admin, 'task', { subject: 'Call', type: 'call', lead_id: l.id })).rejects.toThrow('asked not to be contacted');
    expect(await db.query(`select 1 from o_task where lead_id = $1 and status = 'open'`, [l.id])).toHaveLength(0);
  });

  it('sends the template of a rule to a lead who agreed, not to one who did not, and puts it on the timeline once delivered', async () => {
    const template = await engine.createRecord(admin, 'message_template', { name: 'ZZTEST Inquiry received', channel: 'email', purpose: 'operational', language: 'english', subject: 'We received your message', body: 'Hello {{record.first_name}}', approved: true, active: true }, { system: true, skipHooks: true });
    await rule('ZZTEST Acknowledge', [{ field: 'source', op: 'eq', value: 'social_media' }], [{ type: 'queue_message', channel: 'email', to: 'record', templateId: template.id }], 'automation');
    const yes = await lead({ source: 'social_media', consent_to_contact: true }); const no = await lead({ source: 'social_media', consent_to_contact: false });
    const sent = async (id: string) => db.query<{ id: string; body: string }>(`select id, body from outbox_message where agency_id = $1 and related_id = $2 and kind = 'workflow_notice'`, [admin.agency.id, id]);
    const [message] = await sent(yes.id); expect(message!.body).toContain('Hello ZZTEST Lead'); expect(await sent(no.id)).toHaveLength(0);
    const { deliverDue } = await import('../../src/modules/messaging/sender.js'); for (let i = 0; i < 5 && (await deliverDue(50)) > 0; i++);
    expect(await db.query(`select type, subject from activity where object = 'lead' and record_id = $1 and meta->>'automatic' = 'true'`, [yes.id])).toEqual([{ type: 'email', subject: 'We received your message' }]);
  });

  it('records who took the consent and when, and asks a supervisor about another ECM provider', async () => {
    const l = await lead({ sms_ok: true }); expect([l.consent_by, String(l.consent_on).slice(0, 10)]).toEqual([admin.user.id, '2027-03-01']);
    await engine.updateRecord(admin, 'lead', l.id, { other_ecm: 'reported', owner_id: ana.user.id });
    await expect(engine.updateRecord(ana, 'lead', l.id, { other_ecm: 'reviewed' })).rejects.toThrow('A supervisor reviews this.');
    expect((await engine.updateRecord(supervisor, 'lead', l.id, { other_ecm: 'reviewed' })).other_ecm).toBe('reviewed');
  });

  it('gives leads from before lead types a type at the start, and a closing day', async () => {
    const { prepareCrm } = await import('../../src/modules/crm/start.js'); const a = await lead(); const b = await lead({ company: 'ZZTEST Partner Org' }); const c = await lead();
    await db.query(`update o_lead set type = null, interests = case when id = $2 then array['partnership'] else interests end where id = any($1)`, [[a.id, b.id, c.id], c.id]);
    await prepareCrm(); await prepareCrm(); expect([(await get(a.id)).type, (await get(b.id)).type, (await get(c.id)).type]).toEqual(['member', 'partner', 'partner']);
  });

  it('removes who it was from a closed lead after the time the agency set, and keeps the numbers', async () => {
    const { removeOldLeadDetails } = await import('../../src/modules/crm/retention.js');
    const l = await lead({ need: 'ZZTEST housing', date_of_birth: '1980-01-01' }); await engine.updateRecord(admin, 'lead', l.id, { status: 'lost', lost_reason: 'no_response' });
    const open = await lead({ date_of_birth: '1980-01-01' });
    await removeOldLeadDetails(); expect((await get(l.id)).last_name).not.toBeNull();
    at('2027-10-01T18:00:00Z'); await removeOldLeadDetails(); at('2027-03-01T18:00:00Z');
    const after = await get(l.id); expect([after.first_name, after.last_name, after.phone, after.email, after.need, after.date_of_birth]).toEqual(['Removed', null, null, null, null, null]);
    expect([after.number, after.source, after.lost_reason]).toEqual([l.number, 'phone_call', 'no_response']); expect((await get(open.id)).phone).toBeTruthy();
  });
});
