// A reason code the agency ignores (CUST-059): nothing is posted for it, and money never disappears with it.
import { describe, expect, it } from 'vitest';
import { planLine, type PostingAction } from '../../src/modules/billing/posting-rules.js';

const plan = (paid: number, adjustments: Array<{ group: string; reason: string; amount: number }>, action: Record<string, PostingAction>) =>
  planLine({ paid, adjustments, remarks: [] } as never, { charge: 100, expected: null, encounterOnly: false }, { contractualCarcs: ['45'], caseRateCarcs: [], underpaymentTolerance: 0.01, action: (r) => action[r] ?? null });

describe('an ignored reason code', () => {
  it('leaves its amount on the balance and posts the rest', () => {
    const p = plan(60, [{ group: 'CO', reason: '45', amount: 30 }, { group: 'CO', reason: '253', amount: 10 }], { 253: 'ignore' });
    expect(p.entries.map((e) => [e.type, e.amount, e.reason])).toEqual([['payment', 60, null], ['adjustment', 30, '45']]); expect(p.isDenial).toBe(false);
  });
  it('still opens a denial when nothing was paid', () => {
    const p = plan(0, [{ group: 'CO', reason: '253', amount: 100 }], { 253: 'ignore' });
    expect(p.entries.some((e) => e.reason === '253')).toBe(false); expect(p.isDenial).toBe(true); expect(p.workItem?.codes).toContain('253');
  });
});
