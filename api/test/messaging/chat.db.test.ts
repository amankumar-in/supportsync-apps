// Staff chat as several people use it: who sees what, who is told, and what stays on record. Every person is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('staff chat', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let agencyId = ''; let slug = ''; const password = 'violet-Harbor-lamp-1!';
  type Person = { id: string; get: (p: string) => Promise<any>; post: (p: string, b?: unknown) => Promise<{ code: number; body: any }>; patch: (p: string, b: unknown) => Promise<{ code: number; body: any }> };
  let avery: Person; let casey: Person; let sam: Person;

  async function signIn(who: string): Promise<Person> {
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${who}@${slug}.test`, password } });
    const headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    const send = async (method: 'POST' | 'PATCH', path: string, payload: unknown) => { const res = await app.inject({ method, url: path, headers, payload: (payload ?? {}) as object }); return { code: res.statusCode, body: res.body ? res.json() : null }; };
    const [user] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [`${who}@${slug}.test`]);
    return { id: user!.id, get: async (p) => (await app.inject({ url: p, headers })).json(), post: (p, b) => send('POST', p, b), patch: (p, b) => send('PATCH', p, b) };
  }
  const channels = async (who: Person) => (await who.get('/api/chat/channels')).channels as any[];
  const general = async (who: Person) => (await channels(who)).find((c) => c.name === 'general');
  const notices = async (who: Person) => (await db.query<{ title: string; body: string | null; link: string | null }>(`select title, body, link from notification where agency_id = $1 and user_id = $2 and kind = 'chat' order by created_at`, [agencyId, who.id]));

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-chat-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Chat Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [name, role] of [['Avery Admin', 'agency_admin'], ['Casey Caremanager', 'care_manager'], ['Sam Supervisor', 'supervisor']] as const) await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password });
    app = await buildApp(); avery = await signIn('avery'); casey = await signIn('casey'); sam = await signIn('sam');
  });
  afterAll(async () => { await app?.close(); });

  it('puts everybody in #general and keeps them there', async () => {
    // Two first visits at once still make one channel, with everybody in it before they ever look.
    const [mine] = await Promise.all([general(avery), general(avery), avery.get('/api/chat/channels?archived=true')]);
    expect(mine.members).toHaveLength(3); const theirs = await general(sam);
    expect(theirs.id).toBe(mine.id); expect(theirs.joined).toBe(true); expect((await channels(casey)).filter((c) => c.name === 'general')).toHaveLength(1);
    expect((await casey.patch(`/api/chat/channels/${mine.id}`, { leave: true })).code).toBe(400);
    expect((await avery.patch(`/api/chat/channels/${mine.id}`, { removeMembers: [casey.id] })).code).toBe(403);
    expect((await avery.patch(`/api/chat/channels/${mine.id}`, { archived: true })).code).toBe(400);
  });

  it('counts what is unread, tells who is mentioned or answered, and hears a muted channel only when named', async () => {
    const g = await general(avery);
    const first = (await casey.post(`/api/chat/channels/${g.id}/messages`, { body: 'Morning all' })).body.message;
    expect(await general(sam)).toMatchObject({ unread: 1, mentions: 0 });
    await sam.post(`/api/chat/channels/${g.id}/read`); expect(await general(sam)).toMatchObject({ unread: 0 });
    expect(await db.query(`select 1 from notification where user_id = $1 and kind = 'chat' and read_at is null`, [sam.id])).toEqual([]);
    await avery.post(`/api/chat/channels/${g.id}/messages`, { body: 'Good morning', parentId: first.id });
    expect((await notices(casey)).at(-1)).toMatchObject({ title: 'Avery Admin replied in #general', link: expect.stringContaining(`/chat?c=${g.id}&m=`) });
    await sam.patch(`/api/chat/channels/${g.id}`, { muted: true }); const before = (await notices(sam)).length;
    await casey.post(`/api/chat/channels/${g.id}/messages`, { body: 'Nothing for you' }); expect(await notices(sam)).toHaveLength(before);
    await casey.post(`/api/chat/channels/${g.id}/messages`, { body: '@[everyone](everyone) lunch at noon' });
    expect((await notices(sam)).at(-1)!.title).toBe('Casey Caremanager mentioned you in #general'); expect(await general(sam)).toMatchObject({ mentions: 1 });
  });

  it('keeps the earlier words of an edit and a deleted message, and can undo the delete', async () => {
    const g = await general(avery);
    const m = (await casey.post(`/api/chat/channels/${g.id}/messages`, { body: `Ask @[Avery Admin](${avery.id}) at 3` })).body.message;
    expect((await avery.patch(`/api/chat/messages/${m.id}`, { body: 'not mine' })).code).toBe(403);
    expect((await casey.patch(`/api/chat/messages/${m.id}`, { body: `Ask @[Avery Admin](${avery.id}) at 4` })).code).toBeLessThan(300);
    const [row] = await db.query<{ history: Array<{ body: string }>; mentions: string[] }>(`select history, mentions from chat_message where id = $1`, [m.id]);
    expect(row!.history.map((h) => h.body)).toEqual([`Ask @[Avery Admin](${avery.id}) at 3`]); expect(row!.mentions).toEqual([avery.id]);
    await casey.patch(`/api/chat/messages/${m.id}`, { delete: true });
    const read = async () => (await avery.get(`/api/chat/channels/${g.id}/messages`)).messages.find((x: any) => x.id === m.id);
    expect(await read()).toMatchObject({ body: '' }); expect((await read()).history).toBeUndefined();
    expect((await db.query<{ body: string }>(`select body from chat_message where id = $1`, [m.id]))[0]!.body).toContain('at 4');
    await casey.patch(`/api/chat/messages/${m.id}`, { restore: true }); expect((await read()).body).toContain('at 4');
  });

  it('finds an old message and opens it with what was said around it', async () => {
    const c = (await avery.post('/api/chat/channels', { name: 'history', memberIds: [casey.id], isPrivate: true })).body;
    let target = '';
    for (let i = 0; i < 12; i += 1) { const r = await avery.post(`/api/chat/channels/${c.id}/messages`, { body: i === 2 ? 'the needle word' : `line ${i}` }); if (i === 2) target = r.body.message.id; }
    const found = await casey.get('/api/chat/search?q=needle'); expect(found.results.map((x: any) => x.id)).toEqual([target]);
    const page = await casey.get(`/api/chat/channels/${c.id}/messages?around=${target}&limit=4`);
    expect(page.messages.map((x: any) => x.body)).toContain('the needle word'); expect(page).toMatchObject({ more: true, newer: true });
    const last = await casey.get(`/api/chat/channels/${c.id}/messages?limit=4`); expect(last).toMatchObject({ more: true, newer: false });
    const older = await casey.get(`/api/chat/channels/${c.id}/messages?limit=4&before=${encodeURIComponent(last.messages[0].created_at)}`);
    expect(older.messages.map((x: any) => x.body)).toEqual(['line 4', 'line 5', 'line 6', 'line 7']);
    expect((await sam.get(`/api/chat/channels/${c.id}/messages`)).code).toBe('not_found');
  });

  it('shows a linked member’s name only to whoever may open the record', async () => {
    const made = await avery.post('/api/o/member', { first_name: 'ZZTEST', last_name: 'Chatlink', date_of_birth: '1980-02-02', status: 'active' });
    expect(made.code, JSON.stringify(made.body)).toBe(201);
    const g = await general(avery);
    await avery.post(`/api/chat/channels/${g.id}/messages`, { body: `Call today [[member:${made.body.id}]] @[everyone](everyone)` });
    const mine = await avery.get(`/api/chat/channels/${g.id}/messages`); expect(mine.records[made.body.id]).toContain('Chatlink');
    const bosses = await sam.get(`/api/chat/channels/${g.id}/messages`);
    const caseys = await casey.get(`/api/chat/channels/${g.id}/messages`);
    // The care manager has no case with this person, so the record stays closed; neither they nor a notice carries the name.
    expect(caseys.records[made.body.id]).toBeNull();
    for (const answer of [bosses, caseys]) expect(JSON.stringify(answer.messages)).not.toContain('Chatlink');
    for (const who of [casey, sam]) expect(JSON.stringify(await notices(who))).not.toContain('Chatlink');
    expect((await notices(casey)).at(-1)!.body).toContain('a member record');
  });

  it('archives a channel to read only, and lets the person who made it bring it back', async () => {
    const c = (await casey.post('/api/chat/channels', { name: 'short-lived', memberIds: [sam.id] })).body;
    await casey.post(`/api/chat/channels/${c.id}/messages`, { body: 'kept' });
    expect((await sam.patch(`/api/chat/channels/${c.id}`, { archived: true })).code).toBe(403);
    await casey.patch(`/api/chat/channels/${c.id}`, { archived: true });
    expect((await channels(sam)).some((x) => x.id === c.id)).toBe(false);
    expect((await sam.get('/api/chat/channels?archived=true')).channels.map((x: any) => x.id)).toContain(c.id);
    expect((await sam.get(`/api/chat/channels/${c.id}/messages`)).messages).toHaveLength(1);
    expect((await sam.post(`/api/chat/channels/${c.id}/messages`, { body: 'late' })).code).toBe(400);
    expect((await casey.patch(`/api/chat/channels/${c.id}`, { archived: false })).code).toBe(200);
  });

  it('shuts out a person who left and says so, keeping what was said', async () => {
    const dm = (await avery.post('/api/chat/direct', { userIds: [sam.id] })).body;
    await avery.post(`/api/chat/channels/${dm.id}/messages`, { body: 'see you' });
    await sam.post(`/api/chat/channels/${dm.id}/messages`, { body: 'last day today' });
    expect((await avery.get(`/api/chat/channels/${dm.id}/messages`)).seen[0].user_id).toBe(sam.id);
    await db.query(`update membership set status = 'deactivated' where agency_id = $1 and user_id = $2`, [agencyId, sam.id]);
    expect((await sam.get('/api/chat/channels')).channels).toBeUndefined();
    const now = (await channels(avery)).find((x) => x.id === dm.id); expect(now.gone).toEqual([sam.id]); expect(now.members).toEqual([avery.id]);
    const refused = await avery.post(`/api/chat/channels/${dm.id}/messages`, { body: 'still there?' }); expect(refused.code).toBe(400); expect(refused.body.message).toContain('no longer works here');
    expect((await avery.get(`/api/chat/channels/${dm.id}/messages`)).messages).toHaveLength(2);
    expect((await general(avery)).members).toHaveLength(2);
  });
});
