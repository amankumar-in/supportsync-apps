import { expect, it } from 'vitest';
import { An, an } from '../src/lib/words.js';

it('puts the right article before a noun', () => {
  expect(['incoming referral', 'member', 'appointment', 'unit', 'user', 'ECM case', 'CS case', 'authorization', 'one-time charge'].map(an)).toEqual(['an incoming referral', 'a member', 'an appointment', 'a unit', 'a user', 'an ECM case', 'a CS case', 'an authorization', 'a one-time charge']); expect(An('incident')).toBe('An incident');
});
