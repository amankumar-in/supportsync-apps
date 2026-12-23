import { describe, expect, it } from 'vitest';
import { splitAddress } from '../../src/lib/address.js';

describe('an address written on one line', () => {
  it('keeps state and ZIP however they were typed', () => {
    expect(splitAddress('Santa Maria, CA 93454')).toEqual({ street: null, unit: null, city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(splitAddress('12 Elm St, Apt 4, Santa Maria CA 93454-1234')).toEqual({ street: '12 Elm St', unit: 'Apt 4', city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(splitAddress('12 Elm St, Lompoc, 93436')).toEqual({ street: '12 Elm St', unit: null, city: 'Lompoc', state: null, zip: '93436' });
    expect(splitAddress('P.O. Box 7, Orcutt, CA, 93457')).toMatchObject({ street: 'P.O. Box 7', city: 'Orcutt', state: 'CA', zip: '93457' });
    expect(splitAddress('12 Elm St')).toMatchObject({ street: '12 Elm St', city: null });
  });
});
