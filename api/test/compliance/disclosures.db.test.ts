// The disclosure log with fictional people: one way in, refused tries, the notice for substance use treatment records, corrections and the accounting.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('disclosure log', () => {
  let f: Fixture; let log: typeof import('../../src/modules/compliance/disclosures.js'); let consents: typeof import('../../src/modules/clinical/consents.js'); let send: typeof import('../../src/modules/health-exchange/send.js');
  let engine: Fixture['engine']; let db: Fixture['db']; let officer: Ctx; let worker: Ctx; let member: string; let agencyId: string; let clinic: string; let release: string;
  const say = (input: Partial<Parameters<typeof consents.logDisclosure>[1]> = {}) => consents.logDisclosure(officer, { memberId: member, recipientName: 'ZZTEST Clinic', recipientOrganizationId: clinic, purpose: 'legal', categories: ['general_medical'], description: 'Summary of care', route: 'fax', ...input });

  beforeAll(async () => {
    f = await fixture(url!); ({ engine, db, officer, worker, member, agencyId } = f);
    log = await import('../../src/modules/compliance/disclosures.js'); consents = await import('../../src/modules/clinical/consents.js'); send = await import('../../src/modules/health-exchange/send.js');
    clinic = (await engine.createRecord(officer, 'organization', { name: 'ZZTEST Clinic', street: '10 Test St', city: 'Reno', state: 'NV', zip: '89501' }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('never sends an abortion or gender-affirming care record without the member’s own release for that recipient, whatever the state', async () => {
    for (const recipientState of ['CA', 'NV', null]) for (const kind of ['reproductive_health', 'gender_affirming_care'] as const) await expect(say({ recipientName: 'ZZTEST Clinic', recipientState, categories: [kind], purpose: 'treatment', description: 'Visit' })).rejects.toThrow(/cannot be shared/);
    expect(await db.query(`select distinct categories from o_disclosure_refusal where agency_id = $1`, [agencyId])).toHaveLength(2); await db.query(`delete from o_disclosure_refusal where agency_id = $1`, [agencyId]);
  });

  it('keeps a refused try with its reason, and counts the same try once', async () => {
    const ask = { recipientName: 'ZZTEST Clinic', categories: ['sud_part2' as const], description: 'Treatment dates' };
    await expect(say(ask)).rejects.toThrow(/cannot be shared/); await expect(say(ask)).rejects.toThrow(/cannot be shared/);
    const rows = await db.query<{ id: string; tries: number; place: string; reason: string; tried_by: string }>(`select id, tries::int as tries, place, reason, tried_by from o_disclosure_refusal where agency_id = $1`, [agencyId]);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ tries: 2, place: 'Disclosure log', tried_by: officer.user.id }); expect(rows[0]!.reason).toMatch(/\S/);
    expect(await db.query(`select 1 from o_disclosure where agency_id = $1`, [agencyId])).toHaveLength(0);
    // Only the people who manage compliance read the list, and nobody edits it.
    expect((await engine.listRecords(worker, 'disclosure_refusal', {}).catch(() => ({ records: [] }))).records).toHaveLength(0);
    await expect(engine.updateRecord(officer, 'disclosure_refusal', rows[0]!.id, { reason: 'x' })).rejects.toThrow(/Refused disclosures are recorded automatically and can’t be changed/);
  });

  it('sends substance use treatment records only with the notice, and says whom the consent names', async () => {
    release = (await engine.createRecord(officer, 'consent', { member_id: member, type: 'release_of_information', recipient_name: 'ZZTEST Clinic', recipient_organization_id: clinic, categories: ['sud_part2', 'general_medical'], purpose: 'legal', signed_on: '2026-12-01', expires_on: '2027-11-30', method: 'electronic', signers: ['member'], signer_name: 'Zztest Member', status: 'active' }, { system: true, skipHooks: true })).id;
    const ask = { categories: ['sud_part2' as const], purpose: 'treatment', description: 'Treatment dates' };
    await expect(say(ask)).rejects.toThrow(/42 CFR 2\.32/);
    const { disclosure } = await say({ ...ask, part2Notice: true });
    expect(disclosure).toMatchObject({ consent_id: release, part2_notice: true, recipient_state: 'NV', out_of_state: true, recipient_address: '10 Test St, Reno, NV 89501' });
    const words = await log.part2Statement(officer, member, release);
    expect(words).toContain('42 CFR part 2 prohibits unauthorized use or disclosure of these records.'); expect(words).toContain('May be shared with: ZZTEST Clinic'); expect(words).toMatch(/Information: .*Part 2/);
  });

  it('records what already left without a consent as it was, and lists it for the member', async () => {
    const ask = { recipientName: 'ZZTEST Landlord', recipientOrganizationId: null, categories: ['sud_part2' as const], purpose: 'treatment', description: 'Treatment dates' };
    await expect(say({ ...ask, happened: true, at: new Date('2027-01-05T18:00:00Z') })).rejects.toThrow(/future/);
    const { disclosure } = await say({ ...ask, happened: true, at: new Date('2026-12-20T18:00:00Z') });
    expect(disclosure).toMatchObject({ legal_basis: 'none', consent_id: null, part2_notice: false }); expect(String(disclosure.basis_detail)).toMatch(/\S/);
    const { rows } = await log.accountingRows(officer, member, { leaveOut: true }); expect(rows.map((r) => r.recipient_name)).toEqual(['ZZTEST Landlord']);
    await log.correctDisclosure(officer, disclosure.id, { reason: 'Test entry', entered_in_error: true });
  });

  it('puts the notice into every format of a health summary', async () => {
    const summary = { title: 'Health summary', date: '2026-12-22', sender: 'ZZTEST', outside_id: null, person: { first_name: 'Zztest', last_name: 'Member', ids: [], race: [] }, entries: [], warnings: [], notice: 'Line one\nLine two' } as unknown as Parameters<typeof send.render>[2];
    const of = async (format: 'ccda' | 'fhir') => (await send.render(officer, member, summary, ['problem'], format, 'https://example.test', { from: null, to: '2026-12-22' })).data.toString('utf8');
    expect(await of('ccda')).toContain('<title>Notice to the recipient</title><text><paragraph>Line one</paragraph><paragraph>Line two</paragraph></text>');
    const bundle = JSON.parse(await of('fhir')) as { meta: { security: Array<{ code: string }> }; entry: Array<{ resource: { resourceType: string } }> };
    expect(bundle.meta.security.map((s) => s.code)).toEqual(['42CFRPart2', 'NORDSCLCD']); expect(bundle.entry.at(-1)!.resource.resourceType).toBe('OperationOutcome');
    expect(send.summaryText(summary, ['problem'], () => '', { name: 'ZZTEST', phone: null })).toContain('## Notice to the recipient\nLine one');
  });

  it('corrects an entry with a new one, once, and never edits or deletes', async () => {
    const { disclosure: d } = await say({ requiredByLaw: 'Penal Code 11166' });
    await expect(engine.updateRecord(officer, 'disclosure', d.id, { description: 'x' })).rejects.toThrow(/Disclosure log entries can’t be edited/);
    await expect(engine.deleteRecord({ ...officer, can: () => true }, 'disclosure', d.id)).rejects.toThrow(/Disclosure log entries can’t be deleted/);
    await expect(engine.createRecord(officer, 'disclosure', { member_id: member, recipient_name: 'X', purpose: 'other', categories: ['housing'], description: 'x', legal_basis: 'required_by_law' })).rejects.toThrow();
    await expect(log.correctDisclosure(worker, d.id, { reason: 'x' })).rejects.toThrow();
    const next = await log.correctDisclosure(officer, d.id, { reason: 'Sent to another office', recipient_name: 'ZZTEST County Office', recipient_state: 'CA' });
    expect(next).toMatchObject({ corrects_id: d.id, recipient_name: 'ZZTEST County Office', recipient_organization_id: null, recipient_address: null, out_of_state: false, legal_basis: 'required_by_law' });
    await expect(log.correctDisclosure(officer, d.id, { reason: 'again' })).rejects.toThrow(/already corrected/);
    const { rows } = await log.accountingRows(officer, member, { leaveOut: true });
    expect(rows.map((r) => r.recipient_name)).toEqual(['ZZTEST County Office']);
    await log.correctDisclosure(officer, next.id, { reason: 'It was never sent', entered_in_error: true });
    expect((await log.accountingRows(officer, member, { leaveOut: true })).rows).toHaveLength(0);
    expect((await log.accountingRows(officer, member, { leaveOut: false })).rows).toHaveLength(1); // the treatment disclosure
  });

  it('leaves a disclosure out while a law enforcement request holds, 30 days at most for a spoken one', async () => {
    const { disclosure: d } = await say({ requiredByLaw: 'Court order ZZ-1' }); const { agencyToday, addDays } = await import('../../src/lib/agency-date.js'); const today = agencyToday(officer);
    await expect(log.suspendAccounting(officer, d.id, { asked_by: 'ZZTEST Police', form: 'oral', stated_on: today, until: addDays(today, 31) })).rejects.toThrow(/30 days/);
    await log.suspendAccounting(officer, d.id, { asked_by: 'ZZTEST Police', form: 'oral', stated_on: today, until: addDays(today, 30) });
    expect(await log.accountingRows(officer, member, { leaveOut: true })).toMatchObject({ rows: [], suspended: 1 });
    expect(await db.query(`select due_date::text as due from o_task where agency_id = $1 and source_key = $2`, [agencyId, `disclosure:${d.id}:suspended`])).toEqual([{ due: addDays(today, 31) }]);
    const { disclosure: care } = await say({ purpose: 'treatment' });
    await expect(log.suspendAccounting(officer, care.id, { asked_by: 'ZZTEST Police', form: 'written', stated_on: today, until: addDays(today, 90) })).rejects.toThrow(/oversight or law enforcement/);
  });

  it('answers a request for an accounting with the address, the purpose in words and nothing left out in silence', async () => {
    const { disclosure: listed } = await say({ requiredByLaw: 'Welfare and Institutions Code 15630' }); const { disclosure: kept } = await say({ requiredByLaw: 'Penal Code 11166', recipientName: 'ZZTEST Protective Services', recipientOrganizationId: null });
    const r = await engine.createRecord(officer, 'records_request', { member_id: member, kind: 'accounting', requester: 'member', received_on: '2026-12-22', method: 'mail' });
    const accounting = () => f.steps(officer, 'records_request', r.id, 'accounting', { delivery: 'pickup', released_on: '2026-12-22' });
    // A report required by law can be a report of abuse: a person decides on each one before the letter exists.
    await expect(accounting()).rejects.toThrow(/privacy officer still has to decide on 2 entries/); const answers = { [`entry_${listed.id}`]: 'list', [`entry_${kept.id}`]: 'leave_out' };
    await expect(f.steps(officer, 'records_request', r.id, 'entries', answers)).rejects.toThrow(/Reason is required/); await f.steps(officer, 'records_request', r.id, 'entries', { ...answers, entries_reason: 'ZZTEST the member could be at risk' });
    const done = await accounting();
    const [doc] = await db.query<{ text: string }>(`select content as text from doc_text where document_id = $1`, [done.packet_id]);
    expect(done.status).toBe('completed'); expect(doc!.text).toContain('Address: 10 Test St, Reno, NV 89501'); expect(doc!.text).toContain('Why: Required by law'); expect(doc!.text).not.toMatch(/Protective Services|at risk|left out/); expect(doc!.text).toMatch(/Legal basis: .*Welfare and Institutions Code 15630/);
    // The person to call and the way to complain, 45 CFR 164.528 and 164.530(d).
    expect(doc!.text).toContain('Zztest Officer, Privacy Officer, (805) 555-0100'); expect(doc!.text).toContain('Office for Civil Rights'); expect(doc!.text).not.toMatch(/\[|required_by_law|undefined/);
    expect(await f.get('disclosure', String(done.disclosure_id))).toMatchObject({ route: 'in_person', legal_basis: 'member_request' });
  });
});
