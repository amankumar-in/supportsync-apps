// Makes the PDFs that the product writes readable with a screen reader (NFR-021): headings, paragraphs, lists, tables with their head cells and pictures with their words are named in the
// file, page numbers and lines are left out. PDF/UA and WCAG 2.2 call this a tagged PDF. What a page holds stays with the page, so it survives when pages are put into a packet:
// `saveTagged` builds the one tree of the whole file from its pages. A plan's or the state's own form keeps the tags its publisher gave it.
import * as other from '@cantoo/pdf-lib';
import * as plain from 'pdf-lib';
import type { PDFDict, PDFDocument, PDFObject, PDFOperator, PDFPage, PDFRawStream, PDFRef } from 'pdf-lib';

export type Tag = 'H1' | 'H2' | 'H3' | 'P' | 'BlockQuote' | 'L' | 'LI' | 'Lbl' | 'LBody' | 'Table' | 'TR' | 'TH' | 'TD' | 'Figure' | 'Form' | 'Span';
/** One element on the way down to a piece of a page: its kind, its number, and the words of a picture. */
type Step = [tag: Tag, id: string, alt?: string];
type Marks = Array<Step[]>;
/** Two builds of the same tool are in use; a file is written with the parts of the one that made it. */
type AnyDoc = PDFDocument | other.PDFDocument;
const libOf = (doc: AnyDoc): typeof plain => (doc instanceof plain.PDFDocument ? plain : (other as unknown as typeof plain)); const KEY = 'SupportSyncTags';
const markers = ({ PDFOperator: O, PDFOperatorNames: W, PDFName: K }: typeof plain) => ({
  begin: (tag: string, props?: string): PDFOperator => (props ? O.of(W.BeginMarkedContentSequence, [K.of(tag), props]) : O.of(W.BeginMarkedContent, [K.of(tag)])), end: (): PDFOperator => O.of(W.EndMarkedContent),
});

export interface Tags {
  /** What is drawn inside belongs to this element. Elements stand in one another as the calls do. */
  as<T>(tag: Tag, draw: () => T, alt?: string): T;
  /** An element that is drawn in turns with others, such as the cells of a row line by line. */
  part(tag: Tag, alt?: string): (draw: () => void) => void;
  /** Page numbers, repeated heads and the like: seen, but not read out. */
  quiet<T>(draw: () => T): T;
  /** Until the next one: for a part that is drawn in several steps. `null` ends it. */
  now(tag: Tag | null, alt?: string): void;
}
interface State { path: Step[]; open: Step | null; silent: number; next: number; id: string; pages: Map<PDFPage, Marks> }
const states = new WeakMap<PDFDocument, State>(); const given = new WeakMap<PDFDocument, Tags>();
let files = 0;

/** Every page added to this document from now on names what is drawn on it. Lines and boxes are decoration. Words outside every element are a paragraph, or a heading when they are large and bold. */
export function tagged(file: AnyDoc): Tags {
  const doc = file as PDFDocument; const { begin, end } = markers(libOf(file));
  const s: State = { path: [], open: null, silent: 0, next: 0, id: `${process.pid.toString(36)}${Date.now().toString(36)}${(files += 1).toString(36)}`, pages: new Map() }; states.set(doc, s);
  const add = doc.addPage.bind(doc); const fresh = (tag: Tag, alt?: string): Step => [tag, `${s.id}.${(s.next += 1)}`, ...(alt ? [alt] : [])] as Step;
  const watch = (page: PDFPage): PDFPage => {
    const marks: Marks = []; s.pages.set(page, marks); let inside = 0;
    const wrap = (name: 'drawText' | 'drawImage' | 'drawLine' | 'drawRectangle' | 'drawSquare' | 'drawEllipse' | 'drawCircle' | 'drawSvgPath' | 'drawPage', shape: boolean) => {
      const draw = (page[name] as (...a: unknown[]) => void).bind(page);
      (page as unknown as Record<string, unknown>)[name] = (...a: unknown[]) => {
        if (inside) { draw(...a); return; } inside += 1;
        try {
          const path = s.open ? [...s.path, s.open] : s.path; const picture = path.some((p) => p[0] === 'Figure');
          if (s.silent || (shape && !picture)) { page.pushOperators(begin('Artifact')); draw(...a); page.pushOperators(end()); return; }
          const o = a[1] as { size?: number; font?: { name?: string } } | undefined; const bold = /bold/i.test(o?.font?.name ?? ''); const size = o?.size ?? 0;
          const words = (o as { words?: string } | undefined)?.words; const base = path.length ? path : [fresh(name === 'drawImage' ? 'Figure' : bold && size >= 16 ? 'H1' : bold && size >= 12.5 ? 'H2' : 'P')];
          const way = words ? [...base, fresh('Span', words)] : base; // Letters drawn as outlines carry their words here.
          page.pushOperators(begin(way.at(-1)![0], `<</MCID ${marks.length}>>`)); marks.push(way); draw(...a); page.pushOperators(end());
        } finally { inside -= 1; }
      };
    };
    wrap('drawText', false); wrap('drawImage', false); wrap('drawSvgPath', false); wrap('drawPage', false); for (const n of ['drawLine', 'drawRectangle', 'drawSquare', 'drawEllipse', 'drawCircle'] as const) wrap(n, true); return page;
  };
  doc.addPage = ((page?: PDFPage | [number, number]) => { const p = add(page); return page && !Array.isArray(page) ? p : watch(p); }) as PDFDocument['addPage'];
  const tags: Tags = {
    as(tag, draw, alt) { const was = s.path; const open = s.open; s.path = [...was, ...(open ? [open] : []), fresh(tag, alt)]; s.open = null; try { return draw(); } finally { s.path = was; s.open = open; } },
    part(tag, alt) { const way = [...s.path, ...(s.open ? [s.open] : []), fresh(tag, alt)]; return (draw) => { const was = s.path; const open = s.open; s.path = way; s.open = null; try { draw(); } finally { s.path = was; s.open = open; } }; },
    quiet(draw) { s.silent += 1; try { return draw(); } finally { s.silent -= 1; } },
    now(tag, alt) { s.open = tag ? fresh(tag, alt) : null; },
  };
  given.set(doc, tags); return tags;
}

/** A picture with its words, also in a function that only knows the document. */
export const described = (doc: AnyDoc, words: string, draw: () => void): void => { const t = given.get(doc as PDFDocument); if (t) t.as('Figure', draw, words); else draw(); };

const read = (doc: PDFDocument, page: PDFPage): Marks | null => {
  const own = states.get(doc)?.pages.get(page); if (own) return own; const L = libOf(doc); const kept = page.node.lookup(L.PDFName.of(KEY)); if (!(kept instanceof L.PDFRawStream)) return null;
  try { return JSON.parse(Buffer.from(L.decodePDFRawStream(kept as PDFRawStream).decode()).toString('utf8')) as Marks; } catch { return null; }
};
interface Element { ref: PDFRef; dict: PDFDict; kids: Array<Element | { page: PDFRef; mark: number }>; id: string }

/** Builds the tree of the whole file from its pages and saves it. Pages of another maker that carry no names are read out as they are written. */
export async function saveTagged(file: AnyDoc, options: { lang?: string } = {}): Promise<Uint8Array> {
  const doc = file as PDFDocument; const { PDFName, PDFNumber, PDFHexString, PDFArray, PDFContentStream, PDFDict: Dict } = libOf(file); const { begin, end } = markers(libOf(file)); const N = (v: string) => PDFName.of(v);
  const c = doc.context; const pages = doc.getPages(); const marks = pages.map((p) => read(doc, p)); const had = doc.catalog.get(N('StructTreeRoot'));
  if (!marks.some((m) => m?.length) || (had && marks.some((m, i) => !m && pages[i]!.node.has(N('StructParents'))))) return doc.save();
  const root = c.register(c.obj({ Type: 'StructTreeRoot' })); const make = (tag: string, id: string, parent: PDFRef, alt?: string): Element => {
    const dict = c.obj({ Type: 'StructElem', S: tag, P: parent }) as PDFDict; if (alt) dict.set(N(tag === 'Span' ? 'ActualText' : 'Alt'), PDFHexString.fromText(alt)); if (tag === 'TH') dict.set(N('A'), c.obj({ O: 'Table', Scope: 'Column' })); return { ref: c.register(dict), dict, kids: [], id };
  };
  const whole = make('Document', '', root); const parents: PDFObject[] = [];
  for (const [i, page] of pages.entries()) {
    let list = marks[i]; const outside = page.node.has(N('StructParents')) && !list;
    if (!list) {
      if (outside) continue; // The publisher's own numbers stand in it.
      const stream = (...o: PDFOperator[]) => c.register(PDFContentStream.of(c.obj({}) as PDFDict, o)); page.node.normalize(); page.node.wrapContentStreams(stream(begin('P', '<</MCID 0>>')), stream(end())); list = [[['P', `page${i}`]]];
    }
    const at: PDFObject[] = [];
    for (const [mark, path] of list.entries()) {
      let e = whole; for (const [tag, id, alt] of path) { const known = e.kids.slice(-60).findLast((k): k is Element => 'dict' in k && k.id === id); if (known) e = known; else { const next = make(tag, id, e.ref, alt); e.kids.push(next); e = next; } }
      e.kids.push({ page: page.ref, mark }); at.push(e.ref);
    }
    page.node.set(N('StructParents'), PDFNumber.of(i)); page.node.set(N('Tabs'), N('S')); page.node.set(N(KEY), c.register(c.flateStream(JSON.stringify(list)))); parents.push(PDFNumber.of(i), c.register(c.obj(at)));
  }
  const close = (e: Element) => { const kids = PDFArray.withContext(c); for (const k of e.kids) if ('dict' in k) { close(k); kids.push(k.ref); } else kids.push(c.obj({ Type: 'MCR', Pg: k.page, MCID: k.mark })); e.dict.set(N('K'), kids); }; close(whole);
  const tree = c.lookup(root, Dict); tree.set(N('K'), c.obj([whole.ref])); tree.set(N('ParentTree'), c.register(c.obj({ Nums: parents }))); tree.set(N('ParentTreeNextKey'), PDFNumber.of(pages.length));
  doc.catalog.set(N('StructTreeRoot'), root); doc.catalog.set(N('MarkInfo'), c.obj({ Marked: true })); if (options.lang || !doc.catalog.has(N('Lang'))) doc.setLanguage(options.lang ?? 'en-US');
  doc.catalog.getOrCreateViewerPreferences().setDisplayDocTitle(true); return doc.save();
}

const KNOWN = new Set<string>(['H1', 'H2', 'H3', 'P', 'BlockQuote', 'L', 'LI', 'Lbl', 'LBody', 'Table', 'TR', 'TH', 'TD', 'Figure', 'Form', 'Span'] satisfies Tag[]);
/** Pages of a file made elsewhere bring their names along when they are copied: called on the file they come from, before `copyPages`. */
export function keepTags(file: AnyDoc): void {
  const doc = file as PDFDocument; const { PDFName, PDFNumber, PDFArray, PDFDict: Dict, PDFString, PDFHexString } = libOf(file); const N = (v: string) => PDFName.of(v); const c = doc.context;
  const root = doc.catalog.lookup(N('StructTreeRoot')); if (!(root instanceof Dict)) return; const pages = doc.getPages(); const marks = pages.map((): Marks => []); let next = 0; files += 1; const own = files; const seen = new Set<unknown>();
  const walk = (o: PDFObject | undefined, path: Step[], page: PDFObject | undefined): void => {
    const v = c.lookup(o); if (v instanceof PDFNumber) { const n = pages.findIndex((p) => p.ref === page); if (n >= 0) marks[n]![v.asNumber()] = path; return; }
    if (v instanceof PDFArray) { for (const k of v.asArray()) walk(k, path, page); return; }
    if (!(v instanceof Dict) || seen.has(v)) return; seen.add(v); const at = v.get(N('Pg')) ?? page; if (v.has(N('MCID'))) { walk(v.get(N('MCID')), path, at); return; }
    const tag = v.get(N('S')); let way = path; const alt = v.lookup(N('Alt')) ?? v.lookup(N('ActualText'));
    if (tag) { const name = String(tag).slice(1); if (KNOWN.has(name)) way = [...path, [name as Tag, `k${process.pid}.${own}.${(next += 1)}`, ...(alt instanceof PDFString || alt instanceof PDFHexString ? [alt.decodeText()] : [])] as Step]; }
    walk(v.get(N('K')), way, at);
  };
  walk(root.get(N('K')), [], undefined);
  pages.forEach((p, i) => { const list = marks[i]!; if (!list.length || p.node.has(N(KEY))) return; for (let n = 0; n < list.length; n += 1) if (!list[n]?.length) list[n] = [['P', `k${process.pid}.${own}.p${i}.${n}`]]; p.node.set(N(KEY), c.register(c.flateStream(JSON.stringify(list)))); });
}
