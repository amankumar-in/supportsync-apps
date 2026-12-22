import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractText } from '../../src/modules/documents/text.js';

describe('text of a stored file', () => {
  it('reads a PDF without help from the server, and gives nothing for a broken one', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'zztest-text-')); const doc = await PDFDocument.create(); doc.addPage().drawText('ZZTEST Housing letter for Lena'); doc.addPage().drawText('Second page'); writeFileSync(path.join(dir, 'a.pdf'), await doc.save()); writeFileSync(path.join(dir, 'b.pdf'), 'not a pdf');
    const read = await extractText(path.join(dir, 'a.pdf'), 'application/pdf'); expect(read?.text).toContain('Housing letter for Lena'); expect(read?.text).toContain('Second page'); expect(await extractText(path.join(dir, 'b.pdf'), 'application/pdf')).toBeNull(); expect(await extractText(path.join(dir, 'a.pdf'), 'image/png')).toBeNull();
  });
});
