// The history of a record, the audit log, the timeline and exports in words: never an id, a stored code or raw data. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

const ZONE = 'America/Los_Angeles';
describe.skipIf(!url)('changes in words', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let partners: Ctx; let readable: typeof import('../../src/platform/readable.js');
  const make = (object: string, v: Record<string, unknown>) => s.engine.createRecord(admin, object, v, { system: true });
  beforeAll(async () => { s = await setupAgency('Readable'); admin = await s.person('Ada Admin', 'agency_admin'); partners = { ...admin, can: (p: string) => p !== 'member.view' && p !== 'phi.sensitive' && admin.can(p) }; readable = await import('../../src/platform/readable.js'); }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('names people, records, choices, dates and amounts', async () => {
    const org = await make('organization', { name: 'ZZTEST Clinic' }); const [line] = await readable.changeLines(admin, [{ object: 'opportunity', changes: {
      stage: { from: 'identified', to: 'negotiation' }, owner_id: { from: null, to: admin.user.id }, organization_id: { from: org.id, to: null }, close_date: { from: '2026-12-10', to: '2027-01-05' }, amount: { from: 100, to: 2500 }, updated_at: { from: 1, to: 2 } } }]);
    const by = Object.fromEntries(line!.map((l) => [l.field, [l.from, l.to]])); expect(by).toMatchObject({ stage: ['Identified', 'Contracting'], owner_id: [null, 'Ada Admin'], organization_id: ['ZZTEST Clinic', null], close_date: ['Dec 10, 2026', 'Jan 5, 2027'] }); expect(by.updated_at).toBeUndefined(); expect(String(by.amount![1])).toMatch(/2,?500/);
  });
  it('keeps every amount exact, old and new, also a zero and a rate with more decimals', async () => {
    const said = async (from: unknown, to: unknown) => { const [l] = (await readable.changeLines(admin, [{ object: 'claim', changes: { total_charge: { from, to } } }]))[0]!; return [l!.from, l!.to]; };
    expect(await said(1234.5, 1234.56)).toEqual(['$1,234.50', '$1,234.56']); expect(await said('100.00', 0)).toEqual(['$100.00', '$0.00']); expect(await said(-12.1, 0.1275)).toEqual(['-$12.10', '$0.1275']); expect(await said(null, 1000000.01)).toEqual([null, '$1,000,000.01']);
    expect(readable.cellWords([{ field: 'a', label: 'Charge', from: '$1.00', to: null }, { field: 'b', label: 'Lines', from: null, to: null, inside: ['Added A', 'Removed B'] }])).toBe('Charge: $1.00 to empty\nLines: Added A; Removed B');
  });
  it('says what changed inside a list or a set of answers', () => {
    expect(readable.insideChanges([{ id: 'a', title: 'Find a dentist', status: 'open' }, { id: 'b', title: 'Food box' }], [{ id: 'a', title: 'Find a dentist', status: 'not_started' }, { id: 'c', title: 'Bus pass' }], ZONE)).toEqual(['Find a dentist: Status open to Not started', 'Added Bus pass', 'Removed Food box']);
    expect(readable.insideChanges({ aidCode: 'M1', active: true }, { aidCode: 'M2', active: true, planName: { x: 1 } }, ZONE)).toEqual(['Aid code: M1 to M2', 'Plan name changed']);
    expect(readable.structureWords([{ name: 'ZZTEST One' }, { name: 'ZZTEST Two' }], ZONE)).toBe('ZZTEST One, ZZTEST Two'); expect(readable.structureWords([{ a: { b: 1 } }], ZONE)).toBe('1 entry'); expect(readable.structureWords({}, ZONE)).toBeNull(); expect(readable.structureWords({ checked_at: '2026-12-23T18:00:00Z' }, ZONE)).toBe('Checked at: Dec 23, 2026 10:00 AM');
  });
  it('keeps the answers of a form on the form, and the name of a member from whoever may not open members', async () => {
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'Reader', date_of_birth: '1980-01-01' });
    const [form, task] = await readable.changeLines(partners, [{ object: 'form_response', changes: { answers: { from: { q1: 'ZZTEST secret' }, to: { q1: 'ZZTEST other' } } } }, { object: 'task', changes: { member_id: { from: null, to: member.id } } }]);
    expect(form).toEqual([{ field: 'answers', label: 'Answers', from: null, to: null, inside: ['Changed'] }]); expect(JSON.stringify(task)).not.toContain('Reader'); expect(task![0]!.to).toBe('Member you cannot open');
    expect((await readable.changeLines(admin, [{ object: 'task', changes: { member_id: { from: null, to: member.id } } }]))[0]![0]!.to).toContain('Reader');
  });
  it('never shows an id, a code or raw data for any field of any record type', async () => {
    const types = await s.engine.objectsFor(admin); const id = '11111111-1111-4111-8111-111111111111'; const value = (t: string): unknown => ({ json: [{ id, status: 'in_progress', deep: { a: 1 }, at: '2026-12-23T18:00:00Z' }], lookup: id, user: 'nobody', boolean: true, number: 4, currency: 4, percent: 4, date: '2026-12-23', datetime: '2026-12-23T18:00:00Z', multipicklist: ['some_value'], tags: ['one'], picklist: 'some_value' })[t] ?? 'Words';
    const lines = await readable.changeLines(admin, types.map((o) => ({ object: o.key, changes: Object.fromEntries(o.fields.map((f) => [f.key, { from: null, to: value(f.type) }])) })));
    for (const l of lines.flat()) { const said = [l.from, l.to, ...(l.inside ?? [])].filter(Boolean).join(' '); expect(said, l.label).not.toMatch(/\[object|[0-9a-f]{8}-[0-9a-f]{4}|some_value|in_progress|T18:00|[{}]/); }
  });
});
