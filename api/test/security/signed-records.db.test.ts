// What a person signed, or what left, is not rewritten from a list, the page, an import or the API. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('signed and sent records stay as they are', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let consents: typeof import('../../src/modules/clinical/consents.js'); let policy: typeof import('../../src/modules/consents/policy.js');
  let admin: Ctx; let trainee: Ctx; let member: string;
  const set = async (clinical: Record<string, unknown>) => { await db.query(`update agency set settings = jsonb_set(settings, '{clinical}', $2::jsonb) where id = $1`, [admin.agency.id, JSON.stringify(clinical)]); admin.agency.settings = { ...admin.agency.settings, clinical }; };
  const make = (object: string, values: Record<string, unknown>) => engine.createRecord(admin, object, values, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/consents/actions.js');
    policy = await import('../../src/modules/consents/policy.js'); await import('../../src/modules/clinical/entered-in-error.js'); consents = await import('../../src/modules/clinical/consents.js'); await import('../all-tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-signed-records-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Consent Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: role!.name, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await staff('Avery Quill', 'agency_admin'); trainee = await staff('Tess Moss', 'trainee');
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Policy', date_of_birth: '1980-05-01', status: 'active', county: 'santa_barbara', phone: '8055550123' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('refuses a new title, type or refusal for a signed consent, one at a time or many at once, and still takes a note and a revocation', async () => {
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const signed = await make('consent', { member_id: member, type: 'services', title: 'Services' });
    // As a signature leaves it.
    await db.query(`update o_consent set signed_on = $2, method = 'written', status = 'active' where id = $1`, [signed.id, today]);
    for (const patch of [{ title: 'Changed' }, { declined: true }, { declined_on: today }, { type: 'telehealth_video' }, { purpose: 'Other' }]) {
      await expect(engine.updateRecord(admin, 'consent', signed.id, patch)).rejects.toThrow(/signed consent cannot be changed/);
    }
    // What a form sends back unchanged is no change.
    await engine.updateRecord(admin, 'consent', signed.id, { title: 'Services', signed_on: today, declined: false, notes: 'Filed' });
    await engine.updateRecord(admin, 'consent', signed.id, { revocation_signed_on: today, revocation_received_on: today, revocation_method: 'written' });
    const [row] = await db.query<{ title: string; notes: string }>(`select title, notes from o_consent where id = $1`, [signed.id]);
    expect(row!.title).not.toBe('Changed');
  });

  it('keeps a signed notice and agreement, and what a sent referral carried', async () => {
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const notice = await make('abn_notice', { member_id: member, service_description: 'ZZTEST visit', reason: 'ZZTEST limit', option_chosen: '1', given_on: today, signed_on: today, signed_by: 'ZZTEST Policy' });
    await expect(engine.updateRecord(admin, 'abn_notice', notice.id, { reason: 'Changed' })).rejects.toThrow(/signed/);
    const org = await make('organization', { name: 'ZZTEST Partner' });
    const agreement = await make('partner_agreement', { organization_id: org.id, type: 'mou', title: 'ZZTEST terms', signed_on: today });
    await engine.updateRecord(admin, 'partner_agreement', agreement.id, { expires_on: today });
    await expect(engine.updateRecord(admin, 'partner_agreement', agreement.id, { title: 'Changed' })).rejects.toThrow(/signed/);
    const sent = await make('referral_out', { member_id: member, organization_id: org.id, service: 'other', reason: 'ZZTEST reason', sent_on: today });
    await expect(engine.updateRecord(admin, 'referral_out', sent.id, { reason: 'Changed' })).rejects.toThrow(/has been sent/);
  });

  it('refuses a change by a rule, which saves as the system, to every signed or sent kind', async () => {
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const org = await make('organization', { name: 'ZZTEST Rule partner' });
    const records: Array<[string, string, Record<string, unknown>]> = [
      ['consent', (await make('consent', { member_id: member, type: 'services', title: 'Services 2' })).id, { title: 'By a rule' }],
      ['referral_out', (await make('referral_out', { member_id: member, organization_id: org.id, service: 'other', reason: 'ZZTEST reason', sent_on: today })).id, { reason: 'By a rule' }],
      ['abn_notice', (await make('abn_notice', { member_id: member, service_description: 'ZZTEST visit', reason: 'ZZTEST limit', option_chosen: '1', given_on: today, signed_on: today, signed_by: 'ZZTEST Policy' })).id, { reason: 'By a rule' }],
      ['partner_agreement', (await make('partner_agreement', { organization_id: org.id, type: 'mou', title: 'ZZTEST rule terms', signed_on: today })).id, { title: 'By a rule' }],
    ];
    await db.query(`update o_consent set signed_on = $2, method = 'written', status = 'active' where id = $1`, [records[0]![1], today]);
    for (const [object, id, patch] of records) await expect(engine.updateRecord(admin, object, id, patch, { system: true }), object).rejects.toThrow(/signed|sent/i);
  });

  it('refuses to delete what is signed, sent, approved or completed, for every kind, and still deletes a draft', async () => {
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const org = await make('organization', { name: 'ZZTEST Delete partner' });
    const consent = (await make('consent', { member_id: member, type: 'services', title: 'Services 3' })).id;
    const draft = (await make('consent', { member_id: member, type: 'services', title: 'Draft' })).id;
    const referral = (await make('referral_out', { member_id: member, organization_id: org.id, service: 'other', reason: 'ZZTEST reason', sent_on: today })).id;
    const notice = (await make('abn_notice', { member_id: member, service_description: 'ZZTEST visit', reason: 'ZZTEST limit', option_chosen: '1', given_on: today, signed_on: today, signed_by: 'ZZTEST Policy' })).id;
    const agreement = (await make('partner_agreement', { organization_id: org.id, type: 'mou', title: 'ZZTEST delete terms', signed_on: today })).id;
    const program = (await make('program', { name: 'ZZTEST program', type: 'ecm' })).id; const payer = (await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' })).id;
    const episode = (await make('episode', { member_id: member, program_id: program, payer_id: payer, stage: 'enrolled', enrolled_on: today })).id;
    const plan = (await make('care_plan', { member_id: member, episode_id: episode, title: 'ZZTEST plan' })).id;
    const definition = (await make('form_definition', { key: 'zztest_delete_form', name: 'ZZTEST form', category: 'assessment' })).id;
    const form = (await make('form_response', { member_id: member, episode_id: episode, form_id: definition })).id;
    await db.query(`update o_consent set signed_on = $2, status = 'active' where id = $1`, [consent, today]);
    await db.query(`update o_care_plan set status = 'active' where id = $1`, [plan]);
    await db.query(`update o_form_response set status = 'completed' where id = $1`, [form]);
    for (const [object, id] of [['consent', consent], ['referral_out', referral], ['abn_notice', notice], ['partner_agreement', agreement], ['care_plan', plan], ['form_response', form]] as const) {
      await expect(engine.deleteRecord(admin, object, id), object).rejects.toThrow(/can.t be deleted/);
      // Also for a rule.
      await expect(engine.deleteRecord(admin, object, id, { system: true }), object).rejects.toThrow(/can.t be deleted/);
    }
    await engine.deleteRecord(admin, 'consent', draft);
  });

  it('marks a record on the wrong member as entered in error: it counts nowhere, is listed with who and why, and stays that way', async () => {
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const org = await make('organization', { name: 'ZZTEST Error partner' });
    const consent = (await make('consent', { member_id: member, type: 'services', title: 'Wrong member' })).id;
    const scan = (await db.query<{ id: string }>(`insert into o_document (agency_id, name, member_id) values ($1, 'ZZTEST scan.pdf', $2) returning id`, [admin.agency.id, member]))[0]!.id;
    await db.query(`update o_consent set signed_on = $2, status = 'active', document_id = $3 where id = $1`, [consent, today, scan]);
    const referral = (await make('referral_out', { member_id: member, organization_id: org.id, service: 'other', reason: 'ZZTEST reason', sent_on: today })).id;
    const agreement = (await make('partner_agreement', { organization_id: org.id, type: 'mou', title: 'ZZTEST error terms', signed_on: today })).id;
    const notice = (await make('abn_notice', { member_id: member, service_description: 'ZZTEST visit', reason: 'ZZTEST limit', option_chosen: '1', given_on: today, signed_on: today, signed_by: 'ZZTEST Policy' })).id;
    await expect(actions.runAction(trainee, 'mark_entered_in_error', { object: 'consent', record_id: consent, reason: 'Wrong member' })).rejects.toThrow();
    for (const [object, id] of [['consent', consent], ['referral_out', referral], ['partner_agreement', agreement], ['abn_notice', notice]] as const) {
      await actions.runAction(admin, 'mark_entered_in_error', { object, record_id: id, reason: 'Wrong member' });
      expect((await engine.listRecords(admin, object)).records.map((r) => r.id), object).not.toContain(id);
      expect((await engine.listRecords(admin, object, { inError: true })).records.find((r) => r.id === id), object).toMatchObject({ error_reason: 'Wrong member', error_by_name: 'Avery Quill' });
      await expect(engine.restoreRecord(admin, object, id), object).rejects.toThrow(/stays that way/);
    }
    expect((await engine.recordHistory(admin, 'referral_out', referral)).some((l: any) => l.summary === 'Marked as entered in error')).toBe(true);
    expect((await db.query(`select 1 from audit_log where record_id = $1 and summary = 'Marked as entered in error' and reason = 'Wrong member'`, [consent])).length).toBe(1);
  });

  it('opens a marked record to read with its uploaded paper, which is in no list and no Trash, comes back for nobody and is never deleted', async () => {
    const files = await import('../../src/modules/documents/files.js'); const library = await import('../../src/modules/documents/library.js'); const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const scan = async (name: string) => (await files.createDocumentFromBuffer(admin, Buffer.from(`ZZTEST ${name}`), { name: `${name}.txt`, mime: 'text/plain', memberId: member })).id;
    const paper = await scan('signed-paper'); const shared = await scan('shared-paper'); const plain = await scan('plain');
    const signed = async (document: string) => { const id = (await make('consent', { member_id: member, type: 'services', title: 'Paper', document_id: document })).id; await db.query(`update o_consent set signed_on = $2, status = 'active' where id = $1`, [id, today]); return id; };
    const wrong = await signed(paper); const both = await signed(shared); await signed(shared);
    // Before it is marked: the uploaded paper of a signed consent stays, whichever way somebody tries. Another file goes to the Trash as before.
    for (const way of [() => files.trashDocument(admin, paper), () => engine.deleteRecord(admin, 'document', paper), () => files.updateDocument(admin, paper, { member_id: null }), () => files.unlinkDocument(admin, paper, 'member', member),
      () => files.addVersion(admin, paper, { sha256: 'x', size: 1, mime: 'text/plain', name: 'x.txt' }, null)]) await expect(way()).rejects.toThrow(/signed or finished, so it stays/);
    await files.trashDocument(admin, plain); await files.restoreDocument(admin, plain);
    await actions.runAction(admin, 'mark_entered_in_error', { object: 'consent', record_id: wrong, reason: 'Wrong member' }); await actions.runAction(admin, 'mark_entered_in_error', { object: 'consent', record_id: both, reason: 'Wrong member' });
    const list = async (trash: boolean) => (await files.listDocuments(admin, { memberId: member, trash })).documents.map((d) => d.id);
    expect(await list(true)).not.toContain(paper); expect(await list(false)).not.toContain(paper); expect((await engine.listRecords(admin, 'document', { deleted: true })).records.map((r) => r.id)).not.toContain(paper);
    // A paper that a good record uses too stays where it is.
    expect(await list(false)).toContain(shared);
    const seen = await actions.runAction(admin, 'show_entered_in_error', { object: 'consent', record_id: wrong }) as { record: Record<string, unknown>; papers: Array<{ id: string }> };
    expect(seen.record).toMatchObject({ title: 'Paper', error_reason: 'Wrong member' }); expect(seen.papers.map((p) => p.id)).toEqual([paper]);
    expect((await files.getDocument(admin, paper, { deleted: true })).id).toBe(paper); await expect(files.getDocument(admin, paper)).rejects.toThrow();
    // Nobody who may not read consents reads the paper.
    const none = { ...admin, can: (p: string) => p !== 'consent.view' && admin.can(p) } as Ctx; await expect(files.getDocument(none, paper, { deleted: true })).rejects.toThrow(); await expect(actions.runAction(none, 'show_entered_in_error', { object: 'consent', record_id: wrong })).rejects.toThrow();
    await expect(files.restoreDocument(admin, paper)).rejects.toThrow(/stays with it/); await expect(engine.restoreRecord(admin, 'document', paper)).rejects.toThrow(/stays that way/);
    await db.query(`update o_document set deleted_at = deleted_at - interval '400 days' where id = $1`, [paper]); await expect(library.purgeDocument(admin, paper)).rejects.toThrow(/never deleted/);
    // A paper that had reached the Trash before is not deleted for good either.
    const late = await scan('late'); const unsigned = (await make('consent', { member_id: member, type: 'services', title: 'Late', document_id: late })).id; await files.trashDocument(admin, late); await db.query(`update o_consent set signed_on = $2, status = 'active' where id = $1`, [unsigned, today]); await db.query(`update o_document set deleted_at = deleted_at - interval '400 days' where id = $1`, [late]); await expect(library.purgeDocument(admin, late)).rejects.toThrow(/signed or finished/);
    await expect(engine.updateRecord(admin, 'consent', wrong, { notes: 'x' })).rejects.toThrow();
  });
});
