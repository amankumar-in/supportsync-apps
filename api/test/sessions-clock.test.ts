import { describe, expect, it } from 'vitest';
import { clockStatus, setClockOffset } from '../src/lib/clock.js';

describe('auth timestamps on a fast server clock', () => {
  it('moves raw server times onto the corrected clock', async () => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' });
    const { fromServerClock } = await import('../src/auth/sessions.js');
    setClockOffset(-5.5 * 3_600_000); // the server runs 5½ hours fast
    expect(clockStatus().offsetMs).toBe(-19_800_000);
    expect(fromServerClock('2026-12-20T13:45:00Z').toISOString()).toBe('2026-12-20T08:15:00.000Z');
    setClockOffset(0);
  });
});
