// The guidance library and the check of cited answers. The documents are made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { citationProblems, readsIn } from '../../src/modules/guidance/citations.js';

const url = process.env.TEST_DATABASE_URL; const A = '11111111-1111-4111-8111-111111111111'; const B = '22222222-2222-4222-8222-222222222222';
const cite = (id: string, page: number, name = 'ZZTEST Guide') => `[${name}, p. ${page}](/documents/guidance/${id}?page=${page})`;

describe('cited answers', () => {
  const reads = [{ source_id: A, page: 4, text: 'ZZTEST Guide 2026. The assessment is due within thirty (30) calendar days. Use G9012 with U8 for outreach. Up to 1,500 dollars.' }];
  it('accepts what stands in the source, in digits or words', () => { expect(citationProblems(`The assessment is due within 30 days ${cite(A, 4)}.\n1. Use G9012 with U8 ${cite(A, 4)}.\n- Up to $1,500 ${cite(A, 4)}`, reads)).toEqual([]); expect(citationProblems('No rule here, 45 members.', reads)).toEqual([]); });
  it('refuses a value, a page or a document that was not read', () => {
    expect(citationProblems(`It is due within 60 days ${cite(A, 4)}.`, reads)[0]).toContain('does not contain 60'); expect(citationProblems(`Use G9008 ${cite(A, 4)}.`, reads)[0]).toContain('g9008'); expect(citationProblems(`It is due within 30 days ${cite(A, 9)}.`, reads)[0]).toContain('page 9'); expect(citationProblems(`Yes ${cite(B, 1)}.`, reads)[0]).toContain('did not read');
  });
  it('reads the passages out of a tool result', () => { expect(readsIn(JSON.stringify({ note: 'x', data: { hits: [{ source_id: A, page: 2, title: 'T', edition: 'E', text: 'words' }] } }))).toEqual([{ source_id: A, page: 2, text: 'T E words' }]); expect(readsIn('not json')).toEqual([]); });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('guidance library', () => {
  let db: typeof import('../../src/db/client.js'); let lib: typeof import('../../src/modules/guidance/library.js'); let ctx: Ctx; const key = `ZZ-${Date.now()}`; const word = `zzquartz${Date.now()}`;
  const page = (n: number, text: string) => `Page ${n} of the fictional guide. ${text} ${'This sentence is only here to make the page long enough to be read. '.repeat(4)}`; const source = (more: object = {}) => ({ key, title: 'ZZTEST Fictional guide', issuer: 'ZZTEST State', label: 'state' as const, edition: 'January 2026', ...more });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); lib = await import('../../src/modules/guidance/library.js'); await import('../../src/modules/documents/tables.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-guid-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Guidance Agency', slug, timezone: 'America/Los_Angeles' }); await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-42' }); ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agency.id);
  }, 120_000);
  afterAll(async () => { await db?.query(`delete from guidance_source where key like $1`, [`${key}%`]).catch(() => undefined); await db?.pool.end().catch(() => undefined); });
  const search = async (question: string, more: object = {}) => (await lib.searchGuidance(ctx, { question, ...more })).hits;

  it('searches only the edition in use, with its page, and keeps the older one on file', async () => {
    const one = await lib.stageSource(source(), { sha256: 'a'.repeat(64), pages: [page(1, 'Nothing.'), page(2, `The ${word} review is due within 20 days.`)] }, 'Op'); expect(await search(word)).toEqual([]); await lib.activateSource(one.id, 'Op'); const [hit] = await search(`${word} review`); expect(hit).toMatchObject({ source_id: one.id, page: 2, label: 'State policy', edition: 'January 2026', caution: null, link: `/documents/guidance/${one.id}?page=2` });
    const two = await lib.stageSource(source({ edition: 'June 2026' }), { sha256: 'b'.repeat(64), pages: [page(1, `The ${word} review is due within 10 days.`)] }, 'Op'); expect((await search(word))[0]).toMatchObject({ edition: 'January 2026', caution: 'A newer edition is under review.' }); await expect(lib.sourcePages(two.id, 1, 1, '2026-12-23')).rejects.toThrow();
    await expect(lib.activateSource(two.id, 'Op')).rejects.toThrow('Another Operator'); await lib.activateSource(two.id, 'Second Op'); const after = await search(word); expect(after).toHaveLength(1); expect(after[0]!.text).toContain('10 days'); expect((await lib.sourcePages(one.id, 2, 1, '2026-12-23')).pages[0]!.text).toContain('20 days'); await expect(lib.stageSource(source(), { sha256: 'b'.repeat(64), pages: [page(1, 'x')] }, 'Op')).rejects.toThrow('already in the library');
  });
  it('tells the people whose program a new edition is about, once, and not those of another (TELE-150)', async () => {
    const { tellChanges } = await import('../../src/modules/guidance/changed.js'); const engine = await import('../../src/platform/engine.js'); const { addUserToAgency } = await import('../../src/lib/agencies.js'); await tellChanges();
    const roles = await db.query<any>(`select id from role where agency_id = $1 and key = 'care_manager'`, [ctx.agency.id]); const uid = async (name: string) => addUserToAgency({ agencyId: ctx.agency.id, roleId: roles[0].id, name: `ZZTEST ${name}`, email: `zz-${name}-${Date.now()}@example.test`, password: 'Zz-Fictional-9371-words' });
    const ecm = await uid('ecm'); const other = await uid('cs'); const member = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Guide', date_of_birth: '1980-01-01' });
    for (const [who, type] of [[ecm, 'ecm'], [other, 'cs']] as const) { const p = await engine.createRecord(ctx, 'program', { name: `ZZTEST ${type}`, type, status: 'active' }); await db.query(`insert into o_episode (agency_id, member_id, program_id, stage, care_manager_id) values ($1, $2, $3, 'outreach', $4)`, [ctx.agency.id, member.id, p.id, who]); }
    const k = `${key}-told`; const put = async (edition: string, sha: string, by: string) => { const s = await lib.stageSource(source({ key: k, title: 'ZZTEST ECM Rules', edition, programs: ['ecm'] }), { sha256: sha.repeat(64), pages: [page(1, 'Words.')] }, 'Op'); await lib.activateSource(s.id, by); return s.id; };
    const heard = async (who: string) => (await db.query<any>(`select title, body, link from notification where agency_id = $1 and user_id = $2 and body like 'ZZTEST ECM Rules%'`, [ctx.agency.id, who]));
    await put('May 2026', 'd', 'Second Op'); await tellChanges(); expect(await heard(ecm)).toEqual([]); // A first edition changes nothing.
    const id = await put('June 2026', 'e', 'Second Op'); expect(await tellChanges()).toBeGreaterThan(0); await tellChanges();
    const got = await heard(ecm); expect(got).toHaveLength(1); expect(got[0].title).toMatch(/^A rule document changed on \w+ \d+, \d{4}$/); expect(got[0]).toMatchObject({ body: 'ZZTEST ECM Rules has a new edition, June 2026.', link: `/documents/guidance/${id}` }); expect(await heard(other)).toEqual([]);
  });
  it('keeps one plan’s rule apart from another’s, finds renamed terms, and refuses personal numbers', async () => {
    for (const [plan, days] of [['Plan A', 5], ['Plan B', 7]] as const) { const s = await lib.stageSource(source({ key: `${key}-${plan.replace(' ', '')}`, plan, label: 'plan' }), { sha256: String(days).repeat(64), pages: [page(1, `${word}x: a streamlined authorization takes ${days} days.`)] }, 'Op'); await lib.activateSource(s.id, 'Op'); }
    const a = await search(`${word}x`, { plan: 'Plan A' }); expect(a.map((h) => h.text.match(/takes (\d)/)![1])).toEqual(['5']); expect((await search(`${word}x`)).length).toBe(0); // No plan named: statewide documents only. expect(lib.searchWords('What is presumptive authorization?')).toContain('streamlined');
    await expect(lib.stageSource(source({ key: `${key}-p` }), { sha256: 'c'.repeat(64), pages: [page(1, 'Member 91234567A called.')] }, 'Op')).rejects.toThrow('Medi-Cal number'); await expect(lib.stageSource(source({ key: `${key}-s` }), { sha256: 'd'.repeat(64), pages: ['', ''] }, 'Op')).rejects.toThrow('no text');
  });
  it('searches the agency’s own policy in effect beside the shared documents', async () => {
    const engine = await import('../../src/platform/engine.js'); const p = await engine.createRecord(ctx, 'policy', { name: 'ZZTEST Home visit policy', area: (await db.query<any>(`select 1`)) && 'privacy', status: 'active', summary: `Staff call the ${word}y desk before a home visit.`, assignee_id: (await db.query<any>(`select user_id from membership where agency_id = $1 limit 1`, [ctx.agency.id]))[0].user_id }, { system: true }); await db.query(`update o_policy set status = 'active' where id = $1`, [p.id]);
    const hits = await search(`${word}y`); expect(hits).toHaveLength(1); expect(hits[0]).toMatchObject({ label: 'Agency policy', link: `/o/policy/${p.id}`, page: null });
  });
});

describe('a rule figure without a source', () => {
  it('is a problem unless the person or a record said it', async () => {
    const { citationProblems } = await import('../../src/modules/guidance/citations.js');
    expect(citationProblems('The plan has 5 business days to answer.', [])).toHaveLength(1); expect(citationProblems('The referral waited 5 business days.', [], 'waited 5 business days')).toEqual([]); expect(citationProblems('I could not find that.', [])).toEqual([]);
  });
});
