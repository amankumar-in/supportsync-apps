// Legal holds and the retention schedule with fictional people: what a hold covers, what it stops, and how long the schedule keeps a record.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Legal holds and retention', () => {
  let f: Fixture; let k: typeof import('../../src/modules/compliance/keeping.js'); let program: typeof import('../../src/modules/compliance/program.js'); let officer: Ctx; let backup: Ctx; let worker: Ctx;
  let member: string; let other: string; let episode: string; let second: string;
  const make = async (object: string, input: Record<string, unknown>) => (await f.engine.createRecord(officer, object, input, { system: true, skipHooks: true })).id;
  const hold = (input: Record<string, unknown>) => program.placeHold(officer, { matter: 'ZZTEST matter', ordered_by: 'ZZTEST Counsel', reason: 'Lawsuit', ...input });
  const release = (id: string) => f.steps(officer, 'legal_hold', id, 'release', { reason: 'Settled' });
  const rule = async (record_class: string) => (await f.db.query<{ id: string }>(`select id from o_retention_rule where agency_id = $1 and record_class = $2 and deleted_at is null`, [f.agencyId, record_class]))[0]!.id;
  const file = async (links: Array<{ object: string; recordId: string }>) => (await (await import('../../src/modules/documents/files.js')).createDocumentFromBuffer(officer, Buffer.from(`ZZTEST ${Math.random()}`), { name: 'ZZTEST.txt', mime: 'text/plain', links })).id;
  beforeAll(async () => {
    f = await (await import('./fixture.js')).fixture(url!); k = await import('../../src/modules/compliance/keeping.js'); program = await import('../../src/modules/compliance/program.js'); ({ officer, backup, worker, member } = f);
    other = await make('member', { first_name: 'Zztest', last_name: 'Other', date_of_birth: '1980-01-01' });
    const p = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); episode = await make('episode', { member_id: member, program_id: p, status: 'open' }); second = await make('episode', { member_id: member, program_id: p, status: 'closed' });
    await k.ensureRetention(f.agencyId); await k.ensureRetention(f.agencyId);
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('covers a member, an Episode, dates or the whole agency, and says which hold keeps what', async () => {
    const inEpisode = await make('allergy', { member_id: member, allergen: 'ZZTEST' }); const task = await make('task', { subject: 'ZZTEST', member_id: member, episode_id: episode }); const elsewhere = await make('task', { subject: 'ZZTEST', member_id: member, episode_id: second }); const theirs = await make('allergy', { member_id: other, allergen: 'ZZTEST' });
    const h = await hold({ scope: 'episode', episode_id: episode }); expect(h).toMatchObject({ member_id: member, status: 'active' });
    const held = await k.heldIds(f.agencyId, 'task', [task, elsewhere]); expect([...held.keys()]).toEqual([task]); expect(held.get(task)).toEqual([{ id: h.id, number: h.number }]);
    // A record of the member without an Episode counts as held; another member's does not.
    expect([...(await k.heldIds(f.agencyId, 'allergy', [inEpisode, theirs])).keys()]).toEqual([inEpisode]); expect((await k.heldIds(f.agencyId, 'episode', [episode, second])).size).toBe(1);
    await release(h.id); expect((await k.heldIds(f.agencyId, 'task', [task])).size).toBe(0);
    const dated = await hold({ scope: 'agency', from_on: '2026-01-01', to_on: '2026-06-30' }); const early = await make('grievance', { member_id: other, received_on: '2026-03-01', kind: 'grievance', category: 'other', own_words: 'ZZTEST', method: 'mail' }); const late = await make('grievance', { member_id: other, received_on: '2026-12-01', kind: 'grievance', category: 'other', own_words: 'ZZTEST', method: 'mail' });
    expect([...(await k.heldIds(f.agencyId, 'grievance', [early, late])).keys()]).toEqual([early]); expect(await k.heldAbout(f.agencyId, { memberId: other, day: '2026-05-01T18:00:00Z' })).toHaveLength(1); expect(await k.heldAbout(f.agencyId, { memberId: other, day: '2026-08-01T18:00:00Z' })).toHaveLength(0);
    await release(dated.id);
    const doc = await file([{ object: 'member', recordId: other }]); const own = await file([]); const all = await hold({ scope: 'agency' }); expect((await k.heldIds(f.agencyId, 'document', [doc, own])).size).toBe(2);
    await expect.poll(async () => (await f.get('legal_hold', all.id)).record_count).toBeGreaterThan(5); expect((await program.heldCounts(f.agencyId, all.id)).find((x) => x.object === 'document')?.records).toBeGreaterThanOrEqual(2);
    await release(all.id);
  });

  it('asks for what a hold needs and never lets it shrink', async () => {
    await expect(hold({ scope: 'member' })).rejects.toThrow('Member is required.'); await expect(hold({ scope: 'episode' })).rejects.toThrow('Episode is required.'); await expect(hold({ scope: 'episode', episode_id: episode, member_id: other })).rejects.toThrow(/another member/);
    await expect(hold({ scope: 'agency', from_on: '2026-02-01', to_on: '2026-01-01' })).rejects.toThrow(/after/); await expect(program.placeHold(worker, { matter: 'x', ordered_by: 'x', reason: 'x', scope: 'agency' })).rejects.toThrow(/cannot place/);
    const h = await hold({ scope: 'member', member_id: member }); await f.engine.updateRecord(officer, 'legal_hold', h.id, { matter: 'ZZTEST new name' }); await expect(f.engine.updateRecord(officer, 'legal_hold', h.id, { from_on: '2026-01-01' })).rejects.toThrow(/You can’t change which records a hold covers/); await expect(f.engine.updateRecord(officer, 'legal_hold', h.id, { member_id: other })).rejects.toThrow(/You can’t change which records a hold covers/);
    await release(h.id); await expect(f.engine.updateRecord(officer, 'legal_hold', h.id, { matter: 'x' })).rejects.toThrow(/closed/);
  });

  it('stops every way of deleting, and tells only those who may know that it is a hold', async () => {
    const files = await import('../../src/modules/documents/files.js'); const doc = await file([{ object: 'member', recordId: other }]); const h = await hold({ scope: 'member', member_id: other });
    await expect(f.engine.deleteRecord(officer, 'member', other, { system: true })).rejects.toThrow(`legal hold ${String(h.number)}`); await expect(f.engine.deleteRecord(worker, 'member', other, { system: true })).rejects.toThrow('This record cannot be deleted. Ask your Privacy Officer.');
    await expect(files.trashDocument(backup, doc)).rejects.toThrow(/legal hold LH/); await expect(files.unlinkDocument(backup, doc, 'member', other)).rejects.toThrow(/legal hold LH/);
    await release(h.id); await files.trashDocument(backup, doc);
  });

  it('holds a folder with everything inside it, and lets nothing leave it', async () => {
    const files = await import('../../src/modules/documents/files.js'); const folder = async (name: string, parent?: string) => make('document_folder', { name, parent_id: parent ?? null }); const top = await folder('ZZTEST case file'); const inner = await folder('ZZTEST letters', top); const away = await folder('ZZTEST other');
    const inside = await file([]); const outside = await file([]); await files.updateDocument(backup, inside, { folder_id: inner }); await files.updateDocument(backup, outside, { folder_id: away });
    await expect(hold({ scope: 'folder' })).rejects.toThrow('Folder is required.'); const h = await hold({ scope: 'folder', folder_id: top });
    expect([...(await k.heldIds(f.agencyId, 'document', [inside, outside])).keys()]).toEqual([inside]); expect((await k.heldIds(f.agencyId, 'member', [member])).size).toBe(0); expect(await k.heldAbout(f.agencyId, { memberId: member })).toEqual([]);
    await expect(files.trashDocument(backup, inside)).rejects.toThrow(/legal hold LH/); await expect(files.updateDocument(backup, inside, { folder_id: away })).rejects.toThrow(/must stay there/); await expect(files.updateDocument(backup, inside, { folder_id: null })).rejects.toThrow(/must stay there/); await expect(f.engine.updateRecord(backup, 'document_folder', inner, { parent_id: away })).rejects.toThrow(/must stay there/);
    // Inside the held folder, and with the whole folder, everything can still be put in order.
    await files.updateDocument(backup, inside, { folder_id: top }); await f.engine.updateRecord(backup, 'document_folder', top, { parent_id: away }); expect((await k.heldIds(f.agencyId, 'document', [inside])).size).toBe(1);
    await release(h.id); await files.updateDocument(backup, inside, { folder_id: null });
  });

  it('starts with seven types of records, none confirmed, and keeps everything until each line is approved', async () => {
    const lines = await f.db.query<{ record_class: string; period: string; status: string }>(`select record_class, period, status from o_retention_rule where agency_id = $1 and deleted_at is null order by created_at, record_class`, [f.agencyId]);
    expect(Object.fromEntries(lines.map((l) => [l.record_class, l.period]))).toEqual({ member_service: '10 years', billing: '10 years', audit_disclosure: '6 years', compliance: '6 years', operational_log: '13 months', reference: 'Permanently', transient: '30 days' }); expect(new Set(lines.map((l) => l.status))).toEqual(new Set(['unconfirmed']));
    const doc = await file([{ object: 'member', recordId: member }]); expect(await k.keeping(officer, 'document', doc)).toMatchObject({ kept: true, why: 'not_approved' }); const { trashDocument } = await import('../../src/modules/documents/files.js'); await trashDocument(backup, doc);
    const lib = await import('../../src/modules/documents/library.js'); await expect(lib.purgeDocument(backup, doc)).rejects.toThrow(/until the retention schedule is approved/); expect(await k.keeping(officer, 'document', await file([]))).toMatchObject({ kept: false });
    await expect(f.engine.updateRecord(officer, 'retention_rule', await rule('compliance'), { keep_for: 1 })).rejects.toThrow(/Use Change retention period/);
  });

  it('a change of a period keeps the old one, the new one and the reason, and another person approves it with the signed page', async () => {
    const id = await rule('member_service'); const page = await file([{ object: 'retention_rule', recordId: id }]);
    const changed = await f.steps(officer, 'retention_rule', id, 'change', { keep_unit: 'years', keep_for: 12, counted_from: 'Date of service', minor_age: 19, requirement_source: 'ZZTEST contract', reason: 'The contract asks for more.' });
    expect(changed).toMatchObject({ period: '12 years', status: 'unconfirmed' }); expect((changed.steps as Array<{ note: string }>).at(-1)!.note).toBe('From 10 years to 12 years. The contract asks for more.');
    await expect(f.steps(officer, 'retention_rule', id, 'approve', { file: page })).rejects.toThrow(/not open/); await expect(f.steps(worker, 'retention_rule', id, 'approve', { file: page })).rejects.toThrow(); await expect(f.steps(backup, 'retention_rule', id, 'approve', {})).rejects.toThrow('Signed approval is required.');
    expect(await f.steps(backup, 'retention_rule', id, 'approve', { file: page })).toMatchObject({ status: 'approved', approved_by: backup.user.id, approval_file_id: page });
    const term = await f.steps(officer, 'retention_rule', id, 'term', { name: 'ZZTEST County', keep_unit: 'years', keep_for: 15, source: 'Exhibit E' }); expect(term.status).toBe('unconfirmed'); await f.steps(backup, 'retention_rule', id, 'approve', { file: page });
    const { GUARDED_STEPS } = await import('../../src/modules/security/signing.js'); expect(GUARDED_STEPS.has('legal_hold:release') && GUARDED_STEPS.has('retention_rule:change')).toBe(true);
  });

  it('takes the longest period, from the latest of service, contract end and audit, and says which one decided', async () => {
    f.setNow('2026-12-24T18:00:00Z'); await f.steps(officer, 'retention_rule', await rule('member_service'), 'review', { note: 'After the holds' });
    const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const contract = await make('payer_contract', { name: 'ZZTEST', payer_id: payer, effective_from: '2010-01-01' }); await make('coverage', { member_id: other, payer_id: payer, status: 'active' });
    const old = async (who: string) => { const id = await make('allergy', { member_id: who, allergen: 'ZZTEST' }); await f.db.query(`update o_allergy set created_at = '2005-03-01T18:00:00Z', updated_at = '2005-03-01T18:00:00Z' where id = $1`, [id]); return id; };
    const a = await old(other); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, why: 'contract' });
    await f.db.query(`update o_payer_contract set effective_to = '2012-06-30' where id = $1`, [contract]); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, why: 'period', until: '2027-06-30', rule: { name: 'ZZTEST County', period: '15 years', source: 'Exhibit E' } });
    const id = await rule('member_service'); const [t] = (await f.get('retention_rule', id)).terms as Array<{ id: string }>; await f.steps(backup, 'retention_rule', id, 'remove_term', { term: t!.id, reason: 'Ended' }); await f.steps(officer, 'retention_rule', id, 'approve', { file: await file([]) });
    expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: false, until: '2024-06-30' });
    await make('plan_requirement', { payer_id: payer, source: 'ZZTEST manual', grievances: 'plan', retention_years: 20 }); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, until: '2032-06-30', rule: { name: 'ZZTEST Plan', period: '20 years' } }); await f.db.query(`delete from o_plan_requirement where payer_id = $1`, [payer]);
    await f.steps(officer, 'retention_rule', id, 'audit', { audit_open: true, note: 'ZZTEST state audit' }); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, why: 'audit' });
    await f.steps(officer, 'retention_rule', id, 'audit', { audit_open: false, audit_completed_on: '2020-01-31', note: 'Done' }); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, until: '2032-01-31' }); await expect(f.steps(officer, 'retention_rule', id, 'audit', { audit_open: false, note: 'x' })).rejects.toThrow(/earlier/);
    // A child's record waits until the age on the line, when that is later than the period.
    await f.db.query(`update o_retention_rule set audit_completed_on = null, keep_for = 1 where id = $1`, [id]); const child = await make('member', { first_name: 'Zztest', last_name: 'Child', date_of_birth: '2010-05-04' }); const c = await make('allergy', { member_id: child, allergen: 'ZZTEST' }); expect(await k.keeping(officer, 'allergy', c)).toMatchObject({ until: '2029-05-04' });
  });

  it('after a release waits for the next review of the schedule', async () => {
    const a = await make('allergy', { member_id: other, allergen: 'ZZTEST' }); await f.db.query(`update o_allergy set created_at = '2005-03-01T18:00:00Z' where id = $1`, [a]); expect((await k.keeping(officer, 'allergy', a)).kept).toBe(false);
    const h = await hold({ scope: 'member', member_id: other }); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, why: 'hold' }); await release(h.id); expect(await k.keeping(officer, 'allergy', a)).toMatchObject({ kept: true, why: 'after_hold' });
    f.setNow('2026-12-29T18:00:00Z'); await f.steps(officer, 'retention_rule', await rule('member_service'), 'review', { note: 'Yearly review' }); expect((await k.keeping(officer, 'allergy', a)).kept).toBe(false);
  });
});
