// The setup history: numbered, never rewritten, without secrets, and an earlier state can be put back by who may change it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe('secrets', () => {
  it('leave only that they are there and that they changed', async () => {
    const { withoutSecrets } = await import('../../src/platform/setup-history.js');
    expect(withoutSecrets({ host: 'a', api_key: 'x', inner: [{ password: 'y' }] })).toEqual({ host: 'a', api_key: '(secret)', inner: [{ password: '(secret)' }] });
    expect(withoutSecrets({ api_key: 'new' }, { api_key: 'old' })).toEqual({ api_key: '(secret, changed)' });
    expect(withoutSecrets({ password: '', require_password: true })).toEqual({ password: '', require_password: true });
  });
});

describe.skipIf(!url)('setup history', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let h: typeof import('../../src/platform/setup-history.js'); const live = new Map<string, Record<string, unknown> | null>();
  beforeAll(async () => {
    at = await setupAgency('Setup history'); h = await import('../../src/platform/setup-history.js'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager');
    h.registerSetupItem({ kind: 'zz_thing', label: 'Thing', permission: 'setup.customize', read: async (_c, i) => live.get(i) ?? null, apply: async (c, i, s, how) => { const before = live.get(i) ?? null; live.set(i, s); await h.recordSetupChange(c, { kind: 'zz_thing', item: i, label: i, before, after: s, ...how }); } });
  });
  afterAll(async () => { await at?.db.pool.end(); });
  const change = async (s: Record<string, unknown>) => h.setupItem('zz_thing')!.apply!(admin, 'one', s, { source: 'change' });

  it('numbers each change and leaves out a save that changed nothing', async () => {
    await change({ a: 1, b: 2 }); await change({ b: 2, a: 1 }); await change({ a: 5, b: 2 });
    const { entries } = await at.act(admin, 'list_setup_changes', { kind: 'zz_thing' });
    expect(entries.map((e: any) => [e.number, e.lines[0].from, e.lines[0].to, e.user_name])).toEqual([[2, '1', '5', 'Avery Admin'], [1, null, '1', 'Avery Admin']]);
  });
  it('cannot be rewritten', async () => { await expect(at.db.query(`update setup_change set label = 'x' where agency_id = $1`, [at.agency.id])).rejects.toThrow(/cannot be changed/); });
  it('puts an earlier version back as a new change, and only for who may change it', async () => {
    const { entries } = await at.act(admin, 'list_setup_changes', { kind: 'zz_thing' }); const first = entries.at(-1);
    expect((await at.act(worker, 'list_setup_changes', {})).entries).toEqual([]);
    await expect(at.act(worker, 'restore_setup_change', { change_id: first.id, state: 'after' })).rejects.toThrow(/does not allow/);
    await at.act(admin, 'restore_setup_change', { change_id: first.id, state: 'after' }); expect(live.get('one')).toEqual({ a: 1, b: 2 });
    await expect(at.act(admin, 'restore_setup_change', { change_id: first.id, state: 'after' })).rejects.toThrow(/current setup/);
    expect((await at.act(admin, 'list_setup_changes', { kind: 'zz_thing' })).entries[0]).toMatchObject({ number: 3, source: 'restore', note: 'Restored version 1' });
  });
  it('keeps a draft apart until it is published, and says when the live version moved on', async () => {
    const draft = await h.saveDraftOf(admin, 'zz_thing', 'one', { a: 9 }); expect(live.get('one')).toEqual({ a: 1, b: 2 });
    await expect(h.saveDraftOf(admin, 'zz_thing', 'one', { a: 10 }, '2020-01-01T00:00:00Z')).rejects.toThrow(/changed this draft/);
    await h.saveDraftOf(admin, 'zz_thing', 'one', { a: 10 }, new Date(draft.updated_at).toISOString());
    await change({ a: 3 }); await expect(h.publishDraftOf(admin, 'zz_thing', 'one')).rejects.toThrow(/Avery Admin changed the live version/);
    await expect(h.publishDraftOf(worker, 'zz_thing', 'one', { anyway: true })).rejects.toThrow(/does not allow/);
    await h.publishDraftOf(admin, 'zz_thing', 'one', { anyway: true, note: 'Spring intake' }); expect(live.get('one')).toEqual({ a: 10 }); expect(await h.draftOf(admin, 'zz_thing', 'one')).toBeNull();
  });
  it('refuses a save that started from an older state', async () => { await expect(h.refuseStale(at.agency.id, 'zz_thing', 'one', 1)).rejects.toThrow(/since you opened it/); });
});
