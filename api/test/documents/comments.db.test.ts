// Comments on a file, a care plan or a note stand in one store: replies, people mentioned and resolving work the same, older ones on files moved over with
// their authors, and a comment on a restricted record is as closed as the record. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('comments on documents', () => {
  let f: Fixture; let scope: typeof import('../../src/db/scope.js'); let comments: typeof import('../../src/modules/documents/comments.js'); let file = ''; let note = ''; const MARK = 'Zztestsecretwords';
  const run = async (who: Ctx, name: string, input: Record<string, unknown>) => (await (await import('../../src/platform/actions.js')).runAction(who, name, input)) as any;
  const notices = (who: Ctx, link: string) => f.db.query<{ title: string }>(`select title from notification where user_id = $1 and link = $2 order by created_at`, [who.user.id, link]).then((r) => r.map((x) => x.title));
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); scope = await import('../../src/db/scope.js'); comments = await import('../../src/modules/documents/comments.js'); await import('../../src/modules/documents/words.js');
    file = (await (await import('../../src/modules/documents/files.js')).createDocumentFromBuffer(f.officer, Buffer.from('zztest'), { name: 'zztest.txt', mime: 'text/plain' })).id;
    note = (await f.engine.createRecord(f.officer, 'note', { member_id: f.member, type: 'care_coordination', status: 'signed', signed_at: '2026-12-01T18:00:00Z', signed_by: f.worker.user.id, narrative: 'Met at home.', author_id: f.worker.user.id, service_date: '2026-12-01' }, { system: true, skipHooks: true })).id;
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('answers, resolves and opens again the same way on a file and on a note, and tells the people it concerns', async () => {
    const at = { object: 'document', record_id: file }; const { id } = await run(f.officer, 'comment_on_document', { ...at, words: 'Is this the last page?', page: 1, mentions: [f.worker.user.id, 'nobody'] });
    await run(f.officer, 'comment_on_document', { ...at, words: 'I found it.', reply_to: id }); expect(await run(f.officer, 'list_document_comments', at)).toMatchObject([{ id, words: 'Is this the last page?', page: 1, by_name: f.officer.user.name, resolved_at: null }, { parent_id: id, words: 'I found it.' }]);
    expect(await notices(f.worker, `/documents?doc=${file}&tab=comments`)).toEqual([`${f.officer.user.name} mentioned you on a document`]);
    await run(f.officer, 'resolve_comment', { ...at, id }); await expect(run(f.officer, 'comment_on_document', { ...at, words: 'More', reply_to: id })).rejects.toMatchObject({ statusCode: 409 });
    await run(f.officer, 'resolve_comment', { ...at, id, resolved: false }); expect((await run(f.officer, 'list_document_comments', at))[0].resolved_at).toBeNull();
    await expect(run(f.officer, 'comment_on_document', { object: 'note', record_id: note, words: 'Where?' })).rejects.toMatchObject({ statusCode: 400 });
    await run(f.officer, 'comment_on_document', { object: 'note', record_id: note, words: 'Where?', quote: 'home' }); expect(await notices(f.worker, `/notes/${note}`)).toEqual([`${f.officer.user.name} commented on a note`]);
  });

  it('brings over comments from the older store of files once, with who wrote them', async () => {
    await (await import('../../src/db/owner.js')).ownerPool.query(`create table if not exists doc_comment (id uuid primary key default gen_random_uuid(), agency_id uuid not null, document_id uuid not null, parent_id uuid, body text not null, mentions text[] not null default '{}', page integer, created_by text not null, created_at timestamptz not null, resolved_by text, resolved_at timestamptz); grant select, insert, update, delete on doc_comment to public`);
    const [old] = await f.db.query<{ id: string }>(`insert into doc_comment (agency_id, document_id, body, page, created_by, created_at) values ($1, $2, 'ZZTEST older', 2, $3, '2026-12-01T10:00:00Z') returning id`, [f.agencyId, file, f.worker.user.id]);
    await scope.across('start-up', () => comments.joinComments()); await scope.across('start-up', () => comments.joinComments());
    expect((await comments.commentsOf(f.officer, 'document', file)).filter((c) => c.words === 'ZZTEST older')).toMatchObject([{ id: old!.id, by_name: f.worker.user.name, page: 2 }]); expect(await f.db.query(`select 1 from doc_comment where agency_id = $1`, [f.agencyId])).toEqual([]);
  });

  it('closes the comments with a record that gets a sensitive tag, and with a file', async () => {
    const { setTags } = await import('../../src/modules/security/sensitive-records.js'); const raw = () => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); return f.db.query(`select words from doc_text_comment where root_id = any($1::uuid[])`, [[note, file]]); });
    for (const at of [{ object: 'note', record_id: note, quote: MARK }, { object: 'document', record_id: file }]) await run(f.officer, 'comment_on_document', { ...at, words: `${MARK} comment` });
    expect((await raw()).length).toBeGreaterThan(1); for (const [object, id] of [['note', note], ['document', file]] as const) await scope.inAgency(f.agencyId, () => setTags(f.officer, object, id, ['part2']));
    expect(await raw()).toEqual([]);
    expect(await scope.inAgency(f.agencyId, () => comments.commentsOn(f.agencyId, 'note', note))).toEqual(expect.arrayContaining([expect.objectContaining({ words: `${MARK} comment` })]));
  });
});
