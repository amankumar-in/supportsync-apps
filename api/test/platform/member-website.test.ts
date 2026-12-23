// Members and staff read "Member website". What is stored keeps its key, so records saved under the earlier name still show.
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' }); });
import '../../src/objects/index.js';
import { allPicklists } from '../../src/platform/registry.js';

describe('the member website in the lists', () => {
  it('has one stored key under the new label', () => {
    for (const key of ['contact_method', 'compliance_method', 'records_delivery']) {
      const options = allPicklists().find((l) => l.key === key)!.options;
      expect(options.find((o) => o.value === 'member_app')?.label, key).toBe('Member website'); expect(options.some((o) => o.value === 'member_website'), key).toBe(false);
    }
  });
});
