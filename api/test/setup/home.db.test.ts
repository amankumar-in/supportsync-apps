// An administrator sets up an agency without SupportSync: steps, defaults, hours, features, what is shipped and what is changed, starter packages and requests.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('setting up an agency', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx;
  /** As the next request would see the agency. */
  const fresh = async () => { for (const c of [admin, worker]) c.agency = (await at.db.query<any>(`select * from agency where id = $1`, [at.agency.id]))[0]; };
  const act = async (name: string, input: unknown = {}, who = admin) => { await fresh(); const { enterAgency, requestScope, runScope } = await import('../../src/db/scope.js'); const r = await runScope(requestScope(null), async () => { enterAgency(at.agency.id, who.user.id); return at.act(who, name, input); }); await fresh(); return r; };
  beforeAll(async () => { at = await setupAgency('Setup home'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); });
  afterAll(async () => { await at?.db.pool.end(); });

  it('ticks a step when the setup proves it, and lets a person keep what was shipped', async () => {
    const start = await act('show_setup_steps'); expect(start.steps.length).toBeGreaterThan(10); expect(start.steps.find((s: any) => s.key === 'profile').done).toBe(false); await expect(act('show_setup_steps', {}, worker)).rejects.toThrow(/administrators/);
    await act('save_agency_hours', { office_hours: { mon: { from: '08:00', to: '17:00' }, tue: { from: '08:00', to: '17:00' }, wed: null, thu: null, fri: null, sat: null, sun: null }, workweek: [1, 2], fiscal_start: 7 }); expect(await act('get_agency_hours')).toMatchObject({ workweek: [1, 2], fiscal_start: 7 });
    await act('mark_setup_step', { step: 'names', done: true }); expect((await act('show_setup_steps')).steps.find((s: any) => s.key === 'names').done).toBe(true); await act('mark_setup_step', { step: 'names', done: false }); expect((await act('show_setup_steps')).steps.find((s: any) => s.key === 'names').done).toBe(false);
  });
  it('changes a default, shows it beside the shipped value, and puts it back', async () => {
    const one = async (key: string) => (await act('list_agency_defaults')).defaults.find((d: any) => d.key === key); const was = await one('class_capacity'); await act('save_agency_default', { key: 'class_capacity', value: 22 }); expect((await one('class_capacity')).value).toBe(22);
    await expect(act('save_agency_default', { key: 'class_capacity', value: -4 })).rejects.toThrow(); await act('save_agency_default', { key: 'class_capacity', shipped: true }); expect((await one('class_capacity')).value).toBe(was.value); await expect(act('save_agency_default', { key: 'class_capacity', value: 3 }, worker)).rejects.toThrow();
  });
  it('keeps the logo off copies of records and on letters, and asks for a mailing address before it prints one', async () => {
    const { letterheadOf } = await import('../../src/modules/setup/brand.js'); const { randomUUID } = await import('node:crypto'); const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const sha = randomUUID().replaceAll('-', '').repeat(2); await at.db.query(`insert into agency_image (agency_id, sha256, bytes, mime, width, height, created_at) values ($1, $2, $3, 'image/png', 1, 1, $4)`, [at.agency.id, sha, await (await import('../../src/platform/kept-files.js')).keepFile(at.agency.id, bytes), new Date('2026-12-01T18:00:00Z')]); await at.db.query(`update agency set branding = branding || $2::jsonb where id = $1`, [at.agency.id, JSON.stringify({ logoUrl: `/api/public/brand/${sha}.png` })]); await fresh();
    expect((await letterheadOf(admin.agency, { paper: 'records' })).logo).toBeTruthy(); await act('save_agency_default', { key: 'records_logo', value: false }); expect((await letterheadOf(admin.agency, { paper: 'records' })).logo).toBeNull(); expect((await letterheadOf(admin.agency, { paper: 'letter' })).logo).toBeTruthy();
    await expect(act('save_agency_default', { key: 'address_letter', value: 'mailing' })).rejects.toThrow(/mailing address/);
  });
  it('numbers new records in the agency’s own way, never twice and never backward', async () => {
    const base = { object: 'member', prefix: 'zzm', digits: 5, next: 500 }; await act('save_record_numbers', base); const m = await at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Number', date_of_birth: '1980-01-01' }); expect(String(m.number)).toMatch(/^ZZM-?00500$/);
    await expect(act('save_record_numbers', { ...base, next: 3 })).rejects.toThrow(); const other = (await act('list_agency_defaults')).numbers.find((n: any) => n.object === 'lead').prefix; await expect(act('save_record_numbers', { ...base, prefix: other, next: undefined })).rejects.toThrow();
  });
  it('turns a feature off: nobody starts a new one, what is on file is read, and the history can put it back', async () => {
    const c = await at.engine.createRecord(admin, 'campaign', { name: 'ZZTEST campaign' }); await act('set_feature', { feature: 'campaigns', on: false }); await expect(at.engine.createRecord(admin, 'campaign', { name: 'ZZTEST second' })).rejects.toThrow(/turned off|is off/i); expect((await at.engine.getRecord(admin, 'campaign', String(c.id))).name).toBe('ZZTEST campaign');
    const f = (await act('list_features')); expect(JSON.stringify(f)).toContain('campaigns'); const h = await act('list_setup_changes', { kind: 'feature' }); expect(h.entries[0]).toMatchObject({ item: 'campaigns' }); await act('restore_setup_change', { change_id: h.entries[0].id, state: 'before' }); await at.engine.createRecord(admin, 'campaign', { name: 'ZZTEST third' });
    await expect(act('set_feature', { feature: 'gifts', on: true, programs_off: ['00000000-0000-4000-8000-000000000001'] })).rejects.toThrow(/by program/);
  });
  it('marks each item as shipped, changed or the agency’s own, and puts a changed one back', async () => {
    const lists = async () => (await act('list_setup_items', { group: 'picklists' })).groups[0].items as any[]; expect((await lists()).find((i) => i.key === 'pronouns')).toBeUndefined(); await act('add_picklist_values', { key: 'pronouns', labels: ['ZZ mine'] }); expect((await lists()).find((i) => i.key === 'pronouns')).toMatchObject({ origin: 'changed', can_reset: true });
    await act('reset_setup_item', { group: 'picklists', key: 'pronouns' }); expect((await lists()).find((i) => i.key === 'pronouns')?.origin ?? 'shipped').toBe('shipped');
    const roles = (await act('list_setup_items', { group: 'roles' })).groups[0]; expect(roles.items.length).toBeGreaterThan(5); expect(roles.items.every((r: any) => r.origin === 'shipped'), JSON.stringify(roles.items.filter((r: any) => r.origin !== 'shipped'))).toBe(true);
    await expect(act('reset_setup_item', { group: 'roles', key: roles.items[0].key })).rejects.toThrow(/as it was shipped/); await expect(act('list_setup_items', {}, worker)).rejects.toThrow(/administrators/);
  });
  it('keeps the words that a setting had before, and restores them', async () => {
    await act('save_agency_default', { key: 'class_capacity', value: 30 }); await act('save_agency_default', { key: 'class_capacity', value: 31 }); const h = await act('list_setup_changes', { kind: 'setting' }); const e = h.entries.find((x: any) => x.can_restore.before); expect(e, JSON.stringify(h.entries)).toBeTruthy(); await act('restore_setup_change', { change_id: e.id, state: 'before' });
    expect((await act('list_agency_defaults')).defaults.find((d: any) => d.key === 'class_capacity').value).toBe(30);
  });
  it('installs a starter package item by item, switched off and unapproved, and takes it back without what was changed', async () => {
    const { packages } = await act('list_starter_packages'); expect(packages.map((p: any) => p.id)).toEqual(expect.arrayContaining(['starter_ecm', 'starter_community_supports', 'starter_crm'])); await expect(act('list_starter_packages', {}, worker)).rejects.toThrow(/role does not allow/);
    const p = await act('show_starter_package', { package: 'starter_ecm' }); const all = p.sections.flatMap((s: any) => s.items); expect(all.length).toBeGreaterThan(5); const items = all.filter((i: any) => i.suggested !== 'blocked').map((i: any) => i.id);
    await expect(act('install_starter_package', { package: 'starter_ecm', version: p.version, token: 'old', items })).rejects.toThrow(/changed since/); const done = await act('install_starter_package', { package: 'starter_ecm', version: p.version, token: p.token, items }); expect(done.installed, JSON.stringify(done)).toBeGreaterThan(0);
    const on = await at.db.query<any>(`select name, enabled, created_by from auto_rule where agency_id = $1 and deleted_at is null and enabled and seed_key is null`, [at.agency.id]); expect(on).toEqual([]);
    const after = await act('show_starter_package', { package: 'starter_ecm' }); expect(after.installed.version).toBe(p.version); expect((await act('show_setup_steps')).steps.find((s: any) => s.key === 'packages').done).toBe(true);
    const prev = await act('preview_package_removal', { install_id: after.installs[0].id }); expect(prev.items.length).toBeGreaterThan(0); if (prev.possible) await act('take_back_package', { install_id: after.installs[0].id, reason: 'ZZTEST not needed' }); expect((await act('show_starter_package', { package: 'starter_ecm' })).installs[0].taken_back).toBe(prev.possible);
  });
  it('installs the package for CRM and referral development', async () => {
    const p = await act('show_starter_package', { package: 'starter_crm' }); const items = p.sections.flatMap((s: any) => s.items).filter((i: any) => i.suggested !== 'blocked').map((i: any) => i.id); const done = await act('install_starter_package', { package: 'starter_crm', version: p.version, token: p.token, items }); expect(done.installed, JSON.stringify(done)).toBeGreaterThan(0);
  });
  it('shows what a new version of a package changed, keeps what the agency changed itself, and takes the update item by item', async () => {
    const title = async (name: string) => (await at.db.query<any>(`select subject from o_task_template where agency_id = $1 and name = $2 and deleted_at is null`, [at.agency.id, name]))[0].subject; const mine = 'Partner: first visit'; const theirs = 'Lead: first call'; const both = 'Partner: agreement renewal';
    await at.db.query(`update o_task_template set subject = 'ZZTEST own words' where agency_id = $1 and name = any($2)`, [at.agency.id, [mine, both]]);
    await at.db.query(`insert into pc_pack_version (pack_id, version, content, hash, source, created_at) select pack_id, 2, jsonb_set(content, '{sections,task_templates}', (select jsonb_agg(case when i->>'label' = any($1) then jsonb_set(i, '{data,subject}', '"ZZTEST new words"') else i end) from jsonb_array_elements(content->'sections'->'task_templates') i)), 'zztest', source, created_at from pc_pack_version v where version = 1 and pack_id = (select id from pc_pack where key = 'starter_crm')`, [[theirs, both]]);
    const p = await act('show_starter_package', { package: 'starter_crm' }); expect(p).toMatchObject({ update: true, version: 2 }); expect(p.versions[0].news.changed.sort()).toEqual([theirs, both].sort()); const of = (label: string) => p.sections.flatMap((s: any) => s.items).find((i: any) => i.label === label);
    expect(of(mine)).toMatchObject({ suggested: 'keep', words: 'Changed by your agency' }); expect(of(both)).toMatchObject({ suggested: 'keep', words: 'Changed by your agency and by SupportSync' }); expect(of(theirs)).toMatchObject({ suggested: 'update', words: 'New version' });
    await act('install_starter_package', { package: 'starter_crm', version: 2, token: p.token, items: [of(theirs).id] }); expect(await title(theirs)).toBe('ZZTEST new words'); expect(await title(mine)).toBe('ZZTEST own words'); expect(await title(both)).toBe('ZZTEST own words'); expect((await act('show_starter_package', { package: 'starter_crm' })).update).toBe(false);
  });
  it('asks SupportSync for what it cannot do itself, and reads the answers in one thread', async () => {
    await act('ask_setup_change', { area: 'missing', title: 'ZZTEST a second logo', text: 'ZZTEST we need a second logo on letters.' });
    const { requests } = await act('list_setup_requests'); expect(requests[0]).toMatchObject({ title: 'ZZTEST a second logo', state: 'open' }); await act('answer_setup_request', { request_id: requests[0].id, withdraw: true, text: 'Solved' }); expect((await act('list_setup_requests')).requests[0].state).toBe('withdrawn'); await expect(act('list_setup_requests', {}, worker)).rejects.toThrow();
  });
  it('gives every open window a new mark after a change', async () => {
    const { setupMark: mark } = await import('../../src/modules/setup/home.js'); const a = await mark(admin); await act('save_agency_default', { key: 'class_capacity', value: 12 }); expect(await mark(admin)).not.toEqual(a);
  });
});
