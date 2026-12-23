// The records packet with fictional people: nothing about a member is forgotten, and nothing private reaches anyone but the member.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from './fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('records packet', () => {
  let f: Fixture; let packet: typeof import('../../src/modules/compliance/packet.js'); let sources: typeof import('../../src/modules/compliance/packet-sources.js');
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); packet = await import('../../src/modules/compliance/packet.js'); sources = await import('../../src/modules/compliance/packet-sources.js'); }, 120_000);
  afterAll(async () => { await f.end(); });
  const make = (object: string, data: Record<string, unknown>) => f.engine.createRecord(f.officer, object, data, { system: true });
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
    await expect(decideItem(f.officer, r.id, of('Major depressive').id, { action: 'include' })).rejects.toThrow(/Say why/);
    await f.steps(f.officer, 'records_request', r.id, 'packet'); expect(await wordsOf(r.id)).not.toMatch(/depress|left out|not included/i);
    await decideItem(f.officer, r.id, of('Major depressive').id, { action: 'include', reason: 'The parent agreed to this care' }); expect((await gathered(r.id)).find((i) => i.id === of('Major depressive').id)?.state).toBe('included');
  });
});
