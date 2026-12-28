// An answer given while the last one is still being saved is not taken for another person's change (web/src/lib/one-save.ts).
import { beforeEach, describe, expect, it } from 'vitest';
import { OneSave, type Told } from '../../web/src/lib/one-save.js';

const until = () => { let go!: () => void; const p = new Promise<void>((r) => { go = r; }); return { p, go }; };
const turn = () => new Promise((r) => setTimeout(r, 0));

describe('one save at a time', () => {
  let held: string[]; let version: number; let told: Told[]; let gate: Promise<void> | null; let together: number; let most: number; let down: boolean;
  const send = async (next: string[], from: string | undefined) => {
    together += 1; most = Math.max(most, together);
    try { if (gate) await gate; if (down) throw new Error('no connection'); if (from !== String(version)) throw new Error('changed by someone else'); held = next; version += 1; return String(version); } finally { together -= 1; }
  };
  const make = () => new OneSave<string[]>('1', { send, tell: (s) => { told.push(s); } });
  beforeEach(() => { held = []; version = 1; told = []; gate = null; together = 0; most = 0; down = false; });

  it('a change during a slow save goes with the next one, with the version the first answered with', async () => {
    const slow = until(); gate = slow.p; const s = make(); s.give(['a']); const first = s.flush(); await turn();
    s.give(['a', 'b']); const second = s.flush(); s.give(['a', 'b', 'c']); await turn(); expect(most).toBe(1); expect(s.open).toBe(true);
    gate = null; slow.go(); expect(await first).toBe(true); expect(await second).toBe(true);
    expect(held).toEqual(['a', 'b', 'c']); expect(most).toBe(1); expect(version).toBe(3); expect(told).not.toContain('failed'); expect(told.at(-1)).toBe('saved'); expect(s.open).toBe(false);
  });
  it('a failed save keeps the newest answers, and trying again saves them', async () => {
    const slow = until(); gate = slow.p; down = true; const s = make(); s.give(['old']); const first = s.flush(); await turn(); s.give(['new']); slow.go();
    expect(await first).toBe(false); expect(told.at(-1)).toBe('failed'); expect(s.changed).toBe(true); down = false; gate = null; expect(await s.flush()).toBe(true); expect(held).toEqual(['new']);
  });
  it('a change by another person is still refused, and nothing of theirs is written over', async () => {
    const s = make(); version = 7; held = ['theirs']; s.give(['mine']); expect(await s.flush()).toBe(false); expect(held).toEqual(['theirs']); expect(told.at(-1)).toBe('failed'); expect(s.changed).toBe(true);
  });
  it('signing waits for the save on its way, and an answer given while it runs waits for the signing', async () => {
    const slow = until(); gate = slow.p; const s = make(); s.give(['a']); void s.flush(); await turn(); let signed = 0; const signing = until();
    const step = s.during(async (from) => { signed = version; expect(from).toBe(String(version)); await signing.p; version += 1; return { at: String(version) }; }, (r) => r.at);
    await turn(); expect(signed).toBe(0); gate = null; slow.go(); await turn(); await turn(); expect(signed).toBe(2);
    s.give(['a', 'b']); const last = s.flush(); await turn(); expect(held).toEqual(['a']); signing.go(); expect((await step)?.done.at).toBe('3'); expect(await last).toBe(true); expect(held).toEqual(['a', 'b']);
  });
  it('nothing is signed over answers that could not be saved', async () => {
    down = true; const s = make(); s.give(['a']); let signed = false; expect(await s.during(async () => { signed = true; return {}; }, () => undefined)).toBeNull(); expect(signed).toBe(false);
  });
});
