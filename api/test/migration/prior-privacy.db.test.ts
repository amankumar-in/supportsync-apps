// A restricted record of the prior system follows the rules of a restricted record written here from the moment of import: tags, sealed words and file,
// the kind a permission has to cover, and nothing about abortion or gender-affirming care outside California without the member's own release (MIGR-049).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL; const MARK = 'Zztestpriorwords';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('restricted records of a prior system', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let scope: typeof import('../../src/db/scope.js'); let tags: typeof import('../../src/modules/migration/prior-tags.js'); let storage: typeof import('../../src/modules/documents/storage.js');
  let raw: pg.Pool; let agencyId = ''; let sys: Ctx; let lead: Ctx; let member = ''; let folder = '';
  /** As work of a request that opened nothing. */
  const closed = <T>(run: () => Promise<T>): Promise<T> => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(agencyId); return run(); });
  const add = async (sensitivity: string, more: Record<string, unknown> = {}) => {
    const kept = await storage.keepUpload(agencyId, Buffer.from(`${MARK} file ${sensitivity} ${JSON.stringify(more)}`), 'text/plain');
    const r = await engine.createRecord(sys, 'legacy_record', { member_id: member, type: 'progress_note', title: `${MARK} title`, text_layer: `${MARK} text`, author_name: 'ZZTEST Author', sensitivity, restricted: sensitivity !== 'none', sha256: kept.sha256, mime: 'text/plain', source_system: 'ZZTEST OldEHR', external_id: `N-${sensitivity}`, ...more }, { system: true, quiet: true, incomplete: true });
    await tags.closePrior(agencyId, r.id); return { id: r.id, sha256: kept.sha256 };
  };
  /** The words as they lie in the table: this process opens a sealed text in every answer, so the database itself is asked. */
  const readable = async (id: string) => (await raw.query(`select concat(title, text_layer, author_name) ilike '%zztest%' as x from o_legacy_record where id = $1`, [id])).rows[0].x;
  const row = async (id: string) => (await raw.query(`select * from o_legacy_record where id = $1`, [id])).rows[0];

  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'zz-prior-')); Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: folder });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await import('../../src/app.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    tags = await import('../../src/modules/migration/prior-tags.js'); storage = await import('../../src/modules/documents/storage.js'); raw = new pg.Pool({ connectionString: url, max: 2 });
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-prior-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Prior Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    lead = (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: agency.roles.privacy_officer!, name: 'ZZTEST Tom Becker', email: `tom@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); member = (await engine.createRecord(sys, 'member', { first_name: 'Zztest', last_name: 'Prior', date_of_birth: '1985-04-01', status: 'active' }, { system: true, skipHooks: true })).id;
  }, 180_000);
  afterAll(async () => { await raw?.end(); await db?.pool.end().catch(() => undefined); });

  it('closes a record and its file in the save that brings it in', async () => {
    const r = await add('gender_affirming'); const plain = await add('none'); const x = await row(r.id);
    expect(x.sensitive_tags).toEqual(['sensitive_service']); expect(x.restricted).toBe(true); expect(await readable(r.id)).toBe(false); expect(await readable(plain.id)).toBe(true);
    const onDisk = await import('node:fs').then((fs) => fs.readFileSync(storage.blobPath(agencyId, r.sha256))); expect(onDisk.includes(MARK)).toBe(false); expect((await storage.readBlob(agencyId, r.sha256)).includes(MARK)).toBe(true);
    expect((await row(plain.id)).sensitive_tags).toBeNull();
    // Work of a request sees the ordinary one only, in a list, by its ID and in a count, also for a person who may see restricted records.
    expect((await closed(() => engine.listRecords(lead, 'legacy_record', {}))).records.map((o) => o.id)).toEqual([plain.id]); await expect(closed(() => engine.getRecord(lead, 'legacy_record', r.id))).rejects.toThrow();
    expect(await closed(() => db.query(`select id from o_legacy_record where agency_id = $1`, [agencyId]))).toHaveLength(1);
  });

  it('gives each sensitivity its tags, and what covers two kinds the tags of both', async () => {
    expect((await row((await add('reproductive')).id)).sensitive_tags).toEqual(['sensitive_service', 'abortion']); expect((await row((await add('hiv')).id)).sensitive_tags).toEqual(['hiv']); expect((await row((await add('mental_health')).id)).sensitive_tags).toEqual(['mental_health']); expect((await row((await add('minor_consent')).id)).sensitive_tags).toEqual(['minor_consent']);
    const other = await row((await add('other')).id); expect(other).toMatchObject({ restricted: true, sensitive_tags: null });
    // An amendment takes the tags of the record it amends, also without a label of its own.
    const first = await add('hiv', { external_id: 'N-first' }); expect((await row((await add('none', { external_id: 'N-amend', amends_id: first.id })).id)).sensitive_tags).toEqual(['hiv']);
  });

  it('tags substance use treatment once the agency is in Part 2 mode, and asks the privacy officer until then', async () => {
    const r = await add('sud_part2'); expect(await row(r.id)).toMatchObject({ restricted: true, sensitive_tags: null });
    await raw.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{compliance}', coalesce(settings->'compliance', '{}') || '{"part2_mode": true}') where id = $1`, [agencyId]); await tags.priorTagsCatchUp(); const x = await row(r.id); expect(x.sensitive_tags).toEqual(['part2']); expect(await readable(r.id)).toBe(false);
    expect((await row((await add('sud_part2', { external_id: 'N-later' })).id)).sensitive_tags).toEqual(['part2']); expect(await tags.priorTagsCatchUp()).toBe(0);
  });

  it('names the kind that a permission has to cover, and keeps it inside California', async () => {
    const { kindsIn } = await import('../../src/modules/compliance/packet.js'); const item = async (s: string) => { const id = (await add(s, { external_id: `K-${s}` })).id; const x = await row(id); return { id, object: 'legacy_record', record_id: id, label: 'Prior system record, restricted', sensitive: true, tags: x.sensitive_tags } as any; };
    const all = await Promise.all(['gender_affirming', 'reproductive', 'hiv'].map(item)); const { kinds, unsorted } = await kindsIn(sys, all, false); expect([...kinds.keys()].sort()).toEqual(['gender_affirming_care', 'hiv', 'reproductive_health']); expect(unsorted).toEqual([]);
    expect((await kindsIn(sys, [await item('other')], false)).unsorted).toHaveLength(1);
    const org = async (state: string) => (await engine.createRecord(sys, 'organization', { name: `ZZTEST Clinic ${state}`, state }, { system: true, skipHooks: true })).id; const nevada = await org('NV'); const home = await org('CA'); const { canDisclose } = await import('../../src/modules/clinical/consents.js');
    const ask = (category: any, id: string) => canDisclose(sys, { memberId: member, category, recipientOrganizationId: id, recipientName: 'ZZTEST Clinic', purpose: 'treatment' });
    expect(await ask('gender_affirming_care', nevada)).toMatchObject({ allowed: false, reason: expect.stringContaining('outside California') }); expect((await ask('reproductive_health', home)).allowed).toBe(false);
    // An order from another state opens nothing; one with an unknown place waits until the place is on file.
    const { elsewhere } = await import('../../src/modules/compliance/requests.js'); const request = (id: string | null) => ({ id: member, number: 'RR-1', member_id: member, requester: 'court', requester_name: 'ZZTEST Court', requester_organization_id: id, legal_basis: 'Order 1' }) as any; const held = [...kinds.keys()];
    expect(await elsewhere(sys, request(nevada), held, false)).toContain('outside California'); expect(await elsewhere(sys, request(null), held, false)).toContain('Choose the requester organization'); expect(await elsewhere(sys, request(home), held, false)).toBeNull(); expect(await elsewhere(sys, request(nevada), ['general_medical'], false)).toBeNull();
  });
});
