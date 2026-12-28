// The boxes that say only that a question was asked, or who answered it, are read with the answer: “Yes” beside “Agree” looks like two answers (planforms/names.ts).
import { describe, expect, it } from 'vitest';
import { builtInSets } from '../../src/modules/planforms/maps.js';
import { askedBoxes, boxName } from '../../src/modules/planforms/names.js';

const of = (id: string) => askedBoxes(builtInSets().flatMap((s) => s.forms).find((f) => f.id === id)!.controls.map((c) => ({ name: c.name, type: c.type, label: boxName(c), ...(c.section ? { section: c.section } : {}), ...(c.asks ? { asks: c.asks } : {}), ...(c.one ? { one: c.one } : {}) })));
describe('boxes that say a question was asked', () => {
  it('finds the seven of the adult form and leaves conditions with a question mark alone', () => {
    const asked = of('FORM-C-EN'); expect([...asked].map(([box, a]) => [box, a.answer])).toEqual([['Check Box621', 'Group605'], ['Check Box622', 'Text623'], ['Check Box624', 'Text625'], ['Check Box626', 'Text628'], ['Check Box629', 'Text630'], ['Check Box631', 'Text632'], ['Check Box635', 'Group611']]);
    for (const box of ['Check Box696', 'Check Box703']) expect(asked.has(box)).toBe(false); expect(of('FORM-C-ENES').size).toBe(7);
  });
  it('gives the member and the representative their own line on the form for members under 21', () => {
    const asked = of('FORM-H-EN'); expect(asked.get('Check Box1196')).toMatchObject({ answer: 'Group6', who: null }); expect(asked.get('Check Box1197')).toMatchObject({ answer: 'Group6', who: 'Member' }); expect(asked.get('Check Box1198')).toMatchObject({ answer: 'Group7', who: 'AR', question: expect.stringContaining('How strongly do you agree') }); expect(asked.get('Check Box1202')).toMatchObject({ answer: 'Text1203', who: 'AR' });
  });
  it('finds none on a form that asks nothing this way', () => { expect(of('REF-ADULT').size).toBe(0); });
});
