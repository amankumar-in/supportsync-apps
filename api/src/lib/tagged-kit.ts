// The same for the reports, which are drawn with another tool (pdfkit): title, notes and tables can be followed with a screen reader (NFR-021). See tagged-pdf.ts.
import PDFDocument from 'pdfkit';
import type { Tag, Tags } from './tagged-pdf.js';

type Kit = PDFKit.PDFDocument;
/** A document whose words are named as they are drawn. `end` has to be called on what this returns. */
export function taggedKit(options: PDFKit.PDFDocumentOptions): { doc: Kit; tags: Tags } {
  const doc = new PDFDocument({ pdfVersion: '1.7', lang: 'en-US', displayTitle: true, ...options, tagged: true } as PDFKit.PDFDocumentOptions);
  type Node = ReturnType<Kit['struct']>; const whole = doc.struct('Document'); doc.addStructure(whole); let open: Node | null = null; let inside = whole; let silent = 0; let drawing = 0; let heading = false;
  const make = (tag: Tag, parent: Node, alt?: string): Node => { const n = doc.struct(tag, { ...(alt ? { alt } : {}), ...(tag === 'TH' ? { scope: 'Column' } : {}) } as never); parent.add(n); return n; };
  const write = doc.text.bind(doc) as (...a: unknown[]) => Kit;
  (doc as unknown as { text: (...a: unknown[]) => Kit }).text = (...a) => {
    if (drawing) return write(...a); drawing += 1;
    try {
      if (silent) { doc.markContent('Artifact'); write(...a); doc.endMarkedContent(); return doc; }
      const k = doc as unknown as { _fontSize: number; _font?: { name?: string } }; const at = open ?? inside; const bold = /bold/i.test(k._font?.name ?? '');
      const auto: Tag | null = at !== whole ? null : bold && k._fontSize >= 14 ? (heading ? 'H2' : 'H1') : bold && k._fontSize >= 10 ? 'H3' : 'P'; if (auto === 'H1') heading = true;
      const node = auto ? make(auto, whole) : at; const tag = (auto ?? (node as unknown as { dictionary: { data: { S: string } } }).dictionary.data.S) as never; node.add(doc.markStructureContent(tag)); write(...a); doc.endMarkedContent(); return doc;
    } finally { drawing -= 1; }
  };
  const finish = doc.end.bind(doc); doc.end = () => { whole.end(); finish(); return doc; };
  const within = <T,>(node: Node, draw: () => T): T => { const was = inside; const had = open; inside = node; open = null; try { return draw(); } finally { inside = was; open = had; } };
  return { doc, tags: {
    as: (tag, draw, alt) => silent ? draw() : within(make(tag, open ?? inside, alt), draw), part: (tag, alt) => { const node = make(tag, open ?? inside, alt); return (draw) => within(node, draw); },
    quiet(draw) { silent += 1; try { return draw(); } finally { silent -= 1; } }, now(tag, alt) { open = tag ? make(tag, inside, alt) : null; },
  } };
}
