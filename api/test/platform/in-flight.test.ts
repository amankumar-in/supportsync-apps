// The same question asked again while its answer is on the way gets that answer and asks nothing (lib/in-flight.ts).
import { describe, expect, it } from 'vitest';
import { shared, sharedNow } from '../../src/lib/in-flight.js';

describe('one answer for the same question while it is on the way', () => {
  it('asks once for many who ask together, and again once it is answered', async () => {
    let asked = 0; let finish: (value: number) => void = () => undefined;
    const run = () => { asked += 1; return new Promise<number>((done) => { finish = done; }); };
    const all = [shared('k', run), shared('k', run), shared('k', run)]; const other = shared('other', async () => 'x');
    expect(asked).toBe(1); finish(7); expect(await Promise.all(all)).toEqual([7, 7, 7]); expect(await other).toBe('x'); expect(sharedNow()).toBe(0);
    const again = shared('k', run); expect(asked).toBe(2); finish(8); expect(await again).toBe(8);
  });
  it('gives a failure to everyone who waited for it, and forgets it', async () => {
    const all = [shared('f', async () => { throw new Error('no'); }), shared('f', async () => 1)];
    await expect(all[0]).rejects.toThrow('no'); await expect(all[1]).rejects.toThrow('no'); expect(sharedNow()).toBe(0);
    expect(await shared('f', async () => 2)).toBe(2);
  });
});
