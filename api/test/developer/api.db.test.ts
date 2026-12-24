// The agency's API through the real server: who a key is, what it reaches, who approves it, limits, records in and out, jobs, events and webhooks. Everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the API of an agency', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let hooks: typeof import('../../src/modules/developer/webhooks.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let member: any; let secret = ''; let keyId = ''; let org: any;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload ? JSON.parse(r.payload) : null }; };
  const act = (who: string, name: string, input: unknown = {}) => request(who, 'POST', `/api/actions/${name}`, input);
  const ok = async (p: Promise<{ s: number; b: any }>) => { const r = await p; expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return r.b; };
  const api = async (method: string, path: string, payload?: unknown, headers: Record<string, string> = {}, key = secret) => { const r = await app.inject({ method: method as 'GET', url: `/api/v1${path}`, headers: { authorization: `Bearer ${key}`, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = r.payload; try { b = JSON.parse(r.payload); } catch { /* A file. */ } return { s: r.statusCode, b, h: r.headers }; };
  const make = (object: string, v: Record<string, unknown>) => engine.createRecord(sys, object, v, { system: true });
  const scopes = (records: Record<string, string>, more = {}) => ({ records, load: false, extract: false, amounts: false, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-api-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST API Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['pat', 'Pat Moss', 'privacy_officer'], ['ana', 'Ana Ortiz', 'care_manager']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); hooks = await import('../../src/modules/developer/webhooks.js');
    member = await make('member', { first_name: 'ZZTEST', last_name: 'Api', date_of_birth: '1980-01-01', status: 'active', care_manager_id: people.ana!.id }); org = await make('organization', { name: 'ZZTEST Clinic' });
  }, 180_000);
  afterAll(async () => { hooks?.setTransport(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('makes a key that waits for the privacy officer, never for the person who made it', async () => {
    expect((await act('ana', 'create_api_key', { name: 'x', purpose: 'y', scopes: scopes({ member: 'read' }) })).s).toBe(403);
    const k = await ok(act('admin', 'create_api_key', { name: 'ZZTEST warehouse', purpose: 'Nightly copy', scopes: scopes({ member: 'read', task: 'write', organization: 'write', note: 'write', document: 'read' }, { load: true, extract: true }) })); secret = k.secret; keyId = k.id;
    expect(k.state).toBe('waiting'); expect(secret).toMatch(/^ssk_test_/); expect(JSON.stringify(await db.query(`select * from api_secret where key_id = $1`, [keyId]))).not.toContain(secret);
    expect((await api('GET', '/me')).b.error).toMatchObject({ code: 'key_waiting' }); expect((await act('admin', 'decide_api_key', { id: keyId, approve: true })).s).toBe(403);
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [agencyId, `api_key:${keyId}:decide`])).toHaveLength(1);
    await ok(act('pat', 'decide_api_key', { id: keyId, approve: true })); const me = await api('GET', '/me'); expect(me.s, JSON.stringify(me.b)).toBe(200);
    // A note is read-only and a file is not offered, whatever was asked for.
    expect(me.b.records).toEqual({ member: 'read', task: 'write', organization: 'write', note: 'read' }); expect(me.h['x-api-version']).toBe('v1'); expect(me.h['ratelimit-limit']).toBe('300');
  });

  it('refuses wrong keys, record types that are not included and unknown addresses, in one form', async () => {
    const no = await api('GET', '/me', undefined, {}, 'ssk_test_0000000000000000000000000000000000000000000'); expect(no.s).toBe(401); expect(no.b.error.request_id).toBe(no.h['x-request-id']);
    expect((await api('GET', '/records/episode')).b.error.code).toBe('not_in_scope'); expect((await api('GET', '/records/nothing')).b.error.code).toBe('unknown_record_type'); expect((await api('POST', '/records/note', { fields: {} })).b.error.code).toBe('read_only');
    expect((await api('GET', '/somewhere')).b.error.code).toBe('unknown_address'); expect((await api('GET', '/records/member?limit=9999')).b.error).toMatchObject({ code: 'invalid_input', fields: [{ path: 'limit' }] }); expect((await api('GET', `/records/member/not-an-id`)).s).toBe(404);
  });

  it('reads pages, what changed and what was deleted, and never a tagged record', async () => {
    const r = await api('GET', '/records/member'); expect(r.b.data).toHaveLength(1); expect(r.b.data[0]).toMatchObject({ id: member.id, record_type: 'member', fields: { last_name: 'Api', date_of_birth: '1980-01-01' } }); expect(JSON.stringify(r.b)).not.toContain('sensitive_tags');
    const a = await make('note', { member_id: member.id, type: 'care_coordination', narrative: 'ZZTEST plain words', status: 'draft' }); const b = await make('note', { member_id: member.id, type: 'care_coordination', narrative: 'ZZTEST hidden words', status: 'draft' });
    const way = await import('../../src/db/scope.js'); await way.inAgency(agencyId, async () => way.openTags('follow-up', () => db.query(`update o_note set sensitive_tags = array['part2'] where id = $1`, [b.id])));
    const notes = await api('GET', '/records/note'); expect(notes.b.data.map((x: any) => x.id)).toEqual([a.id]); expect(JSON.stringify(notes.b)).not.toContain('hidden'); expect((await api('GET', `/records/note/${b.id}`)).s).toBe(404);
    const one = await api('GET', '/records/organization?limit=1'); const other = await make('organization', { name: 'ZZTEST Second' }); const two = await api('GET', `/records/organization?limit=1&cursor=${one.b.next_cursor ?? ''}`); expect(one.b.data[0].id).toBe(org.id); void two;
    const since = new Date(Date.now() - 60_000).toISOString(); await engine.deleteRecord(sys, 'organization', other.id, { system: true } as any); expect((await api('GET', `/records/organization/deleted?since=${since}`)).b.data.map((x: any) => x.id)).toEqual([other.id]);
    expect((await api('POST', '/records/member/search', { filters: [{ field: 'last_name', op: 'eq', value: 'Api' }], fields: ['last_name'] })).b.data[0].fields).toEqual({ last_name: 'Api' }); expect((await api('POST', '/records/member/search', { filters: [{ field: 'nothing', op: 'eq', value: 1 }] })).s).toBe(400);
  });

  it('adds once for one Idempotency-Key, changes with a version, and names the field that is wrong', async () => {
    const body = { fields: { name: 'ZZTEST Pharmacy' } }; const h = { 'idempotency-key': 'zztest-0001' }; const first = await api('POST', '/records/organization', body, h); expect(first.s, JSON.stringify(first.b)).toBe(201); const again = await api('POST', '/records/organization', body, h); expect([again.s, again.b.id]).toEqual([200, first.b.id]);
    expect((await api('POST', '/records/organization', { fields: { name: 'Other' } }, h)).s).toBe(409); expect((await api('POST', '/records/organization', { fields: {} })).b.error).toMatchObject({ code: 'invalid_input', fields: [{ path: 'fields.name' }] });
    const changed = await api('PATCH', `/records/organization/${first.b.id}`, { fields: { name: 'ZZTEST Pharmacy West' }, version: first.b.version }); expect(changed.b.fields.name).toBe('ZZTEST Pharmacy West'); expect((await api('PATCH', `/records/organization/${first.b.id}`, { fields: { name: 'Late' }, version: first.b.version })).s).toBe(409);
    expect(await db.query(`select user_name from audit_log where agency_id = $1 and record_id = $2 and action = 'create'`, [agencyId, first.b.id])).toEqual([{ user_name: 'ZZTEST warehouse (API)' }]);
  });

  it('loads many records in a job, says what became of each, and extracts only after an approval', async () => {
    const jobs = await import('../../src/modules/developer/jobs.js'); const j = await api('POST', '/jobs/load', { record_type: 'organization', records: [{ name: 'ZZTEST Load 1' }, { name: '' }] }); expect(j.s, JSON.stringify(j.b)).toBe(202);
    await jobs.runJobs(); expect((await api('GET', `/jobs/${j.b.id}`)).b).toMatchObject({ state: 'done', records: 2, finished: 2, failed: 1 }); expect((await api('GET', `/jobs/${j.b.id}/results`)).b.data).toMatchObject([{ row: 1, status: 'created' }, { row: 2, status: 'error' }]); expect((await db.query(`select body from api_job where id = $1`, [j.b.id]))[0]!.body).toBeNull();
    const x = await api('POST', '/jobs/extract', { record_types: ['member', 'note'], reason: 'Nightly copy' }); expect(x.b.state).toBe('waiting_for_approval'); expect((await act('admin', 'decide_data_export', { export_id: x.b.id, approve: true })).s).toBe(403); await ok(act('pat', 'decide_data_export', { export_id: x.b.id, approve: true }));
    await (await import('../../src/modules/export/agency-export.js')).exportUpkeep(); const done = await api('GET', `/jobs/${x.b.id}`); expect(done.b).toMatchObject({ state: 'done' }); const file = await api('GET', `/jobs/${x.b.id}/files/note.ndjson`); expect(file.s).toBe(200); const text = typeof file.b === 'string' ? file.b : JSON.stringify(file.b); expect(text).toContain('plain words'); expect(text).not.toContain('hidden');
  });

  it('asks again before a key reaches further, renews without an outage and ends at once', async () => {
    const more = await ok(act('admin', 'change_api_key', { id: keyId, name: 'ZZTEST warehouse', purpose: 'Nightly copy', scopes: scopes({ member: 'read', task: 'write', organization: 'write', note: 'read', episode: 'read' }, { load: true, extract: true }) })); expect(more).toMatchObject({ state: 'active', waits: true }); expect((await api('GET', '/records/episode')).s).toBe(403);
    await ok(act('pat', 'decide_api_key', { id: keyId, approve: true })); expect((await api('GET', '/records/episode')).s).toBe(200);
    const old = secret; secret = (await ok(act('admin', 'renew_api_key', { id: keyId, hours: 1 }))).secret; expect([(await api('GET', '/me')).s, (await api('GET', '/me', undefined, {}, old)).s]).toEqual([200, 200]); await db.query(`update api_secret set ends_at = now() - interval '1 minute' where key_id = $1 and ends_at is not null`, [keyId]); expect((await api('GET', '/me', undefined, {}, old)).s).toBe(401);
    // An address outside the list of the key is refused.
    await db.query(`update api_key set networks = array['198.51.100.0/24'] where id = $1`, [keyId]); expect((await api('GET', '/me')).b.error.code).toBe('network_not_allowed'); await db.query(`update api_key set networks = '{}' where id = $1`, [keyId]);
  });

  it('stops at the limit of a minute and tells when to go on', async () => {
    const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000); await db.query(`insert into api_minute (agency_id, who, minute, n) values ($1,$2,$3,300), ($1,$2,$4,300) on conflict (agency_id, who, minute) do update set n = 300`, [agencyId, keyId, minute, new Date(minute.getTime() + 60_000)]);
    const r = await api('GET', '/me'); expect(r.s).toBe(429); expect(Number(r.h['retry-after'])).toBeGreaterThan(0); await db.query(`delete from api_minute where agency_id = $1`, [agencyId]);
    const use = await ok(act('admin', 'show_api_usage')); expect(use.keys[0]).toMatchObject({ id: keyId, limited: 1 }); const calls = await ok(act('pat', 'list_api_calls', { problems: true })); expect(calls.calls.some((c: any) => c.path === '/records/:type/:id' || c.path === '/records/member/:id')).toBe(true); expect(JSON.stringify(calls)).not.toContain(member.id);
  });

  it('hears of events by asking, with record IDs only', async () => {
    const { publish } = await import('../../src/modules/developer/events.js'); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const check = await make('eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: '2026-12-01', active: true, run_at: new Date().toISOString() }); await publish(agencyId, 'eligibility.recorded', { object: 'eligibility_check', id: check.id }); await publish(agencyId, 'no.such', { object: 'member', id: member.id });
    await engine.updateRecord(sys, 'member', member.id, { preferred_name: 'ZZTEST Zed' }, { system: true });
    await expect.poll(async () => (await api('GET', '/events?event=member.updated')).b.data?.length, { timeout: 5000 }).toBeGreaterThan(0); const e = (await api('GET', '/events?event=member.updated')).b; expect(Object.keys(e.data[0]).sort()).toEqual(['at', 'event', 'id', 'record_id', 'record_type']); expect(JSON.stringify(e)).not.toContain('Zed');
    expect((await api('GET', `/events?event=member.updated&cursor=${e.next_cursor}`)).b.data).toEqual([]); expect((await api('GET', '/events?event=eligibility.recorded')).b.error.code).toBe('not_in_scope');
  });

  it('sends events signed, tries again, lists each try, and sends again by hand', async () => {
    const input = { name: 'ZZTEST receiver', url: `https://hooks.example.com/${agencyId}`, own_system: true, events: ['member.*'] }; expect((await act('admin', 'create_webhook', { ...input, url: 'https://10.0.0.1/x' })).s).toBe(400); expect((await act('admin', 'create_webhook', { ...input, events: ['nothing.updated'] })).s).toBe(400);
    expect((await act('admin', 'create_webhook', { ...input, own_system: false, organization_id: org.id })).b.message).toMatch(/business associate agreement/);
    const w = await ok(act('admin', 'create_webhook', input)); const sent: Array<{ body: string; headers: Record<string, string> }> = []; let status = 500; hooks.setTransport(async (to, body, headers) => { if (to.endsWith(agencyId)) sent.push({ body, headers }); return { status }; });
    // An agency with made-up records reaches nobody.
    expect((await ok(act('admin', 'test_webhook', { id: w.id }))).state).toBe('simulated'); expect(sent).toHaveLength(0);
    const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); await engine.updateRecord(sys, 'member', member.id, { preferred_name: 'ZZTEST Yan' }, { system: true }); const row = async () => (await db.query<any>(`select * from api_delivery where webhook_id = $1 and event = 'member.updated' order by created_at limit 1`, [w.id]))[0]; await expect.poll(row).toBeTruthy();
    await patchPlatformInfo(agencyId, { kind: 'production', baaReference: 'ZZ-1' }); await hooks.sendDue(); let d = await row(); expect(d).toMatchObject({ state: 'waiting', tries: 1, status: 500 }); expect(JSON.parse(sent[0]!.body)).toEqual({ id: d.event_id, event: 'member.updated', record_type: 'member', record_id: member.id, at: new Date(d.event_at).toISOString() });
    const t = /^t=(\d+),v1=/.exec(sent[0]!.headers['supportsync-signature']!)![1]!; expect(sent[0]!.headers['supportsync-signature']).toBe(hooks.signatureOf([w.secret], sent[0]!.body, new Date(Number(t) * 1000)));
    for (let i = 1; i < 9; i += 1) { await db.query(`update api_delivery set next_at = now() - interval '1 minute' where id = $1`, [d.id]); await hooks.sendDue(); } d = await row(); expect(d).toMatchObject({ state: 'failed', tries: 9 }); expect((await db.query<any>(`select state, paused_why from api_webhook where id = $1`, [w.id]))[0]).toMatchObject({ state: 'paused' });
    status = 200; const { runAction } = await import('../../src/platform/actions.js'); const admin = { ...sys, user: { ...sys.user, id: people.admin!.id, name: 'Avery Quill' } }; expect(await runAction(admin, 'resend_webhook_events', { failed_of: w.id })).toEqual({ sent: 1 }); d = await row(); expect(d.state).toBe('sent'); expect((await runAction(admin, 'show_webhook_delivery', { id: d.id }) as any).attempts).toHaveLength(10); expect(JSON.parse(sent.at(-1)!.body).id).toBe(d.event_id);
    await patchPlatformInfo(agencyId, { kind: 'demo' } as any);
  });

  it('describes itself: every address with its fields, and a key for trying it', async () => {
    const doc = await ok(act('admin', 'show_api_reference', { record_type: 'member' })); expect(doc.openapi).toBe('3.1.0'); expect(doc.paths['/records/member'].get).toBeTruthy(); expect(doc.components.schemas.member.properties.fields.properties.last_name).toMatchObject({ title: 'Last name' });
    const whole = await ok(act('admin', 'show_api_reference', { whole: true })); const names = new Set(Object.keys(whole.components.schemas)); for (const [, r] of JSON.stringify(whole).matchAll(/#\/components\/schemas\/([\w]+)/g)) expect(names, r).toContain(r); const own = await api('GET', '/openapi.json'); expect(Object.keys(own.b.paths)).not.toContain('/records/claim');
    const routes = Object.entries(whole.paths as Record<string, any>).flatMap(([p, m]) => Object.keys(m).map((x) => [x, p] as const)); for (const [m, p] of routes.filter(([, x]) => !x.startsWith('/records/'))) expect(app.hasRoute({ method: m.toUpperCase() as 'GET', url: `/api/v1${p.replace(/\{record_type\}/, ':type').replace(/\{(\w+)\}/g, ':$1')}` }), `${m} ${p}`).toBe(true);
    const x = await ok(act('admin', 'open_api_explorer')); expect((await api('GET', '/records/claim', undefined, {}, x.secret)).s).toBe(200);
    await ok(act('admin', 'end_api_key', { id: keyId, reason: 'ZZTEST over' })); expect((await api('GET', '/me')).s).toBe(401);
  });
});
