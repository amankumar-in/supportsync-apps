// "Suggest fields" (FORM-197): the AI reads the lines of the document and proposes where each recipient signs and fills in. A proposal is
// no field: the sender keeps or removes each one, and nothing is ever written into a box. Precedent: AI field suggestions of DocuSign.
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { closedToAi, generate, readerOf } from '../ai/generate.js';
import { getDocument } from './files.js';
import { getRequest, loadSigners, ROLE_LABEL, signs, type SignerRow } from './esign.js';
import { ownBoxes } from './sign-pages.js';
import { readBlob } from './storage.js';

const TYPES = ['signature', 'initials', 'date', 'name', 'email', 'company', 'title', 'text', 'number', 'checkbox'] as const;
type Kind = (typeof TYPES)[number];
export interface Line { page: number; text: string; /** Where the words start and end, and their baseline, as parts of the page. */ x: number; end: number; y: number; h: number; /** Each blank of underscores in it. */ blanks: Array<{ x: number; w: number }> }

/** The lines of a PDF from top to bottom, with where they stand. */
export async function linesOf(bytes: Uint8Array | Buffer): Promise<Line[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes)); const out: Line[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 40) && out.length < 900; n++) {
    const page = await pdf.getPage(n); const view = page.getViewport({ scale: 1 }); const rows = new Map<number, Array<{ s: string; x: number; w: number; h: number }>>();
    for (const item of (await page.getTextContent()).items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
      if (!item.str?.trim() || !item.transform) continue;
      const y = item.transform[5]!; const row = [...rows.keys()].find((k) => Math.abs(k - y) < 3) ?? y;
      rows.set(row, [...(rows.get(row) ?? []), { s: item.str, x: item.transform[4]!, w: item.width ?? 0, h: item.height || 10 }]);
    }
    for (const [y, parts] of [...rows].sort((a, b) => b[0] - a[0])) {
      parts.sort((a, b) => a.x - b.x); const last = parts.at(-1)!;
      const blanks = parts.flatMap((p) => [...p.s.matchAll(/_{4,}/g)].map((m) => ({ x: (p.x + (p.w * m.index) / p.s.length) / view.width, w: (p.w * m[0].length) / p.s.length / view.width })));
      out.push({ page: n, text: parts.map((p) => p.s).join(' ').replace(/_{4,}/g, '____').replace(/\s+/g, ' ').trim().slice(0, 220), x: parts[0]!.x / view.width, end: (last.x + last.w) / view.width, y: 1 - y / view.height, h: Math.max(...parts.map((p) => p.h)) / view.height, blanks });
    }
  }
  return out;
}

const SIZE: Record<Kind, [number, number]> = { signature: [0.3, 0.05], initials: [0.09, 0.035], date: [0.16, 0.026], name: [0.28, 0.026], email: [0.28, 0.026], company: [0.28, 0.026], title: [0.24, 0.026], text: [0.28, 0.026], number: [0.12, 0.026], checkbox: [0.022, 0.017] };
/** The box for one proposal: on a blank of the line when it has one, else right of the words, above them or before them. */
export function boxAt(line: Line, type: Kind, where: 'blank' | 'after' | 'above' | 'before', blank = 0) {
  const [w0, h] = SIZE[type]; const gap = line.blanks[Math.min(blank, line.blanks.length - 1)];
  let x = line.x; let w = w0;
  if (where === 'blank' && gap) { x = gap.x; w = type === 'checkbox' || type === 'initials' ? w0 : Math.min(Math.max(gap.w, 0.08), type === 'signature' ? 0.4 : 0.6); }
  else if (where === 'after' || (where === 'blank' && !gap)) x = line.end + 0.012;
  else if (where === 'before') x = line.x - w - 0.008;
  // A line that fills the page leaves no room beside it: the box goes above its end.
  const crowded = x + w > 0.97; if (crowded) x = Math.max(0.03, 0.97 - w);
  const bottom = where === 'above' || (crowded && where === 'after') ? line.y - line.h - 0.004 : line.y + 0.004;
  return { page: line.page, x: Math.max(0.01, Math.min(x, 0.99 - w)), y: Math.max(0.005, Math.min(bottom - h, 0.99 - h)), w, h };
}

const answer = z.object({ fields: z.array(z.object({ line: z.number().int().min(1), recipient: z.number().int().min(1), type: z.enum(TYPES), where: z.enum(['blank', 'after', 'above', 'before']), blank: z.number().int().min(1).max(12).optional(), label: z.string().max(80).nullable().optional(), required: z.boolean().optional() })).max(80) });
const KIND: Record<string, string> = { member: 'the member this document is about', helper: 'a person who signs for the member', staff: 'staff of the agency', outside: 'somebody outside the agency' };

export interface Proposal { id: string; signer: string; type: Kind; page: number; x: number; y: number; w: number; h: number; label: string | null; required: boolean; /** The words of the document it stands at. */ at: string }
export async function suggestFields(ctx: Ctx, id: string): Promise<{ proposals: Proposal[] }> {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  return closedToAi(async () => {
    const reader = readerOf(ctx); const request = await getRequest(reader, id);
    if (request.status !== 'draft') throw badRequest('Suggestions are for a request that has not been sent.');
    const people: SignerRow[] = (await loadSigners(ctx.agency.id, id)).filter((s) => signs(s.role));
    if (!people.length) throw badRequest('Add the people who sign first.');
    const doc = await getDocument(reader, request.document_id, { viaRecord: true });
    const bytes = await readBlob(ctx.agency.id, doc.sha256); const lines = await linesOf(bytes);
    if (!lines.length) throw badRequest('This file has no text to read, such as a scan. Place the fields yourself.');
    if ((await ownBoxes(bytes)).length > 3) throw badRequest('This PDF already has its own form fields. Use “Fields in the PDF” to place them exactly.');
    // The names of the recipients stay here. Their number says more to the AI, which has to know whose line it is.
    const unnamed = (text: string) => people.reduce((t, s, i) => t.replaceAll(s.name, `Recipient ${i + 1}`), text);
    const found = await generate(ctx, {
      kind: 'sign_fields', material: { pronouns: true, data: { recipients: people.map((s, i) => ({ number: i + 1, who: KIND[s.kind] ?? s.kind, role: ROLE_LABEL[s.role] })), lines: lines.map((l, i) => `${i + 1}. [page ${l.page}${l.blanks.length ? `, ${l.blanks.length} blank` : ''}] ${unnamed(l.text)}`).join('\n') } },
      task: `A document is about to be sent for signature. Find each place where a recipient must sign, initial, date, tick or write something, and say which recipient it belongs to. Use the number of the line and the number of the recipient.
- "blank" means on the underscores (____) of that line; "blank": 2 is the second one. "after" is right of the words, "above" is over them (a name printed under a signature line), "before" is left of them (a tick box in front of a sentence).
- Give each recipient a signature only where the document asks that person for one. A line for a signature with a date beside it is two fields.
- Leave out what the document already fills in, and every place that is for nobody in the list.
- "label" is the short name of the blank in the document's own words, or null for a signature or a date.`,
      form: '{"fields":[{"line":12,"recipient":1,"type":"signature","where":"blank","blank":1,"label":null,"required":true}]}  Types: ' + TYPES.join(', '), schema: answer,
      check: (v) => v.fields.flatMap((f) => [...(f.line > lines.length ? [`There is no line ${f.line}.`] : []), ...(f.recipient > people.length ? [`There is no recipient ${f.recipient}.`] : [])]),
    });
    const taken = new Set<string>(); const proposals: Proposal[] = [];
    for (const f of found.fields) {
      const line = lines[f.line - 1]!; const box = boxAt(line, f.type, f.where, (f.blank ?? 1) - 1);
      const spot = `${box.page}:${Math.round(box.x * 50)}:${Math.round(box.y * 80)}`; if (taken.has(spot)) continue; taken.add(spot);
      proposals.push({ id: `p${proposals.length + 1}`, signer: people[f.recipient - 1]!.id, type: f.type, ...box, label: f.label?.trim() || null, required: f.required !== false && f.type !== 'checkbox', at: line.text });
    }
    return { proposals };
  });
}

defineAction({
  name: 'suggest_sign_fields', title: 'Suggest fields for a signature request', description: 'Proposes where each recipient of a draft signature request signs and fills in. Nothing is placed until a person keeps it.', effect: 'draft', permission: ['signature_request.view'],
  input: z.object({ request_id: z.string().uuid().describe('The draft signature request') }), run: (ctx, i) => suggestFields(ctx, i.request_id),
});
