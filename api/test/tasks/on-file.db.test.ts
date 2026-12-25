// The step that gives tasks on file their few words, run on a database that already holds tasks. Every person here is fictional.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('short words for tasks on file', () => {
  let db: typeof import('../../src/db/client.js');
  let onFile: typeof import('../../src/modules/tasks/on-file.js');
  let agencyId: string;
  const ids: Record<string, string> = {};
  const CASES = {
    held: 'Link services to the authorization from CenCal: 1 charge on hold',
    added: 'Enrollment on hold: record the missing items: 2 charges on hold',
    restricted: 'Get an authorization from CenCal: 1 charge on hold',
    typed: 'Ring the pharmacy about the blue box',
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    onFile = await import('../../src/modules/tasks/on-file.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    const { inAgency } = await import('../../src/db/scope.js');
    await runMigrations();
    await syncObjectTables();
    agencyId = (await createAgency({ name: 'ZZTEST Words Agency', slug: `zztest-words-${Date.now()}`, timezone: 'America/Los_Angeles' })).id;
    await inAgency(agencyId, async () => {
      for (const [key, subject] of Object.entries(CASES)) {
        const [row] = await db.query<{ id: string }>(`insert into o_task (agency_id, number, subject, status, source, source_key) values ($1, $2, $3, 'open', 'billing', $4) returning id`,
          [agencyId, `TSK-${key}`, subject, `zztest:${key}`]);
        ids[key] = row!.id;
        // A task of a restricted case carries the case's tags, which the database sets from the case.
        if (key === 'restricted') await db.query(`update o_task set episode_tags = '{hiv}' where agency_id = $1 and id = $2`, [agencyId, row!.id]);
      }
    });
  });

  it('gives our own sentences their words and leaves restricted and typed ones alone', async () => {
    await onFile.shortWordsOnFile();
    const { inAgency } = await import('../../src/db/scope.js');
    const rows = await inAgency(agencyId, () => db.query<{ id: string; subject: string; short: string | null }>(`select id, subject, short from o_task where agency_id = $1`, [agencyId]));
    const of = (key: string) => rows.find((r) => r.id === ids[key])!;
    expect(of('held')).toMatchObject({ subject: CASES.held, short: 'Link the services' });
    expect(of('added')).toMatchObject({ subject: CASES.added, short: 'Add what enrollment needs' });
    expect(of('restricted').short).toBeNull();
    expect(of('typed').short).toBeNull();
    expect(await onFile.shortWordsOnFile()).toBe(0);
  });
});
