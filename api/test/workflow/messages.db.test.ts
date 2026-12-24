// Texts and emails of rules and workflows: an approved template, through the one way to write to a person. Nothing leaves this computer; every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActionEnv } from '../../src/modules/workflow/actions.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('messages of rules and workflows', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let messages: typeof import('../../src/modules/workflow/messages.js'); let actions: typeof import('../../src/modules/workflow/actions.js'); let automation: typeof import('../../src/modules/workflow/automation.js'); let clock: typeof import('../../src/lib/clock.js');
  let ctx: import('../../src/lib/context.js').Ctx; let agencyId = ''; let program = ''; let n = 0; let calendar: any;
  const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ctx, o, d, { system: true, skipHooks: true });
  const template = (d: Record<string, unknown> = {}) => make('message_template', { name: `ZZTEST Template ${++n}`, channel: 'sms', purpose: 'operational', language: 'english', body: 'Hello {{person.preferred_name|there}}. Please call us about {{referral.referral_number|your request}}.', approved: true, active: true, ...d });
  const member = async (extra: Record<string, unknown> = {}) => { n += 1; const phone = `+1805555${3000 + n}`; const email = `wfm${n}-${Date.now()}@example.test`; const m = await make('member', { first_name: 'ZZTEST', last_name: `Flow ${n}`, date_of_birth: '1980-01-01', status: 'active', phone, email, ok_text: true, ok_email: true, ...extra }); if (extra.ok_text !== false) await (await import('../../src/modules/messaging/agreements.js')).addAgreement(agencyId, { object: 'member', id: m.id, memberId: m.id }, { channel: 'sms', address: phone, basis: 'written', topics: ['notices'], how: 'website', agreedOn: '2026-12-01', by: null }); for (const [c, a] of [['sms', phone], ['email', email]]) await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,$2,$3,'member',$4,now(),now())`, [agencyId, c, a, m.id]); return m; };
  const env = (object: string, record: any, more: Partial<ActionEnv> = {}): ActionEnv => ({ ctx, object, record, scope: { record, related: {} }, options: { today: '2026-12-23' }, calendar, timezone: 'America/Los_Angeles', source: { kind: 'automation', key: 'rule:x', label: 'Automation rule “ZZTEST”' }, ...more });
  const run = async (action: Record<string, unknown>, e: ActionEnv) => (await actions.executeActions([{ type: 'queue_message', channel: 'sms', to: 'member', ...action } as any], e)).results[0]!;
  const queued = async () => (await db.query<{ n: number }>(`select count(*)::int as n from outbox_message where agency_id = $1`, [agencyId]))[0]!.n;
  const row = async (id: unknown) => (await db.query<any>(`select * from outbox_message where id = $1`, [id]))[0];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); messages = await import('../../src/modules/workflow/messages.js'); actions = await import('../../src/modules/workflow/actions.js'); automation = await import('../../src/modules/workflow/automation.js');
    const store = await import('../../src/modules/workflow/store.js'); const a = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Flow Agency', slug: `zztest-flow-${Date.now()}`, timezone: 'America/Los_Angeles' }); agencyId = a.id; ctx = await store.systemCtx(agencyId); calendar = (await store.agencySetup(agencyId)).calendar;
    program = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm' })).id); clock.setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now());
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('writes to the member of the record with an approved template, filled in with words and not with codes', async () => {
    const m = await member({ preferred_name: 'Zee' }); const r = await make('referral', { member_id: m.id, program_id: program, person_first_name: 'ZZTEST', person_last_name: 'Flow', source_type: 'hospital' }); const t = await template({ body: 'Hello {{person.preferred_name|there}}. We have your request of {{date.today}}.' });
    const done = await run({ templateId: t.id }, env('referral', r)); expect(done, JSON.stringify(done)).toMatchObject({ status: 'done' }); const sent = await row((done.data as any).message_id);
    expect(sent).toMatchObject({ kind: 'workflow_notice', member_id: m.id, to_address: m.phone, status: 'queued', related_object: 'referral', related_id: r.id }); expect(sent.body).toContain('Hello Zee. We have your request of 12/23/2026.'); expect(sent.body).toContain('STOP');
  });
  it('says in the run why a message did not go, and never sends it another way', async () => {
    const t = await template(); const before = await queued(); const why = async (extra: Record<string, unknown>, action: Record<string, unknown> = {}) => { const m = await member(extra); const x = await run({ templateId: t.id, to: 'record', ...action }, env('member', m)); expect(x.status, JSON.stringify(x)).toBe('skipped'); return x.detail; };
    expect(await why({ ok_text: false })).toMatch(/Not sent\..*has not agreed to texts/); expect(await why({ safety_hold: true })).toMatch(/safety hold/); expect(await why({ status: 'deceased' })).toMatch(/deceased/);
    expect(await why({}, { templateId: (await template({ approved: false })).id })).toMatch(/approved/); expect(await why({}, { templateId: (await template({ body: 'See {{member.nothing_here}}.' })).id })).toMatch(/nothing/i);
    // The number of a member typed into the rule, or read from a field, follows that member's own rules.
    const held = await member({ safety_hold: true }); expect((await run({ templateId: t.id, to: held.phone }, env('member', held))).detail).toMatch(/safety hold/); expect((await run({ templateId: t.id, to: 'phone' }, env('member', held))).detail).toMatch(/safety hold/); expect(await queued()).toBe(before);
    const list = await messages.workflowMessages(agencyId, 'not_sent'); expect(list.length).toBeGreaterThan(0); expect(list.every((x) => x.status === 'refused' && x.reason && x.template && x.object === 'member')).toBe(true); expect(list.length).toBe(7); expect((await messages.workflowMessages(agencyId, 'queued')).every((x) => x.template)).toBe(true);
  });
  it('writes to an address nobody on file has, without personal details, and respects its opt-out', async () => {
    const r = await make('referral', { program_id: program, person_first_name: 'ZZTEST', person_last_name: 'Out' }); const t = await template({ channel: 'email', subject: 'Referral received', body: 'We received your referral.' }); const to = `desk-${Date.now()}@example.test`;
    const ok = await run({ channel: 'email', templateId: t.id, to }, env('referral', r)); expect(ok, JSON.stringify(ok)).toMatchObject({ status: 'done' }); expect(await row((ok.data as any).message_id)).toMatchObject({ to_address: to, member_id: null });
    const private_ = await template({ channel: 'email', subject: 'Update', body: 'Your diagnosis changed.' }); expect((await run({ channel: 'email', templateId: private_.id, to }, env('referral', r))).status).toBe('skipped');
    await db.query(`insert into msg_optout (agency_id, channel, address, opted_out_at) values ($1, 'email', $2, now())`, [agencyId, to]); expect((await run({ channel: 'email', templateId: t.id, to }, env('referral', r))).detail).toMatch(/opted out/); expect((await run({ templateId: t.id, to: 'member' }, env('referral', r))).status).not.toBe('done');
  });
  it('asks a member how a visit went when a rule on the calendar says so, with the link to answer (SCHD-249)', async () => {
    const m = await member(); const t = await template({ channel: 'email', subject: 'How did it go?', body: 'Hello {{person.preferred_name}}. Tell us how your visit on {{appointment.date}} went: {{link.feedback}}' });
    const visit = await make('calendar_event', { kind: 'appointment', title: 'Visit', member_id: m.id, calendar_id: calendar.id ?? (await make('calendar', { name: 'ZZTEST Flow', type: 'team', agency_access: 'details' })).id, start_at: '2026-12-22T17:00:00Z', end_at: '2026-12-22T18:00:00Z', status: 'completed' });
    await db.query(`update o_calendar_event set confirm_token = 'zztestfeedbacktoken000001' where id = $1`, [visit.id]);
    const done = await run({ channel: 'email', templateId: t.id }, env('calendar_event', visit)); expect(done, JSON.stringify(done)).toMatchObject({ status: 'done' });
    expect((await row((done.data as any).message_id)).body).toMatch(/visit on .+ went: .+\/feedback\/zztestfeedbacktoken000001/);
  });
  it('queues nothing in a test run, and tells what it would do', async () => { const m = await member(); const t = await template(); const before = await queued(); const x = await run({ templateId: t.id, to: 'record' }, env('member', m, { dryRun: true })); expect(x).toMatchObject({ status: 'would_do' }); expect(x.detail).toMatch(/Would send a text/); expect(await queued()).toBe(before); });
  it('refuses a rule without a template, and a message to a colleague', () => {
    const body = (a: Record<string, unknown>) => ({ trigger: { type: 'record_created' }, actions: [{ type: 'queue_message', channel: 'sms', to: 'record', ...a }] }); expect(() => automation.checkRule('member', body({}))).toThrow(/message template/); expect(() => automation.checkRule('member', body({ to: 'owner', templateName: 'x' }))).toThrow(/notification/); expect(() => automation.checkRule('member', body({ templateName: 'x' }))).not.toThrow();
  });
  it('finds the template by its name when the rule came with a setup pack', async () => { const m = await member(); const t = await template(); expect(await run({ templateId: '00000000-0000-4000-8000-000000000001', templateName: String(t.name).toUpperCase(), to: 'record' }, env('member', m))).toMatchObject({ status: 'done' }); });
  it('moves the old templates of rules once, unapproved, points the rules to them, and sends nothing that waited', async () => {
    // As on a server that had these tables before it started.
    const { asOwner } = await import('../../src/db/scope.js');
    await asOwner(() => db.query(`create table if not exists wf_message_template (id uuid primary key default gen_random_uuid(), agency_id uuid not null, key text not null, name text not null, channel text not null, subject text, body text not null, active boolean not null default true)`));
    await asOwner(() => db.query(`create table if not exists wf_message_queue (id uuid primary key default gen_random_uuid(), agency_id uuid not null, channel text not null, status text not null default 'queued', hold_reason text, body text)`)); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    await db.query(`insert into wf_message_template (agency_id, key, name, channel, body) values ($1, 'hello', 'ZZTEST Old hello', 'sms', 'Hello {{first_name}}, today is {{today}}.')`, [agencyId]); await db.query(`insert into wf_message_queue (agency_id, channel, body) values ($1, 'sms', 'ZZTEST')`, [agencyId]);
    const rule = async (action: Record<string, unknown>) => (await db.query<{ id: string }>(`insert into auto_rule (agency_id, name, object, body) values ($1, 'ZZTEST Old rule', 'member', $2) returning id`, [agencyId, JSON.stringify({ trigger: { type: 'record_created' }, actions: [{ type: 'queue_message', channel: 'sms', to: 'member', ...action }] })]))[0]!.id; const action = async (id: string) => (await db.query<any>(`select body from auto_rule where id = $1`, [id]))[0].body.actions[0];
    const keyed = await rule({ templateKey: 'hello' }); const typed = await rule({ body: 'Typed words.' }); const owner = await rule({ to: 'owner', body: 'Call them back.' }); const before = await queued();
    expect(await messages.moveRuleTemplates()).toBe(2); const [moved] = await db.query<any>(`select * from o_message_template where agency_id = $1 and name = 'ZZTEST Old hello'`, [agencyId]); expect(moved).toMatchObject({ approved: false, body: 'Hello {{record.first_name}}, today is {{date.today}}.' });
    expect(await action(keyed)).toEqual({ type: 'queue_message', channel: 'sms', to: 'member', templateId: moved.id, templateName: 'ZZTEST Old hello' }); expect(await action(typed)).toMatchObject({ templateName: 'ZZTEST Old rule' }); expect(await action(owner)).toMatchObject({ type: 'notify', to: { type: 'record_owner' }, title: 'Call them back.' });
    expect(await messages.moveRuleTemplates()).toBe(0); expect(await queued()).toBe(before); expect((await db.query<any>(`select status from wf_message_queue where agency_id = $1`, [agencyId]))[0].status).toBe('cancelled');
  });
});
