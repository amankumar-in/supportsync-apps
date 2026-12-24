// The plan's Community Supports forms: told apart by program, page one from the record and nothing else, the notice of 14 days, and no box that the publisher filled in advance.
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { formProgram } from '../../src/modules/planforms/facts.js';
import { ruleFindings, shortNoticeDays } from '../../src/modules/planforms/form-rules.js';
import { compute } from '../../src/modules/planforms/forms.js';
import { formDef, formSet, type FormDef } from '../../src/modules/planforms/maps.js';
import { fill, readBack } from '../../src/modules/planforms/pdf.js';
import { fieldByPath } from '../../src/modules/planforms/library/fields.js';
import { GUIDES, guideFor } from '../../src/modules/planforms/service-guide.js';
import { planService } from '../../src/modules/programs/services-list.js';

const set = formSet('cencal_ecm')!; const ref = formDef('cencal_ecm', 'CS-REF')!; const close = formDef('cencal_ecm', 'CS-CLOSE')!;
describe('Community Supports forms', () => {
  it('belong to Community Supports, and the ECM forms do not', () => {
    expect([ref, close].map((f) => formProgram(f, set))).toEqual(['cs', 'cs']); expect(formProgram(formDef('cencal_ecm', 'FORM-E')!, set)).toBe('ecm');
    expect(set.forms.filter((f) => f.kind === 'discontinuation').map((f) => [f.id, formProgram(f, set)])).toEqual([['FORM-E', 'ecm'], ['CS-CLOSE', 'cs']]); expect(new Set(set.forms.map((f) => f.sha256)).size).toBe(set.forms.length);
  });
  it('take identity on page one from the record and leave every other box to staff', () => {
    expect(ref.controls).toHaveLength(352); const from = ref.controls.filter((c) => c.fill !== 'staff'); expect(from).toHaveLength(24); expect(new Set(from.map((c) => c.page))).toEqual(new Set([1]));
    for (const c of [...from, ...close.controls.filter((x) => x.fill === 'record')]) if (!c.source!.startsWith('discontinuation.')) { const f = fieldByPath.get(c.source!.split('=')[0]!); expect(f, c.source).toBeTruthy(); expect(f!.transform, c.source).toBe(c.transform); }
    expect([...ref.controls, ...close.controls].filter((c) => !c.title || !c.section || /\b(defcit|beneft|modifcation|efort)/i.test(c.title))).toEqual([]);
  });
  it('clear the reason that comes selected on the blank, and say so', () => {
    const empty = { set, facts: {}, today: '2026-12-24' } as never; const c = compute(close, empty, { text: {}, checks: {} } as never); expect(c.values.checks).toEqual({});
    expect(c.todo.filter((t) => /came with this box checked, so it was cleared/.test(t.message)).map((t) => t.label)).toEqual(['Switched Health Plans']);
    expect(compute(close, empty, { text: {}, checks: { Group14: 'Choice8' } } as never).todo.filter((t) => /cleared/.test(t.message))).toEqual([]);
  });
  it('ask for 14 days, and take a past date only for a reason that explains it', () => {
    const at = (day: string, reason?: string) => ruleFindings(close, { text: { Text6: day }, checks: reason ? { Group14: reason } : {} }, '2026-12-24').map((x) => x.level);
    expect(shortNoticeDays(close)).toBe(14); expect(at('01/06/2027', 'Choice1')).toEqual(['notice']); expect(at('01/07/2027', 'Choice1')).toEqual([]);
    for (const r of ['Choice7', 'Choice8', 'Choice10', 'Choice11', 'Choice12', 'Choice14']) expect(at('12/10/2026', r), r).toEqual(['notice']); for (const r of [undefined, 'Choice1', 'Choice3', 'Choice9', 'Other']) expect(at('12/10/2026', r), r).toEqual(['hold']);
  });
});
it('empties every box a blank came filled with, also one the map does not name, and keeps what was given', async () => {
  const doc = await PDFDocument.create(); const page = doc.addPage(); const form = doc.getForm(); const place = (x: number) => ({ x, y: 10, width: 60, height: 14 });
  const text = (name: string, value: string, x: number) => { const f = form.createTextField(name); f.setText(value); f.addToPage(page, place(x)); return f; };
  text('Known', 'Sample Plan', 10); text('Unknown', 'Left over', 80); text('Given', 'Old', 150); text('Printed', 'Form 1', 220).enableReadOnly();
  const tick = form.createCheckBox('Tick'); tick.addToPage(page, place(300)); tick.check(); const radio = form.createRadioGroup('Reason'); radio.addOptionToPage('A', page, place(370)); radio.addOptionToPage('B', page, place(440)); radio.select('B');
  const list = form.createDropdown('List'); list.addOptions(['One', 'Two']); list.select('One'); list.addToPage(page, place(500));
  const def = { id: 'T', controls: ['Known', 'Given'].map((name) => ({ page: 1, name, type: 'text', x: 0, y: 0, w: 1, h: 1, label: name, fill: 'staff' })) } as unknown as FormDef;
  const made = await fill(await doc.save(), def, { text: { Given: 'New' }, checks: {} }); expect(made.problems).toEqual([]); expect(made.cleared.sort()).toEqual(['Known', 'List', 'Reason', 'Tick', 'Unknown']);
  expect(await readBack(made.bytes)).toEqual({ text: { Given: 'New', Printed: 'Form 1' }, checks: {} });
});
it('the reference guide speaks for known services only, each with its page, limits and papers', () => {
  for (const g of GUIDES) for (const [key, e] of Object.entries(g.services)) { expect(planService(key)?.program, key).toBe('cs'); expect(e.page).toBeGreaterThan(4); expect(e.limits.length).toBeGreaterThan(0); expect(e.attachments.length).toBeGreaterThan(0); for (const x of e.limits) expect(`${x.code} ${x.modifier}`).toMatch(/^[A-Z]\d{4} U\d$/); }
  expect(guideFor('P06', 'respite')?.entry.limits[0]?.quantity).toBe('1 to 336 hours'); expect(guideFor('P15', 'respite')).toBeNull(); expect(guideFor('P06', 'assisted_living')).toBeNull(); expect(guideFor('P06', null)).toBeNull();
});
