// The records packet with fictional people: nothing about a member is forgotten, and nothing private reaches anyone but the member.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from './fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('records packet', () => {
  let f: Fixture; let packet: typeof import('../../src/modules/compliance/packet.js'); let sources: typeof import('../../src/modules/compliance/packet-sources.js');
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); packet = await import('../../src/modules/compliance/packet.js'); sources = await import('../../src/modules/compliance/packet-sources.js'); }, 120_000);
  afterAll(async () => { await f.end(); });
  const make = (object: string, data: Record<string, unknown>) => f.engine.createRecord(f.officer, object, data, { system: true });
  /** Signed on paper before the scan was asked for. */
  const consent = (data: Record<string, unknown>) => f.engine.createRecord(f.officer, 'consent', { status: 'active', ...data }, { system: true, skipHooks: true });
  const person = async (data: Record<string, unknown> = {}) => (await make('member', { first_name: 'Zztest', last_name: `Packet${Math.floor(Math.random() * 1e6)}`, date_of_birth: '1980-01-01', ...data })).id;
  const ask = (member: string, more: Record<string, unknown> = {}) => f.engine.createRecord(f.officer, 'records_request', { member_id: member, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'mail', ...more });
  const gathered = async (id: string) => { await f.steps(f.officer, 'records_request', id, 'gather'); return packet.itemsOf(f.officer, id); };
  const wordsOf = async (id: string) => {
    const [{ extractText }, { readBlob }, { mkdtempSync, writeFileSync }] = await Promise.all([import('../../src/modules/documents/text.js'), import('../../src/modules/documents/storage.js'), import('node:fs')]);
    const r = await f.get('records_request', id); const doc = await f.get('document', String(r.packet_id)); const file = `${mkdtempSync('/tmp/packet-')}/packet.pdf`;
    writeFileSync(file, await readBlob(f.agencyId, String(doc.sha256))); return (await extractText(file, 'application/pdf'))?.text ?? '';
  };

  it('has a place, or a reason, for every record type about a member', async () => {
    const { allObjects } = await import('../../src/platform/registry.js');
    const about = allObjects().filter((o) => o.fields.some((x) => x.key === 'member_id')).map((o) => o.key).concat('member'); const known = new Set([...sources.SOURCES.map((s) => s.object), ...Object.keys(sources.NOT_RECORDS)]);
    expect(about.filter((k) => !known.has(k))).toEqual([]);
    expect([...known].filter((k) => !about.includes(k))).toEqual([]); // no line for a type that is gone
    expect(sources.SOURCES.filter((s) => sources.NOT_RECORDS[s.object])).toEqual([]);
    const { getPicklist } = await import('../../src/platform/registry.js');
    expect(getPicklist('records_section')!.options.map((o) => o.value)).toEqual(sources.SECTIONS);
  });

  it('gives the member everything, also appointments, orders, history and restricted records', async () => {
    const m = await person(); const program = await make('program', { name: 'ZZTEST Program', code: `P${Date.now() % 1e6}`, type: 'ecm', status: 'active' });
    const secret = await make('episode', { member_id: m, program_id: program.id, stage: 'referral', sensitive: true });
    await make('health_history', { member_id: m, kind: 'procedure', name: 'Appendix removed', sensitive: false }); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); await make('authorization', { member_id: m, payer_id: payer.id, episode_id: secret.id, status: 'approved', start_date: '2026-12-01', end_date: '2027-06-01' });
    const calendar = await make('calendar', { name: 'ZZTEST Calendar', type: 'team' });
    await make('calendar_event', { title: 'Hidden title', kind: 'appointment', calendar_id: calendar.id, member_id: m, start_at: '2026-12-10T18:00:00Z', end_at: '2026-12-10T19:00:00Z', status: 'completed', location_type: 'phone' });
    const r = await ask(m); const items = await gathered(r.id);
    expect(items.every((i) => i.state === 'included')).toBe(true); expect(items.map((i) => i.object)).toEqual(expect.arrayContaining(['member', 'episode', 'authorization', 'health_history']));
    expect(items.find((i) => i.object === 'calendar_event')?.label).toBe('Appointments · 1');
    await f.steps(f.officer, 'records_request', r.id, 'packet'); const words = await wordsOf(r.id);
    expect(words).toContain('Appendix removed'); expect(words).toContain('Phone call'); expect(words).not.toContain('Hidden title');
    // A third party asking on another legal basis does not learn of the restricted episode by itself.
    const t = await ask(m, { requester: 'third_party', requester_name: 'ZZTEST Office' }); await f.steps(f.officer, 'records_request', t.id, 'basis', { legal_basis: 'ZZTEST order 5' }); const theirs = await gathered(t.id);
    expect(theirs.filter((i) => i.record_id === secret.id || i.object === 'authorization').map((i) => i.state)).toEqual(['left_out', 'left_out']);
  });

  it('sends the files of the member’s messages with the packet', async () => {
    const m = await person(); const svc = await import('../../src/modules/messaging/service.js'); const { keepFile } = await import('../../src/modules/messaging/files.js');
    const thread = await svc.createThread(f.officer, { memberId: m, person: { object: 'member', id: m }, subject: 'ZZTEST papers' });
    const file = await keepFile(f.agencyId, { name: 'ZZTEST sheet.csv', mime: 'text/csv', data: Buffer.from('a,b'), object: 'conversation', recordId: thread.id, uploadedBy: f.officer.user.id });
    await f.db.query(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, author_user_id, author_name, body, status, attachments, created_at) values ($1,$2,'out','secure','staff',$3,'ZZTEST Officer','Here it is.','sent',$4,now())`, [f.agencyId, thread.id, f.officer.user.id, JSON.stringify([file])]);
    const r = await ask(m); await gathered(r.id); const built = await packet.buildPacket(f.officer, await f.get('records_request', r.id), 'Zztest Packet');
    expect(built.extension).toBe('zip'); expect(Buffer.from(built.data).includes('ZZTEST sheet.csv')).toBe(true);
  });
  it('lists the resources shared with the member, once and with their names', async () => {
    const m = await person(); await make('resource_share', { member_id: m, items: [], summary: 'ZZTEST Harbor Pantry; ZZTEST Night Shelter', method: 'told', shared_at: '2026-12-11T18:00:00Z', shared_by: f.officer.user.id });
    const r = await ask(m); const items = await gathered(r.id); expect(items.filter((i) => i.object === 'resource_share').map((i) => i.label)).toEqual(['Shared resources · 1']);
    await f.steps(f.officer, 'records_request', r.id, 'packet'); const words = await wordsOf(r.id); expect(words).toContain('ZZTEST Harbor Pantry'); expect(words).toContain('Told in person or by phone');
  });

  it('gives a representative only what the contact on file allows, and never the confidential address', async () => {
    const m = await person({ street: '77 Quiet Lane', city: 'Lompoc', state: 'CA', zip: '93436', phone: '8055550177', confidential_address: true, confidential_phone: true, confidential_reason: 'ZZTEST reason', location_notes: 'Behind the 77 Quiet Lane gate' });
    await make('allergy', { member_id: m, allergen: 'Penicillin', reaction: 'Call 805-555-0177 or go to 77 Quiet Lane' }); await make('coverage', { member_id: m, member_number_text: '90000000A', effective_date: '2026-01-01', status: 'active' }).catch(() => null);
    const contact = await make('member_contact', { member_id: m, first_name: 'Zztest', last_name: 'Helper', relationship: 'friend', may_schedule: true, authority_basis: 'Health care power of attorney' });
    const r = await ask(m, { requester: 'representative', requester_name: 'Zztest Helper', contact_id: contact.id });
    expect((await gathered(r.id)).every((i) => i.state === 'hidden')).toBe(true); // may schedule only
    await f.engine.updateRecord(f.officer, 'member_contact', contact.id, { may_discuss: true }, { system: true }); const items = await gathered(r.id);
    expect(items.find((i) => i.object === 'allergy')?.state).toBe('included');
    await f.steps(f.officer, 'records_request', r.id, 'packet'); const words = await wordsOf(r.id);
    expect(words).toContain('Penicillin'); expect(words).not.toMatch(/Quiet Lane|555-?0177|ZZTEST reason/);
  });

  it('leaves out of a parent’s copy the care a minor can agree to alone, until a person decides', async () => {
    const m = await person({ date_of_birth: '2011-05-01' }); const parent = await make('member_contact', { member_id: m, first_name: 'Zztest', last_name: 'Parent', relationship: 'parent', is_guardian: true });
    await make('diagnosis', { member_id: m, code: 'F32.9', description: 'Major depressive disorder', status: 'active' }); await make('diagnosis', { member_id: m, code: 'J45.909', description: 'Asthma', status: 'active' });
    const r = await ask(m, { requester: 'representative', requester_name: 'Zztest Parent', contact_id: parent.id }); const items = await gathered(r.id); const of = (w: string) => items.find((i) => i.label.includes(w))!;
    expect(of('Asthma').state).toBe('included'); expect(of('Major depressive')).toMatchObject({ state: 'left_out', state_reason: expect.stringContaining('123115(a)(1)') });
    const { decideItem } = await import('../../src/modules/compliance/requests.js');
    await expect(decideItem(f.officer, r.id, of('Major depressive').id, { action: 'include' })).rejects.toThrow(/Explain why/);
    await f.steps(f.officer, 'records_request', r.id, 'packet'); expect(await wordsOf(r.id)).not.toMatch(/depress|left out|not included/i);
    await decideItem(f.officer, r.id, of('Major depressive').id, { action: 'include', reason: 'The parent agreed to this care' }); expect((await gathered(r.id)).find((i) => i.id === of('Major depressive').id)?.state).toBe('included');
  });

  it('never tells a parent of the permission a member of 12 to 17 gave alone, in the packet or in the list of disclosures', async () => {
    const m = await person({ date_of_birth: '2012-05-01' }); const parent = await make('member_contact', { member_id: m, first_name: 'Zztest', last_name: 'Parent', relationship: 'parent', is_guardian: true, authority_basis: 'Parent of a minor' });
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const { textToPdf } = await import('../../src/modules/documents/pdf.js');
    const file = await createDocumentFromBuffer(f.officer, await textToPdf({ title: 'ZZTEST', body: 'ZZTEST', agencyName: 'ZZTEST' }), { name: 'ZZTEST own paper.pdf', mime: 'application/pdf', memberId: m } as never);
    const own = await consent({ member_id: m, type: 'part2_own', choices: { SUD_PART2: 'Yes' }, signers: ['member'], signed_on: '2026-12-01', method: 'written', document_id: file.id });
    const alone = await consent({ member_id: m, type: 'release_of_information', recipient_name: 'ZZTEST Clinic', categories: ['general_medical'], signers: ['member'], signed_on: '2026-12-01', method: 'written' });
    const both = await consent({ member_id: m, type: 'telehealth_video', signers: ['representative'], signed_on: '2026-12-01', method: 'written', child_treatment: true });
    const rep = { requester: 'representative', requester_name: 'Zztest Parent', contact_id: parent.id }; const r = await ask(m, rep); const items = await gathered(r.id); const state = (id: string) => items.find((i) => i.record_id === id)?.state;
    expect([own.id, alone.id, file.id, both.id].map(state)).toEqual(['hidden', 'hidden', 'hidden', 'included']);
    const { decideItem } = await import('../../src/modules/compliance/requests.js'); await expect(decideItem(f.officer, r.id, items.find((i) => i.record_id === own.id)!.id, { action: 'include', reason: 'ZZTEST' })).rejects.toThrow(/cannot go to a representative/);
    await f.steps(f.officer, 'records_request', r.id, 'packet'); const words = await wordsOf(r.id); expect(words).toMatch(/Consent/); expect(words).not.toMatch(/own permission|own paper|substance use|not included/i);
    // The member's own copy says it all.
    const mine = await ask(m); expect((await gathered(mine.id)).find((i) => i.record_id === own.id)?.state).not.toBe('hidden');

    // The member website: the papers of the member's own request, and a permission given alone, are not in the parent's documents.
    const { onWebsite } = await import('../../src/modules/compliance/letters.js'); await f.steps(f.officer, 'records_request', mine.id, 'packet'); const own_ = await f.get('records_request', mine.id); await onWebsite(f.officer, own_, String(own_.packet_id));
    await f.db.query(`update o_document set sensitive = false where id = $1`, [own_.packet_id]); await onWebsite(f.officer, own_, String(file.id));
    const shared = await createDocumentFromBuffer(f.officer, await textToPdf({ title: 'ZZTEST', body: 'ZZTEST', agencyName: 'ZZTEST' }), { name: 'ZZTEST school letter.pdf', mime: 'application/pdf', memberId: m } as never); await (await import('../../src/modules/portal/sharing.js')).shareDocument(f.officer, m, String(shared.id));
    const { listDocuments } = await import('../../src/modules/portal/wired.js'); const today = '2026-12-22'; const member = { id: m, date_of_birth: '2012-05-01', is_minor_consent: false, safety_hold: false };
    const contact = { id: parent.id, member_id: m, is_guardian: true, may_discuss: true, may_schedule: true, may_receive_messages: true, may_sign: true, valid_from: null, valid_until: null, revoked_on: null, deleted: false };
    const grant = { id: 'g', member_id: m, contact_id: parent.id, account_id: 'a', scopes: ['documents'], basis: 'guardian', starts_on: null, expires_on: null, revoked_at: null };
    const see = async (viewer: object, self: boolean) => (await listDocuments({ agency: f.officer.agency, member, viewer, self, account: null, today, preview: true } as never)).documents.map((d) => String(d.name));
    expect(await see({ kind: 'helper', accountId: 'a', grant, contact }, false)).toEqual(['ZZTEST school letter.pdf']); expect(await see({ kind: 'member', memberId: m }, true)).toHaveLength(3);

    const { writeDisclosure } = await import('../../src/modules/compliance/disclosures.js'); const { query } = f.db;
    const share = (recipientName: string, categories: string[], consentId: string | null) => writeDisclosure(f.officer, { memberId: m, recipientName, purpose: 'other', categories, description: `ZZTEST ${recipientName}`, legalBasis: consentId ? 'release_of_information' : 'required_by_law', consentId, basisDetail: 'ZZTEST' } as never);
    await share('ZZTEST Quiet Program', ['sud_part2'], own.id); const counsel = await share('ZZTEST Counselor', ['mental_health'], null); const school = await share('ZZTEST School', ['general_medical'], both.id);
    await query(`update agency set settings = jsonb_set(settings, '{compliance}', coalesce(settings->'compliance', '{}') || '{"accounting_leaves_out_tpo": false}') where id = $1`, [f.agencyId]);
    const a = await ask(m, { ...rep, kind: 'accounting' }); const send = () => f.steps(f.officer, 'records_request', a.id, 'accounting', { delivery: 'pickup', released_on: '2026-12-22' });
    await expect(send()).rejects.toThrow(/still has to decide on 1 entry/); await f.steps(f.officer, 'records_request', a.id, 'entries', { [`entry_${counsel.id}`]: 'leave_out', entries_reason: 'ZZTEST the member agreed to this care alone' });
    const done = await send(); const [doc] = await query<{ text: string }>(`select content as text from doc_text where document_id = $1`, [done.packet_id]);
    expect(doc!.text).toContain('ZZTEST School'); expect(doc!.text).not.toMatch(/Quiet Program|Counselor|substance|left out/i); expect(school.id).toBeTruthy();
    // A member who consents to their own care: nothing at all for a representative.
    await f.engine.updateRecord(f.officer, 'member', m, { is_minor_consent: true }, { system: true }); const b = await ask(m, { ...rep, kind: 'accounting' });
    await expect(f.steps(f.officer, 'records_request', b.id, 'accounting', { delivery: 'pickup', released_on: '2026-12-22' })).rejects.toThrow(/consents to their own care/);
  });

  it('keeps a plan form with what a member of 12 to 17 said in private from a parent: in the packet and on the website', async () => {
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const { textToPdf } = await import('../../src/modules/documents/pdf.js'); const { shareDocument } = await import('../../src/modules/portal/sharing.js'); const { listDocuments } = await import('../../src/modules/portal/wired.js');
    const { sha256 } = await import('../../src/modules/planforms/own-to-form-h.js'); const { internal } = await import('../../src/modules/planforms/internal.js');
    const paper = async (m: string, name: string) => createDocumentFromBuffer(f.officer, await textToPdf({ title: 'ZZTEST', body: 'ZZTEST', agencyName: 'ZZTEST' }), { name, mime: 'application/pdf', memberId: m } as never);
    const make_ = async (born: string) => {
      const m = await person({ date_of_birth: born }); const parent = await make('member_contact', { member_id: m, first_name: 'Zztest', last_name: 'Parent', relationship: 'parent', is_guardian: true, may_sign: true, authority_basis: 'Parent of a minor', email: 'zztest.parent@example.com' });
      const said = await paper(m, 'ZZTEST said in private.pdf'); const plain = await paper(m, 'ZZTEST nothing private.pdf');
      const form = (id: string, checks: Record<string, string>) => make('plan_form', internal({ member_id: m, form_id: 'zztest', form_title: 'ZZTEST form', form_kind: 'assessment', blank_sha256: sha256, entries: { text: {}, checks }, final_document_id: id }));
      const a = await form(String(said.id), { Group24: 'Choice2' }); const b = await form(String(plain.id), { 'Check Box1220': 'Yes' }); expect([a.private_answers, b.private_answers]).toEqual([true, false]);
      const r = await ask(m, { requester: 'representative', requester_name: 'Zztest Parent', contact_id: parent.id }); const items = await gathered(r.id);
      for (const d of [said, plain]) await shareDocument(f.officer, m, String(d.id));
      const contact = { id: parent.id, member_id: m, is_guardian: true, may_discuss: true, may_schedule: true, may_receive_messages: true, may_sign: true, valid_from: null, valid_until: null, revoked_on: null, deleted: false }; const grant = { id: 'g', member_id: m, contact_id: parent.id, account_id: 'a', scopes: ['documents'], basis: 'guardian', starts_on: null, expires_on: null, revoked_at: null };
      const see = async (viewer: object, self: boolean) => (await listDocuments({ agency: f.officer.agency, member: { id: m, date_of_birth: born, is_minor_consent: false, safety_hold: false }, viewer, self, account: null, today: '2026-12-22', preview: true } as never)).documents.map((d) => String(d.name)).sort();
      return { m, parent, said, plain, packet: [said, plain].map((d) => items.find((i) => i.record_id === d.id)?.state), parentSees: await see({ kind: 'helper', accountId: 'a', grant, contact }, false), memberSees: await see({ kind: 'member', memberId: m }, true) };
    };
    const teen = await make_('2012-05-01'); expect(teen.packet).toEqual(['hidden', 'included']); expect(teen.parentSees).toEqual(['ZZTEST nothing private.pdf']); expect(teen.memberSees).toHaveLength(2);
    // A parent answers for a small child, so nothing is said without them.
    const small = await make_('2020-05-01'); expect(small.packet).toEqual(['included', 'included']); expect(small.parentSees).toHaveLength(2);
  });

  it('lists for a third party only the disclosures its release covers', async () => {
    const m = await person(); const release = await consent({ member_id: m, type: 'release_of_information', recipient_name: 'ZZTEST Office', categories: ['general_medical'], purpose: 'ZZTEST', signers: ['member'], signed_on: '2026-12-01', expires_on: '2027-11-30', method: 'written' });
    const { writeDisclosure } = await import('../../src/modules/compliance/disclosures.js');
    for (const [recipientName, categories] of [['ZZTEST Lab', ['general_medical']], ['ZZTEST Therapist', ['general_medical', 'mental_health']]] as const) await writeDisclosure(f.officer, { memberId: m, recipientName, purpose: 'other', categories: [...categories], description: recipientName, legalBasis: 'release_of_information', consentId: release.id, basisDetail: 'ZZTEST' } as never);
    const a = await ask(m, { kind: 'accounting', requester: 'third_party', requester_name: 'ZZTEST Office' }); await f.steps(f.officer, 'records_request', a.id, 'basis', { consent_id: release.id });
    const done = await f.steps(f.officer, 'records_request', a.id, 'accounting', { delivery: 'pickup', released_on: '2026-12-22' }); const [doc] = await f.db.query<{ text: string }>(`select content as text from doc_text where document_id = $1`, [done.packet_id]);
    expect(doc!.text).toContain('ZZTEST Lab'); expect(doc!.text).not.toContain('Therapist'); expect(JSON.stringify(done.steps ?? done)).toContain('1 disclosure not listed');
  });
});
