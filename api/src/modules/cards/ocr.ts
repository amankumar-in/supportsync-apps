// Reads the text and the barcode in a photo of a card, on our own server: no picture leaves it (Tesseract, zxing).
// One card is read at a time, and the engine is closed when nobody has scanned for a while, so it holds no memory.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Worker } from 'tesseract.js';
import type { OcrLine } from './read-card.js';

export interface ReadImage { lines: OcrLine[]; confidence: number; /** How far the photo was turned to stand upright. */ turned: number }
const IDLE_MS = 120_000;
/** Below this a photo is likely sideways or upside down, so the other ways up are tried. */
const UPRIGHT = 65;

let worker: Promise<Worker> | null = null;
let wasm: Promise<Buffer> | null = null;
let idle: NodeJS.Timeout | null = null;
let line: Promise<unknown> = Promise.resolve();

async function start(): Promise<Worker> {
  const { createWorker } = await import('tesseract.js');
  const data = path.dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json'));
  return createWorker('eng', 1, { langPath: path.join(data, '4.0.0_best_int'), cacheMethod: 'none', gzip: true, errorHandler: (error: unknown) => console.error('Card reader', error) });
}
function engine(): Promise<Worker> {
  worker ??= start().catch((error: unknown) => { worker = null; throw error; });
  return worker;
}
export async function closeReader(): Promise<void> {
  if (idle) { clearTimeout(idle); idle = null; }
  const open = worker; worker = null;
  await open?.then((w) => w.terminate()).catch(() => undefined);
}

/** One at a time: two photos together would double the memory for no gain. */
function queued<T>(work: () => Promise<T>): Promise<T> {
  const next = line.then(work, work);
  line = next.catch(() => undefined).finally(() => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => void closeReader(), IDLE_MS); idle.unref();
  });
  return next;
}

async function prepared(data: Buffer, turn: number): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const upright = await sharp(data, { limitInputPixels: 80_000_000 }).rotate().toBuffer();
  return sharp(upright).rotate(turn).resize(1800, 1800, { fit: 'inside' }).grayscale().normalise().png().toBuffer();
}

export const readImage = (data: Buffer): Promise<ReadImage> => queued(async () => {
  const w = await engine();
  let best: ReadImage | null = null;
  for (const turn of [0, 90, 270, 180]) {
    const { data: page } = await w.recognize(await prepared(data, turn), { rotateAuto: true }, { text: true, blocks: true });
    const lines: OcrLine[] = (page.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({
      words: l.words.filter((x) => x.text.trim()).map((x) => ({ text: x.text.trim(), confidence: x.confidence, x0: x.bbox.x0, x1: x.bbox.x1 })),
    })).filter((l) => l.words.length);
    if (!best || page.confidence > best.confidence) best = { lines, confidence: page.confidence, turned: turn };
    if (page.confidence >= UPRIGHT && lines.length) break;
  }
  return best!;
});

/** The text in the PDF417 barcode on the back of a driver license or ID card, or null when none can be read. */
export async function readBarcode(data: Buffer): Promise<string | null> {
  const [{ prepareZXingModule, readBarcodes }, sharp] = await Promise.all([import('zxing-wasm/reader'), import('sharp').then((m) => m.default)]);
  // The library would fetch its engine from the internet; ours is the copy installed with it.
  wasm ??= readFile(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(await wasm).buffer } });
  const picture = await sharp(data, { limitInputPixels: 80_000_000 }).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const found = await readBarcodes(new Uint8Array(picture), { formats: ['PDF417'], tryHarder: true, tryRotate: true, maxNumberOfSymbols: 1, textMode: 'Plain' });
  return found.find((r) => r.isValid && r.text)?.text ?? null;
}

/** A small picture for lists, turned upright. */
export async function thumbnail(data: Buffer, width: number): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp(data, { limitInputPixels: 80_000_000 }).rotate().resize(width, width, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
}
