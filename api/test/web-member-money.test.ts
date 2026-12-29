import { describe, expect, it } from 'vitest';
import { figuresOf, PARTS, standingOf, type FigureClaim, type FigureLine } from '../../web/src/modules/billing/member-figures.js';

const LINE_STATUSES = ['ready', 'held', 'non_billable', 'encounter_only', 'on_claim', 'paid', 'denied', 'written_off', 'member_bill'];
const CLAIM_STATUSES = ['draft', 'approved', 'submitted', 'accepted', 'rejected', 'adjudicated', 'closed', 'voided', 'superseded'];
// charge, paid, adjusted, written off, member's part
const MONEY: number[][] = [[75, 0, 0, 0, 0], [12.5, 7.5, 5, 0, 0], [75, 75, 0, 0, 0], [75, 40, 10, 0, 25], [75, 0, 0, 75, 0], [75, 20, 0, 0, 0], [50, 60, 0, 0, 0], [50, 45, 10, 0, 0], [33.33, 11.11, 0.01, 0, 100], [75, -5, 0, 0, 0]];

const every: { line: FigureLine; claim?: FigureClaim }[] = [];
for (const status of LINE_STATUSES) {
  for (const [charge, paid, adjusted, written_off, patient_responsibility] of MONEY) {
    const line = { status, charge, paid, adjusted, written_off, patient_responsibility };
    every.push({ line });
    for (const claimStatus of CLAIM_STATUSES) {
      for (const payer_decision of [null, 'denied']) {
        for (const submitted_at of [null, '2026-12-01']) every.push({ line: { ...line, claim_id: 'c' }, claim: { status: claimStatus, payer_decision, submitted_at } });
      }
    }
  }
}
const sum = (parts: Record<string, number>) => PARTS.reduce((n, k) => n + Math.round(parts[k]! * 100), 0);

describe('a member’s charges and payments', () => {
  it('paid, waiting and every other part add up to what was billed, for every state a charge can have', () => {
    for (const { line, claim } of every) {
      const s = standingOf(line, claim); const f = figuresOf([s]);
      expect(sum(f.parts), JSON.stringify({ line, claim })).toBe(Math.round(f.billed * 100));
      expect(Object.values(f.parts).every((v) => v >= 0)).toBe(true);
    }
    const all = figuresOf(every.map((x) => standingOf(x.line, x.claim)));
    expect(sum(all.parts)).toBe(Math.round(all.billed * 100));
  });
  it('tells a contract adjustment apart and keeps held charges out of billed and waiting', () => {
    const claim = { status: 'closed', submitted_at: '2026-11-18' };
    const paid = standingOf({ status: 'paid', claim_id: 'c', charge: 12.5, paid: 7.5, adjusted: 5 }, claim);
    const held = standingOf({ status: 'held', charge: 75 });
    const sent = standingOf({ status: 'on_claim', claim_id: 'd', charge: 75 }, { status: 'submitted', submitted_at: '2026-12-25' });
    expect([paid.state, held.state, sent.state]).toEqual(['paid', 'held', 'waiting']);
    expect(figuresOf([paid, held, sent])).toMatchObject({ billed: 87.5, parts: { paid: 7.5, adjusted: 5, waiting: 75 } });
  });
});
