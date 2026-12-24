// Picklists, roles, teams and the agency profile write each change in words, can be put back, and stand in one list with the settings of the modules.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('setup history of each kind', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let lists: typeof import('../../src/modules/setup/picklists.js'); let org: typeof import('../../src/modules/setup/organization.js');
  const how = { source: 'change' as const }; const list = async (f: Record<string, unknown> = {}, who = admin) => (await at.act(who, 'list_setup_changes', f)) as { entries: any[]; total: number; kinds: Array<{ value: string }> }; const inside = (e: any) => e.lines.flatMap((l: any) => l.inside ?? [`${l.label}: ${l.from} to ${l.to}`]);
  beforeAll(async () => { at = await setupAgency('History kinds'); lists = await import('../../src/modules/setup/picklists.js'); org = await import('../../src/modules/setup/organization.js'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); });
  afterAll(async () => { await at?.db.pool.end(); });

  it('says what changed in a picklist, and keeps values that records may hold when it is put back', async () => {
    const { picklistOptions } = await import('../../src/platform/engine.js'); const was = await picklistOptions(at.agency.id, 'pronouns'); const first = was[0]!;
    await lists.applyPicklist(admin, 'pronouns', { options: [{ ...first, label: 'ZZ renamed' }, ...was.slice(1).map((o, i) => (i ? o : { ...o, active: false })), { value: 'zz_new', label: 'ZZ new' }] }, how);
    const [e] = (await list({ kind: 'picklist' })).entries; expect(inside(e)).toEqual([`Renamed ${first.label} to ZZ renamed`, `Deactivated ${was[1]!.label}`, 'Added ZZ new']); expect(e.can_restore).toEqual({ before: true, after: false });
    await at.act(admin, 'restore_setup_change', { change_id: e.id, state: 'before' }); const now = await picklistOptions(at.agency.id, 'pronouns'); expect(now.find((o) => o.value === first.value)!.label).toBe(first.label); expect(now.find((o) => o.value === 'zz_new')).toMatchObject({ active: false });
  });
  it('names the permissions of a role, and refuses a restore that locks the person out', async () => {
    const [role] = await at.db.query<{ id: string; permissions: string[] }>(`select id, permissions from role where agency_id = $1 and key = 'care_manager'`, [at.agency.id]); const state = (await org.roleNow(admin, role!.id))!;
    const apply = (await import('../../src/platform/setup-history.js')).setupItem('role')!.apply!; await apply(admin, role!.id, { ...state, permissions: [...(state.permissions as string[]).filter((p) => p !== 'member.view'), 'data.export'], record_access: 'all' }, how);
    const [e] = (await list({ kind: 'role' })).entries; expect(inside(e)).toEqual(expect.arrayContaining([expect.stringMatching(/^Record access: .* to All records$/), 'Added: Export lists and reports', 'Removed: View members']));
    await at.act(admin, 'restore_setup_change', { change_id: e.id, state: 'before' }); expect((await org.roleNow(admin, role!.id))!.permissions).toEqual(state.permissions);
    const mine = (await org.roleNow(admin, admin.role.id))!; await expect(apply(admin, admin.role.id, { ...mine, permissions: [] }, how)).rejects.toThrow(/your own access/);
  });
  it('keeps the agency profile and only the settings that changed', async () => {
    await org.applyAgency(admin, 'profile', { phone: '8055550123', settings: { zz_limit: 5 } }, how); const fresh = async () => (await at.db.query<any>(`select phone, settings from agency where id = $1`, [at.agency.id]))[0];
    expect((await fresh()).settings.zz_limit).toBe(5); const [e] = (await list({ kind: 'agency' })).entries; expect(e.lines.map((l: any) => [l.label, l.from, l.to, l.inside])).toEqual([['Phone', null, '8055550123', undefined], ['Zz limit', null, '5', undefined]]);
    await at.act(admin, 'restore_setup_change', { change_id: e.id, state: 'before' }); expect((await fresh()).phone).toBeNull();
  });
  it('compares any two versions and exports with a permission', async () => {
    const row = async (s: Record<string, unknown>) => { await org.applyAgency(admin, 'profile', s, how); }; await row({ phone: '8055550111' }); await row({ phone: '8055550222' }); const [last] = (await list({ kind: 'agency' })).entries;
    expect((await at.act(admin, 'compare_setup_versions', { kind: 'agency', item: 'profile', older: last.number - 2, newer: last.number })).lines).toEqual([expect.objectContaining({ label: 'Phone', from: null, to: '8055550222' })]);
    // A change of another part between two versions is not read as something that was taken away.
    await row({ settings: { zz_other: 'yes' } }); expect((await at.act(admin, 'compare_setup_versions', { kind: 'agency', item: 'profile', older: last.number, newer: last.number + 1 })).lines).toEqual([expect.objectContaining({ label: 'Zz other', from: null, to: 'yes' })]);
    await expect(at.act(worker, 'compare_setup_versions', { kind: 'agency', item: 'profile', older: 0, newer: 1 })).rejects.toThrow(/not found/i);
    const file = await at.act(admin, 'export_setup_history', { kind: 'agency' }); expect(file.csv).toContain('Phone: 8055550111 to 8055550222'); await expect(at.act(worker, 'export_setup_history', {})).rejects.toThrow(/does not allow/);
  });
  it('lists the settings of a module without its secrets, and setup records, to who may see them', async () => {
    const { audit } = await import('../../src/platform/audit.js'); const who = { agencyId: at.agency.id, userId: admin.user.id, userName: admin.user.name }; await audit({ ...who, action: 'setup', summary: 'Changed the ZZ settings', changes: { zz: { from: { api_key: 'old-key', days: 3 }, to: { api_key: 'new-key', days: 7 } } } });
    await at.engine.createRecord(admin, 'task_queue', { name: 'ZZTEST queue' }); await at.engine.createRecord(admin, 'organization', { name: 'ZZTEST partner' });
    const { entries } = await list(); const s = entries.find((e) => e.label === 'Changed the ZZ settings'); expect(JSON.stringify(s)).not.toMatch(/old-key|new-key/); expect(inside(s)).toContain('Days: 3 to 7'); expect(s.can_restore).toEqual({ before: false, after: false });
    expect(entries.find((e) => e.kind === 'task_queue')).toMatchObject({ what: 'added', to: expect.stringContaining('/o/task_queue/') }); expect(entries.some((e) => e.kind === 'organization')).toBe(false); expect((await list({}, worker)).entries).toEqual([]);
  });
});
