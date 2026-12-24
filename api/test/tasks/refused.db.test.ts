// A task that is closed to a person says so, and the refused try is kept. Every person here is fictional.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('opening a task', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agency: string; let task: string; const cookie: Record<string, string> = {};
  const open = async (who: string, id: string) => { const r = await app.inject({ method: 'GET', url: `/api/o/task/${id}`, headers: { cookie: cookie[who]!, 'x-agency-id': agency } }); return { status: r.statusCode, body: r.json<{ message?: string }>() }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp(); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-refused-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST Refused', slug }); agency = made.id;
    for (const [who, name, role] of [['ada', 'Ada Admin', 'agency_admin'], ['cy', 'Cy Manager', 'care_manager']] as const) {
      const email = `${who}@${slug}.test`; await addUserToAgency({ agencyId: agency, roleId: made.roles[role]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      cookie[who] = ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; ');
    }
    const system = await (await import('../../src/modules/workflow/store.js')).systemCtx(agency);
    const [ada] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [`ada@${slug}.test`]);
    task = String((await (await import('../../src/platform/engine.js')).createRecord(system, 'task', { subject: 'ZZTEST for Ada alone', assignee_id: ada!.id }, { system: true })).id);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('tells a person the task is closed to them, keeps the try, and says nothing of one that is not there (TASK-015)', async () => {
    expect((await open('ada', task)).status).toBe(200);
    const refused = await open('cy', task);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/You cannot open this task/);
    expect(JSON.stringify(refused.body)).not.toContain('for Ada alone');
    // Kept once: two entries for one try would count twice among the privacy officer's signals.
    await expect.poll(async () => (await db.query(`select 1 from audit_log where agency_id = $1 and action = 'refused' and record_id = $2`, [agency, task])).length).toBe(1);
    expect((await open('cy', '00000000-0000-4000-8000-000000000015')).status).toBe(404);
  });

  it('writes who changed a deadline of a draft workflow into the history (TASK-134, 244)', async () => {
    const send = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { cookie: cookie.ada!, 'x-agency-id': agency, 'content-type': 'application/json' }, payload: JSON.stringify(payload ?? {}) }); return { status: r.statusCode, body: r.json() }; };
    const installed = await send('POST', '/api/workflow/templates/cencal_ecm/install', {});
    const id = (installed.body as { definition: { id: string } }).definition.id;
    const { getTemplate } = await import('../../src/modules/workflow/templates/index.js');
    const clock = getTemplate('cencal_ecm')!.body.clocks.find((c) => c.confirmed)!;
    expect((await send('PUT', `/api/workflow/definitions/${id}/draft/clocks/${clock.key}`, clock)).status).toBe(200);
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and object = 'workflow' and record_id = $2 and summary like 'Changed the deadline%' and user_name = 'Ada Admin'`, [agency, id])).toHaveLength(1);
  });
});
