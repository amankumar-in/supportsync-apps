// Every box of every shipped form carries the full words of the printed form (the text layer cuts them, or gives the words of the next column).
import { describe, expect, it } from 'vitest';
import { builtInSets } from '../../src/modules/planforms/maps.js';
import { boxName, inWords } from '../../src/modules/planforms/names.js';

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
});
