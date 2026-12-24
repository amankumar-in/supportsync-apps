// Spanish reaches members of a real agency only while exactly its words were reviewed by a named person and then approved (NFR-180 to 189). Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('review and approval of the Spanish', () => {
  let db: typeof import('../../src/db/client.js'); let r: typeof import('../../src/modules/languages/review.js'); let across: typeof import('../../src/db/scope.js').across; let app: Awaited<ReturnType<typeof import('../../src/app.js').buildApp>>;
  let real = ''; let demo = ''; let kept: unknown[] = []; const others: Array<{ id: string; settings: unknown }> = [];
  const operator = { id: 'zztest-operator', name: 'Zztest Operator' }; const reading = { reviewer: 'Zztest Reader', qualification: 'Certified translator', reviewed_on: '2026-12-01' };
  const run = <T>(work: () => Promise<T>) => across('controls', work);
  const review = (part: 'booking' | 'rights') => run(() => r.recordReview(operator, { part, fingerprint: r.printOf(part), ...reading }));
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); app = await (await import('../../src/app.js')).buildApp(); r = await import('../../src/modules/languages/review.js'); ({ across } = await import('../../src/db/scope.js'));
    const { createAgency } = await import('../../src/lib/agencies.js'); const at = Date.now();
    real = (await createAgency({ name: 'ZZTEST Real Agency', slug: `zztest-real-${at}` })).id; demo = (await createAgency({ name: 'ZZTEST Demo Agency', slug: `zztest-demo-${at}` })).id;
    // What other test files left stands aside.
    others.push(...await db.query<{ id: string; settings: unknown }>(`select id, settings from agency where settings->'platform'->>'kind' = 'production'`));
    await db.query(`update agency set settings = jsonb_set(settings, '{platform,kind}', '"demo"') where settings->'platform'->>'kind' = 'production'`);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production","baaReference":"ZZ-BAA"}') where id = $1`, [real]);
    kept = await db.query(`select * from wording_review where ended_at is null`); await db.query(`delete from wording_review`); await db.query(`delete from wording_correction`); await r.refreshSpanish();
  }, 180_000);
  afterAll(async () => {
    await db?.query(`delete from wording_review`).catch(() => undefined); await db?.query(`delete from wording_correction`).catch(() => undefined);
    if (kept.length) await db?.query(`insert into wording_review select * from jsonb_populate_recordset(null::wording_review, $1::jsonb)`, [JSON.stringify(kept)]).catch(() => undefined);
    await db?.query(`update agency set settings = settings #- '{platform}' where id = $1`, [real]).catch(() => undefined);
    for (const o of others) await db?.query(`update agency set settings = $2 where id = $1`, [o.id, JSON.stringify(o.settings)]).catch(() => undefined);
    await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('never holds back made-up records: an agency without a kind reads all Spanish', () => { expect(r.spanishIn('rights', demo)).toBe(true); expect(r.spanishHeader(demo)).toBe('any'); });
  it('shows a real agency English until a named person reviewed the words and somebody approved them', async () => {
    expect(r.spanishIn('booking', real)).toBe(false); expect(r.spanishHeader(real)).toBe('none');
    await expect(run(() => r.approvePart(operator, 'booking'))).rejects.toThrow(/Record the review/);
    await expect(run(() => r.recordReview(operator, { part: 'booking', fingerprint: '0000000000000000', ...reading }))).rejects.toThrow(/changed since/);
    await review('booking'); expect(r.spanishIn('booking', real)).toBe(false);
    await expect(run(() => r.approvePart({ id: 'x', name: 'zztest reader' }, 'booking'))).rejects.toThrow(/other than the reviewer/);
    await run(() => r.approvePart(operator, 'booking')); expect(r.spanishIn('booking', real)).toBe(true); expect(r.spanishIn('rights', real)).toBe(false); expect(r.spanishHeader(real)).toBe('booking');
    expect(await run(() => r.missingSpanish())).not.toContain('Booking pages');
    await run(() => r.takeBackApproval('booking')); expect(r.spanishIn('booking', real)).toBe(false);
  });
  it('goes back to English when the words change after the approval', async () => {
    await review('booking'); await run(() => r.approvePart(operator, 'booking')); await db.query(`update wording_review set fingerprint = 'ffffffffffffffff' where part = 'booking' and ended_at is null`); await r.refreshSpanish();
    expect(r.spanishIn('booking', real)).toBe(false); expect((await run(() => r.showPart('booking'))).state).toBe('changed');
    await expect(run(() => r.approvePart(operator, 'booking'))).rejects.toThrow(/changed since the review/);
  });
  it('takes corrections, never a machine’s for critical text, and approves nothing while one is open', async () => {
    const part = await run(() => r.showPart('rights')); const t = part.rows.find((x) => !/\{/.test(x.es))!; const es = `${t.es} ZZTEST`;
    await expect(run(() => r.saveCorrections(operator, { translator: 'Zztest Reader', how: 'machine', rows: [{ key: t.key, es }] }))).rejects.toThrow(/never machine-translated/);
    const gap = r.textsOf('site').find((x) => /\{/.test(x.es))!; await expect(run(() => r.saveCorrections(operator, { translator: 'Zztest Reader', how: 'person', rows: [{ key: gap.key, es: 'Sin llaves' }] }))).rejects.toThrow(/braces/);
    expect(await run(() => r.saveCorrections(operator, { translator: 'Zztest Reader', how: 'person', rows: [{ key: t.key, es }, { key: t.key, es: t.es }] }))).toEqual({ saved: 1, same: 1 });
    await expect(review('rights')).rejects.toThrow(/not in the product yet/);
    const open = await run(() => r.correctionsForCode()); expect(open).toMatchObject([{ key: t.key, es }]); expect(open[0]!.file).toMatch(/^web|^api/);
    await run(() => r.withdrawCorrection(open[0]!.id)); await review('rights'); await run(() => r.approvePart(operator, 'rights')); expect(r.spanishIn('rights', real)).toBe(true);
  });
  it('chooses the language of a message the same way', async () => {
    const { inAgency } = await import('../../src/db/scope.js'); const { messageLanguage } = await import('../../src/modules/scheduling/message-language.js');
    expect(await inAgency(real, async () => messageLanguage('spanish'))).toBe('en'); expect(await inAgency(demo, async () => messageLanguage('spanish'))).toBe('es');
  });
  it('keeps the console’s pages to Operators', async () => { for (const path of ['/api/console/wording', '/api/console/wording/booking']) expect((await app.inject({ method: 'GET', url: path })).statusCode, path).toBe(401); });
});
