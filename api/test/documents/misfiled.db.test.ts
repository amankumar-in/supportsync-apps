// "Filed under the wrong person": a file can always be put right, whatever record holds it, and neither chart tells of the other. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a file that was filed under the wrong person', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let files: typeof import('../../src/modules/documents/files.js');
  let admin: Ctx; let care: Ctx; let member: string; let right: string;
  const make = (object: string, values: Record<string, unknown>) => engine.createRecord(admin, object, values, { system: true });
  const file = async (name: string, links: Array<{ object: string; recordId: string }> = []) => (await files.createDocumentFromBuffer(admin, Buffer.from(`ZZTEST ${name}`), { name: `${name}.txt`, mime: 'text/plain', memberId: member, links })).id;
  const move = (ctx: Ctx, document_id: string, member_id: string | null, reason = 'The date of birth on it is another one') => actions.runAction(ctx, 'move_misfiled_document', { document_id, member_id, reason }) as Promise<any>;
  const row = async (id: string) => (await db.query<any>(`select member_id, deleted_at, error_at from o_document where id = $1`, [id]))[0];
  const line = async (object: string, record_id: string) => (await actions.runAction(admin, 'list_removed_files', { object, record_id }) as any).removed as Array<{ by: string }>;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/consents/actions.js');
    await import('../../src/modules/clinical/entered-in-error.js'); await import('../all-tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-misfiled-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Consent Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: role!.name, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await staff('Avery Quill', 'agency_admin'); care = await staff('Tess Moss', 'care_manager');
    for (const p of ['notes.amend_signed', 'document.edit', 'document.delete']) admin.permissions.add(p); files = await import('../../src/modules/documents/files.js'); await import('../../src/modules/documents/misfiled.js');
    right = (await make('member', { first_name: 'ZZTEST', last_name: 'Quillfeather', date_of_birth: '1975-02-02', status: 'active', county: 'santa_barbara' })).id;
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Policy', date_of_birth: '1980-05-01', status: 'active', county: 'santa_barbara', phone: '8055550123' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('leaves every kind of record that points to a file, also a signed or finished one, with one line', async () => {
    const { allObjects } = await import('../../src/platform/registry.js'); const { pointsWith } = await import('../../src/modules/documents/signed-papers.js'); const { tableOf } = await import('../../src/platform/ddl.js'); const left: string[] = []; let kinds = 0;
    for (const def of allObjects()) {
      const { one, many } = pointsWith(def.key); if ((!one.length && !many.length) || def.key === 'legal_hold') continue; kinds++; // a hold of its own would stop every later move
      const id = def.key === 'member' ? member : crypto.randomUUID(); const doc = await file(`paper of ${def.key}`); const own = def.fields.some((f) => f.key === 'member_id');
      const f = one[0] ?? many[0]!; const value = one.length ? doc : JSON.stringify([doc]);
      if (def.key === 'member') await db.query(`update o_member set ${f} = $2 where id = $1`, [id, value]);
      else await db.query(`insert into ${tableOf(def)} (id, agency_id${own ? ', member_id' : ''}, ${f}, created_at, updated_at) values ($1, $2${own ? ', $4' : ''}, $3, now(), now())`, [id, admin.agency.id, value, ...(own ? [member] : [])]);
      await move(admin, doc, right); const [now] = await db.query<any>(`select ${f}::text as v from ${tableOf(def)} where id = $1`, [id]);
      if (String(now.v ?? '').includes(doc) || (await row(doc)).member_id !== right) left.push(def.key);
      const lines = await db.query(`select 1 from removed_file where object = $1 and record_id = $2 and document_id = $3`, [def.key, id, doc]); if (def.key !== 'member' && lines.length !== 1) left.push(`${def.key}: line`);
    }
    expect(left).toEqual([]); expect(kinds).toBeGreaterThan(30);
  });

  it('comes off a signed note, whose signature still holds, and every refusal names this way', async () => {
    const notes = await import('../../src/modules/clinical/notes.js'); const { noteContentHash } = await import('../../src/modules/clinical/rules.js'); const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const note = (await make('note', { member_id: member, type: 'care_coordination', service_date: today, narrative: 'ZZTEST words', author_id: admin.user.id })).id; const doc = await file('Quillfeather lab', [{ object: 'note', recordId: note }]);
    await db.query(`update o_note set attached = $2::jsonb where id = $1`, [note, JSON.stringify([{ object: 'document', id: doc, label: 'Quillfeather lab.txt' }])]); const [raw] = await db.query<any>(`select * from o_note where id = $1`, [note]);
    await db.query(`update o_note set status = 'signed', signed_at = $3, signer_name = 'ZZTEST', content_hash = $2 where id = $1`, [note, noteContentHash(raw), new Date()]);
    expect((await notes.verifyNote(admin, note)).intact).toBe(true); await (await import('../../src/modules/documents/record-copies.js')).fileRecordCopies(admin.agency.id, 5, { object: 'note', id: note });
    const copies = () => db.query<any>(`select document_id::text as id, version, (select deleted_at from o_document d where d.id = document_id) as gone from record_copy where record_id = $1 order by version`, [note]); expect(await copies()).toHaveLength(1);
    for (const tried of [() => files.updateDocument(admin, doc, { member_id: right }), () => files.unlinkDocument(admin, doc, 'note', note), () => files.trashDocument(admin, doc)]) await expect(tried()).rejects.toThrow(/Filed under the wrong person/);
    await expect(move(admin, doc, member)).rejects.toThrow(/already filed under this member/); await expect(move(admin, doc, right, ' ')).rejects.toThrow(/Reason is required/);
    await move(admin, doc, right);
    // The note keeps its seal and says that a file was removed, not which and not whose.
    const now = await notes.getNote(admin, note); expect(JSON.stringify(now)).not.toContain('Quillfeather'); expect(now.removed).toEqual([expect.objectContaining({ by: 'Avery Quill' })]); expect((await notes.verifyNote(admin, note)).intact).toBe(true);
    const list = await files.listDocuments(admin, { memberId: member, pageSize: 200 }); expect(list.documents.map((d) => d.id)).not.toContain(doc); expect((await files.listDocuments(admin, { memberId: right, pageSize: 200 })).documents.map((d) => d.id)).toContain(doc);
    const trail = JSON.stringify(await engine.recordHistory(admin, 'note', note)); expect(trail).toContain('A file was removed'); expect(trail).not.toContain('Quillfeather');
    // Its fixed copy is made again without the name of the file.
    const made = await copies(); expect(made).toHaveLength(2); expect(made.map((c) => Boolean(c.gone))).toEqual([true, false]);
    const [story] = await db.query<any>(`select reason, summary from audit_log where object = 'misfiled_document' and record_id = $1`, [doc]); expect(story.reason).toContain('date of birth'); expect(story.summary).toContain('note');
  });

  it('goes back to the unfiled documents when nobody knows whose it is, and stays closed to who does not file', async () => {
    const doc = await file('Unknown letter'); await move(admin, doc, null); expect((await row(doc)).member_id).toBeNull();
    const { unfiledQueue } = await import('../../src/modules/documents/intake.js'); expect((await unfiledQueue(admin)).items.map((x) => x.document_id)).toContain(doc);
    const reader = { ...care, permissions: new Set(['document.view', 'member.view']), can: (p: string) => ['document.view', 'member.view'].includes(p) } as Ctx; await expect(files.getDocument(reader, doc)).rejects.toThrow();
    await move(admin, doc, right); expect((await unfiledQueue(admin)).items.map((x) => x.document_id)).not.toContain(doc);
  });

  it('is for who may mark a record as entered in error, and never for a copy that a record made', async () => {
    const doc = await file('Not theirs'); const without = { ...care, can: (p: string) => p === 'document.edit' || p === 'document.view' || p === 'member.view' } as Ctx; await expect(move(without, doc, right)).rejects.toThrow(/entered in error/);
    const copy = await files.createDocumentFromBuffer(admin, Buffer.from('ZZTEST copy'), { name: 'copy.txt', mime: 'text/plain', memberId: member, kind: 'record_copy', locked: true }); await expect(move(admin, copy.id, right)).rejects.toThrow(/made from a finished record/);
    expect(await line('member', member)).toBeDefined();
  });

  it('tells the privacy officer when somebody outside may have seen the file, and closes the ways to it', async () => {
    const doc = await file('Shared letter'); await db.query(`insert into portal_share (agency_id, member_id, kind, ref_id, shared_by, shared_by_name, shared_at, viewed_at) values ($1,$2,'document',$3,$4,'ZZTEST',now(),now())`, [admin.agency.id, member, doc, admin.user.id]);
    await move(admin, doc, right); expect(await db.query(`select 1 from portal_share where ref_id = $1`, [doc])).toEqual([]);
    const [task] = await db.query<{ subject: string; member_id: string | null }>(`select subject, member_id from o_task where source_key = $1`, [`document:${doc}:misfiled`]); expect(task!.subject).toContain('filed under the wrong person'); expect(task!.member_id).toBeNull();
  });
});
