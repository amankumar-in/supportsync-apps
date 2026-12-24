// A page of its own for one role (MEMB-229): that role gets it, the others keep everyone's page, required fields stay, and it can be taken back.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('a page layout for one role', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; const O = 'organization';
  beforeAll(async () => { s = await setupAgency('Role layouts'); admin = await s.person('Ada Admin', 'agency_admin'); worker = await s.person('Wes Worker', 'care_manager'); }, 120_000);
  afterAll(() => s?.db.pool.end());
  const page = async (ctx: Ctx) => (await s.engine.objectFor(ctx, O)).sections.map((x) => [x.label, x.fields.join()]);
  const set = (sections: unknown, version?: number | null) => s.act(admin, 'change_role_layout', { object: O, role_id: worker.role.id, sections, version });

  it('shows the role its own page, keeps a required field on it, and goes back', async () => {
    const usual = await page(admin);
    await expect(s.act(worker, 'change_role_layout', { object: O, role_id: worker.role.id, sections: null })).rejects.toThrow();
    const { version } = await set([{ key: 'mine', label: 'For care managers', columns: 1, fields: ['phone'] }]);
    const theirs = await page(worker);
    expect(theirs[0]![0]).toBe('For care managers'); expect(theirs.flatMap((x) => x[1]!.split(','))).toContain('name');
    expect(await page(admin)).toEqual(usual);
    expect((await s.act(admin, 'get_record_type', { object: O })).roles).toEqual([expect.objectContaining({ role_id: worker.role.id, version })]);
    await expect(set(null, version - 1)).rejects.toThrow(/Ada Admin/);
    // Everyone's page is published again without losing the role's own.
    await s.act(admin, 'change_record_layout', { object: O, sections: [{ key: 'all', label: 'Details', fields: ['name', 'phone'] }] });
    expect((await page(worker))[0]![0]).toBe('For care managers'); expect((await page(admin))[0]![0]).toBe('Details');
    await set(null, version);
    expect(await page(worker)).toEqual(await page(admin));
    const { entries } = await s.act(admin, 'list_setup_changes', { item: `${O}:${worker.role.id}` });
    await s.act(admin, 'restore_setup_change', { change_id: entries[0].id, state: 'before' });
    expect((await page(worker))[0]![0]).toBe('For care managers');
  });
});
