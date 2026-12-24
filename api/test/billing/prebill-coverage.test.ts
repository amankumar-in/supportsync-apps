// ELIG-096: one run per month of service, asked for that month's latest date.
import { describe, expect, it } from 'vitest';
import { byMonth } from '../../src/modules/billing/prebill-coverage.js';

describe('charges waiting for a coverage check', () => {
  it('are grouped by month of service, each member once', () => {
    expect(byMonth([{ member_id: 'a', service_date: '2026-11-03' }, { member_id: 'a', service_date: '2026-11-20' }, { member_id: 'b', service_date: '2026-12-02' }]))
      .toEqual([{ serviceDate: '2026-12-02', memberIds: ['b'] }, { serviceDate: '2026-11-20', memberIds: ['a'] }]);
  });
});
