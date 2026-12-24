// A release that nobody notices: the old server answers until the new one has everybody, says that it leaves, starts no new work and lets what it began finish. NFR-154, NFR-234.
import { describe, expect, it } from 'vitest';
import { every, startJobs } from '../../src/lib/jobs.js';
import { leave, leaving } from '../../src/lib/leaving.js';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
describe('a server that is replaced', () => {
  it('answers a while longer, begins nothing new, lets work finish and then stops', async () => {
    const order: string[] = []; let begun = 0; let finished = 0; startJobs(); every(async () => { begun++; await wait(60); finished++; }, 15); await wait(40); expect(begun).toBeGreaterThan(0);
    const gone = leave(async () => { order.push('closed'); }, async () => { order.push('database left'); }, { answer: 50, finish: 1000 }); const until = begun; expect(leaving()).toBe(true);
    await wait(20); expect(order).toEqual([]); await gone; expect(order).toEqual(['closed', 'database left']); expect(begun).toBe(until); expect(finished).toBe(begun);
  });
});
