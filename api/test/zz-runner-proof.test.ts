import { expect, it } from 'vitest';

it('fails on purpose, to prove the test runner reports a failure', () => { expect(1 + 1).toBe(3); });
