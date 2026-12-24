// The one form of a document that is signed: the same words always give the same bytes, whoever writes them out, so a fingerprint taken at signing
// still fits years later. Open suggestions cannot be signed, because nobody could say which words were meant. Comments are talk about the
// document and never part of it. Precedent: RFC 8785 (JSON with one spelling), Adobe's certified documents.
import { createHash } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';

export interface DocNode { type: string; attrs?: Record<string, unknown>; content?: DocNode[]; marks?: Array<{ type: string; attrs?: Record<string, unknown> }>; text?: string }
/** What a document may hold (web/src/ui/document/schema.ts). Anything else is refused, never dropped in silence. */
const NODES = new Set(['doc', 'paragraph', 'text', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'horizontalRule', 'hardBreak', 'table', 'tableRow', 'tableHeader', 'tableCell']);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'link']); const OPEN = new Set(['insertion', 'deletion', 'modification']);

/** Keys in one order; a value nobody set (null or missing) is left out, so an older and a newer editor write the same. */
const sorted = (o: Record<string, unknown> | undefined): Record<string, unknown> | undefined => { const e = Object.entries(o ?? {}).filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); return e.length ? Object.fromEntries(e) : undefined; };

function clean(node: DocNode): DocNode {
  if (!NODES.has(node.type)) throw badRequest(`The document contains content that can’t be signed (${node.type}).`);
  const marks = (node.marks ?? []).filter((m) => m.type !== 'comment');
  for (const m of marks) { if (OPEN.has(m.type)) throw badRequest('Accept or reject every suggestion before signing.'); if (!MARKS.has(m.type)) throw badRequest(`The document contains content that can’t be signed (${m.type}).`); }
  const content: DocNode[] = [];
  for (const child of node.content ?? []) {
    const c = clean(child); const last = content.at(-1);
    // Taking a comment away can leave one sentence in two pieces; they are one again.
    if (c.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(c.marks)) last.text = (last.text ?? '') + (c.text ?? ''); else content.push(c);
  }
  const attrs = sorted(node.attrs); const own = marks.map((m) => { const a = sorted(m.attrs); return a ? { attrs: a, type: m.type } : { type: m.type }; }).sort((a, b) => (a.type < b.type ? -1 : 1));
  return { ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}), ...(own.length ? { marks: own } : {}), ...(node.text !== undefined ? { text: node.text.normalize('NFC') } : {}), type: node.type } as DocNode;
}
/** The exact text that is signed and kept. */
export function signedText(doc: DocNode): string {
  if (doc.type !== 'doc') throw badRequest('This is not a document.'); return JSON.stringify(clean(doc));
}
export const fingerprint = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
/** Whether the kept copy is still the one that was signed. */
export const isIntact = (text: string, hash: string): boolean => fingerprint(text) === hash;
