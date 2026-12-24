// The PDF of a document reads like its page. Fictional text only.
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { documentToPdf, plainBlocks, type DocumentPdf } from '../../src/modules/documents/doc-pdf.js';

const base: DocumentPdf = { title: 'Care plan for ZZTEST Lina', agency: 'ZZTEST Agency', about: 'ZZTEST Program', facts: [['Date of birth', 'January 1, 1980'], ['Empty', null]], blocks: [], footer: 'care plan CP-1, version 1' };
const words = async (d: Partial<DocumentPdf>) => { const doc = await PDFDocument.load(await documentToPdf({ ...base, ...d })); let out = ''; for (const [, o] of doc.context.enumerateIndirectObjects()) if (o instanceof PDFRawStream) { let raw: Buffer; try { raw = inflateSync(Buffer.from(o.contents)); } catch { continue; } for (const m of raw.toString('latin1').matchAll(/<([0-9A-F]+)> Tj/g)) out += `${Buffer.from(m[1]!, 'hex').toString('latin1')}\n`; } return { text: out, pages: doc.getPageCount() }; };
describe('the PDF of a document', () => {
  it('writes the head, bold and list lines, and leaves out what was only suggested', async () => {
    const t = (text: string, ...marks: string[]) => ({ type: 'text', text, marks: marks.map((type) => ({ type })) }); const { text } = await words({ blocks: [{ kind: 'heading', text: 'Summary' }, { kind: 'words', blocks: [{ type: 'paragraph', content: [t('María está '), t('bien', 'bold'), t(' never', 'insertion')] }, { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [t('First step')] }] }] }] }] });
    for (const x of ['ZZTEST Agency', 'ZZTEST Program', 'Care plan for ZZTEST Lina', 'Date of birth', 'January 1, 1980', 'Summary', 'está', 'bien', '1.', 'First step', 'Page 1 of 1']) expect(text).toContain(x); expect(text).not.toContain('never'); expect(text).not.toContain('Empty');
  });
  it('writes the head of a table again on the next page and loses no row', async () => {
    const { text, pages } = await words({ blocks: [{ kind: 'table', head: ['Action', 'Who'], share: [3, 1], rows: Array.from({ length: 60 }, (_, i) => [`Row ${i + 1} of the plan`, 'ZZTEST Ana']) }] }); expect(pages).toBeGreaterThan(2); expect(text.match(/^Action$/gm)).toHaveLength(pages); for (let i = 1; i <= 60; i += 1) expect(text).toContain(`Row ${i} of`);
  });
  it('starts a new line where a fact or a cell has one', async () => {
    const { text } = await words({ facts: [['To', 'ZZTEST Ana\n5 Sample Road\nSanta Maria, CA']], blocks: [{ kind: 'table', head: ['Service'], share: [1], rows: [['H0004\nCounseling']] }] });
    for (const x of ['ZZTEST Ana', '5 Sample Road', 'Santa Maria, CA', 'H0004', 'Counseling']) expect(text).toMatch(new RegExp(`^${x}$`, 'm')); expect(text).not.toContain('?');
  });
  it('holds a word longer than the page, and writes other scripts instead of question marks', async () => {
    const long = await words({ blocks: [{ kind: 'words', blocks: plainBlocks('x'.repeat(400)) }] }); expect((long.text.match(/x/g) ?? []).length).toBeGreaterThanOrEqual(400);
    const other = await words({ blocks: [{ kind: 'words', blocks: plainBlocks('ZZTEST 中文') }] }); expect(other.text).not.toContain('?');
  });
});
