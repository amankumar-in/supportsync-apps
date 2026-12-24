// Setting up fields: each change is tried first, kept in the setup history, and can be taken back; values survive a new type and a deletion.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('setup of fields', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; const O = 'organization';
  const words = (p: Promise<unknown>) => p.then(() => 'saved', (e: Error) => e.message); const act = (name: string, input: Record<string, unknown>) => s.act(admin, name, { object: O, ...input }); const add = (label: string, type: string, settings: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => act('add_record_field', { label, type, settings, ...more }).then((r) => r.key as string);
  const org = (name: string, more: Record<string, unknown> = {}) => s.engine.createRecord(admin, O, { name: `ZZTEST ${name}`, ...more }); const read = (id: string) => s.engine.getRecord(admin, O, id); const field = async (key: string) => (await act('get_record_fields', {})).fields.find((f: { key: string }) => f.key === key);
  beforeAll(async () => { s = await setupAgency('Field setup'); admin = await s.person('Ada Admin', 'agency_admin'); worker = await s.person('Wes Worker', 'care_manager'); }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('adds a dropdown with its values, its default and the answer it depends on', async () => {
    const kind = await add('Kind of help', 'picklist', {}, { values: ['Food', 'Housing'] }); const detail = await add('Detail', 'picklist', { dependsOn: { field: kind, map: { food: ['Pantry'], housing: ['Rent help'] } } }, { values: ['Pantry', 'Rent help'] });
    expect(kind).toBe('c_kind_of_help'); expect((await field(detail)).settings.dependsOn).toEqual({ field: kind, map: { food: ['pantry'], housing: ['rent_help'] } }); expect(await org('One', { [kind]: 'Food', [detail]: 'pantry' })).toMatchObject({ [kind]: 'food' });
    expect(await words(add('Kind of help', 'text'))).toBe('Organization already has a field called “Kind of help”.'); expect(await words(add('Nothing', 'picklist'))).toBe('Values are required.'); expect(await words(s.act(worker, 'add_record_field', { object: O, label: 'Mine', type: 'text' }))).toMatch(/not allow|permission/i);
    const lists = await s.db.query(`select key from picklist_override where agency_id = $1 and key like 'custom.organization.c_nothing%'`, [s.agency.id]); expect(lists).toHaveLength(0);
  });
  it('refuses settings that do not fit and says where', async () => {
    expect(await words(add('A', 'number', { min: 5, max: 2 }))).toBe('Highest must not be below Lowest.'); expect(await words(add('A', 'text', { pattern: 'abc' }))).toMatch(/9 for a digit/); expect(await words(add('A', 'number', { default: 'x' }))).toMatch(/default value that’s valid/); expect(await words(add('A', 'text', { access: { agency_admin: 'hidden' } }))).toMatch(/administrator role always/); expect(await words(add('A', 'lookup'))).toMatch(/record type this field links to/);
    const k = await add('Opened', 'boolean', { default: false }); expect((await field(k)).settings.default).toBe(false);
  });
  it('writes formulas by name, tries them, and refuses what would break one', async () => {
    const beds = await add('Beds', 'number'); const used = await add('Used beds', 'number'); const o = await org('Harbor', { [beds]: 8, [used]: 3 });
    expect((await act('try_formula', { type: 'number', settings: { formula: '[Beds] - [Used beds]' } })).rows.find((r: { id: string }) => r.id === o.id).value).toBe(5); expect(await words(act('try_formula', { type: 'number', settings: { formula: '[Bed] - 1' } }))).toBe('Organization has no field “Bed”.');
    // A record without a value says which field is empty.
    const bare = await org('No beds yet', { [used]: 1 }); expect((await act('try_formula', { type: 'number', settings: { formula: '[Beds] - [Used beds]' } })).rows.find((r: { id: string }) => r.id === bare.id)).toMatchObject({ value: null, empty: ['Beds'] });
    const { roles } = (await act('get_record_fields', {})) as { roles: Array<{ key: string; most: string }> }; const most = (k: string) => roles.find((r) => r.key === k)?.most; expect([most('auditor'), most('outreach_marketing')]).toEqual(['read', 'edit']);
    const free = await add('Free beds', 'number', { formula: '[Beds] - [Used beds]' }); expect((await field(free)).settings.formula).toBe('[Beds] - [Used beds]'); expect((await s.engine.resolveObject(s.agency.id, O)).fieldMap.get(free)!.formula).toBe('[c_beds] - [c_used_beds]');
    await act('change_record_field', { key: beds, label: 'All beds' }); expect((await field(free)).settings.formula).toBe('[All beds] - [Used beds]'); expect((await read(o.id))[free]).toBe(5);
    expect(await words(act('delete_record_field', { key: beds }))).toBe('“All beds” is used in 1 other place. Take it out there first.'); expect((await act('find_field_uses', { key: beds })).uses).toEqual([expect.objectContaining({ kind: 'Formula', name: 'Organization: Free beds' })]);
    expect(await words(act('change_record_field', { key: beds, label: 'All beds', settings: { formula: '[Free beds] + 1' } }))).toMatch(/depend on itself|does not work/); expect(await words(act('change_field_type', { key: beds, type: 'text' }))).toMatch(/is used in 1/);
  });
  it('keeps two administrators from overwriting each other', async () => {
    const k = await add('Shared', 'text'); const { version } = await field(k); await act('change_record_field', { key: k, label: 'Shared 2', version }); expect(await words(act('change_record_field', { key: k, label: 'Shared 3', version }))).toMatch(/Ada Admin changed this since/);
  });
  it('changes the name, help, default and need of a field of the product, and puts them back', async () => {
    await act('change_record_field', { key: 'website', label: 'Web page', settings: { help: 'The main one.', required: true, placeholder: 'https://' } }); const f = await field('website'); expect(f).toMatchObject({ label: 'Web page', help: 'The main one.', required: true }); expect(await words(org('No page'))).toBe('Web page is required.');
    const { entries } = await s.act(admin, 'list_setup_changes', { item: 'organization.website' }); await s.act(admin, 'restore_setup_change', { change_id: entries[0].id, state: 'before' }); expect(await field('website')).toMatchObject({ label: f.standard_label, required: false }); expect(await words(act('change_record_field', { key: 'name', label: 'Name', shown: false }))).toMatch(/cannot be hidden/);
  });
  it('puts a field of the product on the short form of a new record', async () => {
    await act('change_record_field', { key: 'phone', label: (await field('phone')).label, settings: { quickAdd: true } });
    expect((await field('phone')).settings).toMatchObject({ quickAdd: true });
  });
  it('turns a field into another type with its values, or says how many cannot', async () => {
    const k = await add('Grade', 'text'); const a = await org('G1', { [k]: 'High need' }); const b = await org('G2', { [k]: '12' }); const check = await act('check_field_type', { key: k, type: 'number' }); expect(check).toMatchObject({ values: 2, failed: 1, records: [{ id: a.id }] }); expect(await words(act('change_field_type', { key: k, type: 'number' }))).toBe('1 value cannot become the new type. Correct it first.');
    await act('change_field_type', { key: k, type: 'picklist' }); expect(await read(a.id)).toMatchObject({ [k]: 'high_need' }); expect((await s.engine.picklistOptions(s.agency.id, `custom.${O}.${k}`)).map((o) => o.label)).toEqual(['12', 'High need']); await act('change_field_type', { key: k, type: 'multipicklist' }); expect((await read(b.id))[k]).toEqual(['12']); await act('change_field_type', { key: k, type: 'text' }); expect((await read(a.id))[k]).toBe('High need');
    const d = await add('Seen on', 'date'); const c = await org('D', { [d]: '2026-07-04' }); await act('change_field_type', { key: d, type: 'datetime' }); expect((await read(c.id))[d]).toBe('2026-07-04T07:00:00.000Z'); await act('change_field_type', { key: d, type: 'date' }); expect((await read(c.id))[d]).toBe('2026-07-04');
  });
  it('deletes a field with its values kept, and restores both', async () => {
    const k = await add('Old code', 'text'); const o = await org('Kept', { [k]: 'A-1' }); await act('delete_record_field', { key: k }); expect(await read(o.id)).not.toHaveProperty(k); expect((await field(k)).state).toBe('deleted'); expect(await add('Old code', 'text')).toBe('c_old_code_2'); expect(await words(act('restore_record_field', { key: k }))).toMatch(/already has a field/);
    await act('delete_record_field', { key: 'c_old_code_2' }); await act('restore_record_field', { key: k }); expect((await read(o.id))[k]).toBe('A-1');
  });
  it('numbers the records that exist, oldest first, and goes on from there', async () => {
    const r = await act('add_record_field', { label: 'Site no', type: 'autonumber', number_existing: true, settings: { numbering: { prefix: 'S', digits: 3 } } }); expect(r.numbered).toBeGreaterThan(3); const [first] = (await s.engine.listRecords(admin, O, { sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 1 })).records; expect(first![r.key]).toBe('S001'); expect((await org('Next'))[r.key]).toBe(`S${String(r.numbered + 1).padStart(3, '0')}`);
  });
  it('refuses “no two the same” while two are', async () => { const k = await add('Badge', 'text'); await org('B1', { [k]: 'x' }); await org('B2', { [k]: 'x' }); expect(await words(act('change_record_field', { key: k, label: 'Badge', settings: { unique: true } }))).toBe('1 value is already on more than one record. Correct those first.'); });
  it('changes names, sections and columns apart from the fields, and takes them back', async () => {
    const type = () => act('get_record_type', {}); const t = await type(); await act('change_record_field', { key: 'website', label: 'Web page' }); const sections = [...t.now.sections.map((x: { fields: string[] }) => ({ ...x, fields: x.fields.filter((f) => f !== 'website') })), { key: 's_new', label: 'Web', columns: 1, fields: ['website', 'nobody'] }];
    await act('change_record_type', { plural: 'Partners', listColumns: ['name', 'website'], version: t.version }); await act('change_record_layout', { sections, version: t.page.version }); const o = await s.engine.resolveObject(s.agency.id, O); expect(o).toMatchObject({ plural: 'Partners', label: 'Organization', listColumns: ['name', 'website'] }); expect(o.sections.find((x) => x.key === 's_new')!.fields).toEqual(['website']); expect((await field('website')).label).toBe('Web page');
    expect(await words(act('change_record_type', { plural: 'Others', version: t.version }))).toMatch(/changed this since/); expect(await words(act('change_record_layout', { sections: [{ key: 'a', label: 'A', fields: ['website'] }] }))).toMatch(/is required to save a record/); expect(await words(act('change_record_type', { listColumns: ['nobody'] }))).toBe('A list needs at least one column.');
    await act('change_record_layout', { sections: null }); expect((await type()).changed.sort()).toEqual(['listColumns', 'plural']); const { entries } = await s.act(admin, 'list_setup_changes', { item: O }); await s.act(admin, 'restore_setup_change', { change_id: entries.at(-1).id, state: 'before' }); expect((await type()).changed).toEqual([]); expect((await field('website')).label).toBe('Web page');
  });
  it('keeps a draft of the page until it is published, and says when the page moved on', async () => {
    const type = () => act('get_record_type', {}); const t = await type(); const draft = t.now.sections.map((x: { label: string }, i: number) => (i ? x : { ...x, label: 'Basics' })); const page = async () => (await s.engine.resolveObject(s.agency.id, O)).sections[0]!.label; const before = await page();
    const d = await act('save_layout_draft', { sections: draft, seen: null }); expect(await page()).toBe(before); expect((await type()).draft).toMatchObject({ outdated: false, saved_by: expect.any(String) }); expect(await words(act('save_layout_draft', { sections: draft, seen: null }))).toMatch(/changed this draft since/);
    await act('save_layout_draft', { sections: draft, seen: d.saved_at }); await act('publish_layout_draft', {}); expect(await page()).toBe('Basics'); expect((await type()).draft).toBeNull();
    await act('save_layout_draft', { sections: t.now.sections }); const { entries } = await s.act(admin, 'list_setup_changes', { item: O, kind: 'record_layout' }); await s.act(admin, 'restore_setup_change', { change_id: entries[0].id, state: 'before' }); expect(await page()).toBe(before);
    expect((await type()).draft.outdated).toBe(true); expect(await words(act('publish_layout_draft', {}))).toMatch(/Publishing replaces that change/); await act('discard_layout_draft', {}); expect(await words(act('publish_layout_draft', {}))).toBe('There is no draft to publish.');
  });
  it('shows a field added after the layout, and leaves out one that was taken off the page', async () => {
    const type = () => act('get_record_type', {}); const on = async (k: string) => (await s.engine.resolveObject(s.agency.id, O)).sections.find((x) => x.fields.includes(k))?.label; await act('change_record_layout', { sections: null }); const a = await add('Off page', 'text'); expect(await on(a)).toBe('Additional information');
    const t = await type(); expect(t.now.sections.some((x: { fields: string[] }) => x.fields.includes(a))).toBe(true); const without = (await type()).now.sections.map((x: { fields: string[] }) => ({ ...x, fields: x.fields.filter((f) => f !== a) })); await act('change_record_layout', { sections: without }); expect(await on(a)).toBeUndefined();
    const b = await add('Later', 'text'); expect(await on(b)).toBe('Additional information'); expect(await on(a)).toBeUndefined(); await act('change_record_field', { key: a, label: 'Off page', settings: { required: true } }); expect(await on(a)).toBe('Additional information');
    expect(await words(act('change_record_layout', { sections: without }))).toBe('Off page is required to save a record. Add it to a section.'); await act('change_record_field', { key: a, label: 'Off page', settings: {} }); await act('change_record_layout', { sections: null });
  });
  it('marks a field required or read-only on the page, for people and not for the steps of the product', async () => {
    const { refuseLocked } = s.engine; const now = async () => (await act('get_record_type', {})).now.sections as Array<{ key: string; label: string; fields: string[]; required?: string[]; locked?: string[] }>; const o = await org('Marked', { phone: '8055550100' });
    // The mark goes with its field, also when it was dragged to another section.
    const all = await now(); const marked = all.map((x, i) => ({ ...x, ...(i ? {} : { required: ['website'], locked: ['phone'] }) })); await act('change_record_layout', { sections: marked }); const live = await s.engine.resolveObject(s.agency.id, O);
    expect(live.fieldMap.get('website')!.required).toBe(true); expect(live.fieldMap.get('phone')!.locked).toBe(true); expect((await now()).find((x) => x.fields.includes('phone'))!.locked).toEqual(['phone']); expect(await words(org('No site'))).toMatch(/is required/);
    expect(await words(refuseLocked(admin, O, { phone: '8055550199' }, o.id))).toMatch(/is read-only on this page/); expect(await words(refuseLocked(admin, O, { phone: o.phone, website: 'https://a.example' }, o.id))).toBe('saved'); expect(await words(refuseLocked(admin, O, { phone: '' }))).toBe('saved'); expect(await words(refuseLocked(admin, O, { phone: '8055550199' }))).toMatch(/read-only/);
    await s.engine.updateRecord(admin, O, o.id, { phone: '8055550123', website: 'https://a.example' }); expect((await read(o.id)).phone).toMatch(/0123$/);
    expect(await words(act('change_record_layout', { sections: marked.map((x) => ({ ...x, locked: x.fields.includes('name') ? ['name'] : [], required: [] })) }))).toMatch(/cannot be read-only/);
    const { entries } = await s.act(admin, 'list_setup_changes', { item: O, kind: 'record_layout' }); expect(JSON.stringify(entries[0])).toMatch(/is now required.*is now read-only/); await act('change_record_layout', { sections: null }); expect((await s.engine.resolveObject(s.agency.id, O)).fieldMap.get('phone')!.locked).toBeUndefined();
  });
  it('gives a new task the usual priority of its type', async () => {
    const { saveTodoSettings } = await import('../../src/modules/tasks/my.js'); await saveTodoSettings(admin, { statuses: [], memberRequired: [], priorities: { call: 'high' } }); const make = (more: object) => s.engine.createRecord(admin, 'task', { subject: 'ZZTEST', status: 'open', ...more });
    expect((await make({ type: 'call' })).priority).toBe('high'); expect((await make({ type: 'call', priority: 'low' })).priority).toBe('low'); expect((await make({ type: 'review' })).priority).toBe('normal');
  });
});
