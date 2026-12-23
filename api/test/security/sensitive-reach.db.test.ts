// Where a record with a sensitive tag must still be found, though a request does not show it: its file, a records request, a legal hold, a merge of two
// members, the member's own website, and a medication review. Every person is fictional.
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('the reach of a tagged record', () => {
  let f: Fixture; let scope: typeof import('../../src/db/scope.js'); let packet: typeof import('../../src/modules/compliance/packet.js'); let store: typeof import('../../src/modules/documents/storage.js'); let member = ''; let note = ''; let file: any;
  const MARK = 'Zztestsecretwords'; const make = (object: string, data: Record<string, unknown>) => f.engine.createRecord(f.officer, object, data, { system: true, skipHooks: true });
  /** As a request of a person, with these tags of this member opened. */
  const asked = <T>(run: () => Promise<T>, tags: string[] = [], who = member): Promise<T> => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); if (tags.length) scope.enterTags(who, tags); return run(); });
  const tag = async (object: string, id: string, tags = ['part2']) => scope.inAgency(f.agencyId, async () => (await import('../../src/modules/security/sensitive-records.js')).setTags(f.officer, object, id, tags));
  const approve = (who: Ctx) => f.db.query(`insert into tag_approval (agency_id, tag, user_id, approved, decided_by, decided_by_name, decided_at) values ($1, 'part2', $2, true, 'zztest', 'ZZTEST', now())`, [f.agencyId, who.user.id]);
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); scope = await import('../../src/db/scope.js'); packet = await import('../../src/modules/compliance/packet.js'); store = await import('../../src/modules/documents/storage.js'); member = f.member;
    note = (await make('note', { member_id: member, type: 'care_coordination', status: 'signed', signed_at: '2026-12-01T18:00:00Z', signed_by: f.worker.user.id, narrative: `${MARK} note`, author_id: f.worker.user.id, service_date: '2026-12-01' })).id; await tag('note', note);
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('closes the file of a tagged record with its own key, and gives it back whole', async () => {
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const words = Buffer.from(`${MARK} in a file`);
    // A file on a tagged note is as closed as the note.
    file = await scope.inAgency(f.agencyId, () => createDocumentFromBuffer(f.officer, words, { name: 'zztest.txt', mime: 'text/plain', links: [{ object: 'note', recordId: note }] })); expect(file.sensitive_tags).toEqual(['part2']);
    const lying = await readFile(store.blobPath(f.agencyId, file.sha256)); expect(lying.includes(MARK)).toBe(false); expect(await store.readBlob(f.agencyId, file.sha256)).toEqual(words);
    expect(await asked(() => f.db.query(`select 1 from doc_text where document_id = $1`, [file.id]))).toEqual([]); expect(await asked(() => f.db.query(`select 1 from o_document where id = $1`, [file.id]))).toEqual([]);
    const { rehashVault } = await import('../../src/modules/documents/vault.js'); await f.db.query(`update o_document set locked = true where id = $1`, [file.id]); expect(await scope.across('jobs', () => rehashVault())).toMatchObject({ failed: 0 });
    const { openFile } = await import('../../src/db/tags.js'); expect(() => openFile(f.agencyId, 'a'.repeat(64), lying)).toThrow(); // not under another name
  });

  it('is on the member’s request without a word, and only an approved person who opened it can finish the packet', async () => {
    const r = await asked(() => f.engine.createRecord(f.officer, 'records_request', { member_id: member, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'mail' }));
    const step = (key: string, tags: string[] = []) => asked(() => f.steps(f.officer, 'records_request', r.id, key), tags); await step('gather');
    expect(JSON.stringify(await f.db.query(`select label from records_request_item where request_id = $1`, [r.id]))).not.toContain(MARK); expect((await asked(() => packet.itemsOf(f.officer, r.id))).filter((i) => i.tags)).toEqual([]);
    await expect(step('packet')).rejects.toThrow('The privacy officer finishes this request'); await approve(f.officer);
    expect((await asked(() => packet.itemsOf(f.officer, r.id))).filter((i) => i.tags).every((i) => i.label === 'Restricted record')).toBe(true); await expect(step('packet')).rejects.toThrow('Open the restricted records');
    await step('packet', ['part2']); const [made] = await f.db.query<any>(`select d.sensitive_tags, d.sha256 from o_records_request r join o_document d on d.id = r.packet_id where r.id = $1`, [r.id]); expect(made.sensitive_tags).toEqual(['part2']);
    // The text file goes along beside the pages, so the packet is a ZIP file.
    const { readZip } = await import('../../src/modules/migration/unzip.js'); const { extractText } = await import('../../src/modules/documents/text.js'); const parts = [...readZip(await store.readBlob(f.agencyId, made.sha256))]; const pages = parts.find((x) => x.path.endsWith('.pdf'))!;
    expect((await extractText(pages.data!, 'application/pdf'))!.text).toContain(`${MARK} note`); expect(parts.find((x) => x.path.endsWith('.txt'))!.data!.toString()).toContain(MARK);
    await expect(step('release')).rejects.toThrow();
  });

  it('tells the reviewer of a request which notes a professional held back from the member website', async () => {
    const who = (await make('member', { first_name: 'Zztest', last_name: 'Held', date_of_birth: '1982-01-01' })).id; const n = await make('note', { member_id: who, type: 'care_coordination', status: 'signed', signed_at: '2026-12-01T18:00:00Z', signed_by: f.worker.user.id, narrative: 'Zztest', author_id: f.worker.user.id, service_date: '2026-12-01' });
    await f.db.query(`insert into portal_note_hold (agency_id, note_id, member_id, reason, detail, held_by, held_by_name, held_at, review_on) values ($1,$2,$3,'harm_by_helper','ZZTEST',$4,'ZZTEST',now(),'2027-06-01')`, [f.agencyId, n.id, who, f.reviewer.user.id]);
    const r = await f.engine.createRecord(f.officer, 'records_request', { member_id: who, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'mail' }); await f.steps(f.officer, 'records_request', r.id, 'gather'); expect((await packet.itemsOf(f.officer, r.id)).find((i) => i.record_id === n.id)?.state_reason).toContain('Held from the member website');
  });

  it('keeps its place on a medication review without its name', async () => {
    await f.db.query(`update o_member set care_manager_id = $2 where id = $1`, [member, f.reviewer.user.id]);
    const m = await make('medication', { member_id: member, name: `${MARK}orphine`, dose: '10 mg', status: 'active' }); await tag('medication', m.id); const { startReconciliation } = await import('../../src/modules/clinical/health.js');
    const { reconciliation } = await asked(() => startReconciliation(f.reviewer, { memberId: member }), ['part2']); expect(JSON.stringify(reconciliation.items)).toContain(MARK);
    const [kept] = await f.db.query<any>(`select items from o_medication_reconciliation where id = $1`, [reconciliation.id]); expect(kept.items).toEqual([{ medication_id: m.id, name: 'Restricted medication', action: null }]);
    const { readableItems } = await import('../../src/modules/clinical/reconciliation-items.js'); expect((await asked(() => readableItems(f.officer, member, kept.items, true)))[0]!.name).toBe('Restricted medication'); expect((await asked(() => readableItems(f.officer, member, kept.items), ['part2']))[0]!.name).toContain(MARK);
  });

  it('is under a legal hold like every other record, and tells a helper’s check that the case is private', async () => {
    const program = await make('program', { name: 'ZZTEST Program', code: `R${Date.now() % 1e6}`, type: 'ecm', status: 'active' }); const e = await make('episode', { member_id: member, program_id: program.id, stage: 'referral' }); await tag('episode', e.id, ['minor_consent']);
    const { sensitiveEpisodes } = await import('../../src/modules/members/episode-privacy.js'); expect((await asked(() => sensitiveEpisodes(f.agencyId, member))).get(e.id)).toEqual({ categories: expect.arrayContaining(['minor_consent_service']), never: true });
    const hold = await make('legal_hold', { matter: 'ZZTEST matter', ordered_by: 'ZZTEST court', scope: 'member', member_id: member, placed_on: '2026-12-20', reason: 'ZZTEST' }); const { heldIds } = await import('../../src/platform/holds.js'); expect((await asked(() => heldIds(f.agencyId, 'note', [note]))).get(note)?.[0]!.id).toBe(hold.id);
  });

  it('is read by the member on their own website, and moves with the member in a merge', async () => {
    const { TAG_KEYS } = await import('../../src/platform/sensitive.js'); expect(await asked(() => f.db.query(`select id from o_note where member_id = $1`, [member]), TAG_KEYS)).toHaveLength(1); expect(await asked(() => f.db.query(`select id from o_note where member_id = $1`, [member]))).toEqual([]);
    const { buildApp } = await import('../../src/app.js'); const app = await buildApp({ logger: false }); const slug = f.backup.user.email.split('@')[1]!;
    const signIn = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173' }, payload: { email: `backup@${slug}`, password: 'violet-Harbor-lamp-1!' } }); const headers = { cookie: signIn.cookies.map((c) => `${c.name}=${c.value}`).join('; '), 'x-agency-id': f.agencyId };
    const keep = await make('member', { first_name: 'Zztest', last_name: 'Hale', date_of_birth: '1970-01-01' }); const double = await make('member', { first_name: 'Zztest', last_name: 'Hale', date_of_birth: '1970-01-01' });
    const n = await make('note', { member_id: double.id, type: 'care_coordination', status: 'draft', narrative: `${MARK} double`, author_id: f.worker.user.id, service_date: '2026-12-01' }); await tag('note', n.id); const say = () => f.db.query(`insert into activity (agency_id, object, record_id, type, body, occurred_at) values ($1, 'note', $2, 'note', $3, now())`, [f.agencyId, n.id, `${MARK} said`]);
    // Words about a record that is closed to the writer are refused, and its audit line is sealed: they never stand in plain text.
    await expect(asked(say)).rejects.toThrow(); await asked(say, TAG_KEYS, double.id); await asked(() => f.db.query(`insert into audit_log (agency_id, action, object, record_id, changes) values ($1, 'zztest', 'note', $2, $3)`, [f.agencyId, n.id, JSON.stringify({ narrative: { from: MARK, to: null } })]));
    expect(JSON.stringify(await f.db.query(`select changes from audit_log where action = 'zztest' and record_id = $1`, [n.id]))).not.toContain(MARK);
    const opened = (id: string) => f.db.query(`insert into tag_opening (agency_id, member_id, user_id, user_name, tags, reason, details, opened_at, used_at) values ($1,$2,$3,'ZZTEST','{part2}','Treatment','ZZTEST',now(),now())`, [f.agencyId, id, f.worker.user.id]); await opened(double.id);
    const r = await app.inject({ method: 'POST', url: '/api/o/member/merge', headers, payload: { masterId: keep.id, duplicateId: double.id, reason: 'Same person' } }); expect(r.statusCode, r.body.slice(0, 300)).toBe(200); expect(r.json().moved).toBe(0);
    expect(await f.db.query(`select member_id, narrative from o_note where id = $1`, [n.id])).toEqual([{ member_id: keep.id, narrative: `${MARK} double` }]);
    // An opening for one of the two ends with the merge and with the undo; a file and the words of a tagged record go along both ways, still tagged.
    const openings = () => f.db.query<{ n: number }>(`select count(*)::int as n from tag_opening where agency_id = $1 and member_id = any($2::uuid[]) and ended_at is null`, [f.agencyId, [keep.id, double.id]]); expect((await openings())[0]!.n).toBe(0);
    const words = () => f.db.query(`select distinct member_of_tags, sensitive_tags from activity where object = 'note' and record_id = $1`, [n.id]); expect(await words()).toEqual([{ member_of_tags: keep.id, sensitive_tags: ['part2'] }]); await opened(keep.id);
    const merge = (await f.db.query<{ id: string }>(`select id from merge_log where master_id = $1`, [keep.id]))[0]!.id; const back = await app.inject({ method: 'POST', url: `/api/merges/${merge}/undo`, headers, payload: { reason: 'Two people' } }); expect(back.statusCode, back.body.slice(0, 300)).toBe(200);
    expect(await f.db.query(`select member_id, narrative, sensitive_tags from o_note where id = $1`, [n.id])).toEqual([{ member_id: double.id, narrative: `${MARK} double`, sensitive_tags: ['part2'] }]); expect(await words()).toEqual([{ member_of_tags: double.id, sensitive_tags: ['part2'] }]); expect((await openings())[0]!.n).toBe(0); await app.close();
  });
});
