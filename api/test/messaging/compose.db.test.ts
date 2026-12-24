// The compose window (Front-style new message): channel choices before a conversation exists, the conversation is
// created with its first message, a refused first message leaves nothing behind, and files attached while
// composing belong to the new conversation and are private until then.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('compose a new message', () => {
  let db: typeof import('../../src/db/client.js');
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>;
  let headers: Record<string, string>;
  let other: Record<string, string>;
  let agencyId = '';
  let memberId = '';

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    await import('../../src/objects/messaging.js').catch(() => undefined);
    db = await import('../../src/db/client.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-compose-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Compose Agency', slug });
    agencyId = agency.id;
    for (const [name, role] of [['Avery Admin', 'agency_admin'], ['Casey Caremanager', 'care_manager']] as const) {
      await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    }
    const { buildApp } = await import('../../src/app.js');
    app = await buildApp();
    const signIn = async (email: string) => {
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: 'violet-Harbor-lamp-1!' } });
      expect(r.statusCode).toBe(200);
      return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    };
    headers = await signIn(`avery.admin@${slug}.test`);
    other = await signIn(`casey.caremanager@${slug}.test`);
    const created = await app.inject({ method: 'POST', url: '/api/o/member', headers, payload: { first_name: 'Rosa', last_name: 'ZZTEST', date_of_birth: '1980-02-02', phone: '8055550142', status: 'active' } });
    expect(created.statusCode).toBe(201);
    memberId = created.json().id;
  }, 180_000);

  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  const conversations = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_conversation where agency_id = $1 and deleted_at is null`, [agencyId]))[0]!.n;

  it('lists the channels for a person before any conversation exists, with the reasons one cannot be used', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/messaging/compose/options', headers, payload: { person: { object: 'member', id: memberId } } });
    expect(r.statusCode).toBe(200);
    const options = r.json().options as Array<{ channel: string; available: boolean; reasons: string[] }>;
    expect(options.map((o) => o.channel)).toEqual(expect.arrayContaining(['secure', 'sms', 'email']));
    const secure = options.find((o) => o.channel === 'secure')!;
    expect(secure.available).toBe(false);
    expect(secure.reasons.join(' ')).toMatch(/member website/);
    expect(await conversations()).toBe(0);
  });

  it('names whose number was typed, and only to somebody who may open that record', async () => {
    const ask = async (who: Record<string, string>, address: string) => (await app.inject({ method: 'POST', url: '/api/messaging/compose/options', headers: who, payload: { person: { address } } })).json() as { people: Array<{ object: string; id: string; name: string }> };
    expect((await ask(headers, '(805) 555-0142')).people).toEqual([{ object: 'member', id: memberId, name: 'Rosa ZZTEST' }]);
    expect((await ask(headers, '(805) 555-0177')).people).toEqual([]);
    expect((await ask(other, '(805) 555-0142')).people).toEqual([]);
  });

  it('creates the conversation with its first message; a refused first message leaves nothing behind', async () => {
    // Email to a member with no confirmed address is refused: no conversation is left.
    const refused = await app.inject({ method: 'POST', url: '/api/messaging/threads', headers, payload: { person: { object: 'member', id: memberId }, message: { channel: 'email', body: 'Hello', subject: 'Hi', purpose: 'operational' } } });
    expect(refused.statusCode).toBe(200);
    expect(refused.json().id).toBeNull();
    expect(refused.json().result.outcome).toBe('blocked');
    expect(await conversations()).toBe(0);
    // An internal note always goes: the conversation exists with one message.
    const ok = await app.inject({ method: 'POST', url: '/api/messaging/threads', headers, payload: { person: { object: 'member', id: memberId }, message: { channel: 'note', body: 'Called the clinic about the ride.' } } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().id).toBeTruthy();
    expect(await conversations()).toBe(1);
  });

  it('keeps a file attached while composing private to its uploader, then gives it to the new conversation', async () => {
    const boundary = 'zztestboundary';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="scope"\r\n\r\nconversation\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ride.txt"\r\nContent-Type: text/plain\r\n\r\nFictional ride details\r\n--${boundary}--\r\n`;
    const up = await app.inject({ method: 'POST', url: '/api/messaging/files', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    expect(up.statusCode).toBe(201);
    const file = up.json() as { id: string; name: string };
    expect((await app.inject({ method: 'GET', url: `/api/messaging/files/${file.id}`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/messaging/files/${file.id}`, headers })).statusCode).toBe(200);
    const sent = await app.inject({ method: 'POST', url: '/api/messaging/threads', headers, payload: { person: { object: 'member', id: memberId }, message: { channel: 'note', body: 'Ride details attached.', attachments: [file] } } });
    expect(sent.statusCode).toBe(201);
    const [row] = await db.query<{ record_id: string | null }>(`select record_id from attachment where id = $1`, [file.id]);
    expect(row!.record_id).toBe(sent.json().id);
  });
});
