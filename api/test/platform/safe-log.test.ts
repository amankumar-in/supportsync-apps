import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { guardConsole, nameInLog, safeLogger, maskValues, safeError } from '../../src/lib/safe-log.js';

/** An app that logs like the server does, and what it wrote. */
function logging() {
  const lines: string[] = []; const app = Fastify({ logger: { level: 'info', ...safeLogger, stream: { write: (line: string) => { lines.push(line); } } } });
  app.setNotFoundHandler((_r, reply) => reply.code(404).send({}));
  app.get('/api/unsubscribe/:token', async () => ({})); app.get('/api/fails', async (r) => { r.log.error(Object.assign(new Error('duplicate key: Key (email)=(rosa@zztest.example) already exists'), { code: '23505', constraint: 'user_email_key' })); r.log.error({ error: 'invalid input: "ZZTEST Rosa"' }, 'A step failed'); return {}; });
  return { app, said: () => lines.join('') };
}

describe('what the server writes in its log', () => {
  it('names the agency and the person of a request by their IDs, on every line after they are known', async () => {
    const lines: string[] = []; const app = Fastify({ logger: { level: 'info', ...safeLogger, stream: { write: (line: string) => { lines.push(line); } } } });
    app.get('/api/x', async (r) => { nameInLog(r, 'agency-1', 'person-1'); r.log.info('Saved'); return {}; }); await app.inject('/api/x'); await app.close();
    const line = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.msg === 'Saved')!; expect(line).toMatchObject({ agency: 'agency-1', person: 'person-1' }); expect(line.reqId).toBeTruthy();
  });
  it('names the pattern of an address, never the address, its search or where it came from', async () => {
    const { app, said } = logging();
    await app.inject({ url: '/api/unsubscribe/rosa@zztest.example?search=ZZTEST', remoteAddress: '203.0.113.9' }); await app.inject({ url: '/api/nowhere/ZZTEST-Rosa', remoteAddress: '203.0.113.9' }); await app.close();
    expect(said()).toContain('/api/unsubscribe/:token'); expect(said()).not.toMatch(/zztest|203\.0\.113/i);
  });
  it('keeps the kind and place of an error, without the value that caused it', async () => {
    const { app, said } = logging(); await app.inject('/api/fails'); await app.close();
    expect(said()).toContain('user_email_key'); expect(said()).toContain('23505'); expect(said()).toContain('safe-log.test.ts'); expect(said()).toContain('A step failed'); expect(said()).not.toMatch(/zztest/i);
    expect(maskValues('Text to +1 805 555 0100 was refused')).toBe('Text to … was refused'); expect(safeError(new TypeError('x is not a function')).message).toBe('x is not a function');
  });
  it('does the same with everything written by console', () => {
    const got: unknown[] = []; const to = { log: () => {}, info: () => {}, warn: () => {}, error: (...x: unknown[]) => { got.push(...x); } }; guardConsole(to); to.error('A step failed', new Error('no person "ZZTEST Rosa"'));
    expect(got[0]).toBe('A step failed'); expect(JSON.stringify(got)).not.toMatch(/zztest rosa/i);
  });
});
