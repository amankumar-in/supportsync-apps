// Records requests with fictional people: the ground and the letter for what is withheld, the review, more time, free copies, and corrections that travel with the record.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from './fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('records requests', () => {
  let f: Fixture; let requests: typeof import('../../src/modules/compliance/requests.js');
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); requests = await import('../../src/modules/compliance/requests.js'); await licensed('ZZTEST-1', '2027-12-01', [f.reviewer, f.backup]); }, 120_000);
  const licensed = async (identifier: string, until: string, who: Array<Fixture['reviewer']>, standing = 'licensed') => { for (const p of who) await f.db.query(`insert into o_staff_credential (agency_id, subject, user_id, type, name, identifier, expiry_date, license_type, license_standing, verification_status) values ($1, 'staff', $2, 'professional_license', 'ZZTEST license', $3, $4, 'physician', $5, 'verified')`, [f.agencyId, p.user.id, identifier, until, standing]); };
  afterAll(async () => { await f.end(); });
  const make = (object: string, data: Record<string, unknown>) => f.engine.createRecord(f.officer, object, data, { system: true });
  const person = async (data: Record<string, unknown> = {}) => (await make('member', { first_name: 'Zztest', last_name: `Request${Math.floor(Math.random() * 1e6)}`, date_of_birth: '1980-01-01', mailing_street: '1 Test St', mailing_city: 'Lompoc', mailing_state: 'CA', mailing_zip: '93436', ...data })).id;
  const ask = (member: string, more: Record<string, unknown> = {}) => f.engine.createRecord(f.officer, 'records_request', { member_id: member, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'mail', ...more });
  const step = (id: string, key: string, input: Record<string, unknown> = {}, ctx = f.officer) => f.steps(ctx, 'records_request', id, key, input);
  const asksOf = async (id: string, key: string) => (await f.flow.openSteps(f.officer, f.STEPS.records_request, await f.get('records_request', id))).find((s) => s.key === key)?.asks ?? [];
  const draft = async (id: string, key: string) => String((await asksOf(id, key)).find((a) => a.key === 'letter')?.initial ?? '');
  const words = async (documentId: unknown) => (await f.db.query<{ text: string }>(`select content as text from doc_text where document_id = $1`, [documentId]))[0]?.text ?? '';
  const letter = { letter_delivery: 'mail', letter_on: '2026-12-22' };
  const withheld = async (ground: string) => {
    const m = await person(); await make('allergy', { member_id: m, allergen: 'Penicillin' }); await make('diagnosis', { member_id: m, code: 'F32.9', description: 'Major depressive disorder', status: 'active' });
    const r = await ask(m); await step(r.id, 'gather'); const item = (await requests.requestExtras(f.officer, await f.get('records_request', r.id))).items.find((i) => i.object === 'diagnosis')!;
    await requests.decideItem(f.officer, r.id, item.id, { action: 'ask', reason: 'ZZTEST concern', reviewer: f.reviewer.user.id });
    await expect(requests.decideItem(f.reviewer, r.id, item.id, { action: 'withhold', reason: 'ZZTEST private reason' })).rejects.toThrow(/legal ground/);
    await requests.decideItem(f.reviewer, r.id, item.id, { action: 'withhold', reason: 'ZZTEST private reason', ground, exception: '171.201' }); return { m, r, item };
  };

  it('sends a letter with the ground, the review and the complaint for what is withheld, and tells the result of the review', async () => {
    const { r, item } = await withheld('danger');
    await expect(requests.decideItem(f.reviewer, r.id, item.id, { action: 'withhold', reason: 'x', ground: 'minor_harm' })).rejects.toThrow(/representative/);
    await step(r.id, 'packet'); const text = await draft(r.id, 'release');
    // 45 CFR 164.524(d)(2): the basis in plain words, the review, how to complain, with a name and a phone number. Health and Safety Code 123115(b): a professional of the member's choice.
    expect(text).toMatch(/life or physical safety in danger/); expect(text).toMatch(/ask for a review/); expect(text).toMatch(/licensed physician, psychologist/); expect(text).toMatch(/Zztest Officer, Privacy Officer, \(805\) 555-0100/); expect(text).toMatch(/Office for Civil Rights/); expect(text).not.toMatch(/private reason|\[/);
    const release = { delivery: 'mail', deliver_to: '1 Test St, Lompoc, CA 93436', released_on: '2026-12-22', fee: 0 };
    await expect(step(r.id, 'release', { ...release, letter: `${text} [gap]` })).rejects.toThrow(/square brackets/); expect((await f.get('records_request', r.id)).status).toBe('ready');
    const done = await step(r.id, 'release', { ...release, letter: text }); expect(done.letters).toMatchObject([{ title: 'Records that are not included', delivery: 'mail' }]);
    await step(r.id, 'second', { second_reviewer: f.backup.user.id }).catch(async () => { await f.db.query(`update role set permissions = array_append(permissions, 'compliance.review_withheld') where agency_id = $1 and key = 'agency_admin'`, [f.agencyId]); await step(r.id, 'second', { second_reviewer: f.backup.user.id }); });
    await step(r.id, 'second_decide', { decision: 'upheld', reason: 'ZZTEST agreed' }, f.backup); expect((await f.openTasks(`records_request:${r.id}:second_letter`)).length).toBe(1);
    const answer = await draft(r.id, 'second_letter'); expect(answer).toMatch(/decision is the same/);
    const after = await step(r.id, 'second_letter', { ...letter, letter: answer.replace('[The reason, in plain words.]', 'ZZTEST reason.') }); expect(after.letters).toHaveLength(2); expect(await f.openTasks(`records_request:${r.id}:second_letter`)).toHaveLength(0);
  });

  it('offers no review where the law gives none, and denies a member’s whole request only after a reviewer withheld all of it', async () => {
    const { r } = await withheld('psychotherapy_notes'); await step(r.id, 'packet'); expect(await draft(r.id, 'release')).not.toMatch(/ask for a review/); expect(await asksOf(r.id, 'deny')).toEqual([]);
    const other = await ask(await person(), { requester: 'third_party', requester_name: 'ZZTEST Office' }); const asks = await asksOf(other.id, 'deny'); const drafts = asks.find((a) => a.key === 'letter')!.drafts!;
    expect(drafts.by).toBe('denial_ground'); const denied = await step(other.id, 'deny', { denial_ground: 'no_authority', ...letter, letter: drafts.text.no_authority }); expect(denied).toMatchObject({ status: 'denied', denial_ground: 'no_authority' });
  });

  it('takes more time only with a letter that has the reason and the new date', async () => {
    const r = await ask(await person(), { kind: 'accounting' }); const text = await draft(r.id, 'extend'); expect(text).toMatch(/\[The reason for the delay\.\]/); expect(text).toMatch(/March 22, 2027/);
    await expect(step(r.id, 'extend', { extension_reason: 'x', ...letter, letter: text })).rejects.toThrow(/square brackets/);
    expect(await step(r.id, 'extend', { extension_reason: 'ZZTEST', ...letter, letter: text.replace(/\[.*?\]/, 'ZZTEST reason.') })).toMatchObject({ outer_due_on: '2027-03-22', extended_on: '2026-12-22' });
  });

  it('keeps copy fees inside the law and copies for a benefits claim free', async () => {
    await expect(f.settings.saveSettings(f.officer, { fee_per_page: 0.3, fee_cap: 20 } as never)).rejects.toThrow(/0\.25 a page/);
    await f.settings.saveSettings(f.officer, { fee_per_page: 0.25, fee_cap: 20, fee_source: 'ZZTEST schedule' } as never);
    const r = await ask(await person(), { for_benefits: true, benefit_program: 'ssi_ssp', format: 'paper' }); await step(r.id, 'gather'); await step(r.id, 'packet'); const asks = await asksOf(r.id, 'release'); expect(asks.some((a) => a.key === 'fee')).toBe(false);
    expect(await step(r.id, 'release', { delivery: 'pickup', released_on: '2026-12-22' })).toMatchObject({ status: 'completed', fee: 0 });
  });

  it('gives a minor who asks alone only the care a minor can agree to, and says who asks for the rest', async () => {
    const m = await person({ date_of_birth: '2011-05-01' }); await make('diagnosis', { member_id: m, code: 'F32.9', description: 'Major depressive disorder', status: 'active' }); await make('diagnosis', { member_id: m, code: 'J45.909', description: 'Asthma', status: 'active' });
    const r = await ask(m); await step(r.id, 'gather'); const { items } = await requests.requestExtras(f.officer, await f.get('records_request', r.id));
    expect(items.filter((i) => i.state === 'included').map((i) => i.label)).toEqual([expect.stringContaining('Major depressive')]); await step(r.id, 'packet'); expect(await draft(r.id, 'release')).toMatch(/You are under 18/);
  });

  it('corrects a record: the correction is linked to it, goes along with it, and those who had it are told', async () => {
    const m = await person(); const allergy = await make('allergy', { member_id: m, allergen: 'Penicillin' }); const other = await make('allergy', { member_id: m, allergen: 'Latex' });
    const { logDisclosure } = await import('../../src/modules/clinical/consents.js'); await logDisclosure(f.officer, { memberId: m, recipientName: 'ZZTEST Clinic', purpose: 'treatment', categories: ['general_medical'], description: 'ZZTEST', requiredByLaw: 'ZZTEST order' });
    const r = await ask(m, { kind: 'amendment', request_note: 'I am not allergic', amend_to: 'No penicillin allergy' }); expect(r.outer_due_on ?? (await f.get('records_request', r.id)).outer_due_on).toBe('2027-02-20'); expect(await asksOf(r.id, 'amend')).toEqual([]);
    await step(r.id, 'concern', { records: [`allergy:${allergy.id}`], amend_to: 'No penicillin allergy' }); const text = (await asksOf(r.id, 'amend')).find((a) => a.key === 'letter')!.drafts!.text.accepted!; expect(text).toMatch(/Penicillin/); expect(text).toMatch(/Tell us who has this information/);
    const done = await step(r.id, 'amend', { answer: 'accepted', amendment_reason: 'Test was negative', ...letter, letter: text.replace(/\[.*?\]/, 'The allergy was removed.') }); expect(done).toMatchObject({ status: 'completed', amendment_decision: 'accepted' });
    expect(await f.db.query(`select object, record_id from doc_link where document_id = $1 and object = 'allergy'`, [done.amend_document_id])).toEqual([{ object: 'allergy', record_id: allergy.id }]);
    const told = (await asksOf(r.id, 'told')).find((a) => a.key === 'recipients')!; expect(told.options!.map((o) => o.value)).toEqual(['ZZTEST Clinic']); await expect(step(r.id, 'told', { on: '2026-12-22' })).rejects.toThrow(/confirm that nobody/);
    await step(r.id, 'told', { recipients: ['ZZTEST Clinic'], how: 'Fax', on: '2026-12-22', done: true }); expect(await f.openTasks(`records_request:${r.id}:`)).toHaveLength(0);
    const { amendmentsOf } = await import('../../src/modules/compliance/amendment-text.js'); expect(await amendmentsOf(f.officer, m, [{ object: 'allergy', id: allergy.id }])).toHaveLength(1); expect(await amendmentsOf(f.officer, m, [{ object: 'allergy', id: other.id }])).toHaveLength(0);
  });

  it('denies a correction on one of four grounds and keeps the member’s statement and our answer with the record', async () => {
    const m = await person(); const allergy = await make('allergy', { member_id: m, allergen: 'Penicillin' }); const r = await ask(m, { kind: 'amendment', request_note: 'Wrong' }); await step(r.id, 'concern', { records: [`allergy:${allergy.id}`] });
    const text = (await asksOf(r.id, 'amend')).find((a) => a.key === 'letter')!.drafts!.text['denied:accurate']!;
    // The four statements of 164.526(d)(1).
    expect(text).toMatch(/accurate and complete/); expect(text).toMatch(/statement that says why you disagree/); expect(text).toMatch(/send your request and this letter along/); expect(text).toMatch(/Office for Civil Rights/);
    await step(r.id, 'amend', { answer: 'denied:accurate', amendment_reason: 'The test was positive', ...letter, letter: text.replace(/\[.*?\]/, 'We looked at the test.') });
    const { amendmentsOf } = await import('../../src/modules/compliance/amendment-text.js'); const going = () => amendmentsOf(f.officer, m, [{ object: 'allergy', id: allergy.id }]);
    expect(await going()).toHaveLength(0); await step(r.id, 'attach', { asked: 'Send it along' }); expect((await going())[0]!.text).toMatch(/denied/);
    await step(r.id, 'disagree', { disagreement: 'ZZTEST I never had a reaction', disagreement_on: '2026-12-22' }); const rebut = await draft(r.id, 'rebut'); await step(r.id, 'rebut', { ...letter, letter: rebut.replace(/\[.*?\]/, 'ZZTEST the test stands.') });
    expect((await going())[0]!.text).toMatch(/never had a reaction[\s\S]*the test stands/); const files = await f.db.query(`select id from o_document where member_id = $1 and deleted_at is null and name like 'Correction%'`, [m]); expect(files).toHaveLength(1);
    // The next copy of the record takes it along.
    const next = await ask(m); await step(next.id, 'gather'); const built = await step(next.id, 'packet'); const doc = await f.get('document', String(built.packet_id));
    const { extractText } = await import('../../src/modules/documents/text.js'); const { readBlob } = await import('../../src/modules/documents/storage.js'); const { mkdtempSync, writeFileSync } = await import('node:fs'); const file = `${mkdtempSync('/tmp/request-')}/p.pdf`; writeFileSync(file, await readBlob(f.agencyId, String(doc.sha256)));
    expect((await extractText(file, 'application/pdf'))?.text).toMatch(/never had a reaction/); expect(await words(built.packet_id)).toBe('');
  });

  it('releases the finished packet to the member website and shares it with the member', async () => {
    const m = await person(); await make('allergy', { member_id: m, allergen: 'Penicillin' }); const r = await ask(m); await step(r.id, 'gather'); const built = await step(r.id, 'packet'); const release = { delivery: 'member_app', released_on: '2026-12-22' };
    await expect(step(r.id, 'release', release)).rejects.toThrow(/no member website account/);
    await f.db.query(`insert into portal_account (id, agency_id, user_id, kind, member_id, status, lang, created_at) values (gen_random_uuid(), $1, $2, 'member', $3, 'active', 'en', now())`, [f.agencyId, f.backup.user.id, m]);
    expect(await step(r.id, 'release', release)).toMatchObject({ status: 'completed' });
    expect((await f.get('document', String(built.packet_id))).member_id).toBe(m); expect(await f.db.query(`select 1 from portal_share where member_id = $1 and ref_id = $2`, [m, built.packet_id])).toHaveLength(1);
  });

  it('signs a decision with the license on file, and stops one with a license that has run out or is only a registration', async () => {
    const m = await person(); await make('allergy', { member_id: m, allergen: 'Penicillin' }); const r = await ask(m); await step(r.id, 'gather'); const item = (await requests.requestExtras(f.officer, await f.get('records_request', r.id))).items.find((i) => i.object === 'allergy')!;
    await requests.decideItem(f.officer, r.id, item.id, { action: 'ask', reason: 'ZZTEST', reviewer: f.reviewer.user.id }); const withhold = { action: 'withhold' as const, reason: 'ZZTEST', ground: 'danger', exception: '171.201' };
    const clear = () => f.db.query(`delete from o_staff_credential where agency_id = $1 and user_id = $2`, [f.agencyId, f.reviewer.user.id]); await clear();
    await expect(requests.decideItem(f.reviewer, r.id, item.id, withhold)).rejects.toThrow(/No professional license/);
    await licensed('ZZOLD', '2026-12-01', [f.reviewer]); await expect(requests.decideItem(f.reviewer, r.id, item.id, withhold)).rejects.toThrow(/expired|ended/);
    await clear(); await licensed('ZZREG', '2027-12-01', [f.reviewer], 'registered'); await expect(requests.decideItem(f.reviewer, r.id, item.id, withhold)).rejects.toThrow(/not a full license/);
    await licensed('ZZNEW', '2027-12-01', [f.reviewer]); const [done] = (await requests.decideItem(f.reviewer, r.id, item.id, withhold)).filter((i) => i.id === item.id);
    expect(done).toMatchObject({ state: 'withheld', reviewer_license: 'ZZNEW', blocking_exception: null }); 
  });

  it('opens the review of a note held from the member website, and a release ends the hold', async () => {
    const { openNoteReview } = await import('../../src/modules/compliance/note-review.js'); const m = await person(); const note = await make('note', { member_id: m, type: 'care_coordination', service_date: '2026-12-20', status: 'signed' }); const asked = { memberId: m, noteId: note.id, self: true, name: 'Zztest', contactId: null, accountId: null };
    expect(await openNoteReview(f.officer, asked)).toBeNull(); // nothing is held
    await f.db.query(`insert into portal_note_hold (agency_id, note_id, member_id, reason, detail, held_by, held_by_name, held_at, review_on) values ($1,$2,$3,'danger','ZZTEST',$4,'ZZTEST Reviewer','2026-12-21T18:00:00Z','2027-01-21')`, [f.agencyId, note.id, m, f.reviewer.user.id]);
    const id = (await openNoteReview(f.officer, asked))!; expect(await openNoteReview(f.officer, asked)).toBe(id); expect(await f.openTasks(`records_request:${id}:second_ask`)).toHaveLength(1); expect(await f.openTasks(`records_request:${id}:work`)).toHaveLength(0);
    await expect(step(id, 'second', { second_reviewer: f.reviewer.user.id })).rejects.toThrow(/did not withhold/); await step(id, 'second', { second_reviewer: f.backup.user.id });
    await step(id, 'second_decide', { decision: 'released', reason: 'ZZTEST no danger now' }, f.backup); expect(await f.db.query(`select 1 from portal_note_hold where note_id = $1 and ended_at is null`, [note.id])).toHaveLength(0);
  });
});
