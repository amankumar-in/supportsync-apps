// Background jobs wait until the tables are done: at the first start of a new version the columns they read do not exist yet.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
/** Timers that belong to one connection, one page or the clock, and start no work of their own. */
const OWN = new Set(['src/lib/jobs.ts', 'src/lib/clock.ts', 'src/lib/leaving.ts', 'src/modules/visits/hub.ts', 'src/routes/assistant.ts', 'src/modules/cards/ocr.ts']);

describe('background jobs', () => {
  afterEach(() => { vi.useRealTimers(); vi.resetModules(); });
  it('do not run before they are started, however long that takes', async () => {
    vi.useFakeTimers(); const { every, once, startJobs } = await import('../../src/lib/jobs.js'); const seen: string[] = [];
    every(async () => { seen.push('every'); }, 1000); once(async () => { seen.push('once'); }, 500); const stopped = every(async () => { seen.push('stopped'); }, 1000); stopped.stop();
    vi.advanceTimersByTime(600_000); expect(seen).toEqual([]);
    startJobs(); vi.advanceTimersByTime(2000); expect(seen).toEqual(['once', 'every', 'every']);
    const late = every(async () => { seen.push('late'); }, 100); vi.advanceTimersByTime(150); late.stop(); vi.advanceTimersByTime(500); expect(seen.filter((x) => x === 'late')).toHaveLength(1);
  });
  it('are started after the tables and every start-up step, and people do not wait for the long ones', () => {
    const s = readFileSync('src/server.ts', 'utf8'); const at = ['await syncObjectTables()', 'now.first)', 'app.ready()', "process.on('SIGTERM'", 'app.listen(', "across('start-up', repairs)", 'startJobs()'].map((x) => s.indexOf(x));
    expect(at.every((x) => x > 0)).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('have no timer of their own', () => {
    const found = files('src').filter((f) => !OWN.has(f) && !f.includes('/scripts/')).filter((f) => /\bsetInterval\(|\bsetTimeout\([^\n]*\)\.unref\(\)/.test(readFileSync(f, 'utf8')));
    expect(found, 'Use every(…) or once(…) from lib/jobs.ts').toEqual([]);
  });
});
