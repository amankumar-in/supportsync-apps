// The notification centre: whom a notice is from, bookmarks, following and replying from it, and who is out of office.
// Every person here is fictional.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('notification centre', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agency: string;
  const cookie: Record<string, string> = {}; const id: Record<string, string> = {};
  const send = async (who: string, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) => {
    const r = await app.inject({ method, url: path, headers: { cookie: cookie[who]!, 'x-agency-id': agency, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  const list = async (query: string) => (await send('cy', 'GET', `/api/messaging/notifications?${query}`)).body as { items: Array<{ id: string; actor_id: string | null; task_id: string | null; following: boolean }>; people: Array<{ id: string; name: string }> };
  const presence = async (who: string) => (await send(who, 'GET', '/api/messaging/presence')).body as { out: string[]; quiet: string[] };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp(); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-inbox-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST Inbox', slug }); agency = made.id;
    for (const [who, name, role] of [['ada', 'Ada Admin', 'agency_admin'], ['cy', 'Cy Manager', 'care_manager']] as const) {
      const email = `${who}@${slug}.test`; id[who] = await addUserToAgency({ agencyId: agency, roleId: made.roles[role]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      cookie[who] = ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; ');
    }
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('says who did it, filters by that person and by assignment, keeps bookmarks, and follows and replies from the notice (TASK-058, 059)', async () => {
    const made = await send('ada', 'POST', '/api/o/task', { subject: 'ZZTEST order folders', assignee_id: id.cy, status: 'open' });
    expect(made.status).toBe(201);
    const task = (made.body as { id: string }).id;
    await expect.poll(async () => (await list('filter=assigned')).items.length).toBe(1);
    const mine = await list(`from=${id.ada}`);
    expect(mine.items[0]).toMatchObject({ actor_id: id.ada, task_id: task, following: false });
    expect(mine.people).toEqual([{ id: id.ada, name: 'Ada Admin' }]);
    expect((await list(`from=${id.cy}`)).items).toHaveLength(0);
    await send('cy', 'POST', '/api/messaging/notifications/update', { ids: [mine.items[0]!.id], bookmarked: true });
    expect((await list('filter=bookmarked')).items).toHaveLength(1);
    expect((await send('cy', 'POST', `/api/tasks/${task}/follow`, { follow: true })).body).toEqual({ following: true });
    expect((await list('filter=all')).items[0]!.following).toBe(true);
    expect((await send('cy', 'POST', `/api/tasks/${task}/comments`, { body: 'On it' })).status).toBe(201);
  });

  it('marks who is out of office or not to be disturbed, and never says why (TASK-064)', async () => {
    const { now } = await import('../../src/lib/clock.js');
    expect((await presence('ada')).out).not.toContain(id.cy);
    const calendar = await send('cy', 'POST', '/api/o/calendar', { name: 'ZZTEST Cy', owner_id: id.cy });
    const away = await send('cy', 'POST', '/api/o/calendar_event', { calendar_id: (calendar.body as { id: string }).id, title: 'ZZTEST away', kind: 'out_of_office', staff_id: id.cy, start_at: new Date(now().getTime() - 3_600_000).toISOString(), end_at: new Date(now().getTime() + 3_600_000).toISOString() });
    expect(away.body).toMatchObject({ kind: 'out_of_office' });
    const seen = await presence('ada');
    expect(seen.out).toContain(id.cy);
    expect(JSON.stringify(seen)).not.toContain('ZZTEST away');
    await send('ada', 'PATCH', '/api/messaging/notification-preferences', { pausedUntil: new Date(now().getTime() + 3_600_000).toISOString() });
    expect((await presence('cy')).quiet).toContain(id.ada);
  });
});
