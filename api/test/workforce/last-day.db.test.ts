// WORK-012 and WORK-147: after the last day sign-in is off and open tasks are the supervisor's. Somebody still working is left alone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe.skipIf(!process.env.TEST_DATABASE_URL)('access after the last day', () => {
  let db: typeof import('../../src/db/client.js'); let agency: string; const key = `zz-lastday-${process.hrtime.bigint()}`;
  const [boss, left, stays] = [`${key}-boss`, `${key}-left`, `${key}-stays`];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const [a] = await db.query<{ id: string }>(`insert into agency (name, slug) values ('ZZTEST last day', $1) returning id`, [key]); agency = a!.id;
    const [role] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions) values ($1, 'care_manager', 'ZZTEST', '{}') returning id`, [agency]);
    for (const id of [boss, left, stays]) {
      await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, 'ZZTEST person', $2, true, now(), now())`, [id, `${id}@example.test`]);
      await db.query(`insert into membership (agency_id, user_id, role_id, status) values ($1, $2, $3, 'active')`, [agency, id, role!.id]);
    }
    await db.query(`insert into o_staff_profile (agency_id, user_id, display_name, status, supervisor_id, end_date) values ($1, $2, 'ZZTEST left', 'active', $3, '2020-01-01'), ($1, $4, 'ZZTEST stays', 'active', $3, '2099-01-01')`, [agency, left, boss, stays]);
    await db.query(`insert into o_task (agency_id, subject, type, status, priority, assignee_id) values ($1, 'ZZTEST call back', 'follow_up', 'open', 'normal', $2)`, [agency, left]);
  }, 180_000);
  afterAll(async () => { await db.query(`delete from agency where id = $1`, [agency]); await db.pool.end(); });

  it('turns sign-in off and hands tasks to the supervisor, only for somebody whose last day has passed', async () => {
    const { endAccessAfterLastDay } = await import('../../src/modules/workforce/last-day.js');
    expect(await endAccessAfterLastDay({ agencyIds: [agency] })).toBe(1);
    const rows = await db.query<{ user_id: string; status: string }>(`select user_id, status from membership where agency_id = $1`, [agency]);
    expect(Object.fromEntries(rows.map((r) => [r.user_id, r.status]))).toEqual({ [boss]: 'active', [left]: 'deactivated', [stays]: 'active' });
    const [task] = await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and subject = 'ZZTEST call back'`, [agency]);
    expect(task!.assignee_id).toBe(boss);
    expect(await endAccessAfterLastDay({ agencyIds: [agency] })).toBe(0);
  });
});
