// Signing and correcting notes, through the real server. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('signing notes', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let member: any; let episode: any; const DAY = '2026-12-10';
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload ? JSON.parse(r.payload) : null }; };
  const make = (object: string, v: Record<string, unknown>) => engine.createRecord(sys, object, v, { system: true }); const read = (object: string, id: string) => engine.getRecord(sys, object, id, { system: true });
  const act = (who: string, name: string, input: unknown) => request(who, 'POST', `/api/actions/${name}`, input); const check = (who: string, secret: string) => request(who, 'POST', '/api/security/signing/check', { secret });
  const own = async (o: string, v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(sys, o, v); const charge = (v: Record<string, unknown>) => own('service_line', v);
  const draft = (who = 'ana', v: Record<string, unknown> = {}) => make('note', { member_id: member.id, episode_id: episode.id, type: 'care_coordination', service_date: DAY, start_time: '10:00', end_time: '10:30', duration_minutes: 30, contact_method: 'phone', place_of_service: '12', narrative: 'ZZTEST talked about housing', core_services: ['outreach'], status: 'draft', author_id: people[who]!.id, billable: false, ...v });
  const sign = (who: string, id: string) => request(who, 'POST', `/api/clinical/notes/${id}/sign`, {});
  const signed = async (v: Record<string, unknown> = {}) => { const x = await draft('ana', v); expect((await check('ana', PASS)).s).toBe(200); const r = await sign('ana', x.id); expect(r.b).toMatchObject({ note: { status: 'signed' } }); return x.id; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-sign-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Signing Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['ben', 'Ben Cho', 'care_manager'], ['sol', 'Sol Reyes', 'supervisor'], ['tam', 'Tam Lee', 'trainee'], ['bo', 'Bo Lind', 'billing_specialist'], ['pru', 'Pru Vance', 'privacy_officer']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); member = await make('member', { first_name: 'ZZTEST', last_name: 'Signer', date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, status: 'active' }); episode = await make('episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id });
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('asks what the signature means when the agency wants it, and keeps the answer with the signature', async () => {
    const want = (on: boolean) => db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('documents', jsonb_build_object('require_meaning', $2::boolean)) where id = $1`, [agencyId, on]);
    const say = (meaning?: string) => request('ana', 'POST', '/api/security/signing/check', { secret: PASS, ...(meaning ? { meaning } : {}) }); await want(true); const one = await draft();
    expect(await sign('ana', one.id)).toMatchObject({ s: 403, b: { code: 'identity_needed', fields: [{ path: 'meaning' }] } });
    // The password alone is not enough, and an answer nobody offered is refused.
    expect((await say()).s).toBe(200); expect((await sign('ana', one.id)).s).toBe(403); expect((await say('witness')).s).toBe(400);
    expect((await say('reviewer')).s).toBe(200); expect((await sign('ana', one.id)).s).toBe(200); expect(await read('note', one.id)).toMatchObject({ status: 'signed', signed_as: 'reviewer' });
    // Each signature is asked about anew.
    expect((await sign('ana', (await draft()).id)).s).toBe(403); await want(false); const two = await draft(); await say(); expect((await sign('ana', two.id)).s).toBe(200); expect((await read('note', two.id)).signed_as).toBeNull();
  });

  it('asks who is signing each time, and accepts the password or the PIN', async () => {
    const one = await draft(); expect(await sign('ana', one.id)).toMatchObject({ s: 403, b: { code: 'identity_needed' } }); expect((await read('note', one.id)).status).toBe('draft');
    expect((await check('ana', 'wrong')).s).toBe(400); expect((await check('ana', PASS)).s).toBe(200); expect((await sign('ana', one.id)).s).toBe(200);
    // One check, one signature. The check of one person or session does not serve another.
    const two = await draft(); expect((await sign('ana', two.id)).s).toBe(403); await check('ben', PASS); expect((await sign('ana', two.id)).s).toBe(403);
    expect((await request('ana', 'POST', '/api/security/signing/pin', { password: PASS, pin: '1234' })).s).toBe(400); expect((await request('ana', 'POST', '/api/security/signing/pin', { password: 'wrong', pin: '4917' })).b.fields[0].path).toBe('password'); expect((await request('ana', 'POST', '/api/security/signing/pin', { password: PASS, pin: '4917' })).b).toEqual({ pin: true });
    await db.query(`delete from signing_ok where user_id = $1`, [people.ana!.id]); expect((await check('ana', '4917')).s).toBe(200);
    // A refused signature keeps the check, so nobody types twice for one note.
    const empty = await draft('ana', { narrative: null, core_services: [] }); expect((await sign('ana', empty.id)).s).toBe(400); expect((await sign('ana', two.id)).s).toBe(200);
  });

  it('one check serves one signature, also when several are sent at the same moment, and a lock counts guesses sent together', async () => {
    const notes = await Promise.all([draft(), draft(), draft()]); expect((await check('ana', PASS)).s).toBe(200); const answers = await Promise.all(notes.map((x) => sign('ana', x.id))); expect(answers.map((r) => r.s).sort()).toEqual([200, 403, 403]);
    expect((await Promise.all(notes.map((x) => read('note', x.id)))).filter((x) => x.status === 'signed')).toHaveLength(1);
    const guesses = await Promise.all(Array.from({ length: 12 }, (_, i) => check('sol', `no-${i}`))); expect(guesses.filter((r) => r.s === 400).length).toBeLessThanOrEqual(5); expect((await check('sol', PASS)).b.code).toBe('signing_locked'); await db.query(`delete from signing_try where user_id = $1`, [people.sol!.id]);
  });

  it('a download that names people uses up its own check, whatever the agency chose for signatures', async () => {
    await make('payer', { name: 'ZZTEST Download Plan', type: 'medi_cal_mcp', status: 'active' }); const pi = await own('privacy_incident', { category: 'other', what_happened: 'ZZTEST letter', stage: 'reported', privacy_officer_id: people.pru!.id }); await (await import('../../src/modules/compliance/affected.js')).addAffected(sys, pi.id, [member.id], 'chosen');
    const download = () => app.inject({ method: 'POST', url: `/api/compliance/privacy/${pi.id}/affected/report`, headers: { cookie: people.pru!.cookie, 'x-agency-id': agencyId }, payload: {} }).then((r) => r.statusCode);
    for (const signingCheck of ['off', 'minutes', 'each']) {
      expect((await request('admin', 'PUT', '/api/admin/security', { signingCheck, signingMinutes: 15 })).s).toBe(200);
      expect(await download()).toBe(403); expect((await check('pru', PASS)).s).toBe(200); expect((await Promise.all([download(), download()])).sort()).toEqual([200, 403]); expect(await download()).toBe(403);
    }
  });

  it('locks signing after five wrong entries, not the account', async () => {
    for (let i = 0; i < 5; i += 1) expect((await check('ben', `no-${i}`)).s).toBe(400); expect((await check('ben', PASS)).b.code).toBe('signing_locked'); expect((await request('ben', 'GET', '/api/security/signing')).s).toBe(200);
  });

  it('follows the agency’s choice', async () => {
    expect((await request('admin', 'PUT', '/api/admin/security', { signingCheck: 'minutes', signingMinutes: 15 })).s).toBe(200); await check('ana', PASS); const a = await draft(); const b = await draft(); expect((await sign('ana', a.id)).s).toBe(200); expect((await sign('ana', b.id)).s).toBe(200);
    expect((await request('admin', 'PUT', '/api/admin/security', { signingCheck: 'each' })).s).toBe(200); await db.query(`delete from signing_ok where user_id = $1`, [people.ana!.id]);
  });

  it('corrects a signed note with a new one, and the first steps back when it is signed', async () => {
    const id = await signed(); expect((await act('ben', 'correct_signed_note', { note_id: id, reason: 'Wrong length' })).s).toBeGreaterThanOrEqual(403); const c = (await act('ana', 'correct_signed_note', { note_id: id, reason: 'The visit took 45 minutes' })).b; expect((await act('ana', 'correct_signed_note', { note_id: id, reason: 'Again, please' })).b).toMatchObject({ id: c.id, existing: true });
    expect(await read('note', c.id)).toMatchObject({ status: 'draft', corrects_id: id, narrative: 'ZZTEST talked about housing', duration_minutes: 30 }); expect((await read('note', id)).status).toBe('signed');
    await request('ana', 'PATCH', `/api/clinical/notes/${c.id}/draft`, { patch: { duration_minutes: 45 } }); await check('ana', PASS); expect((await sign('ana', c.id)).s).toBe(200);
    expect(await read('note', id)).toMatchObject({ status: 'superseded', superseded_by_id: c.id, duration_minutes: 30 }); expect((await read('note', c.id)).status).toBe('signed'); expect((await request('admin', 'DELETE', `/api/o/note/${id}`)).s).toBe(400);
  });

  it('takes a note entered in error out of the chart, and its charge with it', async () => {
    const id = await signed(); const line = await charge( { member_id: member.id, episode_id: episode.id, note_id: id, service_date: DAY, service_code: 'G9012', units: 1, status: 'ready' });
    expect((await act('ana', 'mark_note_entered_in_error', { note_id: id, reason: 'x' })).s).toBe(400); expect((await act('ana', 'mark_note_entered_in_error', { note_id: id, reason: 'Written for the wrong member' })).s).toBe(200);
    expect(await read('note', id)).toMatchObject({ status: 'entered_in_error', error_reason: 'Written for the wrong member', narrative: 'ZZTEST talked about housing' }); expect(await read('service_line', line.id)).toMatchObject({ status: 'non_billable' }); expect((await act('ana', 'correct_signed_note', { note_id: id, reason: 'Too late now' })).s).toBe(409);
    // On a claim the charge stays, and billing gets the work.
    const other = await signed(); const claim = await own('claim', { member_id: member.id, payer_id: (await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' })).id, status: 'submitted' }); const l = await charge( { member_id: member.id, episode_id: episode.id, note_id: other, service_date: DAY, service_code: 'G9012', units: 1, status: 'on_claim', claim_id: claim.id });
    await act('ana', 'mark_note_entered_in_error', { note_id: other, reason: 'Written for the wrong member' }); expect((await read('service_line', l.id)).status).toBe('on_claim'); expect(await db.query<any>(`select assignee_id, status from o_task where source_key = $1`, [`note:${other}:claim`])).toEqual([{ assignee_id: people.bo!.id, status: 'open' }]);
  });

  it('warns or refuses without a care plan, as the agency chose', async () => {
    const x = await draft(); expect((await request('ana', 'GET', `/api/clinical/notes/${x.id}`)).b.noPlan).toBe(false); const y = await draft('ana', { billable: true }); expect((await request('ana', 'GET', `/api/clinical/notes/${y.id}`)).b.noPlan).toBe(true);
    await request('admin', 'PATCH', '/api/clinical/settings', { signWithoutPlan: 'block' }); await check('ana', PASS); expect((await sign('ana', y.id)).b.message).toContain('no active care plan'); await request('admin', 'PATCH', '/api/clinical/settings', { signWithoutPlan: 'warn' });
  });

  it('starts no note for a trainee without a supervisor, and reminds about late co-signatures', async () => {
    const start = () => request('tam', 'POST', '/api/clinical/notes', { member_id: member.id, episode_id: episode.id, type: 'care_coordination', service_date: DAY }); const no = await start(); expect(no.s).toBe(400); expect(no.b.message).toContain('no supervisor on file'); expect(await db.query(`select 1 from o_task where source_key = $1 and assignee_id = $2`, [`staff:${people.tam!.id}:supervisor`, people.admin!.id])).toHaveLength(1);
    const [profile] = await db.query<any>(`select id from o_staff_profile where agency_id = $1 and user_id = $2`, [agencyId, people.tam!.id]); await engine.updateRecord(sys, 'staff_profile', profile.id, { supervisor_id: people.sol!.id }, { system: true }); expect((await start()).b.message ?? '').not.toContain('no supervisor on file');
    const { remindLateCosigns } = await import('../../src/modules/clinical/note-corrections.js'); const late = await draft('tam'); await db.query(`update o_note set status = 'pending_cosign', signed_at = now() - interval '7 days', cosigner_id = $2 where id = $1`, [late.id, people.sol!.id]);
    expect(await remindLateCosigns(sys, null)).toBe(0); expect(await remindLateCosigns(sys, 3)).toBe(1); await remindLateCosigns(sys, 3); expect((await db.query<any>(`select assignee_id from o_task where source_key like $1 order by source_key`, [`note:${late.id}:%`])).map((t) => t.assignee_id)).toEqual([people.admin!.id, people.sol!.id]);
  });
});
