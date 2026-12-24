// A table in a letter: one row per record, the head again on each page, and nothing where the list is empty.
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { textToPdf } from '../../src/modules/documents/pdf.js';
import { fieldsUsed, renderTemplate } from '../../src/modules/documents/template.js';

const source = 'Medicines:\n{{table member.medications: name = "Medication"; start_date | date = "Since"}}\nThank you.';
const list = (n: number) => ({ member: { medications: Array.from({ length: n }, (_, i) => ({ name: `ZZTEST medicine | ${i}`, start_date: '2026-03-04' })) } });
describe('a table in a letter', () => {
  it('prints a head and one row for each record', () => {
    const { text } = renderTemplate(source, list(2), '2026-12-24');
    expect(text).toBe('Medicines:\n| Medication | Since |\n| ZZTEST medicine / 0 | 03/04/2026 |\n| ZZTEST medicine / 1 | 03/04/2026 |\nThank you.');
    expect(fieldsUsed(source)).toEqual(['member.medications', 'name', 'start_date']);
  });
  it('is left out, and named as missing, when the list is empty', () => {
    const out = renderTemplate(source, list(0), '2026-12-24'); expect(out.text).not.toContain('|'); expect(out.missing).toEqual(['member.medications']);
  });
  it('refuses a column without a heading', () => expect(() => renderTemplate('{{table member.medications: name}}', list(1), '2026-12-24')).toThrow(/column of a table/));
  it('goes on over the pages of the PDF', async () => {
    const pages = async (n: number) => (await PDFDocument.load(await textToPdf({ title: 'ZZTEST', agencyName: 'ZZTEST', body: renderTemplate(source, list(n), '2026-12-24').text }))).getPageCount();
    expect(await pages(5)).toBe(1); expect(await pages(70)).toBeGreaterThan(2);
  });
});
