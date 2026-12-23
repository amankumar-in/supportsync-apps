import { describe, expect, it } from 'vitest';
import { mayDiscussCare } from '../../src/modules/portal/access.js';

const contact = { id: 'c', member_id: 'm', is_guardian: false, may_discuss: true, may_schedule: false, may_receive_messages: false, may_sign: false, deleted: false, valid_from: null, valid_until: null, relationship: 'parent' as string, authority_verified_on: null as string | null, revoked_on: null as string | null };
const member = { adult: false };
const ask = (c: Partial<typeof contact>, released = false, m: Partial<typeof member & { safety_hold: boolean; is_minor_consent: boolean }> = {}) => mayDiscussCare({ ...contact, ...c }, { ...member, ...m }, '2026-12-23', released);

describe('may staff talk with a helper about care', () => {
  it('needs a signed release or checked legal authority, never a box ticked on the record', () => {
    expect(ask({})).toMatchObject({ yes: false });
    expect(ask({}, true)).toMatchObject({ yes: true, basis: 'consent' });
    expect(ask({ is_guardian: true })).toMatchObject({ yes: false, why: 'their legal authority has not been checked yet' });
    expect(ask({ is_guardian: true, authority_verified_on: '2026-12-01' })).toMatchObject({ yes: true, basis: 'authority', why: 'legal authority checked Dec 1, 2026' });
  });
  it('stops at a safety hold, a minor’s own consent, an ended permission, and a parent of an adult without documented authority', () => {
    expect(ask({}, true, { safety_hold: true }).yes).toBe(false);
    expect(mayDiscussCare({ ...contact, outside_safety_hold: true }, { ...member, safety_hold: true }, '2026-12-23', true).yes).toBe(true);
    expect(ask({}, true, { is_minor_consent: true }).yes).toBe(false);
    expect(ask({ revoked_on: '2026-12-01' }, true).yes).toBe(false);
    expect(ask({ may_sign: true, authority_verified_on: '2026-12-01' }, false, { adult: true }).yes).toBe(false);
    expect(ask({ may_sign: true, relationship: 'sibling', authority_verified_on: '2026-12-01' }).why).toBe('check what the document covers');
    expect(ask({ may_sign: true, authority_verified_on: '2026-12-01' }).yes).toBe(true);
  });
});
