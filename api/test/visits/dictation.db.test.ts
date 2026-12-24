// Dictation in text fields: who may, what stops it, and that neither the sound nor the words stay on the server.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const here = process.env.TEST_DATABASE_URL;
describe.skipIf(!here)('dictation', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agencyId: string; let cookie: string; let speech: Server; let mode: 'ok' | 'busy' | 'down' = 'ok'; const heard: string[] = [];
  const ask = async (method: 'GET' | 'POST', payload?: Buffer, who = cookie) => { const r = await app.inject({ method, url: '/api/dictation', headers: { cookie: who, origin: 'http://localhost:3100', ...(payload ? { 'content-type': 'audio/l16' } : {}) }, ...(payload ? { payload } : {}) }); return { s: r.statusCode, b: r.json() }; };
  const sound = Buffer.from('ZZTEST-SOUND-'.repeat(400)); const SAID = 'Zztestword housing papers signed.';

  beforeAll(async () => {
    speech = createServer((request, response) => { const parts: Buffer[] = []; request.on('data', (c: Buffer) => parts.push(c)); request.on('end', () => {
      if (request.url?.startsWith('/health')) { response.writeHead(mode === 'down' ? 500 : 200, { 'content-type': 'application/json' }).end('{"ok":true}'); return; }
      if (mode === 'busy') { response.writeHead(429).end(); return; } heard.push(Buffer.concat(parts).toString()); response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: SAID, segments: [], language: 'en', seconds: 2, model: 'small', took_ms: 5 })); }); });
    await new Promise<void>((resolve) => speech.listen(0, '127.0.0.1', resolve));
    Object.assign(process.env, { SPEECH_URL: `http://127.0.0.1:${(speech.address() as AddressInfo).port}`, SPEECH_TOKEN: 'zztest-speech-token-0123456789' });
    Object.assign(process.env, { DATABASE_URL: here, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-voice-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Voice Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; const email = `ana@${slug}.test`; await addUserToAgency({ agencyId, roleId: agency.roles.care_manager!, name: 'ZZTEST Ana', email, password: 'violet-Harbor-lamp-42' });
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: 'violet-Harbor-lamp-42' } }); cookie = [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
  }, 120_000);
  afterAll(async () => { await app?.close(); speech?.close(); await db?.closePool?.(); });

  it('turns speech into words and keeps neither', async () => {
    expect(await ask('GET')).toEqual({ s: 200, b: { problem: null } }); expect(await ask('POST', sound)).toEqual({ s: 200, b: { text: SAID } }); expect(heard.at(-1)).toBe(sound.toString()); expect((await ask('POST', sound, '')).s).toBe(401);
    // No table of the database holds the words or the sound afterwards.
    const { asOwner } = await import('../../src/db/scope.js'); const found: string[] = [];
    await asOwner(async () => { for (const t of await db.query<{ name: string }>(`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)) if ((await db.query(`select 1 from public."${t.name}" t where t::text ~ 'Zztestword|ZZTEST-SOUND' limit 1`)).length) found.push(t.name); }); expect(found).toEqual([]);
  });
  it('says why when the service is busy, gone, switched off, stopped by the privacy officer, or not approved for real members', async () => {
    mode = 'busy'; expect(await ask('POST', sound)).toMatchObject({ s: 503, b: { message: 'Dictation is busy. Try again in a moment.' } }); mode = 'down'; expect((await ask('GET')).b.problem).toBe('Dictation is not connected.'); mode = 'ok'; const before = heard.length;
    const { setOwnAiSwitch } = await import('../../src/modules/platform-console/switches.js'); await setOwnAiSwitch(agencyId, 'ZZTEST', 'transcripts', true, []); expect((await ask('GET')).b.problem).toBe('Transcripts are turned off by your agency.'); expect((await ask('POST', sound)).s).toBe(503); await setOwnAiSwitch(agencyId, 'ZZTEST', 'transcripts', false, []);
    const set = (patch: unknown) => db.query(`update agency set settings = settings || $2::jsonb where id = $1`, [agencyId, JSON.stringify(patch)]);
    await set({ visits: { capture: { stopped: { reason: 'ZZTEST', at: '2026-12-01T00:00:00Z', by: 'ZZTEST' } } } }); expect((await ask('POST', sound)).b.message).toMatch(/Privacy Officer/); await set({ visits: {} });
    // For real members the speech service must stand approved in the register of outside services.
    const { voiceProblem } = await import('../../src/modules/visits/voice.js'); await set({ platform: { kind: 'production', baaReference: 'ZZTEST' } }); const row = async () => (await db.query<any>(`select * from agency where id = $1`, [agencyId]))[0]; expect(await voiceProblem(await row())).toMatch(/register of approved services/); expect(heard).toHaveLength(before);
    const { approveService } = await import('../approve-service.js'); await approveService('speech', 'self_hosted'); expect(await voiceProblem(await row())).toBeNull();
  });
});
