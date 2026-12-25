// An outside auditor: nothing before the approval, then only the approved program and dates, for reading only, until the last day. Fictional data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-1!';
describe.skipIf(!url)('outside auditors', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; const people: Record<string, { id: string; cookie: string }> = {}; const id: Record<string, string> = {};
  const call = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = JSON.parse(r.payload); } catch { /* a file */ } return { s: r.statusCode, b, text: r.payload }; }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const act = (who: string, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);
  const list = async (object: string, who = 'auditor') => { const r = await call(who, 'POST', `/api/o/${object}/query`, {}); expect(r.s, `${object}: ${r.text.slice(0, 200)}`).toBe(200); return (r.b.records as Array<{ id: string }>).map((x) => x.id).sort(); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); const engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-aud-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Audit Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; let n = 0;
    for (const [key, role] of [['officer', 'privacy_officer'], ['auditor', 'auditor'], ['worker', 'care_manager']] as const) {
      const email = `${key}@${slug}.test`; const user = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.19.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); people[key] = { id: user, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') };
    }
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const make = async (key: string, object: string, data: Record<string, unknown>) => (id[key] = (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id);
    const payer = await make('payer', 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' });
    for (const p of ['in', 'out']) {
      const program = await make(`program_${p}`, 'program', { name: `ZZTEST program ${p}`, type: 'ecm' }); const member = await make(`member_${p}`, 'member', { first_name: 'ZZTEST', last_name: p === 'in' ? 'Inside' : 'Beyond', date_of_birth: '1980-01-01', status: 'active' });
      const episode = await make(`episode_${p}`, 'episode', { member_id: member, program_id: program, payer_id: payer, stage: 'enrolled', enrolled_on: '2026-02-01', care_manager_id: people.worker!.id });
      await make(`note_${p}`, 'note', { member_id: member, episode_id: episode, type: 'care_coordination', status: 'draft', narrative: 'ZZTEST', author_id: people.worker!.id, service_date: '2026-03-01' });
    }
    await make('note_late', 'note', { member_id: id.member_in, episode_id: id.episode_in, type: 'care_coordination', status: 'draft', narrative: 'ZZTEST', author_id: people.worker!.id, service_date: '2026-09-01' });
    // The same member also has a case in the other program.
    await make('episode_both', 'episode', { member_id: id.member_in, program_id: id.program_out, payer_id: payer, stage: 'enrolled', enrolled_on: '2026-02-01' }); await make('note_both', 'note', { member_id: id.member_in, episode_id: id.episode_both, type: 'care_coordination', status: 'draft', narrative: 'ZZTEST', author_id: people.worker!.id, service_date: '2026-03-01' });
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end().catch(() => undefined); });
  const approval = () => ({ user_id: people.auditor!.id, organization: 'ZZTEST County', purpose: 'Yearly review', program_ids: [id.program_in], from_on: '2026-01-01', to_on: '2026-06-30', starts_on: '2026-01-01', ends_on: '2099-01-01' });

  it('opens nothing before the privacy officer approved it, and only they approve', async () => {
    expect(await call('auditor', 'GET', '/api/meta')).toMatchObject({ s: 200, b: { auditorWaiting: true, permissions: [], objects: [], people: [] } }); expect((await call('auditor', 'POST', '/api/o/member/query', {})).b.code).toBe('access_ended'); expect((await act('worker', 'approve_auditor_access', approval())).s).toBe(403);
    expect((await act('officer', 'approve_auditor_access', { ...approval(), user_id: people.worker!.id })).b.message).toMatch(/role Auditor/); expect((await act('officer', 'approve_auditor_access', { ...approval(), part2: true })).b.message).toMatch(/lawyer/);
    const ok = await act('officer', 'approve_auditor_access', approval()); expect(ok.s, ok.text).toBe(200); expect((await call('auditor', 'GET', '/api/meta')).s).toBe(200);
  });
  it('shows the approved program and dates only', async () => {
    expect(await list('member')).toEqual([id.member_in]); expect(await list('episode')).toEqual([id.episode_in]); expect(await list('note')).toEqual([id.note_in]);
    for (const [object, key] of [['member', 'member_out'], ['episode', 'episode_both'], ['note', 'note_both'], ['note', 'note_late'], ['note', 'note_out']]) expect((await call('auditor', 'GET', `/api/o/${object}/${id[key!]}`)).s, key).toBe(404);
    expect((await call('auditor', 'GET', `/api/o/note/${id.note_in}`)).s).toBe(200);
    // The role grants the credentialing register to read; reading it is no change.
    expect((await call('auditor', 'GET', '/api/workforce/credentials')).s).toBe(200);
    for (const path of ['/api/workforce/directory', '/api/workforce/home', '/api/funding/overview', '/api/time/team']) expect((await call('auditor', 'GET', path)).s, path).toBe(403);
    expect((await call('auditor', 'GET', '/api/documents/overview')).b?.usage ?? null).toBeNull();
  });
  it('keeps the auditor out of staff chat: no channel, no name in a list, no notice', async () => {
    expect((await call('auditor', 'GET', '/api/chat/channels')).s).toBe(403); expect((await call('auditor', 'POST', '/api/chat/direct', { userIds: [people.worker!.id] })).s).toBe(403);
    // Somebody who was in the general channel before becoming an auditor leaves it.
    const general = (await call('worker', 'GET', '/api/chat/channels')).b.channels.find((c: { name: string }) => c.name === 'general');
    await db.query(`insert into chat_member (channel_id, agency_id, user_id, joined_at) values ($1,$2,$3,now()) on conflict do nothing`, [general.id, agencyId, people.auditor!.id]);
    const again = (await call('worker', 'GET', '/api/chat/channels')).b.channels.find((c: { id: string }) => c.id === general.id); expect(again.members).not.toContain(people.auditor!.id);
    expect(await db.query(`select 1 from chat_member where user_id = $1`, [people.auditor!.id])).toEqual([]);
    expect((await call('worker', 'POST', '/api/chat/direct', { userIds: [people.auditor!.id] })).s).toBe(400);
    expect((await call('worker', 'POST', `/api/chat/channels/${general.id}/messages`, { body: 'ZZTEST @everyone' })).s).toBe(201);
    expect(await db.query(`select 1 from notification where user_id = $1 and kind = 'chat'`, [people.auditor!.id])).toEqual([]);
    const meta = (await call('auditor', 'GET', '/api/meta')).b; expect(meta.permissions).not.toContain('feature.chat'); expect(JSON.stringify(meta.people)).not.toContain('@');
  });
  it('lists the files of the approved member and dates, and none of the agency’s own', async () => {
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const engine = await import('../../src/platform/engine.js');
    for (const [key, member] of [['file_in', id.member_in], ['file_out', id.member_out], ['file_agency', undefined]] as const) id[key] = (await engine.createRecord(sys, 'document', { name: `ZZTEST ${key}`, ...(member ? { member_id: member } : {}) }, { system: true, skipHooks: true })).id;
    await db.query(`update o_document set created_at = '2026-03-01T12:00:00Z' where agency_id = $1`, [agencyId]);
    const r = await call('auditor', 'POST', '/api/o/document/query', {}); expect(r.s, r.text).toBe(200); expect(r.b.records.map((x: { id: string }) => x.id)).toEqual([id.file_in]);
    expect((await call('auditor', 'GET', `/api/o/document/${id.file_agency}`)).s).toBe(404); expect((await call('auditor', 'GET', `/api/o/document/${id.file_in}`)).s).toBe(200);
  });
  it('counts a file by the day it was added', async () => {
    for (const [key, member, day] of [['file_in', 'member_in', '2026-03-01'], ['file_late', 'member_in', '2026-09-01'], ['file_out', 'member_out', '2026-03-01']] as const) {
      const [row] = await db.query<{ id: string }>(`insert into o_document (agency_id, name, member_id, created_at) values ($1, $2, $3, $4) returning id`, [agencyId, `ZZTEST ${key}.txt`, id[member], `${day}T18:00:00Z`]);
      id[key] = row!.id;
    }
    expect((await call('auditor', 'GET', `/api/documents/${id.file_in}`)).s).toBe(200);
    for (const key of ['file_late', 'file_out']) for (const path of ['', '/content']) expect((await call('auditor', 'GET', `/api/documents/${id[key]}${path}`)).s, `${key}${path}`).toBe(404);
    // The member's own timeline and the library's folders say nothing of the others either.
    const feed = (await call('auditor', 'GET', `/api/o/member/${id.member_in}/activity?all=true`)).text;
    expect(feed).toContain('file_in.txt'); expect(feed).not.toContain('file_late.txt');
  });
  it('shows what a member has when it was added by the last approved day, also before the first', async () => {
    const engine = await import('../../src/platform/engine.js'); const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    for (const [key, day] of [['diagnosis_before', '2025-10-01'], ['diagnosis_after', '2026-09-01']] as const) {
      id[key] = (await engine.createRecord(sys, 'diagnosis', { member_id: id.member_in, code: 'E11.9', description: 'ZZTEST', status: 'active' })).id as string;
      await db.query(`update o_diagnosis set created_at = $2 where id = $1`, [id[key], `${day}T18:00:00Z`]);
    }
    expect(await list('diagnosis')).toEqual([id.diagnosis_before]);
    expect((await call('auditor', 'GET', `/api/o/diagnosis/${id.diagnosis_after}`)).s).toBe(404);
  });
  it('closes by itself a record type that has no day', async () => {
    const { auditorClause } = await import('../../src/platform/auditor-scope.js'); const { allObjects } = await import('../../src/platform/registry.js');
    const scope = { id: 'x', programs: [], from: '2026-01-01', to: '2026-06-30', ends: '2026-12-31', part2: false, members: [], episodes: [] }; const clause = (def: Parameters<typeof auditorClause>[0]) => auditorClause(def, scope, () => '$1');
    const note = allObjects().find((o) => o.key === 'note')!;
    expect(clause({ key: 'zztest_new_type', fields: note.fields, dateField: undefined })).toBe('false');
    const standing = new Set(['member', 'episode', 'authorization', 'coverage', 'care_plan', 'consent']);
    // Every type about a member has a decision: standing, or limited to the approved days. A new one without a day is named here.
    expect(allObjects().filter((o) => !standing.has(o.key) && o.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom) && clause(o) === 'false').map((o) => o.key)).toEqual([]);
  });
  it('changes and takes away nothing', async () => {
    expect((await call('auditor', 'PATCH', `/api/o/member/${id.member_in}`, { last_name: 'Changed' })).s).toBe(403); expect((await call('auditor', 'POST', '/api/o/task', { subject: 'ZZTEST' })).s).toBe(403);
    expect((await call('auditor', 'POST', '/api/o/member/export', { format: 'csv' })).s).toBe(403); expect([403, 404]).toContain((await call('auditor', 'GET', '/api/reports')).s); expect((await call('auditor', 'POST', `/api/clinical/members/${id.member_in}/chart-paper`, { parts: ['notes'] })).s).toBe(403);
  });
  it('keeps what was opened for the privacy officer, and closes at once', async () => {
    const { b } = await act('officer', 'list_auditor_access', {}); expect(b.accesses[0]).toMatchObject({ state: 'active', organization: 'ZZTEST County' }); const access = b.accesses[0].id as string;
    await expect.poll(async () => ((await act('officer', 'show_auditor_views', { access_id: access })).b.entries as Array<{ record_id: string }>).map((e) => e.record_id)).toContain(id.note_in);
    expect((await act('officer', 'end_auditor_access', { access_id: access, reason: 'Audit is finished' })).s).toBe(200); expect((await call('auditor', 'POST', '/api/o/member/query', {})).s).toBe(403);
  });
});
