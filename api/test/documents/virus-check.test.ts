// Every file that comes in is shown to the virus check before it is kept or read. A made-up daemon speaks the scanner's own protocol;
// the last test holds the list of doors, so that a new upload cannot be added without the check.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VirusScanner } from '../../src/modules/documents/storage.js';

const BAD = 'ZZTEST-MADE-UP-VIRUS'; const LIMIT = 300_000; let daemon: Server; let scanner: VirusScanner; let s: typeof import('../../src/modules/documents/storage.js'); let mode: 'works' | 'silent' | 'odd' = 'works'; const got: Buffer[] = []; const dir = mkdtempSync(join(tmpdir(), 'zz-scan-'));
beforeAll(async () => {
  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://nobody@127.0.0.1:1/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: dir });
  daemon = createServer((c) => {
    let all = Buffer.alloc(0); c.on('error', () => undefined);
    c.on('data', (d) => {
      if (mode === 'silent') { c.destroy(); return; } all = Buffer.concat([all, d as Buffer]); if (all.toString('latin1').startsWith('zPING\0')) { c.end('PONG\0'); return; }
      const head = 'zINSTREAM\0'.length; if (all.length < head) return; expect(all.subarray(0, head).toString('latin1')).toBe('zINSTREAM\0');
      const parts: Buffer[] = []; let at = head; let size = 0;
      while (at + 4 <= all.length) {
        const n = all.readUInt32BE(at); if (n === 0) { const file = Buffer.concat(parts); got.push(file); c.end(mode === 'odd' ? 'stream: Some ERROR\0' : file.includes(BAD) ? 'stream: ZZTEST.Made-Up FOUND\0' : 'stream: OK\0'); return; }
        size += n; if (size > LIMIT) { c.end('INSTREAM size limit exceeded. ERROR\0'); return; } if (at + 4 + n > all.length) return; parts.push(all.subarray(at + 4, at + 4 + n)); at += 4 + n;
      }
    });
  });
  await new Promise<void>((r) => daemon.listen(0, '127.0.0.1', r)); s = await import('../../src/modules/documents/storage.js'); const { clamav } = await import('../../src/modules/documents/clamav.js');
  scanner = clamav(`tcp://127.0.0.1:${(daemon.address() as { port: number }).port}`); s.setVirusScanner(scanner);
});
afterAll(async () => { s.setVirusScanner(s.noScanner); await new Promise((r) => daemon.close(r)); rmSync(dir, { recursive: true, force: true }); });

describe('the virus check', () => {
  it('sees the whole file, in pieces, from memory and from disk', async () => {
    const data = Buffer.alloc(200_000, 'a'); expect(await s.assertClean(data)).toEqual({ clean: true, scanner: 'ClamAV' }); expect(got.at(-1)!.equals(data)).toBe(true);
    const tmpPath = join(dir, 'one.bin'); writeFileSync(tmpPath, data); expect(await s.assertClean({ tmpPath })).toMatchObject({ clean: true }); expect(got.at(-1)!.equals(data)).toBe(true);
    expect(await s.assertClean(Buffer.alloc(0))).toMatchObject({ clean: true }); expect(await scanner.answers!()).toBe(true);
  });
  it('refuses a file with a virus, and says why one that arrived by itself was left out', async () => {
    const data = Buffer.from(`${'x'.repeat(70_000)}${BAD}`); await expect(s.assertClean(data)).rejects.toThrow('did not pass the virus check'); expect(await s.whyLeftOut(data)).toBe('it did not pass the virus check'); expect(await s.whyLeftOut(Buffer.from('fine'))).toBeNull();
    expect(await scanner.scanBytes!(data)).toEqual({ clean: false, scanner: 'ClamAV', detail: 'ZZTEST.Made-Up' });
  });
  it('never takes a file as checked when there was no clear answer', async () => {
    const no = /could not be checked for viruses/; await expect(s.assertClean(Buffer.alloc(LIMIT + 200_000, 'b'))).rejects.toThrow(no);
    for (const m of ['silent', 'odd'] as const) { mode = m; await expect(s.assertClean(Buffer.from('fine')), m).rejects.toThrow(no); expect(await s.whyLeftOut(Buffer.from('fine'))).toBe('it could not be checked for viruses'); }
    expect(await scanner.answers!()).toBe(true); mode = 'silent'; expect(await scanner.answers!()).toBe(false); mode = 'works';
    const { clamav } = await import('../../src/modules/documents/clamav.js'); expect(await clamav('tcp://127.0.0.1:1').answers!()).toBe(false); await expect(clamav('tcp://127.0.0.1:1').scanBytes!(Buffer.from('fine'))).rejects.toThrow();
  });
  it('without a scanner a file is let through, and never called clean', async () => {
    s.setVirusScanner(s.noScanner); expect(await s.assertClean(Buffer.from('fine'))).toMatchObject({ scanner: 'none' }); s.setVirusScanner(scanner);
  });
});

describe('the doors', () => {
  // A door that hands the file on names the file that checks it.
  const HANDS_ON: Record<string, string> = {
    'modules/forms/routes.ts': 'modules/documents/http-files.ts', 'modules/offline/kinds.ts': 'modules/documents/http-files.ts', 'routes/portal.ts': 'modules/documents/http-files.ts',
    'routes/health-exchange.ts': 'modules/health-exchange/receive.ts', 'routes/migration.ts': 'modules/migration/files.ts', 'routes/time.ts': 'modules/time/expenses.ts', 'routes/reports.ts': 'modules/reports/boards.ts',
  };
  const CHECKS = /\b(assertClean|keepUpload|keepBlob|whyLeftOut|scanBytes)\(/; const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
  it('all lead past the check', () => {
    const doors = files('src').filter((f) => /request\.(file|files|parts)\(|saveRequestFiles|incomingFile\(|\w\.(data|file), 'base64'\)/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(4)); expect(doors.length).toBeGreaterThan(15);
    expect(doors.filter((f) => !CHECKS.test(readFileSync(`src/${HANDS_ON[f] ?? f}`, 'utf8')))).toEqual([]); expect(Object.keys(HANDS_ON).filter((f) => !doors.includes(f))).toEqual([]);
  });
});
