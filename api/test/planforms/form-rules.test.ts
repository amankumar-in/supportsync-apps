// The rule on the day services end, on the plan's discontinuation form. A case never needs a false date. Plain calculation.
import { describe, expect, it } from 'vitest';
import { ruleFindings } from '../../src/modules/planforms/form-rules.js';
import { formSets } from '../../src/modules/planforms/maps.js';

const form = formSets().flatMap((s) => s.forms).find((f) => f.id === 'FORM-E')!; const today = '2026-12-23';
const label = (name: string) => { const c = form.controls.find((x) => x.name === name)!; return `${c.label ?? ''} ${(c as { labelRight?: string }).labelRight ?? ''}`; };
const levels = (date: string, ...ticked: string[]) => ruleFindings(form, { text: { Text8: date }, checks: Object.fromEntries(ticked.map((t) => [t, 'Yes'])) }, today).map((x) => x.level);

describe('the day services end on the discontinuation form', () => {
  it.each([['Check Box30', /Deceased/], ['Check Box34', /Incarcerated/], ['Check Box32', /Moved out of Country/], ['Check Box33', /Moved out of the County/], ['Check Box28', /Loss of Medi-Cal/], ['Check Box36', /Switched Health Plans/]])('takes a past date with %s', (box, name) => {
    expect(label(box)).toMatch(name); expect(levels('12/10/2026', box)).toEqual(['notice']); expect(levels('12/23/2026', box)).toEqual(['notice']);
  });
  it('holds a past date for every other reason, and without one', () => {
    for (const box of ['Check Box21', 'Check Box22', 'Check Box23', 'Check Box24', 'Check Box25', 'Check Box26', 'Check Box27', 'Check Box31', 'Check Box35', 'Check Box37']) expect(levels('12/10/2026', box)).toEqual(['hold']);
    expect(levels('12/10/2026')).toEqual(['hold']); expect(levels('12/23/2026', 'Check Box23')).toEqual(['hold']);
  });
  it('only says so when the notice is short, and wants a real date', () => { expect(levels('12/24/2026', 'Check Box23')).toEqual(['notice']); expect(levels('01/02/2027', 'Check Box23')).toEqual([]); expect(levels('soon', 'Check Box30')).toEqual(['hold']); });
});
