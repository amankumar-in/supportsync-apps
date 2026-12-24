// Picklists: values are added, changed, put in order and deleted one step at a time, with dates that every save respects, and a locked list says why.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('picklists', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let today: string; let addDays: (d: string, n: number) => string; const zone = { zone: 'America/Los_Angeles' };
  const get = (key: string) => at.act(admin, 'get_picklist', { key }) as Promise<any>; const value = async (key: string, v: string) => (await get(key)).options.find((o: any) => o.value === v);
  const member = (x: Record<string, unknown> = {}) => at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Person${Math.floor(performance.now() * 1000)}`, date_of_birth: '1980-01-01', ...x });
  beforeAll(async () => { at = await setupAgency('Picklists'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); const d = await import('../../src/lib/agency-date.js'); addDays = d.addDays; today = d.dayIn(admin.agency.timezone ?? zone.zone); });
  afterAll(async () => { await at?.db.pool.end(); });

  it('lists every picklist with where it is used, for those who may change the setup', async () => {
    const { lists } = (await at.act(admin, 'list_picklists', {})) as any; const pronouns = lists.find((l: any) => l.key === 'pronouns'); expect(pronouns).toMatchObject({ locked: false, changed: false, own: false, used_in: ['Members'] }); expect(lists.find((l: any) => l.key === 'claim_status').locked).toBe(true);
    await expect(at.act(worker, 'list_picklists', {})).rejects.toThrow(/does not allow/);
  });
  it('gives every locked list a reason, and refuses each change of one', async () => {
    const { LOCK_LISTS, LIST_PLACES, lockReason } = await import('../../src/modules/setup/picklist-facts.js'); const { allPicklists } = await import('../../src/platform/registry.js'); const all = allPicklists();
    for (const k of LOCK_LISTS) expect(all.find((l) => l.key === k)?.locked, k).toBe(true); for (const k of Object.keys(LIST_PLACES)) expect(all.find((l) => l.key === k)?.locked, k).toBe(false);
    expect((await get('place_of_service')).locked).toBe(lockReason('place_of_service')); for (const [name, input] of [['add_picklist_values', { labels: ['ZZ'] }], ['order_picklist_values', { by_label: true }], ['reset_picklist', {}]] as const) await expect(at.act(admin, name, { key: 'place_of_service', ...input })).rejects.toThrow(/national standard/);
  });
  it('adds values, refuses a name twice, renames without touching records, and puts them in order', async () => {
    const start = await get('pronouns'); await at.act(admin, 'add_picklist_values', { key: 'pronouns', labels: ['ZZ one', ' ZZ two '], version: start.version }); await expect(at.act(admin, 'add_picklist_values', { key: 'pronouns', labels: ['zz ONE'] })).rejects.toThrow(/already in this list/);
    await expect(at.act(admin, 'add_picklist_values', { key: 'pronouns', labels: ['ZZ late'], version: start.version })).rejects.toThrow(/changed this since you opened it/);
    const m = await member({ pronouns: 'zz_one' }); await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_one', label: 'ZZ renamed', color: 'green' }); expect(await value('pronouns', 'zz_one')).toMatchObject({ label: 'ZZ renamed', color: 'green', own: true, records: 1 });
    expect((await at.engine.getRecord(admin, 'member', String(m.id))).pronouns).toBe('zz_one'); const before = (await get('pronouns')).options.map((o: any) => o.value); await at.act(admin, 'order_picklist_values', { key: 'pronouns', values: ['zz_two', 'zz_one'] }); const after = (await get('pronouns')).options.map((o: any) => o.value);
    expect(after.filter((v: string) => !v.startsWith('zz'))).toEqual(before.filter((v: string) => !v.startsWith('zz'))); expect(after.indexOf('zz_two')).toBeLessThan(after.indexOf('zz_one'));
    await at.act(admin, 'order_picklist_values', { key: 'pronouns', by_label: true }); const words = (await get('pronouns')).options.map((o: any) => o.label).filter((l: string) => !/^other/i.test(l)); expect(words).toEqual([...words].sort((a, b) => a.localeCompare(b)));
  });
  it('deletes only what nothing holds: neither a record nor the setup, by any way of saving', async () => {
    await expect(at.act(admin, 'delete_picklist_value', { key: 'pronouns', value: 'zz_one' })).rejects.toThrow(/on 1 record/); const { applyPicklist } = await import('../../src/modules/setup/picklists.js'); const { picklistOptions } = await import('../../src/platform/engine.js');
    await expect(applyPicklist(admin, 'pronouns', { options: (await picklistOptions(at.agency.id, 'pronouns')).filter((o) => o.value !== 'zz_one') }, { source: 'change' })).rejects.toThrow(/on 1 record/);
    await at.act(admin, 'delete_picklist_value', { key: 'pronouns', value: 'zz_two' }); expect(await value('pronouns', 'zz_two')).toBeUndefined(); const standard = (await get('pronouns')).options.find((o: any) => !o.own).value; await expect(at.act(admin, 'delete_picklist_value', { key: 'pronouns', value: standard })).rejects.toThrow(/standard value/);
    await at.act(admin, 'add_picklist_values', { key: 'marital_status', labels: ['ZZ named'] });
    const { usesOfValue } = await import('../../src/modules/setup/field-uses.js'); await at.db.query(`insert into report (agency_id, name, definition) values ($1, 'ZZ report', $2)`, [at.agency.id, JSON.stringify({ object: 'member', filters: [{ field: 'marital_status', op: 'eq', value: 'zz_named' }] })]);
    expect((await usesOfValue(admin, 'marital_status', 'zz_named')).map((u) => u.name)).toContain('ZZ report'); await expect(at.act(admin, 'delete_picklist_value', { key: 'marital_status', value: 'zz_named' })).rejects.toThrow(/used in 1 other place/); expect(await usesOfValue(admin, 'pronouns', 'zz_named')).toEqual([]);
    expect(((await at.act(admin, 'get_picklist_value_uses', { key: 'pronouns', value: 'zz_one' })) as any).records).toEqual([{ name: 'Member: Pronouns', n: 1 }]);
  });
  it('replaces a value on every record that holds it, in one step', async () => {
    await at.act(admin, 'add_picklist_values', { key: 'marital_status', labels: ['ZZ old', 'ZZ new'] });
    const holders = [await member({ marital_status: 'zz_old' }), await member({ marital_status: 'zz_old' })]; const other = await member({ marital_status: 'zz_named' });
    await expect(at.act(admin, 'replace_picklist_value', { key: 'marital_status', value: 'zz_old', with: 'zz_old' })).rejects.toThrow(/another active value/);
    await expect(at.act(worker, 'replace_picklist_value', { key: 'marital_status', value: 'zz_old', with: 'zz_new' })).rejects.toThrow(/role does not allow/);
    expect(await at.act(admin, 'replace_picklist_value', { key: 'marital_status', value: 'zz_old', with: 'zz_new' })).toEqual({ changed: 2, left: 0 });
    for (const m of holders) expect((await at.engine.getRecord(admin, 'member', String(m.id))).marital_status).toBe('zz_new');
    expect((await at.engine.getRecord(admin, 'member', String(other.id))).marital_status).toBe('zz_named');
  });
  it('keeps an inactive value on its record and refuses it on another, also where several can be chosen', async () => {
    await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_one', active: false }); await expect(member({ pronouns: 'zz_one' })).rejects.toThrow(/no longer in use/);
    const race = (await get('race')).options[0].value; const m = await member({ race: [race] }); await at.act(admin, 'change_picklist_value', { key: 'race', value: race, active: false }); const other = (await get('race')).options[1].value;
    await at.engine.updateRecord(admin, 'member', String(m.id), { race: [race, other] }); await expect(member({ race: [race] })).rejects.toThrow(/no longer in use/);
  });
  it('offers a value only between its dates, for records of those days', async () => {
    await at.act(admin, 'add_picklist_values', { key: 'pronouns', labels: ['ZZ past', 'ZZ next'] }); await expect(at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_past', start_date: today, end_date: addDays(today, -1) })).rejects.toThrow(/must not be before/);
    const m = await member({ pronouns: 'zz_past' }); await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_past', end_date: addDays(today, -1) }); await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_next', start_date: addDays(today, 3) });
    expect(await value('pronouns', 'zz_past')).toMatchObject({ active: false, dated: true }); await expect(member({ pronouns: 'zz_past' })).rejects.toThrow(/could be chosen until/); await expect(member({ pronouns: 'zz_next' })).rejects.toThrow(/can be chosen from/);
    await at.engine.updateRecord(admin, 'member', String(m.id), { preferred_name: 'ZZ', pronouns: 'zz_past' }); const { usDay } = await import('../../src/lib/words.js'); const { entries } = (await at.act(admin, 'list_setup_changes', { kind: 'picklist' })) as any; expect(entries[0].lines[0].inside).toEqual([`ZZ next: starts ${usDay(addDays(today, 3))}`]);
    // Another change of the list does not turn “not today” into “inactive”.
    await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_one', active: true }); await at.act(admin, 'change_picklist_value', { key: 'pronouns', value: 'zz_past', end_date: null }); expect((await value('pronouns', 'zz_past')).active).not.toBe(false);
  });
  it('looks at the day of the record, not at today, where the record has one', async () => {
    await at.act(admin, 'add_picklist_values', { key: 'campaign_type', labels: ['ZZ fair'] }); await at.act(admin, 'change_picklist_value', { key: 'campaign_type', value: 'zz_fair', end_date: addDays(today, -10) }); const { getObject } = await import('../../src/platform/registry.js'); const day = getObject('campaign')!.dateField!;
    await at.engine.createRecord(admin, 'campaign', { name: 'ZZTEST then', type: 'zz_fair', [day]: addDays(today, -20) }); await expect(at.engine.createRecord(admin, 'campaign', { name: 'ZZTEST now', type: 'zz_fair', [day]: today })).rejects.toThrow(/could be chosen until/);
  });
  it('returns to the standard, keeps the last active value, and leaves stages to their own page', async () => {
    await at.act(admin, 'reset_picklist', { key: 'pronouns' }); expect(await value('pronouns', 'zz_one')).toMatchObject({ active: false }); const list = (await get('ethnicity')).options.map((o: any) => o.value); for (const v of list.slice(1)) await at.act(admin, 'change_picklist_value', { key: 'ethnicity', value: v, active: false });
    await expect(at.act(admin, 'change_picklist_value', { key: 'ethnicity', value: list[0], active: false })).rejects.toThrow(/at least one active/); await expect(at.act(admin, 'add_picklist_values', { key: 'opportunity_stage', labels: ['ZZ'] })).rejects.toThrow(/Pipelines page/);
  });
});
