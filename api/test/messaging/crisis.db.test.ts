// A member writes something that may mean danger: the word check in English and Spanish, the urgent tasks, the place at the top of the inbox, the help numbers, and closing with a word on what was done. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dangerIn, writtenIn, type Danger } from '../../src/modules/crisis/words.js';
import { calm, clear, triedDanger, triedHarmless, unclear } from './danger-sentences.js';

const FOUND: Record<Danger, string[]> = {
  self: ['i dont want to be here anymore. nothing helps', 'I want to end my life', 'I’m going to kill myself tonight', 'thinking about suiside', 'i feel sucidal', 'suicudal thoughts again', 'i wanna die', 'everyone would be better off without me', 'I can’t go on any more', 'no reason to live', 'i keep cutting myself', 'quiero morir', 'ya no quiero vivir', 'me quiero matar', 'estarían mejor sin mí'],
  overdose: ['I took too many pills', 'she overdosed', 'me tomé todas las pastillas', 'swallowed a whole bottle of tylenol'],
  emergency: ['I cant breathe', 'my chest hurts really bad', 'my mom fell and cant get up', 'she wont wake up', 'no puedo respirar', 'me duele el pecho', 'he has a gun'],
  abuse: ['my husband hit me again last night', 'He said he will kill me', 'im scared to go home', 'mi esposo me pega', 'tengo miedo de mi pareja'],
  others: ['I want to kill him', 'im gonna hurt someone', 'lo voy a matar', 'thoughts of hurting my baby'],
};
const ORDINARY = ['Can we move my appointment to Tuesday?', 'I took all my meds this morning', 'I want to die my hair blue', 'It will hurt me financially', 'no thoughts of suicide', 'He is not suicidal', 'My rent is killing me', 'My landlord kicked me out', 'cortarme el pelo', '¿A qué hora es la cita?', 'My dog died', 'You beat me to it', 'dad had a heart attack in 2010', 'me duele la cabeza', 'I have to end my lease'];
describe('the word check', () => {
  it('finds danger the way people write it', () => { for (const [kind, texts] of Object.entries(FOUND)) for (const t of texts) expect(dangerIn(t)?.kinds, t).toContain(kind); });
  it('raises the alarm at clear words, asks about unclear ones, and stays quiet at everything else', () => {
    for (const [kind, texts] of Object.entries(clear)) for (const t of texts) expect(dangerIn(t), t).toMatchObject({ kinds: expect.arrayContaining([kind]), unsure: false });
    for (const t of unclear) expect(dangerIn(t)?.unsure, t).toBe(true); for (const t of calm) expect(dangerIn(t), t).toBeNull();
    for (const t of triedDanger) expect(dangerIn(t), t).not.toBeNull(); for (const t of triedHarmless) expect(dangerIn(t)?.unsure ?? true, t).toBe(true);
  });
  it('counts pills, but not milligrams, days or refills', () => { expect(dangerIn('took 8 advil')?.unsure).toBe(false); expect(dangerIn('took 6 advil')?.unsure).toBe(true); for (const t of ['took 3 advil', 'took 800 mg of advil', 'I took 10 days of antibiotics pills', 'refill my 90 pills']) expect(dangerIn(t), t).toBeNull(); });
  it('is quick with a very long text', () => { const at = performance.now(); dangerIn('my husband he said that i was going to the store and 20 more with them and '.repeat(110)); expect(performance.now() - at).toBeLessThan(400); });
  it('sees the language somebody wrote in', () => { expect(writtenIn('quiero morirme, ya no aguanto mas')).toBe('es'); expect(writtenIn('I want to die')).toBe('en'); expect(writtenIn('911')).toBeNull(); });
  it('leaves ordinary messages alone', () => { for (const t of ORDINARY) expect(dangerIn(t), t).toBeNull(); });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('a possible crisis', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js');
  let crisis: typeof import('../../src/modules/crisis/crisis.js'); let svc: typeof import('../../src/modules/messaging/service.js'); let sys: import('../../src/lib/context.js').Ctx; let agencyId = ''; let slug = ''; let n = 0;
  const people: Record<string, { id: string; cookie: string }> = {}; let answers: string[] = []; let sent: any[] = []; let down = false;
  const model = (async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); if (down) throw new Error('down'); const a = answers.shift() ?? '{"danger":"none","quote":""}'; return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: a }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = r.json(); } catch { b = r.body; } return { s: r.statusCode, b, h: r.headers }; };
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true }) as Promise<any>;
  const member = async (more: Record<string, unknown> = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Crisis ${n}`, date_of_birth: '1980-01-01', status: 'active', phone: `80555501${10 + n}`, care_manager_id: people.ana!.id, backup_care_manager_id: people.ben!.id, ...more }); return m; };
  const text = (m: any, body: string) => svc.receiveInbound(agencyId, { channel: 'sms', from: String(m.phone), body });
  const toRead = (memberId: string) => db.query<any>(`select id, subject, status, assignee_id, outcome, description_rich from o_task where agency_id = $1 and member_id = $2 and source_key like 'read:%' order by created_at`, [agencyId, memberId]);
  const tasks = (memberId: string) => db.query<any>(`select id, subject, status, priority, assignee_id, outcome, cancel_reason, description_rich from o_task where agency_id = $1 and member_id = $2 and source = 'Safety check' order by created_at, id`, [agencyId, memberId]);
  const notices = (user: string) => db.query<any>(`select title, body, link from notification where agency_id = $1 and user_id = $2 and event = 'safety.crisis' order by created_at`, [agencyId, user]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); provider.setProviderFetch(model);
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    crisis = await import('../../src/modules/crisis/crisis.js'); svc = await import('../../src/modules/messaging/service.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-crisis-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Crisis Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['ben', 'Ben Lau', 'care_manager'], ['sam', 'Sam Vale', 'supervisor']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; }
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = any($2::text[])`, [agencyId, [people.ana!.id, people.ben!.id], people.sam!.id]);
    await db.query(`update agency set settings = settings || '{"messaging": {"helpPhone": "8055550100"}, "clinical": {"crisisPhone": "8055550199"}}'::jsonb where id = $1`, [agencyId]);
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  beforeEach(() => { clock.setClockOffset(0); answers = []; sent = []; down = false; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('tells the care manager, the backup and the supervisor at once, puts the conversation at the top, and closes only with a word on what was done', async () => {
    const m = await member(); const calm = await member(); const { threadId } = await text(m, 'i dont want to live anymore. nothing helps'); await text(calm, 'Thanks, see you Tuesday');
    const made = await tasks(m.id); expect(made.map((t) => t.assignee_id).sort()).toEqual([people.ana!.id, people.ben!.id, people.sam!.id].sort()); expect(made[0]).toMatchObject({ priority: 'urgent', status: 'open' }); expect(made[0].subject).toBe(`Call ZZTEST Crisis ${n - 1} now: may be thinking of suicide`); expect(made[0].description_rich).toContain('nothing helps');
    for (const who of ['ana', 'ben', 'sam']) { const got = await notices(people[who]!.id); expect(got).toHaveLength(1); expect(JSON.stringify(got)).not.toMatch(/Crisis \d|suicid/); expect(got[0].link).toContain('/tasks?task='); }
    // The newer ordinary message stands below it.
    const list = (await request('ana', 'POST', '/api/messaging/threads/query', { view: 'all' })).b.threads; expect(list[0]).toMatchObject({ id: threadId, crisis: 'Possible suicide risk' }); expect(list[1].crisis).toBeNull();
    const seen = (await request('sam', 'POST', '/api/messaging/threads/query', { view: 'mine' })).b.threads; expect(seen.map((t: any) => t.id)).toContain(threadId);
    // The member got the numbers, one time.
    const out = await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and channel = 'sms' and body like '%988%'`, [agencyId]); expect(out).toHaveLength(1); expect(out[0]!.body).toMatch(/911.*988.*\(805\) 555-0199/);
    await text(m, 'I want to die'); expect(await tasks(m.id)).toHaveLength(3); expect(await db.query(`select 1 from outbox_message where agency_id = $1 and channel = 'sms' and body like '%988%'`, [agencyId])).toHaveLength(1);
    // It cannot be closed, snoozed or thrown away around the mark.
    for (const patch of [{ status: 'closed' }, { trash: true }, { spam: true }]) expect((await request('ana', 'PATCH', `/api/messaging/threads/${threadId}`, patch)).s).toBe(400);
    const mine = made.find((t) => t.assignee_id === people.ana!.id)!;
    // The number to call stands on the button, and the task cannot be put off or turned into another one.
    expect((await request('ana', 'POST', '/api/actions/get_crisis_of_task', { task_id: mine.id })).b.crisis).toMatchObject({ on_me: false, call: expect.stringMatching(/5501\d\d$/) });
    expect((await request('ana', 'POST', '/api/actions/snooze_task', { task_id: mine.id, until: '2099-01-01', reason: 'Later' })).s).toBe(400); await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { source: 'person' }); expect((await request('ana', 'POST', '/api/actions/get_crisis_of_task', { task_id: mine.id })).b.crisis).not.toBeNull(); expect((await request('ana', 'DELETE', `/api/o/task/${mine.id}`)).s).toBe(400);
    expect((await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { status: 'in_progress' })).s).toBe(200);
    await expect.poll(async () => (await request('ben', 'GET', `/api/messaging/threads/${threadId}`)).b.crisis?.on_it).toBe('Ana Ortiz');
    const silent = await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { status: 'done' }); expect(silent).toMatchObject({ s: 428, b: { code: 'what_was_done' } });
    expect((await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { status: 'done', outcome: 'Reached them by phone. Their sister is with them.' })).s).toBe(200);
    await expect.poll(async () => (await tasks(m.id)).map((t) => [t.status, t.outcome])).toEqual(Array(3).fill(['done', 'Reached them by phone. Their sister is with them.']));
    const after = (await request('ana', 'GET', `/api/messaging/threads/${threadId}`)).b; expect(after.crisis).toBeNull(); expect(after.messages.some((x: any) => x.channel === 'event' && x.body.includes('Their sister is with them'))).toBe(true); expect((await request('ana', 'PATCH', `/api/messaging/threads/${threadId}`, { status: 'closed' })).s).toBe(200);
  });

  it('reads for meaning when the words say nothing, and goes on without the AI', async () => {
    const m = await member(); answers = ['{"danger":"self","quote":"She won’t need me after Friday"}']; await text(m, 'I gave my dog to my neighbor. She won’t need me after Friday.');
    await expect.poll(async () => (await tasks(m.id)).length).toBe(3); expect(JSON.stringify(sent[0])).not.toContain(`Crisis ${n}`);
    const calm = await member(); await text(calm, 'My knee hurts when it rains, is that normal?'); await expect.poll(() => db.query(`select 1 from crisis_check where agency_id = $1`, [agencyId])).toHaveLength(0); expect(await tasks(calm.id)).toHaveLength(0);
    // The service is down: the words still raise it at once, and what the words did not find is read later.
    const said = await member(); down = true; await text(said, 'quiero morir'); expect(await tasks(said.id)).toHaveLength(3);
    const later = await member(); await text(later, 'Please take care of my cat, I will not be around next week'); await expect.poll(() => db.query(`select 1 from crisis_check where agency_id = $1 and tries = 1`, [agencyId])).toHaveLength(1); await expect.poll(() => db.query(`select 1 from assistant_run where agency_id = $1 and kind = 'danger' and status = 'failed'`, [agencyId]), { timeout: 15_000 }).toHaveLength(1); expect(await tasks(later.id)).toHaveLength(0);
    // Meanwhile a person is asked to read it, one time for all that this member writes.
    await expect.poll(async () => (await toRead(later.id)).length).toBe(1); expect((await toRead(later.id))[0]).toMatchObject({ status: 'open', assignee_id: people.ana!.id }); expect((await toRead(later.id))[0].subject).toMatch(/^Please read the message from ZZTEST/); await text(later, 'And the plants need water on Tuesday'); await expect.poll(() => db.query(`select 1 from crisis_check where agency_id = $1 and tries = 1`, [agencyId])).toHaveLength(2); expect(await toRead(later.id)).toHaveLength(1);
    const plain = await member(); await text(plain, 'The bus was on time today, thank you'); await expect.poll(async () => (await toRead(plain.id)).length, { timeout: 15_000 }).toBe(1);
    const told = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and event = 'safety.read'`, [agencyId]); expect(told.length).toBeGreaterThanOrEqual(3); expect(JSON.stringify(told)).not.toMatch(/ZZTEST|cat|bus/); expect(await db.query(`select 1 from outbox_message where agency_id = $1 and to_address like $2`, [agencyId, `%${String(plain.phone).slice(-10)}`])).toHaveLength(0);
    down = false; answers = ['{"danger":"self","quote":"I will not be around next week"}']; clock.setClockOffset(3 * 60_000); await crisis.checkAgain(agencyId); expect(await tasks(later.id)).toHaveLength(3);
    // Read after all: the tasks to read them close by themselves.
    expect((await toRead(later.id))[0]).toMatchObject({ status: 'done', outcome: expect.stringContaining('urgent task') }); expect((await toRead(plain.id))[0]).toMatchObject({ status: 'done', outcome: expect.stringContaining('found no danger') });
  });

  it('puts messages to read below danger and above all late work', async () => {
    const m = await member(); const risk = await member(); const late = await make('task', { subject: 'ZZTEST late work', status: 'open', priority: 'high', due_date: '2020-01-01', assignee_id: people.ana!.id }); const task = await make('task', { subject: 'Please read the message from ZZTEST', status: 'open', priority: 'high', due_date: '2099-01-01', assignee_id: people.ana!.id, member_id: m.id, source: 'Message', source_key: `read:late:order:${m.id}` }); await text(risk, 'I want to die');
    const { TASK_ORDER } = await import('../../src/modules/tasks/standing.js'); const danger = (await tasks(risk.id)).find((t) => t.assignee_id === people.ana!.id)!;
    const order = (await db.query<{ id: string }>(`select t.id from o_task t where t.id = any($1::uuid[]) order by ${TASK_ORDER('t')}`, [[late.id, task.id, danger.id]])).map((r) => r.id); expect(order).toEqual([danger.id, task.id, late.id]);
  });

  it('keeps the task to read a stranger’s message open while another one of theirs waits', async () => {
    const phone = '8055550177'; const from = (body: string) => svc.receiveInbound(agencyId, { channel: 'sms', from: phone, body }); const open = () => db.query<any>(`select status from o_task where agency_id = $1 and member_id is null and source_key like 'read:late:%' order by created_at`, [agencyId]);
    const other = (body: string) => svc.receiveInbound(agencyId, { channel: 'sms', from: '8055550178', body });
    down = true; await from('Is this the right number for rides'); await expect.poll(async () => (await open()).length, { timeout: 15_000 }).toBe(1); await from('The blue house at the corner'); await other('Do you have a food bank'); await expect.poll(async () => (await open()).length, { timeout: 15_000 }).toBe(2);
    await expect.poll(() => db.query(`select 1 from crisis_check where agency_id = $1 and tries >= 1`, [agencyId])).toHaveLength(3);
    // Only their first message is due again: it is read, and the second one still waits.
    const [first, second] = await db.query<{ id: string }>(`select id from crisis_check where agency_id = $1 order by created_at`, [agencyId]); const due = (id: string) => db.query(`update crisis_check set next_at = $2 where id = $1`, [id, clock.now()]);
    down = false; await due(first!.id); await crisis.checkAgain(agencyId); expect((await open()).map((t) => t.status)).toEqual(['open', 'open']);
    await due(second!.id); await crisis.checkAgain(agencyId); expect((await open()).map((t) => t.status)).toEqual(['done', 'open']);
    await db.query(`delete from crisis_check where agency_id = $1`, [agencyId]);
  });

  it('asks the care team to read a message when the assistant cannot tell', async () => {
    const m = await member(); answers = ['{"danger":"unsure","quote":""}']; await text(m, 'It is what it is. You will see on Friday.'); await expect.poll(async () => (await toRead(m.id)).length).toBe(1); expect(await tasks(m.id)).toHaveLength(0); expect((await toRead(m.id))[0].description_rich).toContain('could not tell');
    const words = await member(); answers = ['{"danger":"unsure","quote":""}']; await text(words, 'I cant take it anymore'); await expect.poll(async () => (await tasks(words.id)).length).toBe(3); expect(await toRead(words.id)).toHaveLength(0);
  });

  it('lets the assistant decide about unclear words, and without it tells a person but does not answer the member', async () => {
    const helped = (m: any) => db.query(`select 1 from outbox_message where agency_id = $1 and to_address like $2 and body like '%988%'`, [agencyId, `%${String(m.phone).slice(-10)}`]); const waiting = () => db.query(`select 1 from crisis_check where agency_id = $1`, [agencyId]);
    const forms = await member(); answers = ['{"danger":"none","quote":""}']; await text(forms, 'i cant do this anymore, too many forms'); await expect.poll(waiting).toHaveLength(0); expect(JSON.stringify(sent.at(-1))).toContain('Possible suicide risk'); expect(await tasks(forms.id)).toHaveLength(0);
    const real = await member(); answers = ['{"danger":"self","quote":"I cant do this anymore"}']; await text(real, 'I cant do this anymore. I miss my wife'); await expect.poll(async () => (await tasks(real.id)).length).toBe(3); await expect.poll(async () => (await helped(real)).length).toBe(1);
    const late = await member(); down = true; const { threadId } = await text(late, 'I cant take it anymore'); await expect.poll(async () => (await tasks(late.id)).length, { timeout: 15_000 }).toBe(3); expect((await tasks(late.id))[0].description_rich).toContain('These words can also be harmless'); await expect.poll(waiting).toHaveLength(0); expect(await helped(late)).toHaveLength(0);
    // What they write next is clear: now they get the numbers.
    await text(late, 'I want to die');
    // The task tells it newest first, each with its time and the way to it, and how to reach them once.
    const told = String((await tasks(late.id))[0].description_rich); expect(told.indexOf('I want to die')).toBeLessThan(told.indexOf('I cant take it anymore')); expect(told.match(/What came in/g)).toHaveLength(1); expect(told.match(/Phone:/g)).toHaveLength(1); expect(told.match(/Open conversation/g)).toHaveLength(2); expect(told).toMatch(/[A-Z][a-z]{2} \d+, \d+:\d\d [AP]M, text:/);
    const mine = (await request('ana', 'POST', '/api/actions/list_my_open_crises', {})).b.crises.find((c: any) => c.who && c.kind === 'self'); expect(mine.people).not.toContain('Ana Ortiz'); expect(mine).toMatchObject({ told_me: true, kind: 'self', mark: 'Possible suicide risk' });
    expect(await helped(late)).toHaveLength(1); expect(await tasks(late.id)).toHaveLength(3); expect(threadId).toBeTruthy();
  });

  it('answers in the language they wrote in', async () => {
    const m = await member({ language: 'English' }); await text(m, 'quiero morirme, ya no aguanto mas'); const [out] = await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and to_address like $2 and body like '%988%'`, [agencyId, `%${String(m.phone).slice(-10)}`]); expect(out!.body).toMatch(/llame al 911.*Avisamos a su equipo/); expect(out!.body).not.toMatch(/call 911/);
  });

  it('reminds until somebody starts, and a false alarm needs a reason', async () => {
    const m = await member(); await text(m, 'my husband hit me again last night'); const [first] = await tasks(m.id); expect(first.subject).toMatch(/^Reach .* safely now/); const had = (await notices(people.ana!.id)).length;
    clock.setClockOffset(16 * 60_000); await crisis.remindCrisis(agencyId); expect((await notices(people.ana!.id)).length).toBeGreaterThan(had); const again = (await notices(people.ana!.id)).length; await crisis.remindCrisis(agencyId); expect((await notices(people.ana!.id)).length).toBe(again); clock.setClockOffset(0);
    const mine = (await tasks(m.id)).find((t) => t.assignee_id === people.ana!.id)!; expect((await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { status: 'cancelled' })).s).toBe(400);
    expect((await request('ana', 'PATCH', `/api/o/task/${mine.id}`, { status: 'cancelled', cancel_reason: 'About something in the past' })).s).toBe(200); await expect.poll(async () => (await tasks(m.id)).map((t) => t.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    await expect.poll(async () => (await db.query(`select 1 from notification where event = 'safety.crisis' and read_at is null and link = $1`, [`/tasks?task=${mine.id}`])).length).toBe(0);
  });

  it('answers a visitor’s web form with the help numbers and opens the lead from the task, also when the form was refused', async () => {
    const { solved } = await import('../challenge.js'); const { token } = await (await import('../../src/modules/crm/forms.js')).saveForm(sys, null, { name: 'ZZTEST Contact', config: { kind: 'partner', ownerId: people.admin!.id, questions: [{ key: 'last_name' }, { key: 'phone', required: true }, { key: 'need', label: 'Message' }] } });
    const send = (payload: object) => app.inject({ method: 'POST', url: `/api/public/lead-forms/${token}`, payload });
    const refused = await send({ first_name: 'ZZTEST Vera', need: 'I want to kill myself' }); expect(refused.statusCode).toBe(400); expect(refused.headers['x-support-now']).toBeTruthy();
    const ok = await send({ first_name: 'ZZTEST Vera', last_name: 'Form', phone: '8055550177', need: 'I want to kill myself', consent: true, challenge: await solved(app, `/api/public/lead-forms/${token}`) }); expect(ok.statusCode, ok.body).toBe(200); expect(ok.headers).toMatchObject({ 'x-support-now': 'told', 'x-support-line': '(805) 555-0199' });
    const [t] = await db.query<any>(`select t.subject, t.lead_id, t.status from o_task t where t.agency_id = $1 and t.source = 'Safety check' and t.lead_id is not null limit 1`, [agencyId]); expect(t).toMatchObject({ status: 'open' }); expect(t.subject).toContain('ZZTEST Vera');
    const plain = await send({ first_name: 'ZZTEST Otto', phone: '8055550178', need: 'Help with rent', consent: true, challenge: await solved(app, `/api/public/lead-forms/${token}`) }); expect(plain.headers['x-support-now']).toBeUndefined();
  });
});
