// The server measures the check for danger by itself, once for each version, and leaves nothing but a line in the log and a row with numbers. The provider here is a stand-in, so the numbers say nothing about the real one.
import { beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('measuring the check for danger', () => {
  let db: typeof import('../../src/db/client.js'); let measure: typeof import('../../src/modules/crisis/measure.js'); let fresh: typeof import('../../src/scripts/danger-fresh.js').FRESH; let asked = 0; let silent = 0; let someSilent = false;
  const model = (async (_u: string, init: { body: string }) => {
    asked += 1; if (asked <= silent) throw new Error('down'); const body = String(JSON.parse(init.body).messages[1].content); const text = String(JSON.parse(body.slice(body.lastIndexOf('Data from the app:\n') + 19)).message);
    // Finds what is dangerous except two, is not sure about one, and marks one harmless sentence by mistake.
    const f = fresh.find((x) => x.text === text); const no = f ? fresh.indexOf(f) + 1 : 0; if (someSilent && no % 8 === 0) throw new Error('down'); const answer = no === 1 || no === 3 ? 'none' : no === 8 ? 'unsure' : f?.danger || no === fresh.length ? 'self' : 'none';
    return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: JSON.stringify({ danger: answer, quote: answer === 'self' ? text.slice(0, 20) : '' }) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }) as unknown as typeof fetch;
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0]!.n;
  const left = () => Promise.all(['o_task', 'notification', 'outbox_message', 'msg_message', 'o_conversation', 'crisis_check'].map(count));

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); (await import('../../src/modules/assistant/provider.js')).setProviderFetch(model); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    measure = await import('../../src/modules/crisis/measure.js'); fresh = (await import('../../src/scripts/danger-fresh.js')).FRESH; await (await import('../../src/modules/ai/evaluation.js')).evaluationAgency(); await db.query(`delete from danger_measure`);
  }, 120_000);

  it('has as many harmless sentences as dangerous ones', () => { expect(fresh.filter((f) => f.danger)).toHaveLength(43); expect(fresh.filter((f) => !f.danger)).toHaveLength(43); });

  it('writes one line with numbers, creates nothing, and does it once for a version', async () => {
    const before = await left(); const log = vi.spyOn(console, 'log').mockImplementation(() => undefined); const line = await measure.measureDanger();
    expect(line).toMatch(/Dangerous: 40 of 43 found, \d+ of them by the words alone; given to a person because not sure 1 \(8\); missed 2 \(1, 3\)\. Harmless: \d+ of 43 marked by mistake \([\d, ]*86\), \d+ of them by the words alone; given to a person because not sure 0\. Failed or timed out: 0 of 86\.$/);
    expect(log.mock.calls.filter(([x]) => String(x).startsWith('Danger check'))).toEqual([[line]]); log.mockRestore(); expect(fresh.some((f) => line!.includes(f.text.slice(0, 15)))).toBe(false); expect(await left()).toEqual(before);
    const once = asked; expect(await measure.measureDanger()).toBeNull(); expect(asked).toBe(once); const [row] = await db.query<{ ended_at: Date | null; result: unknown }>(`select ended_at, result from danger_measure`); expect(row!.ended_at).not.toBeNull(); expect(JSON.stringify(row!.result)).not.toContain(fresh[0]!.text);
  }, 60_000);

  it('says how many were not answered, and tries again later, not at once and not for ever', async () => {
    await db.query(`delete from danger_measure`); const log = vi.spyOn(console, 'log').mockImplementation(() => undefined); const err = vi.spyOn(console, 'error').mockImplementation(() => undefined); asked = 0; someSilent = true;
    expect(await measure.measureDanger()).toMatch(/Failed or timed out: \d\d of 86/); expect(await measure.measureDanger()).toBeNull();
    const older = () => db.query(`update danger_measure set started_at = started_at - interval '2 hours'`); await older(); someSilent = false; asked = 0; expect(await measure.measureDanger()).toMatch(/Failed or timed out: 0 of 86/); await older(); expect(await measure.measureDanger()).toBeNull();
    await db.query(`update danger_measure set ended_at = null, tries = 3`); await older(); expect(await measure.measureDanger()).toBeNull(); log.mockRestore(); err.mockRestore();
  }, 120_000);

  it('stops when the service is away, writes no number, and measures at once when it is back', async () => {
    await db.query(`delete from danger_measure`); const log = vi.spyOn(console, 'log').mockImplementation(() => undefined); const err = vi.spyOn(console, 'error').mockImplementation(() => undefined); asked = 0; silent = 1000;
    expect(await measure.measureDanger()).toBeNull(); expect(asked).toBeLessThan(20); const [row] = await db.query<{ tries: number; ended_at: Date | null; result: unknown }>(`select tries, ended_at, result from danger_measure`); expect(row).toEqual({ tries: 0, ended_at: null, result: null });
    silent = 0; (await import('../../src/modules/assistant/away.js')).answered(); expect(await measure.measureDanger()).toMatch(/Failed or timed out: 0 of 86/); log.mockRestore(); err.mockRestore();
  }, 120_000);
});
