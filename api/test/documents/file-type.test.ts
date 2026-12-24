// The kind of a file is read from its contents. Fictional files.
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ALLOWED_TYPES, checkFileType, typeList } from '../../src/modules/documents/file-type.js';

const text = (s: string) => Buffer.from(s, 'latin1'); const zip = (first: string) => { const b = Buffer.alloc(30 + first.length); b.writeUInt32LE(0x04034b50, 0); b.writeUInt16LE(first.length, 26); b.write(first, 30, 'latin1'); return b; };
const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); const box = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), text(`ftyp${brand}`)]);

describe('the type of a file', () => {
  it('takes a real file of every type', async () => {
    const square = sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }); const office = zip('[Content_Types].xml');
    const real: Record<string, Buffer> = {
      pdf: Buffer.from(await (await PDFDocument.create()).save()), png: await square.clone().png().toBuffer(), jpg: await square.clone().jpeg().toBuffer(), jpeg: await square.clone().jpeg().toBuffer(), gif: await square.clone().gif().toBuffer(), webp: await square.clone().webp().toBuffer(), tif: await square.clone().tiff().toBuffer(), tiff: await square.clone().tiff().toBuffer(),
      heic: box('heic'), bmp: text('BM0000'), txt: text('Hello'), vtt: text('WEBVTT'), csv: text('a,b'), rtf: text('{\\rtf1 a}'), doc: ole, xls: ole, ppt: ole, msg: ole, docx: office, xlsx: zip('_rels/.rels'), pptx: office, odt: zip('mimetype'), ods: zip('mimetype'),
      eml: text('From: a@example.org\r\nSubject: b\r\n\r\nc'), mp3: text('ID3x'), m4a: box('M4A '), wav: text('RIFF0000WAVEfmt '), mp4: box('isom'), mov: box('qt  '),
    };
    expect(Object.keys(real).sort()).toEqual(Object.keys(ALLOWED_TYPES).sort());
    for (const [ext, head] of Object.entries(real)) expect(checkFileType(`a.${ext}`, head.subarray(0, 2048)), ext).toEqual({ extension: ext, mime: ALLOWED_TYPES[ext]!.mime });
    // The name of a file says nothing: no type takes the contents of all the others.
    for (const ext of Object.keys(real)) for (const [other, head] of Object.entries(real)) if (ALLOWED_TYPES[ext]!.is !== ALLOWED_TYPES[other]!.is && !(ALLOWED_TYPES[ext]!.mime.startsWith('image/') && ALLOWED_TYPES[other]!.mime.startsWith('image/')) && !(ALLOWED_TYPES[ext]!.is === 'text'))
      expect(() => checkFileType(`a.${ext}`, head.subarray(0, 2048)), `${other} named ${ext}`).toThrow(/damaged or is not/);
  });
  it('takes a picture for what it is, whatever its name says', () => {
    expect(checkFileType('IMG_1.jpg', box('heic'))).toEqual({ extension: 'heic', mime: 'image/heic' });
    expect(() => checkFileType('IMG_1.jpg', box('heic'), ['heic'])).toThrow(/not accepted/); expect(() => checkFileType('IMG_1.jpg', text('<html>'))).toThrow(/damaged/);
  });
  it('refuses programs, archives and types that the agency took away, and names the types it takes', () => {
    expect(() => checkFileType('a.txt', text('MZ program'))).toThrow(/damaged/); expect(() => checkFileType('a.docx', zip('evil.exe'))).toThrow(/damaged/);
    expect(() => checkFileType('a.exe', text('MZ'))).toThrow(/Accepted types are PDF, PNG, JPG/); expect(() => checkFileType('a.gif', text('GIF89a'), ['gif'])).toThrow(/not accepted/);
    expect(typeList(Object.keys(ALLOWED_TYPES).filter((t) => !['pdf', 'jpg', 'jpeg'].includes(t)))).toBe('PDF and JPG');
  });
});
