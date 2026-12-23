// Pulls the text out of a stored file, for search and for reading aloud to the assistant. PDFs are read with PDF.js (unpdf);
// a scan has no text and stays findable by its name, description and tags. Plain text and CSV files are read directly.
import { readFile } from 'node:fs/promises';
import { extractText as pdfText, getDocumentProxy } from 'unpdf';

const LIMIT = 400_000;

/** PDFs can be read on every server. Kept for the upload screen, which says so. */
export const canReadPdfText = async (): Promise<boolean> => true;

export async function extractText(file: string | Buffer | (() => Promise<Buffer>), mime: string): Promise<{ text: string; with: string } | null> {
  const read = async () => (typeof file === 'string' ? readFile(file) : typeof file === 'function' ? file() : file);
  try {
    if (mime === 'text/plain' || mime === 'text/csv') { const data = await read(); return { text: data.subarray(0, LIMIT).toString('utf8'), with: 'text' }; }
    if (mime === 'application/pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(await read()));
      try { const { text } = await pdfText(pdf, { mergePages: true }); return { text: text.slice(0, LIMIT), with: 'pdf.js' }; } finally { await pdf.loadingTask.destroy(); }
    }
  } catch {
    // A file that cannot be read for text is still stored and found by its name.
  }
  return null;
}
