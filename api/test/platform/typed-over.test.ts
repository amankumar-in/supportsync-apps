// Three states of a value: as an open page knew it, as it stands now, and as it was typed. Everybody is fictional.
import { describe, expect, it } from 'vitest';
import { meetTyped, meetValue } from '../../src/platform/typed-over.js';

describe('typing on an open page while the record changes', () => {
  it('keeps what was typed, and what came meanwhile in other fields', () => {
    expect(meetTyped({ narrative: 'ZZTEST a', end_time: null }, { narrative: 'ZZTEST a', end_time: '10:40:00' }, { narrative: 'ZZTEST ab', end_time: null })).toEqual({ values: { narrative: 'ZZTEST ab' }, clash: [] });
  });
  it('knows the same time, day and list in another spelling', () => {
    expect(meetValue('10:05', '10:05:00', '10:10').clash).toEqual([]); expect(meetValue('2027-03-08', new Date('2027-03-08T00:00:00Z'), '2027-03-09')).toEqual({ value: '2027-03-09', clash: [] });
    expect(meetValue({ b: 1, a: 2 }, { a: 2, b: 1 }, { a: 3, b: 1 })).toEqual({ value: { a: 3, b: 1 }, clash: [] }); expect(meetValue([], null, ['x']).clash).toEqual([]);
  });
  it('puts words and items that were added elsewhere under the typed ones', () => {
    expect(meetValue('One.', 'One.\n\nFrom the session.', 'One. Two.')).toEqual({ value: 'One. Two.\n\nFrom the session.', clash: [] }); expect(meetValue(null, 'From the session.', 'Typed.').value).toBe('Typed.\n\nFrom the session.');
    expect(meetValue([{ goal_id: '1' }], [{ goal_id: '1' }, { goal_id: '2' }], [{ goal_id: '1' }, { goal_id: '3' }]).value).toEqual([{ goal_id: '1' }, { goal_id: '3' }, { goal_id: '2' }]);
  });
  it('meets answers one by one, a removed one too', () => {
    expect(meetValue({ a: 1, b: 2, c: 3 }, { a: 1, b: 9, c: 3, d: 4 }, { a: 5, b: 2 })).toEqual({ value: { a: 5, b: 9, d: 4 }, clash: [] });
  });
  it('never joins two times, titles or choices', () => {
    for (const [was, now, typed] of [[null, '10:30:00', '10:25'], ['Visit', 'Visit 2', 'Visit A'], [null, 'phone', 'in_person'], ['', 'Home visit', 'Call']]) expect(meetValue(was, now, typed, 'x')).toEqual({ value: typed, clash: ['x'] });
  });
  it('asks only when the same thing was changed twice', () => {
    expect(meetTyped({ plan: 'A', note: { x: 'A' } }, { plan: 'B', note: { x: 'B' } }, { plan: 'C', note: { x: 'C' } }).clash).toEqual(['plan', 'note.x']); expect(meetValue('A', 'B', 'B').clash).toEqual([]);
  });
});
