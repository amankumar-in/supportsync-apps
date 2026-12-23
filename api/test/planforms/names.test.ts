// Every box of every shipped form carries the full words of the printed form (the text layer cuts them, or gives the words of the next column).
import { describe, expect, it } from 'vitest';
import { builtInSets } from '../../src/modules/planforms/maps.js';
import { boxName, dayWritten, inWords, writeDay } from '../../src/modules/planforms/names.js';

const forms = builtInSets().flatMap((s) => s.forms);
const all = forms.flatMap((f) => f.controls.map((c, i) => ({ c, at: `${f.id} page ${c.page}, box ${i} (${c.name})` })));
const wrong = (test: (c: (typeof all)[number]['c']) => boolean) => all.filter(({ c }) => test(c)).map(({ c, at }) => `${at}: ${c.title ?? '(none)'}`);

describe('the names of the boxes on plan forms', () => {
  it('names every box, with the heading it stands under', () => {
    expect(forms.length).toBeGreaterThan(13);
    expect(wrong((c) => !c.title?.trim() || !c.section?.trim())).toEqual([]);
  });
  it('has no name that starts in the middle of a word or a sentence', () => {
    // A capital, a digit, or an opening Spanish mark starts a name; "iPhone"-like words do not occur on these forms.
    const starts = /^[\p{Lu}\d¿¡]/u;
    expect(wrong((c) => !starts.test(c.title ?? ''))).toEqual([]);
    expect(wrong((c) => Boolean(c.asks) && !starts.test(c.asks!))).toEqual([]);
    expect(wrong((c) => !starts.test(c.section ?? ''))).toEqual([]);
  });
  it('has no broken letters, blank lines, footnote marks or stored values in a name', () => {
    expect(wrong((c) => /_{2,}|\bbenefts\b|\beforts\b|\bofce\b|Notifed|\*|�|- to |\bChoice\d|Check Box|^Text\d|\s{2}|[:/(,]$|\bP-MM/.test(`${c.title} ${c.asks ?? ''}`))).toEqual([]);
  });
  it('tells the boxes of one heading apart', () => {
    const twice = forms.flatMap((f) => { const seen = new Map<string, string>(); return f.controls.flatMap((c) => { const words = `${c.page} ${c.section}: ${inWords({ label: boxName(c), asks: c.asks })} ${c.type}`; const was = seen.get(words); seen.set(words, c.name); return was !== undefined && was !== c.name ? [`${f.id}: ${words}`] : []; }); });
    expect(twice).toEqual([]);
  });
  it('gives every choice its question', () => {
    const missing = forms.flatMap((f) => { const count = new Map<string, number>(); for (const c of f.controls) if (c.type === 'check') count.set(c.name, (count.get(c.name) ?? 0) + 1); return f.controls.filter((c) => c.type === 'check' && !c.asks && (count.get(c.name)! > 1 || /^(yes|no|sí|use|need)\b.{0,12}$/i.test(c.title ?? ''))).map((c) => `${f.id} ${c.name}: ${c.title}`); });
    expect(missing).toEqual([]);
  });
  it('knows which boxes take one date, and writes it as the form does', () => {
    const dates = (id: string) => forms.find((f) => f.id === id)!.controls.filter((c) => c.date);
    expect(new Set(dates('FORM-D-EN').map((c) => c.date))).toEqual(new Set(['MM/DD/YYYY', 'MM/DD/YY'])); expect(dates('FORM-DII-ES').some((c) => c.date === 'DD/MM/YY')).toBe(true);
    expect(dates('FORM-E').map((c) => c.title)).toEqual(expect.arrayContaining(['Date ECM Services are intended to be discontinued', 'Provide the date of death, if known', 'Document when you were informed the Member was incarcerated']));
    // Words with a date in them, and several dates, stay text.
    expect(all.filter(({ c }) => c.date && /^(describe|send|document efforts)|\(s\)/i.test(c.title!)).map((x) => x.at)).toEqual([]); expect(all.filter(({ c }) => c.date && c.h > 40).map((x) => x.at)).toEqual([]);
    expect(dayWritten('1/5/27', 'MM/DD/YY')).toBe('2027-01-05'); expect(dayWritten('5/1/27', 'DD/MM/YY')).toBe('2027-01-05'); expect(dayWritten('02/30/2027', 'MM/DD/YYYY')).toBeNull(); expect(dayWritten('3 months', 'MM/DD/YY')).toBeNull();
    expect(writeDay('2027-01-05', 'DD/MM/YY')).toBe('05/01/27'); expect(writeDay('2027-01-05', 'MM/DD/YYYY')).toBe('01/05/2027');
  });
  it('joins the boxes that stand under one “choose one”', () => {
    const one = (id: string) => forms.find((f) => f.id === id)!.controls.filter((c) => c.one).map((c) => c.title);
    expect(one('FORM-E')).toHaveLength(16); expect(one('FORM-E')).toEqual(expect.arrayContaining(['Deceased', 'Share of Cost', 'The Member has met all care plan goals'])); expect(one('FORM-C-EN')).toHaveLength(4); expect(one('REF-ADULT')).toHaveLength(3); expect(one('REF-CHILD').every((t) => /ECM Provider/.test(t!))).toBe(true);
  });
});
