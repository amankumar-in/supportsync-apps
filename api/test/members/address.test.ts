import { describe, expect, it } from 'vitest';
import { addressLacks, splitAddress, stateOfZip } from '../../src/lib/address.js';

describe('an address written on one line', () => {
  it('keeps state and ZIP however they were typed', () => {
    expect(splitAddress('Santa Maria, CA 93454')).toEqual({ street: null, unit: null, city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(splitAddress('12 Elm St, Apt 4, Santa Maria CA 93454-1234')).toEqual({ street: '12 Elm St', unit: 'Apt 4', city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(splitAddress('12 Elm St, Lompoc, 93436')).toEqual({ street: '12 Elm St', unit: null, city: 'Lompoc', state: null, zip: '93436' });
    expect(splitAddress('P.O. Box 7, Orcutt, CA, 93457')).toMatchObject({ street: 'P.O. Box 7', city: 'Orcutt', state: 'CA', zip: '93457' });
    expect(splitAddress('12 Elm St')).toMatchObject({ street: '12 Elm St', city: null });
  });
  it('knows the state from a California ZIP code only, and names what is missing', () => {
    expect(splitAddress('12 Elm St, Lompoc, California 93436')).toMatchObject({ city: 'Lompoc', state: 'CA', zip: '93436' });
    expect([stateOfZip('93436'), stateOfZip('96162-0001'), stateOfZip('97201'), stateOfZip('90000'), stateOfZip(null)]).toEqual(['CA', 'CA', '', '', '']);
    expect(addressLacks({ street: '12 Elm St', city: 'Lompoc', zip: '93436' })).toEqual(['state']); expect(addressLacks({})).toEqual([]); expect(addressLacks({ street: 'a', city: 'b', state: 'CA', zip: '9' })).toEqual([]);
  });
});
