// The encrypted store of a staff device (web/src/lib/offline/vault.ts): what opens it, what closes it, and that nothing readable stands in it.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as vault from '../../web/src/lib/offline/vault';

const half = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'); const PASSWORD = 'river stone lantern 42'; const WORDS = 'ZZTEST words nobody may read';
let n = 0; const device = async () => { const user = `u${++n}`; const server = half(); const key = await vault.makeDevice({ agency: 'a', user, person: 'ZZTEST Person' }, { device_id: `d${n}`, device_token: 'x'.repeat(40), server_half: server }, PASSWORD); return { owner: vault.ownerOf('a', user), server, key }; };
const row = async (owner: string) => (await vault.deviceOf(owner))!;
afterEach(() => { vi.useRealTimers(); });

describe('the offline store of a device', () => {
  it('opens with the half of the server or with the password, and with nothing else', async () => {
    const d = await device(); await vault.putItem(d.key, d.owner, { id: `i${n}`, kind: 'note', madeAt: new Date().toISOString() }, { about: 'ZZTEST', data: { narrative: WORDS } }); const [kept] = await vault.outbox(d.owner);
    expect(Buffer.from(kept!.body).toString('latin1')).not.toContain('ZZTEST'); const signed = await vault.unlock(await row(d.owner), d.server); expect((await vault.readItem<{ data: { narrative: string } }>(signed, kept!)).data.narrative).toBe(WORDS);
    const typed = await vault.unlockWithPassword(d.owner, PASSWORD); expect(typed.key).not.toBeNull(); expect((await vault.readItem<{ data: { narrative: string } }>(typed.key!, kept!)).data.narrative).toBe(WORDS);
    await expect(vault.unlock(await row(d.owner), half())).rejects.toThrow(); expect(await vault.unlockWithPassword(d.owner, 'another password')).toEqual({ key: null, left: vault.TRIES - 1 });
    // The password alone is not enough on another device: the key that never leaves this browser is part of the lock.
    const other = await device(); await expect(vault.readItem((await vault.unlockWithPassword(other.owner, PASSWORD)).key!, kept!)).rejects.toThrow();
  });

  it('deletes the password after ten wrong tries and keeps what was not sent for the next sign-in', async () => {
    const d = await device(); await vault.putItem(d.key, d.owner, { id: `i${n}`, kind: 'note', madeAt: new Date().toISOString() }, { data: 1 });
    for (let left = vault.TRIES - 1; left >= 0; left -= 1) expect(await vault.unlockWithPassword(d.owner, 'wrong')).toEqual({ key: null, left });
    expect(vault.hasPassword(await row(d.owner))).toBe(false); expect(await vault.unlockWithPassword(d.owner, PASSWORD)).toEqual({ key: null, left: 0 }); expect(await vault.readItem(await vault.unlock(await row(d.owner), d.server), (await vault.outbox(d.owner))[0]!)).toEqual({ data: 1 });
    await vault.setPassword(await row(d.owner), d.server, 'a new one for this phone'); expect((await vault.unlockWithPassword(d.owner, 'a new one for this phone')).key).not.toBeNull();
  }, 60_000);

  it('counts for 24 hours after a sign-in, and not after a sign-out', async () => {
    const d = await device(); vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 3_600_000 }); expect(vault.passwordCounts(await row(d.owner))).toBe(false); expect((await vault.unlockWithPassword(d.owner, PASSWORD)).key).toBeNull();
    await vault.renewPassword(d.owner, true); expect((await vault.unlockWithPassword(d.owner, PASSWORD)).key).not.toBeNull(); await vault.putPack(d.key, d.owner, { id: `p${n}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, { member: WORDS });
    await vault.endSession(); expect(await vault.packs(d.owner)).toEqual([]); expect((await vault.unlockWithPassword(d.owner, PASSWORD)).key).toBeNull(); await vault.renewPassword(d.owner, true); expect((await vault.unlockWithPassword(d.owner, PASSWORD)).key).not.toBeNull();
    await vault.renewPassword(d.owner, false); expect(vault.hasPassword(await row(d.owner))).toBe(false);
  }, 60_000);

  it('erases everything of the person when the device was removed', async () => {
    const d = await device(); await vault.putItem(d.key, d.owner, { id: `i${n}`, kind: 'note', madeAt: new Date().toISOString() }, { data: 1 }); await vault.erase(d.owner); expect(await vault.deviceOf(d.owner)).toBeUndefined(); expect(await vault.outbox(d.owner)).toEqual([]);
  });
});
