import { describe, expect, it } from 'vitest';
import { dateOrderOf, guessFields, guessValue, profile, splitMoment, toClock, toIsoDay } from '../../src/modules/imports/detect.js';

describe('what a file seems to hold', () => {
  it('matches headings to fields, never two to one', () => {
    const fields = [{ key: 'first_name', label: 'First name' }, { key: 'last_name', label: 'Last name' }, { key: 'date_of_birth', label: 'Date of birth' }, { key: 'mobile', label: 'Mobile' }, { key: 'phone', label: 'Work phone' }];
    expect(guessFields(['FIRST NAME', 'Surname', 'DOB', 'Cell', 'First', 'Shoe size'], fields).map((g) => g.field)).toEqual(['first_name', 'last_name', 'date_of_birth', 'mobile', null, null]);
    expect(guessFields(['Handy'], fields, { handy: 'mobile' })[0]).toEqual({ field: 'mobile', sure: true });
  });
  it('asks when a date can be read both ways and says when a column mixes them', () => {
    expect(dateOrderOf(['03/04/2026', '05/06/2026'])).toMatchObject({ order: null, ambiguous: true, example: '03/04/2026' });
    expect(dateOrderOf(['03/04/2026', '25/06/2026']).order).toBe('dmy'); expect(dateOrderOf(['03/24/2026']).order).toBe('mdy'); expect(dateOrderOf(['2026-03-04']).order).toBe('ymd');
    expect(dateOrderOf(['25/06/2026', '06/25/2026'])).toMatchObject({ mixed: true, order: null }); expect(dateOrderOf(['04/04/2026']).ambiguous).toBe(false);
  });
  it('reads dates and times, and refuses days that do not exist', () => {
    expect(toIsoDay('3/4/2026', 'mdy', 2026)).toBe('2026-03-04'); expect(toIsoDay('3/4/2026', 'dmy', 2026)).toBe('2026-04-03'); expect(toIsoDay('02/30/2026', 'mdy', 2026)).toBeNull(); expect(toIsoDay('03/04/61', 'mdy', 2026)).toBe('1961-03-04'); expect(toIsoDay('03/04/11', 'mdy', 2026)).toBe('2011-03-04');
    expect(toIsoDay('Mar 4, 2026', null, 2026)).toBe('2026-03-04'); expect(toIsoDay('4 March 2026', null, 2026)).toBe('2026-03-04'); expect(toIsoDay('soon', null, 2026)).toBeNull();
    expect(toClock('2:30 PM')).toEqual({ h: 14, mi: 30 }); expect(toClock('12:05 am')).toEqual({ h: 0, mi: 5 }); expect(toClock('25:00')).toBeNull(); expect(splitMoment('03/04/2026 2:30 PM')).toEqual({ day: '03/04/2026', time: '2:30 PM' });
  });
  it('suggests a near word but does not decide', () => {
    const options = [{ value: 'spanish', label: 'Spanish' }, { value: 'english', label: 'English' }];
    expect(guessValue('SPANISH', options)).toEqual({ target: 'spanish', suggested: null }); expect(guessValue('Span.', options)).toEqual({ target: null, suggested: 'spanish' }); expect(guessValue('Klingon', options)).toEqual({ target: null, suggested: null });
    expect(profile(['a@b.co', 'c@d.org', '']).type).toBe('email'); expect(profile(['1/2/2026', '3/4/2026']).type).toBe('date');
  });
});
