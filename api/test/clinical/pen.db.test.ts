// Two people on one draft: nobody's words are lost without a word. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('one person writes a draft at a time', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let notes: typeof import('../../src/modules/clinical/notes.js'); let clock: typeof import('../../src/lib/clock.js'); let pen: typeof import('../../src/modules/clinical/pen.js');
  let ana: Ctx; let ben: Ctx; let biller: Ctx; let note: RecordRow; const A = 'window-ana-1'; const B = 'window-ben-1';
  const hold = async (ctx: Ctx, tab: string, take?: boolean) => (await (await import('../../src/platform/actions.js')).runAction(ctx, 'hold_pen', { object: 'note', record_id: note.id, tab, ...(take ? { take } : {}) })) as import('../../src/modules/clinical/pen.js').Pen;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', WEB_ORIGINS: 'http://localhost:5183', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); pen = await import('../../src/modules/clinical/pen.js'); notes = await import('../../src/modules/clinical/notes.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-pen-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Pen', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin'); ben = await person('ZZTEST Ben Cole', 'agency_admin'); biller = await person('ZZTEST Bo Bill', 'billing_specialist');
    const member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST Pen', last_name: 'Member', date_of_birth: '1980-01-01', status: 'active' }, { system: true });
    note = await engine.createRecord(ana, 'note', { member_id: member.id, type: 'care_coordination', status: 'draft', narrative: 'First words.' }, { system: true, skipHooks: true });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('gives the pen to the first, shows the second who is writing, and hands it over when asked', async () => {
    expect(await hold(ana, A)).toEqual({ mine: true, holder: null }); expect(await hold(ben, B)).toMatchObject({ mine: false, holder: { id: ana.user.id, name: 'ZZTEST Ana Rios' } });
    // The same person in a second window does not write over the first either.
    expect((await hold(ana, 'window-ana-2')).mine).toBe(false);
    expect((await hold(ben, B, true)).mine).toBe(true); expect(await hold(ana, A)).toMatchObject({ mine: false, holder: { name: 'ZZTEST Ben Cole' } });
    await expect(pen.requirePen(ana, 'note', note.id, A)).rejects.toThrow('ZZTEST Ben Cole is writing this now. Your last changes are not saved.'); await expect(pen.requirePen(ben, 'note', note.id, B)).resolves.toBeUndefined();
    // The take-over is in the note's history with both names, and the author cannot sign while Ben writes.
    const log = await db.query<{ user_name: string; summary: string }>(`select user_name, summary from audit_log where object = 'note' and record_id = $1 and summary like 'Took over%'`, [note.id]); expect(log).toEqual([{ user_name: 'ZZTEST Ben Cole', summary: 'Took over writing from ZZTEST Ana Rios' }]);
    const author = note.author_id === ben.user.id ? ben : ana; const other = author === ana ? ben : ana; await hold(other, 'window-other', true); await expect(notes.signNote(author, note.id)).rejects.toThrow('is writing this now. Take over writing first.'); await hold(ben, B, true);
  });
  it('falls free when the holder goes quiet or leaves', async () => {
    const real = Date.now(); clock.setClockOffset((pen.PEN_SECONDS + 1) * 1000); expect((await hold(ana, A)).mine).toBe(true); clock.setClockOffset(0); void real;
    await (await import('../../src/platform/actions.js')).runAction(ana, 'release_pen', { object: 'note', record_id: note.id, tab: A }); expect((await hold(ben, B)).mine).toBe(true);
    // The same window asks again under a new name before its leaving has arrived: it is not told that it writes in another window. A second window of the same person still is.
    const W = 'window-one-1234'; expect((await hold(ana, `${W}:first123`, true)).mine).toBe(true); expect((await hold(ana, `${W}:second12`)).mine).toBe(true); expect((await hold(ana, 'window-two-1234:first123')).mine).toBe(false); expect((await hold(ben, `${W}:third123`)).mine).toBe(false);
    await hold(ben, B, true);
  });
  it('gives no pen to somebody who may only read, and refuses a save made from an older copy', async () => {
    expect((await hold(biller, 'window-bo-1').catch(() => ({ mine: false }))).mine).toBe(false);
    const before = await engine.getRecord(ben, 'note', note.id); await notes.saveDraft(ben, note.id, { narrative: 'Ben wrote this.' }, { version: String(new Date(before.updated_at as string).toISOString()) });
    await expect(notes.saveDraft(ana, note.id, { narrative: 'Ana wrote this.' }, { version: String(new Date(before.updated_at as string).toISOString()) })).rejects.toMatchObject({ statusCode: 409 });
    expect((await engine.getRecord(ana, 'note', note.id)).narrative).toBe('Ben wrote this.');
  });

  it('names the documents of every way in', () => {
    const id = '11111111-1111-4111-8111-111111111111'; const n = (m: string, r: string, p: object, b?: object) => pen.documentsNamed(m, r, p as Record<string, unknown>, b);
    for (const r of ['/api/clinical/notes/:id/sign', '/api/clinical/responses/:id', '/api/clinical/care-plans/:id/submit', '/api/clinical/goals/:id/progress', '/api/plan-forms/:id/entries', '/api/closings/:id/close']) expect(n('POST', r, { id }), r).toEqual([id]);
    expect(n('GET', '/api/clinical/notes/:id', { id })).toEqual([]); expect(n('PATCH', '/api/o/:object/:id', { object: 'care_plan_goal', id })).toEqual([id]); expect(n('PATCH', '/api/o/:object/:id', { object: 'task', id }, { note_id: id })).toEqual([]);
    expect(n('POST', '/api/actions/:name', { name: 'write_with_ai' }, { record_id: id })).toEqual([id]); expect(n('POST', '/api/actions/:name', { name: 'set_goal_steps' }, { goal_id: id })).toEqual([id]); expect(n('POST', '/api/actions/:name', { name: 'hold_pen' }, { record_id: id })).toEqual([]);
  });
  it('refuses the same person’s second window and another person: a change, a signature, AI writing and an action, for a note, a care plan, a form and a closing', async () => {
    const app = await (await import('../../src/app.js')).buildApp({ logger: false }); await app.ready();
    const signIn = async (who: Ctx) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5183', 'content-type': 'application/json' }, payload: JSON.stringify({ email: who.user.email, password: 'violet-Harbor-lamp-1!' }) }); return [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '); };
    const cookies = { ana: await signIn(ana), ben: await signIn(ben) }; const send = async (who: 'ana' | 'ben', window: string, method: 'POST' | 'PATCH' | 'DELETE', url: string, body: object = {}) => app.inject({ method, url, headers: { cookie: cookies[who], 'x-agency-id': ana.agency.id, 'x-window': window, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    const run = async (object: string, record_id: string, tab: string) => (await (await import('../../src/platform/actions.js')).runAction(ana, 'hold_pen', { object, record_id, tab, take: true })) as import('../../src/modules/clinical/pen.js').Pen;
    const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ana, o, d, { system: true, skipHooks: true }); const member = String(note.member_id);
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); const episode = await make('episode', { member_id: member, program_id: program.id, stage: 'closing' }); const plan = await make('care_plan', { member_id: member, episode_id: episode.id, status: 'draft', version: 1 }); const goal = await make('care_plan_goal', { care_plan_id: plan.id, member_id: member, domain: 'housing', goal: 'Keep the home.' });
    const def = await make('form_definition', { key: `zz_pen_${Date.now()}`, name: 'ZZTEST Form' }); const form = await make('form_response', { form_id: def.id, member_id: member, status: 'draft', answers: {} }); const [closing] = await db.query<{ id: string }>(`insert into case_closing (agency_id, episode_id, member_id, status, created_at, updated_at) values ($1, $2, $3, 'in_progress', now(), now()) returning id`, [ana.agency.id, episode.id, member]);
    for (const [o, id] of [['note', note.id], ['care_plan', plan.id], ['form_response', form.id], ['case_closing', closing!.id]] as const) expect((await run(o, id, 'window-one:1')).mine, o).toBe(true);
    const ways: Array<['POST' | 'PATCH' | 'DELETE', string, object?]> = [['PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { narrative: 'Second window' } }], ['PATCH', `/api/o/note/${note.id}`, { narrative: 'Second window' }], ['POST', '/api/actions/write_with_ai', { place: 'note', record_id: note.id, field: 'narrative', label: 'Narrative', words: 'x', how: 'write' }],
      ['PATCH', `/api/o/care_plan_goal/${goal.id}`, { goal: 'Second window' }], ['POST', '/api/actions/set_goal_steps', { goal_id: goal.id, objectives: [] }], ['POST', `/api/clinical/care-plans/${plan.id}/submit`], ['PATCH', `/api/clinical/responses/${form.id}`, { answers: {} }], ['POST', `/api/clinical/responses/${form.id}/complete`], ['POST', `/api/closings/${closing!.id}/close`], ['DELETE', `/api/o/care_plan/${plan.id}`]];
    for (const who of ['ana', 'ben'] as const) for (const [m, u, b] of ways) { const r = await send(who, 'window-two', m, u, b); expect(r.statusCode, `${who} ${m} ${u}: ${r.body.slice(0, 200)}`).toBe(409); expect(r.json().message).toMatch(who === 'ana' ? /in another window/ : /ZZTEST Ana Rios is writing this now/); }
    // Signing asks for the password first; the function itself refuses too.
    await expect(notes.signNote({ ...ana, window: 'window-two' }, note.id)).rejects.toThrow(note.author_id === ana.user.id ? 'in another window' : 'Only the person who wrote');
    const own = await send('ana', 'window-one', 'PATCH', `/api/o/care_plan_goal/${goal.id}`, { goal: 'Keep the home we have.' }); expect(own.statusCode, own.body).toBe(200); expect((await engine.getRecord(ana, 'note', note.id)).narrative).toBe('Ben wrote this.'); await app.close();
  });
});
