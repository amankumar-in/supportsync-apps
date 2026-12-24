// ELIG-236: a charge without an authorization can be released by hand, and only that finding, not the others about authorizations.
import { describe, expect, it } from 'vitest';
import { overridableCodes } from '../../src/modules/billing/checks.js';

describe('a charge without an authorization', () => {
  it('may be accepted, the other authorization findings may not', () => {
    expect(overridableCodes).toContain('no_authorization');
    expect(overridableCodes).not.toContain('authorization_other_provider');
  });
});
