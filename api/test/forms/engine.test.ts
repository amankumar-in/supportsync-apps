// The new question types and branch rules of the form engine. No database.
import { describe, expect, it } from 'vitest';
import { applyMask, checkDefinition, evaluateForm, logicReport, maskFits, pipe, type FormDefinition, type FormField, displayValue } from '../../src/modules/clinical/forms-eval.js';

const def = (fields: FormField[], more: Partial<FormDefinition> = {}): FormDefinition => ({ schema: 1, key: 'zz', title: 'ZZTEST', languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields }] }], ...more });
const yes = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
const errors = (d: FormDefinition, a: Record<string, unknown>) => evaluateForm(d, a, { today: '2026-12-23' }).errors.map((e) => e.field);

describe('form engine', () => {
  it('checks the new types', () => {
    const d = def([
      { key: 'who', type: 'person_name', label: 'Name' }, { key: 'site', type: 'url', label: 'Site' }, { key: 'when', type: 'date_range', label: 'When' }, { key: 'order', type: 'ranking', label: 'Order', options: yes },
      { key: 'g', type: 'grid', label: 'Grid', rows: [{ key: 'r1', label: 'R1' }], options: yes, grid: { cell: 'checkbox' } }, { key: 't', type: 'terms', label: 'Terms' }, { key: 'm', type: 'body_map', label: 'Where' },
      { key: 'zip', type: 'short_text', label: 'ZIP', validation: { mask: 'zip' } }, { key: 'd', type: 'date', label: 'Day', validation: { maxDaysFromToday: 0 } },
    ]);
    expect(checkDefinition(d)).toEqual([]);
    expect(errors(d, { who: { first: 'A' }, site: 'nope', when: { from: '2026-12-02', to: '2026-12-01' }, order: ['yes', 'yes'], g: { r1: ['maybe'] }, m: 'x', zip: '12', d: '2026-12-24', t: 'accepted' })).toEqual(['who', 'site', 'when', 'order', 'g', 'm', 'zip', 'd']);
    expect(errors(d, { who: { first: 'A', last: 'B' }, site: 'example.org', when: { from: '2026-12-01', to: '2026-12-02' }, order: ['no', 'yes'], g: { r1: ['yes'] }, m: [{ side: 'front', x: 0.5, y: 0.5 }], zip: '93454', d: '2026-12-23' })).toEqual(['t']);
    expect(maskFits('cin', '9ABC12345')).toBe(true); expect(applyMask('phone', '8055550100')).toBe('(805) 555-0100');
  });
  it('asks for the words of an other answer, filters choices, locks and sets by condition, warns softly', () => {
    const d = def([
      { key: 'a', type: 'single_choice', label: 'A', options: [...yes, { value: 'o', label: 'Other', other: true }] },
      { key: 'b', type: 'dropdown', label: 'B', options: [{ value: '1', label: 'One', showIf: { field: 'a', op: 'eq', value: 'yes' } }, { value: '2', label: 'Two' }] },
      { key: 'c', type: 'short_text', label: 'C', valueIf: [{ when: { field: 'a', op: 'eq', value: 'no' }, value: 'none' }] }, { key: 'n', type: 'number', label: 'N', validation: { max: 5, soft: true } },
    ], { closings: [{ key: 'k', when: { field: 'a', op: 'eq', value: 'no' }, message: 'Bye' }] });
    expect(errors(d, { a: 'o' })).toEqual(['a']); expect(errors(d, { a: 'o', a__other: 'x' })).toEqual([]);
    const no = evaluateForm(d, { a: 'no', b: '1', n: 9 });
    expect(no.options.b).toEqual(['2']); expect(no.values.b).toBeUndefined(); expect(no.values.c).toBe('none'); expect(no.readOnly.c).toBe(true); expect(no.closing).toBe('Bye');
    expect(no.errors).toEqual([]); expect(no.warnings.map((w) => w.field)).toEqual(['n']);
  });
  it('pipes answers and names, and finds questions nobody can reach and circles', () => {
    const d = def([
      { key: 'a', type: 'yes_no', label: 'A', showIf: { field: 'b', op: 'answered' } }, { key: 'b', type: 'short_text', label: 'B', showIf: { field: 'a', op: 'eq', value: 'yes' } },
      { key: 'c', type: 'short_text', label: 'C', showIf: { field: 'a', op: 'eq', value: 'maybe' } },
    ]);
    const r = logicReport(d);
    expect(r.unreachable.map((u) => u.key)).toContain('c'); expect(r.loops.length).toBe(1);
    expect(pipe('Hi {{member.first_name}}, {{member.ssn}} {{b}}', d, { b: 'x' }, { member: { first_name: 'ZZ', ssn: '1' } })).toBe('Hi ZZ, ___ x');
  });
});

describe('values read the way the product writes them', () => {
  const field = (type: string) => ({ key: 'x', type, label: 'X' }) as Parameters<typeof displayValue>[0];
  it('writes dates, times, numbers, money and phones in words, in the form’s language', () => {
    expect(displayValue(field('date'), '2026-12-30')).toBe('Dec 30, 2026');
    expect(displayValue(field('date'), '2026-12-30', 'es')).toBe('30 dic 2026');
    expect(displayValue(field('time'), '14:05')).toBe('2:05 PM');
    expect(displayValue(field('datetime'), '2026-01-02T09:00')).toBe('Jan 2, 2026 9:00 AM');
    expect(displayValue(field('date_range'), { from: '2026-01-02', to: '2026-02-03' })).toBe('Jan 2, 2026 – Feb 3, 2026');
    expect(displayValue(field('number'), 12500)).toBe('12,500');
    expect(displayValue(field('currency'), 1234.5)).toBe('$1,234.50');
    expect(displayValue(field('phone'), '8055550101')).toBe('(805) 555-0101');
    expect(displayValue(field('yes_no'), 'yes', 'es')).toBe('Sí');
    const table = { key: 't', type: 'table', label: 'T', columns: [{ key: 'born', type: 'date', label: 'Born' }, { key: 'since', type: 'short_text', label: 'Since' }] } as Parameters<typeof displayValue>[0];
    expect(displayValue(table, [{ born: '2015-03-04', since: '2015-03-04' }])).toBe('1. Born: Mar 4, 2015, Since: Mar 4, 2015');
    const grid = { key: 'g', type: 'grid', label: 'G', grid: { cell: 'text', cols: [{ key: 'on', label: 'On' }] }, rows: [{ key: 'r', label: 'Row' }] } as Parameters<typeof displayValue>[0];
    expect(displayValue(grid, { r: { on: '2015-03-04' } })).toBe('Row: On: Mar 4, 2015');
    expect(displayValue(field('hidden'), '2015-03-04', 'es')).toBe('4 mar 2015');
  });
});
