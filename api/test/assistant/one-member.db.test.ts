// One member's facts never reach another member's record: what goes to the AI, what a form is filled with, and what a record may link to. Two people with the same
// care manager and full records, whose every text carries a word of their own. Every person is fictional, and the AI model is a stand-in that only keeps what it was sent.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Full = { mark: string; member: string; episode: string; draft: string; plan: string; goal: string; thread: string; form: string };
describe.skipIf(!url)('one member only', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js'); let sys: import('../../src/lib/context.js').Ctx;
  let agencyId = ''; let ana = ''; let headers: Record<string, string> = {}; let sent: string[] = []; let a: Full; let b: Full; let agency: any; let programId = ''; let payerId = ''; let calendarId = '';
  const model = (async (_u: string, init: { body: string }) => { sent.push(JSON.stringify(JSON.parse(init.body).messages)); return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch;
  const act = async (name: string, payload: object) => { const r = await app.inject({ method: 'POST', url: `/api/actions/${name}`, headers, payload }); return { s: r.statusCode, b: r.json() as any }; };
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true, skipHooks: true, incomplete: true });
  const ago = (hours: number) => new Date(clock.now().getTime() - hours * 3_600_000).toISOString();

  /** Every kind of record the AI or a form may read, each text with the member's own word. */
  const full = async (mark: string): Promise<Full> => {
    const m = (await make('member', { first_name: `First${mark}`, last_name: `Last${mark}`, date_of_birth: '1980-01-01', status: 'active', pronouns: 'they_them', care_manager_id: ana, phone: null })).id;
    const episode = (await make('episode', { member_id: m, program_id: programId, payer_id: payerId, stage: 'enrolled', care_manager_id: ana, enrolled_on: '2026-10-01' })).id;
    const plan = (await make('care_plan', { member_id: m, episode_id: episode, status: 'active', author_id: ana })).id; await db.query(`update o_care_plan set status = 'active', approved_at = $2 where id = $1`, [plan, ago(400)]);
    const goal = (await make('care_plan_goal', { care_plan_id: plan, member_id: m, goal: `Goal ${mark}`, domain: 'housing', status: 'in_progress', objectives: [{ text: `Objective ${mark}` }] })).id;
    await make('care_plan_intervention', { care_plan_id: plan, goal_id: goal, member_id: m, description: `Action ${mark}`, status: 'planned' });
    const n = (await make('note', { member_id: m, episode_id: episode, type: 'care_coordination', service_date: ago(48).slice(0, 10), narrative: `Narrative ${mark}`, member_response: `Response ${mark}`, plan: `Next ${mark}`, author_id: ana, owner_id: ana })).id; await db.query(`update o_note set status = 'signed', signed_at = $2 where id = $1`, [n, ago(47)]);
    const draft = (await make('note', { member_id: m, episode_id: episode, type: 'care_coordination', service_date: ago(1).slice(0, 10), status: 'draft', author_id: ana, owner_id: ana })).id;
    const def = await make('form_definition', { key: `zz_one_${mark.toLowerCase()}`, name: 'ZZTEST Assessment' }); const form = (await make('form_response', { form_id: def.id, member_id: m, episode_id: episode, category: 'assessment', answers: { housing_need: 'yes', housing_summary: `Assessed ${mark}`, food_need: 'no' } })).id; await db.query(`update o_form_response set status = 'signed', signed_at = $2 where id = $1`, [form, ago(47)]);
    await make('task', { subject: `Task ${mark}`, member_id: m, episode_id: episode, assignee_id: ana, status: 'open' }); await make('medication', { member_id: m, name: `Medicine ${mark}`, status: 'active' });
    await make('referral_out', { member_id: m, episode_id: episode, service: 'medically_tailored_meals', organization_name: `Organization ${mark}` });
    await make('transition_event', { member_id: m, episode_id: episode, type: 'hospital_admission', facility: `Hospital ${mark}`, discharge_date: ago(24).slice(0, 10), owner_user_id: ana });
    await make('calendar_event', { calendar_id: calendarId, title: `Visit ${mark}`, kind: 'appointment', member_id: m, episode_id: episode, staff_id: ana, status: 'scheduled', start_at: ago(-2), end_at: ago(-3), timezone: 'America/Los_Angeles' });
    const thread = (await make('conversation', { subject: `Subject ${mark}`, status: 'open', member_id: m, assignee_id: ana })).id; await db.query(`insert into msg_message (agency_id, thread_id, direction, channel, author_name, body, status, created_at) values ($1,$2,'in','secure',$3,$4,'received',$5)`, [agencyId, thread, `Author${mark}`, `Message ${mark}`, ago(3)]);
    await db.query(`insert into case_closing (agency_id, episode_id, member_id, status, created_by, created_at, updated_at) values ($1,$2,$3,'in_progress',$4,$5,$5)`, [agencyId, episode, m, ana, ago(2)]);
    const claim = await make('claim', { member_id: m, payer_id: payerId }); const w = await make('work_item', { member_id: m, claim_id: claim.id, type: 'denial', status: 'open', assignee_id: ana, payer_id: payerId, payer_reason_text: `Denied ${mark}`, received_on: ago(24).slice(0, 10) }); await db.query(`update o_work_item set remittance_line_id = gen_random_uuid() where id = $1`, [w.id]);
    return { mark, member: m, episode, draft, plan, goal, thread, form };
  };
  /** Nothing sent holds both words, and something was sent for each member asked about. */
  const apart = (what: string, ...asked: Full[]) => {
    for (const s of sent) expect([s.includes(a.mark), s.includes(b.mark)].filter(Boolean).length, `${what}: two members in one request`).toBeLessThan(2);
    for (const x of asked) expect(sent.some((s) => s.includes(x.mark)), `${what}: nothing was sent about ${x.mark}`).toBe(true);
    for (const x of [a, b]) if (!asked.includes(x)) expect(sent.join(' '), what).not.toContain(x.mark);
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); provider.setProviderFetch(model);
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    // Noon at the agency, so that an appointment two hours later is still today.
    const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hour12: false })) % 24; clock.setClockOffset((12 - hour) * 3_600_000);
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-one-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST One Member', slug, timezone: 'America/Los_Angeles' }); agencyId = made.id;
    ana = await addUserToAgency({ agencyId, roleId: made.roles.agency_admin!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `ana@${slug}.test`, password: PASS } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); programId = (await make('program', { name: 'ZZTEST Program', type: 'other' })).id; payerId = (await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' })).id; calendarId = (await make('calendar', { name: 'ZZTEST Calendar', kind: 'personal', owner_id: ana, staff_id: ana })).id;
    await act('save_ai_settings', { buttons: true, drafts: ['stay', 'care_plan', 'visit', 'reply', 'denial', 'closing', 'report', 'renewal'] });
    a = await full('ALPHAWORD'); b = await full('BRAVOWORD'); [agency] = await db.query(`select * from agency where id = $1`, [agencyId]);
  }, 180_000);
  beforeEach(() => { sent = []; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it.each(['care_plan', 'visit', 'reply', 'stay', 'denial', 'closing'] as const)('prepares the “%s” draft from one member’s record', async (kind) => {
    const { prepareDrafts } = await import('../../src/modules/ai/drafts.js'); await prepareDrafts(agency, [kind]); apart(kind, a, b);
    const rows = await db.query<any>(`select member_id, record_id from ai_draft where agency_id = $1 and kind = $2`, [agencyId, kind]); expect(rows.map((x) => x.member_id).sort()).toEqual([a.member, b.member].sort());
  });

  it('writes a text field from the one member, wherever the field is', async () => {
    const write = (x: Full, more: object) => act('write_with_ai', { member_id: x.member, field: 'reason', label: 'Reason', words: 'needs a ride', how: 'write', around: {}, ...more });
    for (const [place, more] of [['note', { record_id: a.draft, field: 'narrative', label: 'Narrative' }], ['form', {}], ['referral', {}], ['message', { record_id: a.thread }], ['letter', {}]] as const) { sent = []; await write(a, { place, ...more }); apart(place, a); }
    // Ids that do not belong together: the record decides, or the request is refused.
    sent = []; await write(b, { place: 'note', record_id: a.draft, field: 'narrative', label: 'Narrative', goals: [{ goal_id: b.goal }] }); apart('note of one, goal of the other', a);
    sent = []; expect((await write(b, { place: 'message', record_id: a.thread })).s).toBe(400); expect(sent).toHaveLength(0);
  });

  it('summarizes and translates from the one conversation', async () => {
    await act('summarize_conversation', { thread_id: a.thread }); apart('summary', a);
    sent = []; await act('translate_in_conversation', { thread_id: a.thread, text: 'The ride is booked.', language: 'spanish' }); expect(JSON.stringify(sent)).not.toContain(b.mark);
  });

  it('proposes next steps and care plan goals from the one member', async () => {
    await act('suggest_next_steps', { record_id: a.draft, field: 'plan', label: 'Plan', around: { Narrative: 'Refill is ready.' }, goals: [{ goal_id: b.goal }] }); apart('next steps', a);
    sent = []; await act('propose_care_plan', { episode_id: a.episode, from: 'ai' }); apart('care plan with AI', a);
    const p = await act('propose_care_plan', { episode_id: a.episode, from: 'assessment' }); expect(p.s).toBe(200); expect(JSON.stringify(p.b)).toContain(a.mark); expect(JSON.stringify(p.b)).not.toContain(b.mark);
    // The other member's assessment cannot be chosen for this case.
    const other = await act('propose_care_plan', { episode_id: a.episode, from: 'assessment', assessment_id: b.form }); expect(JSON.stringify(other.b)).not.toContain(b.mark); expect(other.s).toBe(400);
  });

  it('never turns an unanswered area into “no need”, whoever starts the plan', async () => {
    const p = await act('propose_care_plan', { episode_id: a.episode, from: 'assessment' }); expect(p.b.no_need.map((x: any) => x.domain)).not.toContain('oral_health');
    const { asAssistant } = await import('../../src/modules/assistant/scope.js'); const { runAction } = await import('../../src/platform/actions.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ctx = (await ctxForUser(agencyId, ana))!;
    await expect(asAssistant({ runId: '00000000-0000-0000-0000-000000000000' }, () => runAction(ctx, 'start_care_plan', { episode_id: a.episode, goals: [], no_need: ['oral_health'] }))).rejects.toThrow(/does not say that there is no need in: Oral health/);
  });

  it('fills a form from the one member and refuses another member’s case', async () => {
    const forms = await import('../../src/modules/clinical/forms.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ctx = (await ctxForUser(agencyId, ana))!; await forms.listForms(ctx);
    const own = await forms.startResponse(ctx, { formKey: 'phq9', memberId: a.member, episodeId: a.episode }); expect(JSON.stringify(own)).not.toContain(b.mark);
    await expect(forms.startResponse(ctx, { formKey: 'phq9', memberId: a.member, episodeId: b.episode })).rejects.toThrow(/another member/);
  });

  it('lets the assistant put only a quote of the member into a field for the member’s own words', async () => {
    const { asAssistant } = await import('../../src/modules/assistant/scope.js'); const { refuseSummaries } = await import('../../src/modules/assistant/quotes.js'); const runId = '00000000-0000-0000-0000-000000000000';
    await db.query(`update o_note set narrative = narrative || ' They said “I want to walk to church again.”' where member_id = $1 and status = 'signed'`, [a.member]);
    const put = (x: Full, text: string) => asAssistant({ runId }, () => refuseSummaries(agencyId, x.member, [{ label: 'Goals, in their words', text }]));
    await expect(put(a, 'I want to walk to church again')).resolves.toBeUndefined(); await expect(put(a, 'Wants to walk to church (home visit Oct 12).')).rejects.toThrow(/own words/);
    await expect(put(b, 'I want to walk to church again')).rejects.toThrow(/own words/); await expect(put(a, `Message ${a.mark}`)).rejects.toThrow(/own words/);
    await db.query(`update msg_message set author_ref_id = $2 where thread_id = $1`, [a.thread, a.member]); await expect(put(a, `Message ${a.mark}`)).resolves.toBeUndefined();
    await expect(asAssistant({ runId }, () => engine.updateRecord(sys, 'care_plan', a.plan, { member_words: 'Would like more help.' }, { system: true, skipHooks: true }))).rejects.toThrow(/own words/);
    // A person writes what they heard.
    await engine.updateRecord(sys, 'care_plan', a.plan, { member_words: 'I would like more help.' }, { system: true, skipHooks: true });
  });

  it('refuses a link from one member’s record to another member’s, on every save', async () => {
    await expect(engine.createRecord(sys, 'note', { member_id: a.member, episode_id: b.episode, type: 'care_coordination', service_date: '2026-11-04' }, { system: true })).rejects.toThrow(/belongs to another member/);
    await expect(engine.updateRecord(sys, 'task', (await make('task', { subject: 'ZZTEST Call', member_id: a.member })).id, { episode_id: b.episode }, { system: true })).rejects.toThrow(/belongs to another member/);
    // Moving a record to another member while it still points at the first one's case.
    await expect(engine.updateRecord(sys, 'note', a.draft, { member_id: b.member }, { system: true, skipHooks: true })).rejects.toThrow(/belongs to another member/);
  });
});
