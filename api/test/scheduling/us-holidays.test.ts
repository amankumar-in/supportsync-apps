import { describe, expect, it } from 'vitest';
import { movingFederalHolidays } from '../../src/lib/us-holiday-dates.js';

describe('federal holidays', () => {
  it('works out the moving holidays for 2027', () => {
    expect(Object.fromEntries(movingFederalHolidays(2027).map((h) => [h.name.split(' ')[0], h.date]))).toMatchObject({
      Martin: '2027-01-18', "Washington's": '2027-02-15', Memorial: '2027-05-31', Labor: '2027-09-06', Columbus: '2027-10-11', Thanksgiving: '2027-11-25',
    });
  });
});
