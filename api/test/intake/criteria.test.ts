import { describe, expect, it } from 'vitest';
import { checklistOf, CRITERIA_SETS, outcomeOf } from '../../src/modules/intake/criteria.js';
import type { Ctx } from '../../src/lib/context.js';

const ctx = { agency: { timezone: 'America/Los_Angeles' }, role: { key: 'care_manager' }, can: () => true } as unknown as Ctx;
const tables = (dob: string) => checklistOf(ctx, { id: 'r', person_dob: dob, referral_date: '2026-12-01', received_at: '2026-12-01T20:00:00Z' } as never);

describe('the eligibility checklist', () => {
  it('shows the adult tables from 21 and the child tables under it, on the referral date', () => {
    expect(tables('2005-12-01').tables.map((t) => t.table)).toEqual(['3A', '3B', '3C', '3D', '3E', '3F', '3G']);
    expect(tables('2005-12-02')).toMatchObject({ age: 20, ageGroup: 'child' });
    expect(tables('').tables).toEqual([]);
  });
  it('never offers the plan’s own unconfirmed criteria and lists the ten other programs', () => {
    const c = tables('1980-01-01');
    expect(c.tables.flatMap((t) => t.items.map((i) => i.id))).not.toContain('3B.C');
    expect(c.otherPrograms).toHaveLength(10);
  });
  it('says met, needs review or not ascertained by the table’s own rule', () => {
    expect(outcomeOf('3A', {})).toBe('not_ascertained');
    expect(outcomeOf('3A', { '3A.A': 1 })).toBe('needs_review');
    expect(outcomeOf('3A', { '3A.A': 1, '3A.B': 1 })).toBe('meets');
    expect(outcomeOf('3C', { '3C.A2': 1, '3C.B': 1, '3C.C34': 1 })).toBe('meets');
    expect(outcomeOf('3D', { '3D.A': 1, '3D.B6': 1 })).toBe('meets');
    expect(outcomeOf('4A', { '4A.B': 1 })).toBe('meets');
  });

  it('keeps each version of the criteria with its source, and offers none that is not loaded (MEMB-122)', () => {
    expect(CRITERIA_SETS.map((x) => [x.key, x.loaded])).toEqual([['aug_2024', true], ['sep_2026', false]]);
    for (const set of CRITERIA_SETS) expect(set.source).toBeTruthy();
    expect(checklistOf(ctx, { id: 'r', person_dob: '1970-01-01', referral_date: '2026-12-01', received_at: '2026-12-01T20:00:00Z' } as never)).toMatchObject({ version: CRITERIA_SETS[0]!.version, notLoaded: [CRITERIA_SETS[1]!.version] });
  });
});
