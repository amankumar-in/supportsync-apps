// An answer to a sensitive question, seen by somebody who may not read it: it is never a “No”, and the warning it raises stands. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('restricted answers', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let forms: typeof import('../../src/modules/clinical/forms.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let supervisor: Ctx; let cm: Ctx; let clinician: Ctx; let ecm: string; let cencal: string; let n = 0;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  const open = (key: string) => db.query<{ id: string; subject: string; assignee_id: string; due: string | null; priority: string; description: string | null }>(`select id, subject, assignee_id, to_char(due_date, 'YYYY-MM-DD') as due, priority, description from o_task where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'cancelled')`, [admin.agency.id, key]);
  const person = (more: Record<string, unknown> = {}): Promise<RecordRow> => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Screen${++n}`, date_of_birth: '1980-05-01', status: 'active', ...more }, { system: true });
  const enrol = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: supervisor.user.id, ...more }, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/clinical/transitions.js'); await import('../../src/modules/clinical/assessment-tasks.js'); forms = await import('../../src/modules/clinical/forms.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-hidden-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Hidden Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string, credentials: string | null = null): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!', ...(credentials ? { credentials } : {}) });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from staff_account where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx;
    };
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agency.id]);
    admin = await staff('Avery Quill', 'agency_admin'); supervisor = await staff('Sam Reed', 'supervisor', 'LCSW'); cm = await staff('Ana Ortiz', 'care_manager'); clinician = await staff('Kim Lane', 'clinician', 'LMFT');
    ecm = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
    cencal = (await engine.createRecord(admin, 'payer', { name: 'CenCal Health', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true })).id;
    await forms.seedStandardForms(admin, true);
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  const words = (page: any) => new Map<string, string>(page.pages.flatMap((p: any) => p.sections.flatMap((s: any) => s.rows.map((r: any) => [r.key, r.value] as [string, string]))));

  it('keeps a restricted Yes a Yes: hidden from who may not read it, with its warning', async () => {
    const { HIDDEN_ANSWER, displayValue, openQuestions, allFields } = await import('../../src/modules/clinical/forms-eval.js');
    const member = await person(); const episode = await enrol(member.id);
    const started = await forms.startResponse(cm, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id });
    const id = started.response.id; const def = started.definition;
    const asked = allFields(def).find((f) => f.key === 'suicide_thoughts')!;
    // While it is in progress, the person who typed it goes on seeing it.
    const saved = await forms.saveResponse(cm, id, { suicide_thoughts: 'yes' }, { merge: true });
    expect(saved.response.answers).toMatchObject({ suicide_thoughts: 'yes' });
    expect((await forms.getResponse(cm, id)).response.answers).toMatchObject({ suicide_thoughts: 'yes' });
    expect(saved.response.restricted_by).toBeUndefined();
    // Somebody else without the right sees that there is an answer and a concern, not what was said.
    const other: Ctx = { ...cm, user: { ...clinician.user } };
    const seen = await forms.getResponse(other, id);
    expect(seen.response.answers).toMatchObject({ suicide_thoughts: HIDDEN_ANSWER });
    expect(seen.evaluation!.values.suicide_thoughts).toBe(HIDDEN_ANSWER);
    expect(JSON.stringify([seen.evaluation, seen.response.alerts])).not.toContain('reported thoughts');
    expect(seen.evaluation!.alerts.find((a) => a.flag === 'suicide_risk')!.message).toContain('Safety concern in a restricted answer');
    expect(seen.crisisProtocol).toBe((await forms.getResponse(supervisor, id)).crisisProtocol);
    expect(displayValue(asked, HIDDEN_ANSWER)).toBe('Restricted');
    expect(displayValue(asked, 'maybe')).toBe('Not answered');
    // Sending the dots back changes nothing.
    await forms.saveResponse(other, id, { suicide_thoughts: HIDDEN_ANSWER }, { merge: true });
    expect((await forms.getResponse(supervisor, id)).response.answers).toMatchObject({ suicide_thoughts: 'yes' });

    let shown = await forms.getResponse(cm, id);
    for (let pass = 0; pass < 4 && shown.evaluation!.errors.length; pass++) {
      const needed = Object.fromEntries(shown.evaluation!.errors.map((e) => { const f = allFields(def).find((x) => x.key === e.field)!; return [e.field, f.type === 'date' ? '2026-12-01' : f.type === 'matrix' ? Object.fromEntries(f.rows!.map((r) => [r.key, f.options![0]!.value])) : f.options?.[0]?.value ?? (f.type === 'yes_no' ? 'no' : f.type === 'number' ? 1 : 'ZZTEST')]; }));
      await forms.saveResponse(cm, id, needed, { merge: true });
      shown = await forms.getResponse(cm, id);
    }
    const unanswered = openQuestions(def, shown.evaluation!).map((q) => ({ field: q.field, state: 'not_asked' as const, reason: 'ZZTEST member was tired' }));
    const done = await forms.completeResponse(cm, id, shown.response.answers as Record<string, unknown>, unanswered);
    // Finished, the person who wrote it reads it as restricted like everybody without the right.
    expect(done.response.answers).toMatchObject({ suicide_thoughts: HIDDEN_ANSWER });
    expect((await forms.getResponse(supervisor, id)).response.answers).toMatchObject({ suicide_thoughts: 'yes' });
    const paper = await forms.printResponse(cm, id);
    expect(words(paper).get('suicide_thoughts')).toBe('Restricted');
    expect(paper.alerts.map((a) => a.message).join(' ')).toContain('Safety concern in a restricted answer');
    expect([...words(paper).values()]).toContain('Not asked: ZZTEST member was tired');
    const full = await forms.printResponse(supervisor, id);
    expect(words(full).get('suicide_thoughts')).toBe('Yes');
    // The list, which an export and the agency's API read too, says the same neutral words to who may not read the answer.
    const listed = async (ctx: Ctx) => JSON.stringify((await engine.listRecords(ctx, 'form_response', { filters: [{ field: 'member_id', op: 'eq', value: member.id }] })).records.map((r) => [r.alerts, r.stop_reason]));
    expect(await listed(cm)).toContain('Safety concern in a restricted answer'); expect(await listed(cm)).not.toContain('reported thoughts');
    expect(await listed(supervisor)).toContain('reported thoughts of suicide');
    // The task it raised is read by whoever sees the list of tasks.
    const raised = await db.query<{ id: string; subject: string; source: string }>(`select id, subject, source from o_task where agency_id = $1 and starts_with(source_key, $2)`, [admin.agency.id, `form_response:${id}:suicide`]);
    expect(raised.map((t) => [t.subject, t.source])).toEqual([['Follow up today on a safety concern in a restricted answer', 'Safety check']]);
    // It is the crisis module's task: on top of Home for its holder, and closed only with a word on what was done.
    await expect(engine.updateRecord(admin, 'task', raised[0]!.id, { status: 'done' })).rejects.toMatchObject({ code: 'what_was_done' });
    expect((await forms.getResponse(cm, id)).followUps.map((t) => t.id)).toContain(raised[0]!.id);
    expect(full.alerts.map((a) => a.message).join(' ')).toContain('reported thoughts of suicide');
  });

  it('tells no score made from restricted answers, on any way out', async () => {
    const member = await person(); const episode = await enrol(member.id);
    const started = await forms.startResponse(cm, { formKey: 'ahc_hrsn', memberId: member.id, episodeId: episode.id });
    const id = started.response.id;
    await forms.completeResponse(cm, id, { q1: 1, q2: ['none'], q3: 3, q4: 3, q5: 2, q6: 2, q7: 5, q8: 5, q9: 5, q10: 5 }, []).catch(async () => {
      const { allFields } = await import('../../src/modules/clinical/forms-eval.js');
      const given = Object.fromEntries(allFields(started.definition).filter((f) => f.options?.length && !['heading', 'paragraph'].includes(f.type)).map((f) => [f.key, f.sensitive ? f.options!.at(-1)!.value : f.type === 'multi_choice' ? [f.options![0]!.value] : f.options![0]!.value]));
      await forms.completeResponse(cm, id, given, []);
    });
    const full = await forms.getResponse(supervisor, id);
    expect(Number(full.response.total_score)).toBeGreaterThan(0);
    expect((full.evaluation!.scores as any).safety.value).toBe(20);
    const hidden = await forms.getResponse(cm, id);
    expect(hidden.response.total_score).toBe('Restricted');
    const safety = (hidden.evaluation!.scores as any).safety;
    expect(safety).toMatchObject({ restricted: true, value: null, band: null });
    expect(JSON.stringify([hidden.response, hidden.evaluation!.scores])).not.toMatch(/"(value|total_score)":20/);
    // The concern is still said, in neutral words.
    expect(hidden.evaluation!.alerts.map((a) => a.message).join(' ')).toContain('restricted answer');
    const list = async (ctx: Ctx, filters: Array<{ field: string; op: string; value: unknown }> = []) => (await engine.listRecords(ctx, 'form_response', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, ...filters] as never })).records;
    expect((await list(cm))[0]).toMatchObject({ total_score: 'Restricted', score_band: 'Restricted' });
    expect(await list(cm, [{ field: 'total_score', op: 'gte', value: 1 }])).toEqual([]);
    expect(await list(supervisor, [{ field: 'total_score', op: 'gte', value: 1 }])).toHaveLength(1);
    expect((await forms.scoreHistory(cm, member.id, 'ahc_hrsn')).points).toEqual([]);
    expect((await forms.scoreHistory(supervisor, member.id, 'ahc_hrsn')).points).toHaveLength(1);
    const paper = await forms.printResponse(cm, id);
    expect(JSON.stringify(paper)).not.toMatch(/Safety score[^}]{0,60}20/);
    const { relatedActivity } = await import('../../src/modules/casework/activity.js');
    const done = (await relatedActivity(cm, 'member', member.id)).filter((e) => e.meta && String(e.subject).includes('completed a form'));
    expect(JSON.stringify(done)).not.toMatch(/\b20\b of|score 20/i);
  });

  it('puts an urgent task about safety before older late work', async () => {
    const { leadOf } = await import('../../src/modules/casework/overview.js'); await import('../../src/modules/crisis/crisis.js'); const { addDays, agencyToday } = await import('../../src/lib/agency-date.js');
    const member = await person(); await enrol(member.id); const today = agencyToday(cm);
    const task = (subject: string, more: Record<string, unknown>) => engine.createRecord(admin, 'task', { subject, assignee_id: cm.user.id, member_id: member.id, status: 'open', ...more }, { system: true });
    await task('Record which other service the member needs', { due_date: addDays(today, -6), priority: 'normal' });
    await task('Follow up today on a safety concern in a restricted answer', { due_date: today, priority: 'urgent', source: 'Safety check', source_key: `form_response:zztest:safety:${cm.user.id}` });
    expect((await leadOf(cm, member.id))!.title).toBe('Follow up today on a safety concern in a restricted answer');
    const mine = (await act(cm, 'list_my_open_crises', {})).crises.filter((t: any) => t.who === `ZZTEST ${member.last_name}`);
    expect(mine.map((t: any) => t.subject)).toEqual(['Follow up today on a safety concern in a restricted answer']);
  });
});
