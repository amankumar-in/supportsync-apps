// Reading and writing the two file types plans use: CSV text and Excel workbooks. Every cell is
// read and written as text, so values such as 0, 00000 and 00/00/0000 keep their leading zeros.
import ExcelJS from 'exceljs';
import { badRequest } from '../../lib/errors.js';

export interface Table { headers: string[]; rows: string[][]; sheet?: string; sheetNames?: string[]; /** The character set a text file was read in. */ encoding?: string }
export type Delimiter = ',' | '|' | '\t' | ';';
/** How a delimited text file is written: quotes only where needed or around every value, its character set, and its line ends. */
export interface TextStyle { quoting?: 'needed' | 'all'; encoding?: 'utf-8' | 'utf-8-bom' | 'windows-1252'; lineEnding?: 'crlf' | 'lf' }

// Control characters other than tab, line feed and carriage return are removed from every cell.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const clean = (value: string) => value.replace(CONTROL, '');
const pad = (n: number) => String(n).padStart(2, '0');

export function parseCsv(text: string, delimiter: Delimiter = ','): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      out.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim() !== '')).map((r) => r.map(clean));
}

// The 27 characters that Windows-1252 keeps where Latin-1 has control characters.
const WINDOWS = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 32 }, (_, i) => 128 + i))].map((ch, i) => [ch, 128 + i]));
function toWindows1252(text: string): Buffer {
  return Buffer.from([...text].map((ch) => {
    const code = ch.codePointAt(0)!; if (code < 128 || (code >= 160 && code <= 255)) return code;
    const other = WINDOWS.get(ch); if (other !== undefined && code > 255) return other;
    throw badRequest(`The plan’s file uses the Windows-1252 character set, which has no “${ch}”. Correct the value, or ask the plan whether it takes UTF-8.`);
  }));
}
/** Text of a file. UTF-8 is read strictly: a file in another character set would otherwise change letters in names without a word. */
export function decodeText(buffer: Buffer, expected?: TextStyle['encoding']): { text: string; encoding: 'utf-8' | 'utf-16' | 'windows-1252' } {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buffer), encoding: 'utf-16' };
  const ascii = buffer.every((b) => b < 128); if (ascii) return { text: buffer.toString('utf8'), encoding: expected === 'windows-1252' ? 'windows-1252' : 'utf-8' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }; } catch { return { text: new TextDecoder('windows-1252').decode(buffer), encoding: 'windows-1252' }; }
}

export function writeCsv(rows: string[][], delimiter: Delimiter = ',', style: TextStyle = {}): Buffer {
  const end = style.lineEnding === 'lf' ? '\n' : '\r\n';
  const quote = (value: string) => (style.quoting === 'all' || value.includes('"') || value.includes(delimiter) || value.includes('\n') || value.includes('\r') || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const text = rows.map((r) => r.map((c) => quote(clean(c ?? ''))).join(delimiter)).join(end) + end;
  return style.encoding === 'windows-1252' ? toWindows1252(text) : Buffer.from(`${style.encoding === 'utf-8-bom' ? '\ufeff' : ''}${text}`, 'utf8');
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  // Excel stores a typed date as a day number; it is shown the statewide way (MM/DD/YYYY).
  if (value instanceof Date) return `${pad(value.getUTCMonth() + 1)}/${pad(value.getUTCDate())}/${value.getUTCFullYear()}`;
  if (typeof value === 'object') {
    const v = value as { richText?: Array<{ text: string }>; text?: unknown; result?: ExcelJS.CellValue; error?: string; hyperlink?: string };
    if (v.richText) return v.richText.map((part) => part.text).join('');
    if (v.result !== undefined) return cellText(v.result);
    if (typeof v.text === 'string') return v.text;
    if (v.error) return '';
  }
  return String(value);
}

export const looksLikeXlsx = (buffer: Buffer, fileName: string) => /\.xls[xm]$/i.test(fileName) || (buffer[0] === 0x50 && buffer[1] === 0x4b);

/** Reads a CSV or Excel file into text cells. The first row with any value is the header row. */
export async function readTable(buffer: Buffer, fileName: string, options: { sheet?: string | null; delimiter?: Delimiter; encoding?: TextStyle['encoding'] } = {}): Promise<Table> {
  if (!buffer.length) throw badRequest('The file is empty.');
  if (/\.xls$/i.test(fileName)) throw badRequest('Old Excel files (.xls) cannot be read. Save the file as .xlsx or .csv and try again.');
  if (looksLikeXlsx(buffer, fileName)) {
    if (/\.xlsm$/i.test(fileName) || buffer.includes(Buffer.from('vbaProject.bin'))) throw badRequest('This workbook contains macros and was not opened. Ask for a copy without macros (.xlsx or .csv).');
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(buffer as unknown as ArrayBuffer); } catch { throw badRequest('The Excel file could not be opened. It may be damaged or password protected.'); }
    const sheetNames = workbook.worksheets.map((w) => w.name);
    const wanted = options.sheet ? workbook.worksheets.find((w) => w.name.trim().toLowerCase() === options.sheet!.trim().toLowerCase()) : undefined;
    if (options.sheet && !wanted && workbook.worksheets.length > 1) throw badRequest(`The workbook has no sheet named "${options.sheet}". It has: ${sheetNames.join(', ')}.`);
    const sheet = wanted ?? workbook.worksheets[0];
    if (!sheet) throw badRequest('The workbook has no sheets.');
    const lines: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      for (let c = 1; c <= sheet.columnCount; c += 1) cells.push(clean(cellText(row.getCell(c).value)).trim());
      if (cells.some((v) => v !== '')) lines.push(cells);
    });
    if (!lines.length) throw badRequest(`The sheet "${sheet.name}" is empty.`);
    const headers = lines[0]!;
    while (headers.length && headers[headers.length - 1] === '') headers.pop();
    return { headers, rows: lines.slice(1).map((r) => r.slice(0, headers.length)), sheet: sheet.name, sheetNames };
  }
  const { text, encoding } = decodeText(buffer, options.encoding);
  if (text.includes('\u0000')) throw badRequest('This does not look like a CSV or Excel file.');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = options.delimiter ?? (['|', '\t', ';', ','] as Delimiter[]).map((d) => ({ d, n: firstLine.split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const lines = parseCsv(text, delimiter);
  if (!lines.length) throw badRequest('The file has no rows.');
  const headers = lines[0]!.map((h) => h.trim());
  return { headers, rows: lines.slice(1).map((r) => headers.map((_, i) => (r[i] ?? '').trim())), encoding };
}

/** Writes one or more sheets with every cell stored as text. */
export async function writeXlsx(sheets: Array<{ name: string; rows: string[][] }>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const ws = workbook.addWorksheet(sheet.name.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
    sheet.rows.forEach((cells, r) => {
      cells.forEach((value, c) => {
        const cell = ws.getCell(r + 1, c + 1);
        cell.numFmt = '@';
        cell.value = clean(value ?? '');
      });
    });
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
