// Who made a paper, for which agency and when, at the foot of every page that a person prints or exports from the staff app, so that a page found on a desk can be traced
// to the entry in the audit trail. A document that is sealed or signed gets a cover sheet instead and its own pages stay as they are. Pages printed from
// a screen carry the same line (web, shell/PrintedBy.tsx). Precedent: the "Printed by" line of Epic and athenahealth chart prints.
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { degrees, PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { drawLine, isWestern, simplified } from '../lib/any-script.js';
import { now } from '../lib/clock.js';
import { requireMember, type Ctx } from '../lib/context.js';

/** Papers that leave as they were made, with the reason. Everything else that comes out as a PDF is marked. */
const AS_MADE: Array<[RegExp, string]> = [
  [/^\/api\/(console|public|portal)\//, 'Not a paper of the agency’s staff: SupportSync’s own console, an outside reader, or the member'],
  [/^\/api\/documents\//, 'A stored file keeps its bytes, so that it matches its fingerprint and goes to a plan unchanged; printing one is marked where the file is sent (documents/http-files.ts)'],
  [/^\/api\/prior-records\/|^\/api\/migrations\/[^/]+\/items\/|\/original$|\/receipt$|^\/api\/(messages|messaging|inbox|chat|cards)\/|^\/api\/visits\/seat\//, 'A file as it arrived'],
  [/^\/api\/plan-?forms\//, 'The health plan’s or the state’s own form'],
  [/^\/api\/billing\/(receipts|statements|members|claims)\b/, 'Goes to the member or the payer as it is'],
  [/^\/api\/rx\/|^\/api\/orders\//, 'Goes to the pharmacy or the laboratory as it is'],
  [/^\/api\/resources\/shares\/|\/part2-notice$|\/blank-pdf$|\/print-sample$|^\/api\/letters?\//, 'Goes to the member or a recipient as it is, or is a blank'],
  [/^\/api\/reports\/releases\//, 'The approved copy, with its fingerprint in the disclosure log'],
];
export const goesAsMade = (url: string): boolean => AS_MADE.some(([path]) => path.test(url.split('?')[0]!));

export const markLine = (ctx: Ctx, word: 'Printed' | 'Exported'): string => `${word} by ${ctx.user.name}, ${ctx.agency.name}, ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: ctx.agency.timezone }).format(now())}`;

/** The same pages with the line at the foot, or behind a cover sheet when the document is sealed or signed. A PDF locked with a password by its maker cannot be written into and stays as it is, and so does a damaged one; the audit trail has the print. */
export async function marked(data: Buffer, line: string, sealed = false): Promise<Buffer> {
  let pdf: PDFDocument; try { pdf = await PDFDocument.load(data, { updateMetadata: false }); pdf.getPages(); } catch { return data; }
  const font = await pdf.embedFont(StandardFonts.Helvetica); const gray = rgb(0.35, 0.35, 0.35);
  if (sealed || data.includes('/ByteRange')) {
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold); const page = pdf.insertPage(0, [612, 792]);
    page.drawText('Copy of a signed document', { x: 72, y: 690, size: 18, font: bold });
    [line, 'The pages that follow are the signed document, unchanged.', `Fingerprint of the file (SHA-256): ${createHash('sha256').update(data).digest('hex')}`].forEach((text, i) => drawLine(page, text, { x: 72, y: 655 - i * 20, size: i === 2 ? 8 : 11, font }));
    return Buffer.from(await pdf.save());
  }
  for (const page of pdf.getPages()) {
    const box = page.getCropBox(); const turn = ((page.getRotation().angle % 360) + 360) % 360; const size = 7;
    if (!turn) { drawLine(page, line, { x: box.x + 24, y: box.y + 10, size, font, color: gray }); continue; }
    const at = turn === 90 ? { x: box.x + box.width - 10, y: box.y + 24 } : turn === 180 ? { x: box.x + box.width - 24, y: box.y + box.height - 10 } : { x: box.x + 10, y: box.y + box.height - 24 };
    page.drawText(isWestern(simplified(line)) ? simplified(line) : simplified(line).replace(/[^\x20-\x7e]/g, '?'), { ...at, size, font, color: gray, rotate: degrees(turn) });
  }
  return Buffer.from(await pdf.save());
}

export function registerPrintMarks(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode >= 300 || !request.staff?.agencyId || !Buffer.isBuffer(payload) || !String(reply.getHeader('content-type') ?? '').startsWith('application/pdf') || goesAsMade(request.url)) return payload;
    const body = request.body as { print?: unknown } | null | undefined; reply.removeHeader('content-length');
    return marked(payload, markLine(await requireMember(request), body?.print === true ? 'Printed' : 'Exported'));
  });
}
