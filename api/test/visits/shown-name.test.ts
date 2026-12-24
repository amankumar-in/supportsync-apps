import { describe, expect, it } from 'vitest';
import { HIDDEN_NAME, shownName } from '../../src/modules/visits/shown-name.js';

const host = { id: 'h', name: 'ZZTEST Harper Cruz', role: 'host' };
const one = { id: 'a', name: 'Avery Zztest', role: 'member' };
const two = { id: 'b', name: 'Blake Zztest', role: 'member' };
const guest = { id: 'g', name: 'Gale Zztest', role: 'guest' };

describe('names in a group video visit', () => {
  const rules = { group: true, firstNames: true, hideList: false };
  it('shows members and guests only the first name of another member or guest', () => {
    expect(shownName(rules, one, two)).toBe('Blake');
    expect(shownName(rules, guest, one)).toBe('Avery');
    expect(shownName(rules, one, guest)).toBe('Gale');
  });
  it('shows staff, and a person themselves, in full', () => {
    expect(shownName(rules, host, two)).toBe(two.name);
    expect(shownName(rules, one, host)).toBe(host.name);
    expect(shownName(rules, one, one)).toBe(one.name);
  });
  it('shows no name when the list is hidden', () => {
    expect(shownName({ ...rules, hideList: true }, one, two)).toBe(HIDDEN_NAME);
    expect(shownName({ ...rules, hideList: true }, host, two)).toBe(two.name);
  });
  it('leaves a visit that is not a group alone', () => expect(shownName({ ...rules, group: false, hideList: true }, one, two)).toBe(two.name));
});
