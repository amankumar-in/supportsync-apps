import { describe, expect, it } from 'vitest';
import { clockLabelWords, clockState } from '../../src/modules/workflow/clock-rules.js';

describe('named deadlines', () => {
  it('says what a length rests on in four plain words', () => {
    expect([clockLabelWords('LAW', true), clockLabelWords('PLAN', true), clockLabelWords('SS', true), clockLabelWords('LAW', false), clockLabelWords('TV', true)])
      .toEqual(['Law or DHCS policy', 'Plan document', 'Agency setting', 'Not confirmed', 'Not confirmed']);
  });

  it('runs, comes at risk, is met or missed, and never counts an unconfirmed date', () => {
    const step = { status: 'available', dueDate: '2026-12-20', confirmed: true };
    expect(clockState(step, '2026-12-10')).toBe('running');
    expect(clockState(step, '2026-12-17')).toBe('at_risk');
    expect(clockState({ ...step, warnDays: 14 }, '2026-12-10')).toBe('at_risk');
    expect(clockState(step, '2026-12-21')).toBe('missed');
    expect(clockState({ ...step, status: 'done', doneOn: '2026-12-19' }, '2026-12-30')).toBe('met');
    expect(clockState({ ...step, status: 'done', doneOn: '2026-12-22' }, '2026-12-30')).toBe('missed');
    expect(clockState({ ...step, status: 'skipped' }, '2026-12-30')).toBe('stopped');
    expect(clockState({ ...step, confirmed: false }, '2026-12-30')).toBeNull();
  });
});
