// Fields an agency adds: formulas and totals over linked records, the rules of a field's settings, and which roles see or change one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Filter } from '../../src/platform/types.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('fields of an agency', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let manager: Ctx;
  const field = (object: string, key: string, label: string, type: string, config: Record<string, unknown> = {}) => s.db.query(`insert into custom_field (agency_id, object, key, label, type, config, position, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,1,now(),now()) on conflict (agency_id, object, key) do update set config = excluded.config, type = excluded.type`, [s.agency.id, object, key, label, type, JSON.stringify(config)]).then(() => s.engine.invalidateAgencySetup(s.agency.id));
  const org = (name: string, more: Record<string, unknown> = {}, who = admin) => s.engine.createRecord(who, 'organization', { name: `ZZTEST ${name}`, ...more });
  const read = (id: string, who = admin) => s.engine.getRecord(who, 'organization', id);
  const words = (p: Promise<unknown>) => p.then(() => 'saved', (e: Error) => e.message);
  beforeAll(async () => {
    s = await setupAgency('Fields'); admin = await s.person('Ada Admin', 'agency_admin'); manager = await s.person('Mia Manager', 'care_manager');
    await field('organization', 'c_beds', 'Beds', 'number'); await field('organization', 'c_used', 'Used beds', 'number'); await field('organization', 'c_signed', 'Signed on', 'date');
  }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('works out a formula when the record is read, filters and sorts by it, and keeps it out of what is typed', async () => {
    await field('organization', 'c_free', 'Free beds', 'number', { formula: '[c_beds] - COALESCE({c_used}, 0)' }); await field('organization', 'c_full', 'Full', 'text', { formula: 'IF({c_free} <= 0, "It\'s full: $1", TEXT({c_free}) & " free")' }); await field('organization', 'c_until', 'Ends on', 'date', { formula: 'ADDMONTHS({c_signed}, 12)' });
    const a = await org('Harbor', { c_beds: 10, c_used: 4, c_signed: '2026-01-31', c_free: 99 }); const b = await org('Mesa', { c_beds: 2, c_used: 2 });
    expect(a).toMatchObject({ c_free: 6, c_full: '6 free', c_until: '2027-01-31' }); expect(await read(b.id)).toMatchObject({ c_free: 0, c_full: "It's full: $1", c_until: null });
    await s.engine.updateRecord(admin, 'organization', a.id, { c_used: 9 }); expect((await read(a.id)).c_free).toBe(1);
    const list = await s.engine.listRecords(admin, 'organization', { filters: [{ field: 'c_free', op: 'gte', value: 0 }], sort: [{ field: 'c_free', dir: 'desc' }] }); expect(list.records.map((r) => r.c_free)).toEqual([1, 0]);
    expect((await s.engine.aggregate(admin, 'organization', { metric: 'sum:c_free' })).rows[0]!.value).toBe(1);
    const { runReport } = await import('../../src/modules/reports/run.js');
    const report = await runReport(admin, { object: 'organization', rows: [], cols: [], measures: [{ id: 'm', fn: 'sum', field: 'c_free' }], filters: [{ field: 'c_full', op: 'contains', value: "'" }], calcs: [], buckets: [], columns: [{ field: 'name' }, { field: 'c_full' }] } as never, { details: true } as never); expect(JSON.stringify(report)).toContain("It's full: $1");
  });

  it('counts and adds up linked records, without the deleted ones and by its conditions', async () => {
    await field('contact', 'c_hours', 'Hours', 'number'); const link = 'organization_id';
    await field('organization', 'c_people', 'People', 'number', { rollup: { object: 'contact', field: link, op: 'count' } }); await field('organization', 'c_hours_sum', 'Hours of the Lees', 'number', { rollup: { object: 'contact', field: link, op: 'sum', of: 'c_hours', filters: [{ field: 'last_name', op: 'in', value: ["ZZTEST L'ee $1", 'ZZTEST Lee'] }] } });
    await field('organization', 'c_each', 'Hours each', 'number', { formula: 'ROUND({c_hours_sum} / {c_people}, 1)' });
    const o = await org('Count'); expect(o).toMatchObject({ c_people: 0, c_hours_sum: 0, c_each: null });
    const add = (last: string, hours: number) => s.engine.createRecord(admin, 'contact', { first_name: 'Ann', last_name: last, organization_id: o.id, c_hours: hours });
    await add("ZZTEST L'ee $1", 5); await add('ZZTEST Lee', 2); const gone = await add('ZZTEST Ray', 9); expect(await read(o.id)).toMatchObject({ c_people: 3, c_hours_sum: 7, c_each: 2.3 });
    await s.engine.deleteRecord(admin, 'contact', gone.id); expect(await read(o.id)).toMatchObject({ c_people: 2, c_each: 3.5 });
    await field('contact', 'c_org_beds', 'Beds there', 'number', { formula: `{${link}.c_people} + 1` }); const [c] = (await s.engine.listRecords(admin, 'contact', { filters: [{ field: 'organization_id', op: 'eq', value: o.id }] })).records; expect(c!.c_org_beds).toBe(3);
  });

  it('leaves a formula empty and says why when it cannot work', async () => {
    await field('organization', 'c_loop_a', 'Loop A', 'number', { formula: '{c_loop_b} + 1' }); await field('organization', 'c_loop_b', 'Loop B', 'number', { formula: '{c_loop_a} + 1' }); await field('organization', 'c_wrong', 'Wrong kind', 'date', { formula: '{c_beds} + 1' }); await field('organization', 'c_gone', 'Reads nothing', 'number', { formula: '{c_nothing} + 1' });
    const fields = (await s.engine.resolveObject(s.agency.id, 'organization')).fieldMap; const problem = (k: string) => fields.get(k)!.problem;
    expect(problem('c_loop_a')).toMatch(/depend on itself/); expect(problem('c_wrong')).toBe('The formula gives a number, not a date.'); expect(problem('c_gone')).toMatch(/has no field “c_nothing”/); expect(await org('Broken')).toMatchObject({ c_loop_a: null, c_loop_b: null, c_wrong: null, c_gone: null });
  });

  it('checks the settings of a field and says what to enter', async () => {
    await field('organization', 'c_code', 'Site code', 'text', { pattern: 'AA-999', unique: true }); await field('organization', 'c_rate', 'Rate', 'number', { decimals: 1, min: 0 }); await field('organization', 'c_born', 'Opened on', 'date', { dates: 'not_future' }); await field('organization', 'c_closed', 'Closed on', 'date', { after: 'c_born' });
    await field('organization', 'c_no', 'Site number', 'autonumber', { numbering: { prefix: 'S-', digits: 3 } }); await field('organization', 'c_at', 'Opens at', 'time');
    expect(await words(org('A', { c_code: 'AB12' }))).toBe('Site code: use the format AA-000.'); expect(await words(org('A', { c_rate: 1.25 }))).toBe('Rate: use 1 decimal or fewer.'); expect(await words(org('A', { c_born: '2099-01-01' }))).toMatch(/today or an earlier date/); expect(await words(org('A', { c_born: '2025-05-05', c_closed: '2025-05-04' }))).toBe('Closed on: must not be before Opened on.');
    const a = await org('A', { c_code: 'AB-123', c_rate: 1.5, c_at: '14:30', c_no: 'typed' }); expect(a).toMatchObject({ c_no: 'S-001', c_at: '14:30' }); expect((await org('B')).c_no).toBe('S-002'); expect(await words(org('C', { c_code: 'AB-123' }))).toMatch(/already has this value/);
    const both = await Promise.all([words(org('D', { c_code: 'XX-000' })), words(org('E', { c_code: 'XX-000' }))]); expect(both.filter((x) => x === 'saved')).toHaveLength(1);
  });

  it('offers only the choices that go with another answer', async () => {
    await s.db.query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,'custom.organization.c_kind',$2,now()),($1,'custom.organization.c_detail',$3,now())`, [s.agency.id, JSON.stringify([{ value: 'food', label: 'Food' }, { value: 'home', label: 'Home' }]), JSON.stringify([{ value: 'pantry', label: 'Pantry' }, { value: 'rent', label: 'Rent' }])]);
    await field('organization', 'c_kind', 'Kind', 'picklist', { picklist: 'custom.organization.c_kind' }); await field('organization', 'c_detail', 'Detail', 'picklist', { picklist: 'custom.organization.c_detail', dependsOn: { field: 'c_kind', map: { food: ['pantry'], home: ['rent'] } } });
    expect(await words(org('X', { c_detail: 'rent' }))).toBe('Detail: choose Kind first.'); expect(await words(org('X', { c_kind: 'food', c_detail: 'rent' }))).toBe('Detail: “Rent” isn’t valid for this Kind. Choose another.'); const o = await org('X', { c_kind: 'food', c_detail: 'pantry' }); expect(await words(s.engine.updateRecord(admin, 'organization', o.id, { c_kind: 'home' }))).toMatch(/isn’t valid for this Kind/);
    expect((await s.engine.agencyPicklists(s.agency.id)).find((l) => l.key === 'custom.organization.c_kind')).toMatchObject({ label: 'Organization: Kind', options: [{ value: 'food' }, { value: 'home' }] });
  });

  it('hides a field from a role everywhere, and everything worked out from it', async () => {
    await field('organization', 'c_secret', 'Rating', 'number', { access: { care_manager: 'hidden' } }); await field('organization', 'c_twice', 'Twice', 'number', { formula: '{c_secret} * 2' }); await field('organization', 'c_look', 'Look only', 'text', { access: { care_manager: 'read' }, default: 'new' });
    const o = await org('Closed', { c_secret: 4, c_look: 'kept' }); expect(o.c_twice).toBe(8);
    const seen = await read(o.id, manager); expect(seen).not.toHaveProperty('c_secret'); expect(seen).not.toHaveProperty('c_twice'); expect(seen.c_look).toBe('kept');
    const by = (field: string): { filters: Filter[] } => ({ filters: [{ field, op: 'gt', value: 1 }] }); await expect(s.engine.listRecords(manager, 'organization', by('c_secret'))).rejects.toThrow(/your role does not see/); await expect(s.engine.listRecords(manager, 'organization', by('c_twice'))).rejects.toThrow(/your role does not see/);
    expect((await s.engine.listRecords(manager, 'organization', { sort: [{ field: 'c_secret', dir: 'asc' }] })).records.length).toBeGreaterThan(0); await expect(s.engine.aggregate(manager, 'organization', { groupBy: ['c_secret'] })).rejects.toThrow();
    const { runReport } = await import('../../src/modules/reports/run.js'); await expect(runReport(manager, { object: 'organization', rows: [], cols: [], measures: [{ id: 'm', fn: 'max', field: 'c_secret' }], filters: [], calcs: [], columns: [] } as never)).rejects.toThrow(/not a field|reports/i);
    await s.db.query(`update role set permissions = (select jsonb_agg(distinct x) from jsonb_array_elements(permissions::jsonb || '["organization.create","organization.edit"]'::jsonb) x) where agency_id = $1 and key = 'care_manager'`, [s.agency.id]).catch(() => null); manager.permissions.add('organization.edit').add('organization.create');
    await expect(org('Mine', { c_secret: 1, c_look: 'typed' }, manager)).rejects.toThrow('Your role cannot change'); await expect(org('Mine', { c_look: 'typed' }, manager)).rejects.toThrow('Your role cannot change Look only.'); const mine = await org('Mine', {}, manager); expect(mine).not.toHaveProperty('c_secret'); expect(mine.c_look).toBe('new'); expect((await read(mine.id)).c_secret).toBeNull();
    await expect(s.engine.updateRecord(manager, 'organization', o.id, { c_secret: 0 })).rejects.toThrow('Your role cannot change'); const after = await s.engine.updateRecord(manager, 'organization', o.id, { c_look: 'kept', name: 'ZZTEST Renamed' }); expect(after).not.toHaveProperty('c_twice'); expect(await read(o.id)).toMatchObject({ c_secret: 4, c_look: 'kept', name: 'ZZTEST Renamed' });
    await expect(s.engine.updateRecord(manager, 'organization', o.id, { c_look: 'x' })).rejects.toThrow(/Your role cannot change/);
    await s.engine.updateRecord(admin, 'organization', o.id, { c_secret: 5 }); expect(JSON.stringify(await s.engine.recordHistory(manager, 'organization', o.id))).not.toContain('c_secret'); expect(JSON.stringify(await s.engine.recordHistory(admin, 'organization', o.id))).toContain('c_secret');
  });
});
