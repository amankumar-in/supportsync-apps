import { describe, expect, it } from 'vitest';
import { compileFormula, fieldsIn, parseFormula, sqlText, toKeys, toLabels, type FormulaEnv } from '../../src/platform/formula.js';
import type { FieldDef } from '../../src/platform/types.js';

const f = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, ...more });
const program = { key: 'program', label: 'Program', fields: [f('capacity', 'Capacity', 'number')] };
const env: FormulaEnv = {
  object: { key: 'referral', label: 'Referral', fields: [f('status', 'Status', 'picklist', { picklist: 's' }), f('start_date', 'Start date', 'date'), f('program_id', 'Program', 'lookup', { ref: 'program' }), f('a', 'Beds', 'number'), f('b', 'Same', 'number'), f('c', 'Same', 'number'), f('needs', 'Needs', 'multipicklist', { picklist: 's' }), f('note', 'Note [old]', 'text')] },
  objectOf: (k) => (k === 'program' ? program : undefined), options: () => [{ value: 'active', label: 'Active now' }], column: (x, alias) => `${alias}.${x.key}`,
};
const kind = (t: string) => compileFormula(parseFormula(t), env); const says = (t: string) => { try { return kind(toKeys(t, env)).kind; } catch (e) { return (e as Error).message; } };

describe('formulas of a field', () => {
  it('keeps fields by key and shows them by label', () => {
    const typed = 'IF([Status] = "Active [now]", [Program > Capacity], [beds])'; const kept = 'IF([status] = "Active [now]", [program_id.capacity], [a])';
    expect(toKeys(typed, env)).toBe(kept); expect(toLabels(kept, env)).toBe('IF([Status] = "Active [now]", [Program > Capacity], [Beds])'); expect(toLabels('[b] & [note] & [gone]', env)).toBe('[b] & [note] & [gone]'); expect(toLabels('[b] & [note]', env)).toBe('[b] & [note]');
    expect(fieldsIn(kept, env).map((x) => `${x.via?.key ?? ''}.${x.field.key}`)).toEqual(['.status', 'program_id.capacity', '.a']);
  });
  it('says in words what is wrong', () => {
    expect(says('[Beds] + "x"')).toBe('Join text with &.'); expect(says('[Nothing]')).toBe('Referral has no field “Nothing”.'); expect(says('[Same] + 1')).toMatch(/more than one field called “Same”/); expect(says('[Status] = "Lost"')).toBe('“Lost” is not a value of Status.');
    expect(says('IF([Beds], 1, 2)')).toBe('A condition is needed here, not a number.'); expect(says('IF([Beds] > 1, 1, "x")')).toBe('The values must be the same type, not a number and text.'); expect(says('[Program] = 1')).toMatch(/ISBLANK/); expect(says('SLEEP(1)')).toMatch(/no function/); expect(says('PERCENT_OF_TOTAL([Beds])')).toMatch(/no function/); expect(says('')).toBe('Type a formula.'); expect(says('BLANK')).toBe('The formula has no value.');
  });
  it('knows the kind of what comes out', () => {
    expect(says('[Beds] / 2')).toBe('number'); expect(says('[Start date] + 3')).toBe('date'); expect(says('TODAY() - [Start date]')).toBe('number'); expect(says('[Status]')).toBe('text'); expect(says('INCLUDES([Needs], "Active now") and [Beds] > 1')).toBe('boolean'); expect(says('IF([Beds] > 1, [Start date], BLANK)')).toBe('date'); expect(says('[Start date] > "2026-01-01"')).toBe('boolean');
  });
  it('keeps text in SQL a text', () => { expect(sqlText("a'b")).toBe("'a''b'"); expect(sqlText('x$1')).toBe("('x'||chr(36)||'1')"); expect(kind('"\'; drop table x; --"').sql).toBe("'''; drop table x; --'::text"); });
});
