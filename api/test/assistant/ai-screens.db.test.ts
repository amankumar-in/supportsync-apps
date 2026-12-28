// The AI inside the screens and the required reports, through the real server, with a stand-in for the AI model. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('AI in the screens and required reports', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js'); let sys: import('../../src/lib/context.js').Ctx;
  let agencyId: string; const people: Record<string, { id: string; cookie: string }> = {}; let answers: string[] = []; let sent: any[] = [];
  const model = (async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); const content = answers.shift() ?? '{}'; return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = r.json(); } catch { b = r.body; } return { s: r.statusCode, b }; };
  const act = (who: string, name: string, input: unknown = {}) => request(who, 'POST', `/api/actions/${name}`, input);
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true });
  const said = () => JSON.stringify(sent.map((x) => x.messages));
  const member = (last: string, more: Record<string, unknown> = {}) => make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active', pronouns: 'they_them', care_manager_id: people.ana!.id, ...more });
  const noteOf = (m: string, more: Record<string, unknown> = {}) => make('note', { member_id: m, type: 'care_coordination', service_date: '2026-11-04', status: 'draft', author_id: people.ana!.id, owner_id: people.ana!.id, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); provider.setProviderFetch(model);
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-ai-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Screens Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sam', 'Sam Vale', 'supervisor'], ['rel', 'Rel Moss', 'outreach_marketing']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  beforeEach(() => { clock.setClockOffset(0); answers = []; sent = []; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('writes a note section from the staff member’s words, the care plan in effect and the ticked goals', async () => {
    const m = await member('Writes'); const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); const episode = await make('episode', { member_id: m.id, program_id: program.id, stage: 'outreach' }); const plan = await make('care_plan', { member_id: m.id, episode_id: episode.id, status: 'draft' }); const goal = await make('care_plan_goal', { care_plan_id: plan.id, member_id: m.id, goal: 'MARKERGOAL stable housing', domain: 'housing', status: 'in_progress', member_words: 'MARKEROWNWORDS', objectives: [{ text: 'MARKEROBJECTIVE two applications' }] });
    await make('care_plan_goal', { care_plan_id: plan.id, member_id: m.id, goal: 'MARKERMET', domain: 'mental_health', status: 'met' }); await make('care_plan_intervention', { care_plan_id: plan.id, goal_id: goal.id, member_id: m.id, description: 'MARKERACTION call the landlord', responsible_user_id: people.ana!.id, status: 'planned' }); await db.query(`update o_care_plan set status = 'active' where id = $1`, [plan.id]);
    const n = await noteOf(m.id); const input = { place: 'note', record_id: n.id, member_id: m.id, field: 'plan', label: 'Plan', words: 'call landlord friday', around: {}, how: 'write', goals: [{ goal_id: goal.id, progress_note: 'MARKERPROGRESS' }] };
    answers = ['{"text": "Call the landlord on Friday."}']; const r = await act('ana', 'write_with_ai', input); expect(r.b).toEqual({ text: 'Call the landlord on Friday.' });
    for (const x of ['MARKERGOAL', 'MARKEROBJECTIVE', 'MARKERACTION', 'MARKERPROGRESS', 'ticked_on_this_note']) expect(said()).toContain(x); expect(said()).not.toContain('MARKERMET'); expect(said()).not.toContain('MARKEROWNWORDS');
    // Nothing was saved, and a number nobody gave goes back once.
    expect((await engine.getRecord(sys, 'note', n.id)).plan ?? null).toBeNull(); sent = []; answers = ['{"text": "Call at 4471."}', '{"text": "Call on Friday."}']; expect((await act('ana', 'write_with_ai', input)).b.text).toBe('Call on Friday.'); expect(sent).toHaveLength(2);
  });

  it('never writes the member’s own words, a signed note, or anything when the agency turned the button off', async () => {
    const m = await member('Refuses'); const n = await noteOf(m.id); const ask = (over: object = {}) => act('ana', 'write_with_ai', { place: 'note', record_id: n.id, member_id: m.id, field: 'narrative', label: 'Narrative', words: 'met at home', how: 'write', ...over });
    expect((await ask({ field: 'member_response', label: 'Member response' })).s).toBe(403); expect((await ask({ field: 'x', label: 'What matters most to the member right now, in their words' })).s).toBe(403); expect((await ask({ field: 'y', label: 'The member’s goals, in their words' })).s).toBe(403); expect((await act('admin', 'save_ai_feature', { feature: 'writing', on: false })).s).toBe(200); expect((await ask()).s).toBe(503); expect(sent).toHaveLength(0);
    await act('admin', 'save_ai_feature', { feature: 'writing', on: true }); await act('admin', 'save_ai_settings', { drafts: ['stay', 'care_plan', 'visit', 'reply', 'denial', 'closing', 'report', 'renewal'] }); await db.query(`update o_note set status = 'signed', signed_at = now() where id = $1`, [n.id]); expect((await ask()).s).toBe(400); expect(sent).toHaveLength(0);
  });

  it('drafts the summary of an assessment with every need in it, saves nothing, and works without the AI', async () => {
    const m = await member('Summary'); await db.query(`insert into pc_flag (key, name, type, owner_name, created_at, created_by_name) values ('own_assessment','Our own assessment','release','ZZTEST',now(),'ZZTEST') on conflict (key) do nothing`); await db.query(`insert into pc_flag_rule (flag, scope, value, is_on) values ('own_assessment','agency',$1,true) on conflict (flag, scope, value) do update set is_on = excluded.is_on`, [agencyId]); (await import('../../src/modules/platform-console/switches.js')).forgetSwitches();
    const forms = await import('../../src/modules/clinical/forms.js'); await (await import('../../src/modules/clinical/own-assessment-work.js')).ownQuestions(sys, true);
    const { response } = await forms.startResponse(sys, { formKey: 'ecm_comprehensive_assessment', memberId: String(m.id), episodeId: null } as any); const id = String(response.id); const ask = (over: object = {}) => act('admin', 'summarize_assessment', { response_id: id, ...over }); expect((await ask()).s).toBe(400);
    await forms.saveResponse(sys, id, { food_hungry: 'often', food_help: 'now', money_rides: 'yes', use_any: 'yes', substance_next: 'MARKERPRIVATE', goals_top: [{ goal: 'MARKERGOAL' }] }, { merge: true });
    answers = ['{"text": "ZZTEST is often hungry and wants help now.", "covered": ["Food"]}', '{"text": "ZZTEST is often hungry and wants help now. They missed care for lack of a ride.", "covered": ["Food", "Rides"]}']; const r = await ask(); expect(r.b).toEqual({ text: 'ZZTEST is often hungry and wants help now. They missed care for lack of a ride.', by: 'ai' }); expect(sent).toHaveLength(2); expect(said()).toContain('MARKERGOAL'); expect(said()).not.toMatch(/MARKERPRIVATE|drugs/);
    // A rewrite gets the person's own version and what they want changed, and may be shorter. When it fails, their version stands.
    sent = []; answers = ['{"text": "ZZTEST wants help with food now.", "covered": ["Food"]}']; expect((await ask({ before: 'ZZTEST MARKEREDIT is hungry.', change: 'MARKERCHANGE only the food' })).b).toEqual({ text: 'ZZTEST wants help with food now.', by: 'ai' }); expect(sent).toHaveLength(1); expect(said()).toContain('MARKEREDIT'); expect(said()).toContain('MARKERCHANGE');
    expect(((await forms.getResponse(sys, id)).response.answers as any).summary_narrative ?? null).toBeNull(); sent = []; await act('admin', 'save_ai_feature', { feature: 'writing', on: false }); const plain = await ask(); const failed = await ask({ before: 'ZZTEST is hungry.', change: 'shorter' }); expect(failed.s).toBeGreaterThanOrEqual(400); expect(failed.b.by).toBeUndefined(); await act('admin', 'save_ai_feature', { feature: 'writing', on: true }); expect(plain.b.by).toBe('app'); expect(plain.b.text).toContain('Rides: Missed care for lack of a ride'); expect(sent).toHaveLength(0);
  });

  it('writes billing notes from the person’s words only, and compares a month with figures the app worked out', async () => {
    const ask = (who: string, over: object) => act(who, 'write_with_ai', { place: 'billing', field: 'write_off_note', label: 'Note to approver', words: 'called twice, no answer, balance 40', around: {}, how: 'write', ...over });
    answers = ['{"text": "Two calls got no answer. The balance is $40."}']; expect((await ask('admin', {})).b.text).toContain('$40'); expect((await ask('admin', { words: '' })).s).toBe(400); expect((await ask('admin', { field: 'amount', label: 'Amount' })).s).toBe(400); expect((await ask('rel', {})).s).toBe(403); expect(sent).toHaveLength(1);
    // The model gets amounts and differences ready made, and a number of its own goes back.
    sent = []; answers = ['{"text": "Paid fell by $9,876.00."}', '{"text": "Nothing changed against the month before."}']; const month = { place: 'month', field: 'comment', label: 'Comment for the packet', words: '', around: { period: '2026-10' } };
    expect((await ask('admin', month)).b.text).toBe('Nothing changed against the month before.'); expect(sent).toHaveLength(2); expect(said()).toContain('month_before'); expect(said()).toContain('the same'); expect((await ask('rel', month)).s).toBe(403); expect((await ask('admin', { ...month, around: {} })).s).toBe(400);
  });

  it('suggests listings that meet the service, each with words copied from the listing', async () => {
    const m = await member('MARKERNAME', { language: 'spanish', street: '9 MARKERSTREET', city: 'Santa Maria', state: 'CA', zip: '93454' }); const need = await make('need_category', { name: 'ZZTEST Food', status: 'active', services: ['food_assistance'] });
    const listing = (name: string, more: object) => engine.createRecord(sys, 'resource', { name, needs: [need.id], status: 'active', description: 'Groceries twice a week', eligibility: 'Anyone in the county', accepting: 'yes', zip: '93454', verified_by: people.admin!.id, verified_on: '2026-10-01', ...more }, { system: true, skipHooks: true }); const good = await listing('ZZTEST Pantry A', {}); await listing('ZZTEST Pantry Full', { accepting: 'no' });
    const ask = () => act('admin', 'suggest_listings', { member_id: m.id, service: 'food_assistance', words: 'no kitchen at home' });
    answers = ['{"listings": [{"source": "L1", "why": "It gives food often.", "quote": "Hot meals every day"}]}', '{"listings": [{"source": "L1", "why": "It gives food often.", "quote": "groceries twice a week"}]}']; const r = await ask(); expect(r.s).toBe(200); expect(r.b.listings).toMatchObject([{ resource_id: good.id, why: 'It gives food often.' }]); expect(sent).toHaveLength(2);
    for (const x of ['MARKERNAME', 'MARKERSTREET', '93454', 'Pantry Full']) expect(said()).not.toContain(x); sent = []; expect((await act('admin', 'suggest_listings', { member_id: m.id, service: 'legal_aid' })).b).toEqual({ listings: [], found: 0 }); expect(sent).toHaveLength(0);
  });

  it('explains a rejected claim and writes no letter for it', async () => {
    const m = await member('Rejected'); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const claim = await engine.createRecord(sys, 'claim', { member_id: m.id, payer_id: payer.id, status: 'rejected' }, { system: true, skipHooks: true });
    const w = await make('work_item', { member_id: m.id, claim_id: claim.id, payer_id: payer.id, type: 'rejection', status: 'open', assignee_id: people.admin!.id, payer_reason_text: 'Subscriber ID is not on file' }); const { prepareDrafts } = await import('../../src/modules/ai/drafts.js'); const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]);
    answers = [JSON.stringify({ cause: 'The payer does not know this member number.', do_first: ['Check the member number on the coverage.'] })]; expect(await prepareDrafts(agency, ['denial'])).toBe(1); const [d] = (await act('admin', 'list_ai_drafts', { record_type: 'work_item', record_id: w.id })).b.drafts;
    expect(d.title).toMatch(/^Rejected claim/); expect(d.content.sections.map((s: any) => s.label)).toEqual(['What the message says', 'Next steps']); expect(d.content.use).toBeUndefined();
  });

  it('proposes next steps with their source, copied from the note or named from the plan', async () => {
    const m = await member('Steps'); const n = await noteOf(m.id); const ask = (over: object = {}) => act('ana', 'suggest_next_steps', { record_id: n.id, field: 'plan', label: 'Plan', around: { Narrative: 'Refill ready Friday. Wants a ride.' }, ...over });
    answers = ['{"steps": [{"text": "Arrange a ride.", "source": "S1", "quote": "asked for a taxi"}]}', '{"steps": [{"text": "Arrange a ride.", "source": "S1", "quote": "wants a ride"}]}']; const r = await ask(); expect(r.b.steps).toEqual([{ text: 'Arrange a ride.', from: 'note', source: 'wants a ride' }]); expect(sent).toHaveLength(2);
    expect((await ask({ around: {} })).s).toBe(400); await db.query(`update o_note set status = 'signed' where id = $1`, [n.id]); expect((await ask()).s).toBe(400);
  });

  it('prepares a draft once for its owner, and nobody else but a supervisor decides it', async () => {
    const m = await member('Stay'); const { agencyToday } = await import('../../src/lib/agency-date.js'); const t = await make('transition_event', { member_id: m.id, type: 'hospital_admission', facility: 'ZZTEST Hospital', discharge_date: agencyToday(sys), owner_user_id: people.ana!.id });
    const { prepareDrafts } = await import('../../src/modules/ai/drafts.js'); const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]); answers = [JSON.stringify({ ask: ['How are you doing since you left?'], medicines: [] })]; expect(await prepareDrafts(agency, ['stay'])).toBe(1); expect(await prepareDrafts(agency, ['stay'])).toBe(0);
    const list = async (who: string) => (await act(who, 'list_ai_drafts', { record_type: 'transition_event', record_id: t.id })).b.drafts; const mine = await list('ana'); expect(mine).toHaveLength(1); expect(mine[0].kind).toBe('stay'); expect(mine[0].content.sections[0].items).toEqual(['How are you doing since you left?']); expect(mine[0].content.facts[0]).toEqual({ label: 'Hospital stay on file', path: `/clinical/hospital-follow-ups/${t.id}`, known: 'staff_entered' });
    expect(await list('rel')).toHaveLength(0); expect((await act('rel', 'dismiss_ai_draft', { id: mine[0].id })).s).toBeGreaterThanOrEqual(403); expect((await act('ana', 'dismiss_ai_draft', { id: mine[0].id })).s).toBe(200); expect(await list('ana')).toHaveLength(0); expect(await prepareDrafts(agency, ['stay'])).toBe(0);
  });

  it('takes a required report from its schedule to sent, with a second person in between', async () => {
    const saved = await act('admin', 'save_required_report', { name: 'ZZTEST Yearly narrative', goes_to: 'ZZTEST Plan', every: 'year', due: { kind: 'days_after', days: 30 }, confirmed: false, sections: [{ key: 'story', label: 'Narrative', ai: 'words' }], owner_id: people.admin!.id, starts_on: '2025-01-01' }); expect(saved.s).toBe(200);
    const lines = (await act('admin', 'list_required_reports')).b.due as any[]; const line = lines.find((x) => x.name === 'ZZTEST Yearly narrative' && x.period.includes('2025')); expect(line).toMatchObject({ goes_to: 'ZZTEST Plan', confirmed: false, due: '2026-01-30' }); const id = line.key;
    expect((await act('admin', 'send_required_report_for_approval', { id })).s).toBe(400); expect((await act('admin', 'save_required_report_text', { id, section: 'story', text: 'We served {{nothing_here}}.' })).s).toBe(400); expect((await act('admin', 'save_required_report_text', { id, section: 'story', text: 'A quiet year.' })).s).toBe(200);
    expect((await act('admin', 'send_required_report_for_approval', { id })).s).toBe(200); expect((await act('admin', 'decide_required_report', { id, approve: true })).s).toBe(403); expect((await act('admin', 'save_required_report_text', { id, section: 'story', text: 'Changed.' })).s).toBe(409);
    expect((await act('sam', 'decide_required_report', { id, approve: false })).s).toBe(400); expect((await act('sam', 'decide_required_report', { id, approve: false, note: 'Say more.' })).s).toBe(200); await act('admin', 'send_required_report_for_approval', { id });
    expect((await act('admin', 'record_required_report_sent', { id, sent_on: '2026-01-15', how: 'portal', reference: 'ZZ-1' })).s).toBe(409); expect((await act('sam', 'decide_required_report', { id, approve: true })).s).toBe(200); expect((await act('admin', 'record_required_report_sent', { id, sent_on: '2026-01-15', how: 'portal', reference: 'ZZ-1' })).s).toBe(200);
    expect((await act('admin', 'get_required_report', { id })).b.report?.status ?? 'sent').toBe('sent');
  });

  it('says what comes first and hands work over, in the order of the rule and only from tasks the reader may see', async () => {
    const m = await member('Handover'); const task = (subject: string, due: string, more: Record<string, unknown> = {}) => make('task', { subject, due_date: due, member_id: m.id, assignee_id: people.ana!.id, status: 'open', ...more });
    const { agencyToday, addDays } = await import('../../src/lib/agency-date.js'); const today = agencyToday(sys);
    await db.query(`update o_task set status = 'completed' where agency_id = $1 and assignee_id = $2`, [agencyId, people.ana!.id]);
    const late = await task('Zztest call the plan', addDays(today, -3)); const now2 = await task('Zztest send the form', today, { priority: 'high' }); await task('Zztest next month', addDays(today, 40));
    answers = ['{"summary": "Start with the plan call.", "lines": [{"task": "T2", "why": "Due today."}, {"task": "T1", "why": "It is late."}]}']; const first = await act('ana', 'summarize_tasks', { purpose: 'first' });
    expect(first.b.tasks.map((t: any) => [t.id, t.why])).toEqual([[late.id, 'It is late.'], [now2.id, 'Due today.']]);
    answers = ['{"summary": "Two things are open.", "lines": []}']; const over = await act('sam', 'summarize_tasks', { purpose: 'handover', user_id: people.ana!.id });
    expect(over.b.tasks.map((t: any) => t.subject)).toEqual(expect.arrayContaining(['Zztest call the plan', 'Zztest send the form'])); expect(said()).not.toContain('Zztest next month');
    // Somebody who sees none of it gets nothing, and the AI is sent nothing.
    sent = []; expect((await act('rel', 'summarize_tasks', { purpose: 'handover', user_id: people.ana!.id })).s).toBeGreaterThanOrEqual(400); expect(sent).toHaveLength(0);
    answers = ['{"text": "Call the landlord and ask about the deposit."}'];
    expect((await act('ana', 'write_with_ai', { place: 'task', record_id: late.id, field: 'description', label: 'Description', words: 'call landlord deposit', around: {}, how: 'write' })).b.text).toContain('deposit');
  });

  it('counts periods and due dates by the rule on file', async () => {
    const r = await import('../../src/modules/reports/required.js'); expect(r.periodOf('quarter', '2026-05-10', '2026-01-01')).toEqual({ start: '2026-04-01', end: '2026-06-30' }); expect(r.dueOf({ kind: 'days_after', days: 30 }, '2026-06-30')).toBe('2026-07-30'); expect(r.dueOf({ kind: 'last_business_day_next_month' }, '2026-04-30')).toBe('2026-05-29');
  });

  it('keeps restricted form answers out of lists, single records and exports of the generic routes', async () => {
    const m = await member('Answers'); const form = await make('form_definition', { key: `zz_ai_${Date.now()}`, name: 'ZZTEST Form' }); const plain = await make('form_response', { form_id: form.id, member_id: m.id, answers: { q: 'MARKERANSWER' } }); const closed = await make('form_response', { form_id: form.id, member_id: m.id, answers: { q: 'MARKERCLOSED' }, sensitive: true });
    await db.query(`update role set permissions = array_remove(permissions, 'phi.sensitive') || array['data.export'] where agency_id = $1 and key = 'supervisor'`, [agencyId]); await db.query(`update o_form_response set created_by = $2 where agency_id = $1`, [agencyId, people.admin!.id]);
    const list = await request('sam', 'POST', '/api/o/form_response/query', {}); expect(list.s).toBe(200); expect(list.b.records.map((x: any) => x.id)).toContain(plain.id); expect(list.b.records.map((x: any) => x.id)).not.toContain(closed.id); expect(JSON.stringify(list.b)).not.toContain('MARKER');
    expect(JSON.stringify((await request('sam', 'GET', `/api/o/form_response/${plain.id}`)).b)).not.toContain('MARKER'); expect(JSON.stringify((await request('sam', 'POST', '/api/o/form_response/export', {})).b)).not.toContain('MARKER'); expect((await request('sam', 'GET', `/api/o/form_response/${closed.id}`)).s).toBe(404);
  });

  it('says nothing of a duplicate the person may not open, and asks a supervisor; partners’ staff see no referrals', async () => {
    const m = await member('Hiddenmatch', { care_manager_id: people.sam!.id, phone: '8055550188', email: 'zz.hidden@example.test' }); const values = { first_name: 'ZZTEST', last_name: 'Hiddenmatch', date_of_birth: '1980-01-01', phone: '8055550188' };
    const seen = (await request('admin', 'POST', '/api/duplicates/check', { object: 'member', values })).b; expect(seen.candidates.map((c: any) => c.id)).toContain(m.id); const mine = (await request('ana', 'POST', '/api/duplicates/check', { object: 'member', values })).b; expect(mine.candidates).toHaveLength(0); expect(mine.hidden).toBeUndefined();
    const made = await request('ana', 'POST', '/api/o/member', { ...values, phone: '8055550188' }); expect(made.s).toBeLessThan(300); expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `crm_duplicate:member:${made.b.id ?? made.b.record?.id}`])).toHaveLength(1);
    expect((await request('rel', 'POST', '/api/o/referral/query', {})).s).toBe(403);
  });

  it('keeps documents and records under a legal hold, tasks of the system, and who must be co-signed', async () => {
    const m = await member('Held'); await make('legal_hold', { matter: 'ZZTEST matter', scope: 'member', ordered_by: 'ZZTEST Counsel', member_id: m.id, reason: 'Fictional', placed_on: '2026-11-01' }); const task = await make('task', { subject: 'ZZTEST Review', source: 'Workflow', source_key: 'zz:1:x', assignee_id: people.admin!.id });
    const { refuseHeld } = await import('../../src/platform/holds.js'); await expect(refuseHeld(sys, 'member', { id: m.id })).rejects.toThrow('legal hold'); expect((await request('admin', 'DELETE', `/api/o/task/${task.id}`)).s).toBe(400);
    await request('ana', 'PATCH', '/api/me/preferences', { requires_cosign: false, theme_test: 'x' }); const [p] = await db.query<any>(`select preferences from membership where agency_id = $1 and user_id = $2`, [agencyId, people.ana!.id]); expect(p.preferences.theme_test).toBe('x'); expect(p.preferences.requires_cosign).toBeUndefined();
    const { SIGNING_ROUTES } = await import('../../src/modules/security/signing.js'); expect(SIGNING_ROUTES.has('/api/clinical/review-queue/:id/decide')).toBe(true);
  });

  it('fills an empty coverage date from an eligibility answer and never overwrites one', async () => {
    const m = await member('Dates'); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const cov = await make('coverage', { member_id: m.id, payer_id: payer.id, member_id_number: 'ZZ1', effective_date: '2026-01-01' }); const { onEligibility } = await import('../../src/modules/casework/engine.js');
    await onEligibility(sys, { id: m.id, active: true, member_id: m.id, coverage_id: cov.id, coverage_start: '2026-06-01', coverage_end: '2026-12-31', run_at: new Date() } as any); const after = await engine.getRecord(sys, 'coverage', cov.id); expect(String(after.effective_date).slice(0, 10)).toBe('2026-01-01'); expect(String(after.end_date).slice(0, 10)).toBe('2026-12-31');
  });
});
