// What may be shown or printed about where a member is. Every person here is fictional.
import { describe, expect, it } from 'vitest';
import { memberReach } from '../../src/modules/members/contact-use.js';

const base = { street: '1 Fictional Way', city: 'Santa Maria', state: 'CA', zip: '93454', phone: '8055550101', phone_alt: '8055550102' };

describe('where a member can be reached', () => {
  it('prints the home address and phone when nothing is marked', () => {
    expect(memberReach(base, 'print')).toMatchObject({ address: { street: '1 Fictional Way', from: 'home' }, phone: '8055550101' });
  });
  it('never gives a confidential home address, and mails to the mailing address', () => {
    const m = { ...base, confidential_address: true, mailing_street: 'PO Box 9', mailing_city: 'Lompoc' };
    expect(memberReach(m, 'mail').address).toMatchObject({ street: 'PO Box 9', from: 'mailing' });
    expect(memberReach(m, 'plan_file').address).toBeNull();
    expect(memberReach({ ...base, confidential_address: true }, 'mail').address).toBeNull();
    // On screen the real address has a step of its own (address-reveal.ts); the one that may be used stands in its place.
    expect(memberReach(m, 'screen').address).toMatchObject({ street: 'PO Box 9' }); // the confidential one has a step of its own
  });
  it('takes an address without a street for no address when something is mailed', () => {
    expect(memberReach({ ...base, street: '' }, 'mail')).toMatchObject({ address: null, addressWhy: 'The mailing address on file has no street.' });
    expect(memberReach({ ...base, mailing_city: 'Lompoc' }, 'mail').address).toMatchObject({ street: '1 Fictional Way', from: 'home' });
  });
  it('leaves out confidential numbers, and everything under a safety hold', () => {
    expect(memberReach({ ...base, confidential_phone: true }, 'print')).toMatchObject({ phone: null, phoneAlt: null, address: { from: 'home' } });
    expect(memberReach({ ...base, safety_hold: true }, 'mail')).toMatchObject({ address: null, phone: null });
    expect(memberReach({ ...base, safety_hold: true }, 'screen').phone).toBe('8055550101');
  });
});
