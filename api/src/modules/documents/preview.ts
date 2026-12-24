// Pictures and readable views of files, made on our own server and never sent to an outside viewer: a small thumbnail
// kept once per file content, Word, Excel, and CSV files as plain safe HTML, and text recognition for scans.
import { XMLParser } from 'fast-xml-parser';
import { openFile, sealFile } from '../../db/tags.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { readZip } from '../migration/unzip.js';
import { getDocument, indexDocument } from './files.js';
import { readBlob } from './storage.js';

const WIDTH = 400;

/** The largest picture on a PDF page: a scanned page is one. Text PDFs have none. */
async function pageImages(data: Buffer, pages: number): Promise<Buffer[]> {
  const { extractImages, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const out: Buffer[] = [];
  try {
    for (let n = 1; n <= Math.min(pdf.numPages, pages); n++) {
      const big = (await extractImages(pdf, n, { format: 'png' })).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      // A logo or a stamp is not the page.
      if (big && big.width * big.height > 250_000) out.push(Buffer.from(big.data));
    }
  } finally { await pdf.loadingTask.destroy(); }
  return out;
}

const shrink = async (picture: Buffer) => (await import('sharp')).default(picture, { limitInputPixels: 80_000_000 }).rotate().flatten({ background: '#ffffff' }).resize(WIDTH, WIDTH, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();

/** The thumbnail of a document, or null when the server cannot draw one. Sensitive files have none: opening them asks for a reason. */
export async function thumbnailOf(ctx: Ctx, id: string): Promise<{ image: Buffer | null; wanted: boolean }> {
  const doc = await getDocument(ctx, id, { deleted: true });
  if (doc.sensitive || !(doc.mime === 'application/pdf' || doc.mime.startsWith('image/'))) return { image: null, wanted: false };
  const [kept] = await query<{ image: Buffer | null }>(`select image from doc_thumb where agency_id = $1 and sha256 = $2`, [ctx.agency.id, doc.sha256]);
  if (kept) return { image: kept.image && openFile(ctx.agency.id, `thumb:${doc.sha256}`, kept.image), wanted: !kept.image && doc.mime === 'application/pdf' };
  let image: Buffer | null = null;
  try {
    const data = await readBlob(ctx.agency.id, doc.sha256);
    const source = doc.mime === 'application/pdf' ? (await pageImages(data, 1))[0] : data;
    if (source) image = await shrink(source);
  } catch (error) { if ((error as { code?: string }).code === 'integrity') throw error; }
  await query(`insert into doc_thumb (agency_id, sha256, image) values ($1,$2,$3) on conflict (agency_id, sha256) do nothing`, [ctx.agency.id, doc.sha256, image && sealFile(ctx.agency.id, `thumb:${doc.sha256}`, image)]);
  return { image, wanted: !image && doc.mime === 'application/pdf' };
}

/** A PDF with text has no picture inside; the first browser that draws it sends the picture back, once. It is re-encoded here. */
export async function keepThumbnail(ctx: Ctx, id: string, picture: Buffer): Promise<void> {
  const doc = await getDocument(ctx, id);
  if (doc.sensitive || doc.mime !== 'application/pdf' || !ctx.can('document.edit')) return;
  const image = await shrink(picture).catch(() => { throw badRequest('This picture could not be read.'); });
  await query(`insert into doc_thumb (agency_id, sha256, image) values ($1,$2,$3) on conflict (agency_id, sha256) do update set image = excluded.image where doc_thumb.image is null`, [ctx.agency.id, doc.sha256, sealFile(ctx.agency.id, `thumb:${doc.sha256}`, image)]);
}

// ---------- Office files ----------

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MAX_ROWS = 2000;

/** Word text with its headings, lists, emphasis, and tables. Nothing of the file but its words reaches the page. */
export function docxHtml(data: Buffer): string {
  let xml: string | null = null;
  for (const entry of readZip(data)) if (entry.path === 'word/document.xml' && entry.data) xml = entry.data.toString('utf8');
  if (!xml) throw badRequest('This Word document could not be read.');
  type Node = Record<string, unknown>;
  const tree = new XMLParser({ preserveOrder: true, ignoreAttributes: false, trimValues: false, parseTagValue: false }).parse(xml) as Node[];
  const tag = (n: Node) => Object.keys(n).find((k) => k !== ':@')!;
  const kids = (n: Node) => (Array.isArray(n[tag(n)]) ? (n[tag(n)] as Node[]) : []);
  const find = (nodes: Node[], name: string): Node | undefined => nodes.find((n) => tag(n) === name);
  const attr = (n: Node | undefined, name: string) => (n?.[':@'] as Record<string, string> | undefined)?.[`@_${name}`];
  const inline = (nodes: Node[]): string => nodes.map((n) => {
    const name = tag(n);
    if (name === 'w:t') return kids(n).map((t) => esc(t['#text'])).join('');
    if (name === 'w:tab') return ' ';
    if (name === 'w:br') return '<br>';
    if (name === 'w:r') {
      const props = find(kids(n), 'w:rPr'); const set = props ? kids(props).map(tag) : [];
      let out = inline(kids(n).filter((k) => tag(k) !== 'w:rPr'));
      if (out && set.includes('w:b')) out = `<strong>${out}</strong>`;
      if (out && set.includes('w:i')) out = `<em>${out}</em>`;
      return out;
    }
    return name === 'w:pPr' || name === 'w:del' ? '' : inline(kids(n));
  }).join('');
  const block = (nodes: Node[]): string => nodes.map((n) => {
    const name = tag(n);
    if (name === 'w:p') {
      const props = find(kids(n), 'w:pPr'); const style = attr(props ? find(kids(props), 'w:pStyle') : undefined, 'w:val') ?? '';
      const words = inline(kids(n));
      const heading = /^(?:Heading|Title)(\d)?$/.exec(style);
      const level = heading ? Math.min(4, Number(heading[1] ?? 1) + 1) : 0;
      if (level) return `<h${level}>${words}</h${level}>`;
      return props && find(kids(props), 'w:numPr') ? `<li>${words}</li>` : `<p>${words || '<br>'}</p>`;
    }
    if (name === 'w:tbl') return `<table><tbody>${kids(n).filter((r) => tag(r) === 'w:tr').map((r) => `<tr>${kids(r).filter((c) => tag(c) === 'w:tc').map((c) => `<td>${block(kids(c))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    return name === 'w:sectPr' || name === '#text' ? '' : block(kids(n));
  }).join('');
  return block(tree.filter((n) => tag(n) === 'w:document')).replace(/(<li>.*?<\/li>)+/gs, (list) => `<ul>${list}</ul>`);
}

const table = (rows: string[][]) => `<table><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

export async function sheetHtml(data: Buffer): Promise<string> {
  const ExcelJS = (await import('exceljs')).default;
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(data as never); } catch { throw badRequest('This workbook could not be read.'); }
  return book.worksheets.slice(0, 20).map((sheet) => {
    const rows: string[][] = [];
    const columns = Math.min(sheet.columnCount, 60);
    for (let r = 1; r <= Math.min(sheet.rowCount, MAX_ROWS); r++) rows.push(Array.from({ length: columns }, (_, c) => { const cell = sheet.getRow(r).getCell(c + 1); return cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.text ?? ''; }));
    return `<h3>${esc(sheet.name)}</h3>${table(rows)}${sheet.rowCount > MAX_ROWS ? `<p>Only the first ${MAX_ROWS.toLocaleString('en-US')} rows are shown.</p>` : ''}`;
  }).join('');
}

export function csvHtml(text: string): string {
  const rows: string[][] = [[]];
  let cell = ''; let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i++) {
    const ch = text[i]!;
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { rows[rows.length - 1]!.push(cell); cell = ''; }
    else if (ch === '\n') { rows[rows.length - 1]!.push(cell); cell = ''; rows.push([]); }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || rows[rows.length - 1]!.length) rows[rows.length - 1]!.push(cell); else rows.pop();
  return table(rows.slice(0, MAX_ROWS));
}

export const officeKind = (mime: string) => (mime.includes('wordprocessingml') ? 'docx' : mime.includes('spreadsheetml') ? 'xlsx' : mime === 'text/csv' ? 'csv' : null);

export async function officeView(mime: string, data: Buffer): Promise<string> {
  const kind = officeKind(mime);
  if (kind === 'docx') return docxHtml(data);
  if (kind === 'xlsx') return sheetHtml(data);
  if (kind === 'csv') return csvHtml(data.subarray(0, 2_000_000).toString('utf8'));
  throw notFound('Preview');
}

// ---------- Text recognition ----------

const OCR_PAGES = 20;

/** Reads one waiting scan at a time, so the engine holds one picture in memory. Returns whether there was one. */
export async function readNextScan(): Promise<boolean> {
  const [job] = await query<{ document_id: string; agency_id: string; sha256: string }>(
    `update doc_ocr set status = 'reading' where document_id = (select document_id from doc_ocr where status = 'waiting' order by queued_at limit 1) returning document_id, agency_id, sha256`);
  if (!job) return false;
  let status = 'done';
  try {
    const [doc] = await query<{ mime: string; sha256: string }>(`select mime, sha256 from o_document where id = $1 and agency_id = $2`, [job.document_id, job.agency_id]);
    if (doc && doc.sha256 === job.sha256) {
      const data = await readBlob(job.agency_id, doc.sha256);
      const pictures = doc.mime === 'application/pdf' ? await pageImages(data, OCR_PAGES) : [data];
      const { readImage } = await import('../cards/ocr.js');
      const text: string[] = [];
      for (const picture of pictures) text.push((await readImage(picture)).lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n'));
      if (text.join('').trim()) await indexDocument(job.agency_id, job.document_id, { text: text.join('\n\n').slice(0, 400_000), with: 'ocr' });
    }
  } catch (error) { status = 'failed'; console.error('Text recognition', error); }
  await query(`update doc_ocr set status = $2, done_at = $3 where document_id = $1 and status = 'reading'`, [job.document_id, status, now()]);
  return true;
}
