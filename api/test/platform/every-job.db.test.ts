// Background work over all agencies (PLAT-005, PLAT-006). Two fictional agencies with a record of every kind and a row in every table; then every job of the product runs,
// now, tomorrow, in six weeks and in a year. Nothing that a job writes for one agency may name anything of the other. The jobs come from the product itself (lib/jobs.ts), so a new one
// is in this test by itself.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { twoAgencies, type Pair, type Side } from './two-agencies.js';

const url = process.env.TEST_DATABASE_URL; const DAY = 86_400_000;
describe.skipIf(!url)('every job', () => {
  let pair: Pair; let db: typeof import('../../src/db/client.js'); let owner: typeof import('../../src/db/owner.js'); let clock: typeof import('../../src/lib/clock.js'); let jobs: Array<() => unknown>;
  beforeAll(async () => {
    // The jobs are noted as on the server, and nothing starts them: only src/server.ts does.
    pair = await twoAgencies(url!, { NODE_ENV: 'development', DISABLE_JOBS: 'false' });
    db = await import('../../src/db/client.js'); owner = await import('../../src/db/owner.js'); clock = await import('../../src/lib/clock.js'); jobs = (await import('../../src/lib/jobs.js')).waiting();
  }, 900_000);
  afterAll(async () => { clock?.setClockOffset(0); await pair?.app.close(); await db?.pool.end().catch(() => undefined); });

  /** A job does not say when it is done. It is, once nobody has asked the database anything for a while. */
  const quiet = async () => { for (let still = 0; still < 8;) { await new Promise((r) => { setTimeout(r, 50); }); still = db.pool.idleCount === db.pool.totalCount && !db.pool.waitingCount ? still + 1 : 0; } };
  const rowsOf = async (s: Side) => Object.fromEntries((await owner.ownerPool.query<{ t: string; h: string }>(pair.tables.map((t) => `select '${t}' as t, count(*)::text || md5(coalesce(string_agg(md5(x::text), '' order by md5(x::text)), '')) as h from "${t}" x where agency_id = '${s.id}'`).join(' union all '))).rows.map((r) => [r.t, r.h]));
  /** Every column of one agency's rows that names the other one: its name, its people, its records. */
  async function strange(mine: Side, other: Side): Promise<string[]> {
    const { rows } = await owner.ownerPool.query<{ t: string; c: string }>(`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and udt_name in ('uuid', '_uuid', 'text', '_text', 'varchar', 'jsonb') and is_generated = 'NEVER' and column_name <> 'agency_id'`);
    const words = [other.mark, other.id, other.slug, other.user, other.member.user, other.twin, ...Object.values(other.known)].join('|'); const out: string[] = [];
    for (const t of pair.tables) {
      const cols = rows.filter((r) => r.t === t).map((r) => r.c); if (!cols.length) continue;
      const { rows: [hit] } = await owner.ownerPool.query<Record<string, number>>(`select ${cols.map((c) => `count(*) filter (where "${c}"::text ~ $2)::int as "${c}"`).join(', ')} from "${t}" where agency_id = $1`, [mine.id, words]);
      for (const c of cols) if (hit![c]) out.push(`${t}.${c}`);
    }
    return out;
  }

  it('works for each agency and tells neither of them anything about the other', async () => {
    const { A, B } = pair; expect(jobs.length).toBeGreaterThan(40); expect([await strange(A, B), await strange(B, A)]).toEqual([[], []]);
    const before = [await rowsOf(A), await rowsOf(B)] as const;
    for (const days of [0, 1, 42, 366]) {
      clock.setClockOffset(days * DAY); for (const run of jobs) { await run(); await quiet(); }
      expect([await strange(A, B), await strange(B, A)], `after ${days} days`).toEqual([[], []]);
    }
    // The jobs really did something, and for both: what stands in the two agencies differs by a row or two, which one job may finish before another finds it.
    const after = [await rowsOf(A), await rowsOf(B)] as const; const touched = [0, 1].map((i) => pair.tables.filter((t) => before[i]![t] !== after[i]![t]).sort());
    const only = (i: 0 | 1) => touched[i]!.filter((t) => !touched[1 - i]!.includes(t));
    expect(touched[0]!.length).toBeGreaterThan(30); expect([...only(0), ...only(1)].length, [...only(0), ...only(1)].join(', ')).toBeLessThanOrEqual(3);
  }, 1_800_000);
});
