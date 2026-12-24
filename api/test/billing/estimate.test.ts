// ELIG-155: the fee for a code on a date is the newest one in effect, a row without a modifier first; none means no amount.
import { describe, expect, it } from 'vitest';
import { feeFor } from '../../src/modules/billing/estimate.js';

const fee = (over: Record<string, unknown>) => ({ service_code: 'T1016', modifier_1: null, amount: 10, effective_from: '2026-01-01', effective_to: null, description: null, ...over });
describe('the fee of a code', () => {
  it('is the newest row in effect without a modifier', () => {
    const fees = [fee({ amount: 10 }), fee({ amount: 12, effective_from: '2026-07-01' }), fee({ amount: 99, modifier_1: 'U1', effective_from: '2026-09-01' }), fee({ amount: 7, effective_from: '2027-01-01' })];
    expect(feeFor(fees, 'T1016', '2026-12-01')?.amount).toBe(12);
    expect(feeFor(fees, 'T1016', '2026-02-01')?.amount).toBe(10);
    expect(feeFor(fees, 'G9008', '2026-02-01')).toBeNull();
  });
});
