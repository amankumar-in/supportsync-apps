// Pulls searchable text out of a stored file. PDFs use the `pdftotext` program when the server has
// it; when it does not, PDFs are simply not searchable by their contents (names, descriptions and
// tags still are). Plain text and CSV files are read directly.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const LIMIT = 400_000;
let pdftotext: Promise<boolean> | null = null;

/** Whether the server can read text out of PDFs. Checked once. */
export function canReadPdfText(): Promise<boolean> {
  pdftotext ??= run('pdftotext', ['-v'], { timeout: 5000 }).then(() => true, (error: { code?: unknown }) => error?.code !== 'ENOENT' && typeof error?.code === 'number');
  return pdftotext;
}

export async function extractText(filePath: string, mime: string): Promise<{ text: string; with: string } | null> {
  try {
    if (mime === 'text/plain' || mime === 'text/csv') {
      const data = await readFile(filePath);
      return { text: data.subarray(0, LIMIT).toString('utf8'), with: 'text' };
    }
    if (mime === 'application/pdf' && (await canReadPdfText())) {
      const { stdout } = await run('pdftotext', ['-q', '-enc', 'UTF-8', filePath, '-'], { timeout: 30_000, maxBuffer: 20 * 1024 * 1024 });
      return { text: stdout.slice(0, LIMIT), with: 'pdftotext' };
    }
  } catch {
    // A file that cannot be read for text is still stored and found by its name.
  }
  return null;
}
