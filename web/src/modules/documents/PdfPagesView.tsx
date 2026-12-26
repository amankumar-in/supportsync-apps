// Draws the pages of a PDF with pdf.js. Each page is a canvas with an SVG layer on top whose coordinates are the page's own points
// (0,0 at the top left), so callers can place boxes on the page with plain SVG attributes. Where a document is read, the same component
// is the reader: page numbers and thumbnails, search with the hits marked on the page, zoom to width and page keys, as Drive and Acrobat
// do it. Only pages near the screen are drawn, so a long file stays quick.
import { Alert, Button, Input, InputNumber, Spin } from 'antd';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import '../../styles/documents.css';

GlobalWorkerOptions.workerSrc = workerUrl;

import type { PageInfo } from './PdfPages';

const WORDS = {
  en: { doc: 'Document pages', page: 'Page', of: (n: number) => `of ${n}`, pageOf: (p: number, n: number) => `Page ${p} of ${n}`, prevPage: 'Previous page', nextPage: 'Next page', thumbs: 'Page thumbnails', search: 'Search in document', searchBox: 'Search', close: 'Close search', prev: 'Previous hit', next: 'Next hit', hits: (at: number, n: number) => `${at} of ${n}`, none: 'No hits', reading: 'Reading the text…', scan: (n: number) => `This is a scan. ${n === 1 ? '1 hit' : `${n} hits`} in the text read from it, which can’t be marked on the page.`, noText: 'This file has no text to search.', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit width', asList: 'Show as a list', asPages: 'Show pages', empty: 'Empty', yes: 'Yes', no: 'No', noWords: 'This file is a picture without text.', broken: 'PDF could not be displayed. Download it to open it.' },
  es: { doc: 'Páginas del documento', page: 'Página', of: (n: number) => `de ${n}`, pageOf: (p: number, n: number) => `Página ${p} de ${n}`, prevPage: 'Página anterior', nextPage: 'Página siguiente', thumbs: 'Miniaturas de páginas', search: 'Buscar en el documento', searchBox: 'Buscar', close: 'Cerrar la búsqueda', prev: 'Resultado anterior', next: 'Resultado siguiente', hits: (at: number, n: number) => `${at} de ${n}`, none: 'Sin resultados', reading: 'Leyendo el texto…', scan: (n: number) => `Es una copia escaneada. ${n === 1 ? '1 resultado' : `${n} resultados`} en el texto leído de ella, que no se pueden marcar en la página.`, noText: 'Este archivo no tiene texto para buscar.', zoomIn: 'Acercar', zoomOut: 'Alejar', fit: 'Ajustar al ancho', asList: 'Ver como lista', asPages: 'Ver las páginas', empty: 'Vacío', yes: 'Sí', no: 'No', noWords: 'Este archivo es una imagen sin texto.', broken: 'No se pudo mostrar el PDF. Descárguelo para abrirlo.' },
};
type Words = (typeof WORDS)['en'];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

const apart = (t: React.TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);

/** True while the element is on the screen or close to it. */
function useNear(margin: string): [(el: HTMLElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el) return undefined;
    const watch = new IntersectionObserver((seen) => setNear(seen.some((e) => e.isIntersecting)), { rootMargin: margin });
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, margin]);
  return [setEl, near];
}

function Drawing({ pdf, page, scale }: { pdf: PDFDocumentProxy; page: PageInfo; scale: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void pdf.getPage(page.number).then((loaded) => {
      if (cancelled) return;
      const viewport = loaded.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = loaded.render({ canvas, viewport });
      task.promise.catch(() => undefined);
    });
    return () => { cancelled = true; task?.cancel(); };
  }, [pdf, page.number, scale]);
  return <canvas ref={ref} className="ss-pdf-canvas" aria-hidden />;
}

/** The room a page takes, drawn or not, so that nothing moves when its picture arrives. */
const Room = ({ page, label }: { page: PageInfo; label?: string }) => <svg className="ss-pdf-room" viewBox={`0 0 ${page.width} ${page.height}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;

function Thumb({ pdf, page, label, current, onPick }: { pdf: PDFDocumentProxy; page: PageInfo; label: string; current: boolean; onPick: () => void }) {
  const [ref, near] = useNear('200px');
  const self = useRef<HTMLButtonElement | null>(null);
  // The list follows the reading, without moving the page itself.
  useEffect(() => { const el = self.current; const list = el?.parentElement; if (current && el && list) list.scrollTop = el.offsetTop - list.offsetTop - list.clientHeight / 2 + el.clientHeight / 2; }, [current]);
  return (
    <button type="button" ref={(el) => { self.current = el; ref(el); }} className="ss-pdf-thumb" aria-label={label} aria-current={current ? 'page' : undefined} onClick={onPick}>
      <span className="ss-pdf-thumb-page"><Room page={page} />{near && <Drawing pdf={pdf} page={page} scale={Math.min(1, 240 / page.width)} />}</span>
      <span aria-hidden>{page.number}</span>
    </button>
  );
}

/** What the page says, for a screen reader: the drawing itself is only a picture. */
function Spoken({ pdf, page }: { pdf: PDFDocumentProxy; page: number }) {
  const [text, setText] = useState('');
  useEffect(() => {
    let gone = false;
    void pdf.getPage(page).then((p) => p.getTextContent()).then((c) => { if (!gone) setText(c.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('')); }).catch(() => undefined);
    return () => { gone = true; };
  }, [pdf, page]);
  return text.trim() ? <div className="ss-sr-only">{text.split('\n').filter((l) => l.trim()).map((l, i) => <p key={i}>{l}</p>)}</div> : null;
}

function Page({ pdf, page, scale, label, overlay, hits, at, onSeen }: { pdf: PDFDocumentProxy; page: PageInfo; scale: number; label: string; overlay?: ReactNode; hits: Array<{ hit: number; x: number; y: number; w: number; h: number }>; at: number; onSeen: (n: number) => void }) {
  const [ref, near] = useNear('900px 0px');
  const [mid, reading] = useNear('-45% 0px -50% 0px');
  useEffect(() => { if (reading) onSeen(page.number); }, [reading, onSeen, page.number]);
  return (
    <div ref={(el) => { ref(el); mid(el); }} className="ss-pdf-page" data-page={page.number}>
      <Room page={page} label={label} />
      {near && <Drawing pdf={pdf} page={page} scale={scale} />}
      <Spoken pdf={pdf} page={page.number} />
      {overlay && <svg className="ss-pdf-overlay" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none">{overlay}</svg>}
      {hits.length > 0 && <svg className="ss-pdf-hits" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" aria-hidden>{hits.map((r, i) => <rect key={i} data-hit={r.hit} className={r.hit === at ? 'is-at' : undefined} x={r.x} y={r.y} width={r.w} height={r.h} />)}</svg>}
      <span className="ss-pdf-page-number">{label}</span>
    </div>
  );
}

/** Capitals and accents are not told apart: "nino" finds "Niño". One letter stays one letter, so places still line up. */
const fold = (text: string) => Array.from(text, (c) => (c.length === 1 ? (c.normalize('NFD')[0] ?? c).toLowerCase().charAt(0) : c)).join('');
const placesOf = (text: string, wanted: string): number[] => {
  const out: number[] = [];
  for (let i = text.indexOf(wanted); i >= 0 && wanted; i = text.indexOf(wanted, i + wanted.length)) out.push(i);
  return out;
};

interface PageText { text: string; items: Array<{ from: number; length: number; x: number; y: number; w: number; h: number }>; toView: (box: number[]) => number[] }
async function textOf(pdf: PDFDocumentProxy, n: number): Promise<PageText> {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  let text = '';
  const items: PageText['items'] = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    items.push({ from: text.length, length: item.str.length, x: item.transform[4] as number, y: item.transform[5] as number, w: item.width, h: item.height || Math.abs(item.transform[3] as number) });
    text += item.str + (item.hasEOL ? ' ' : '');
  }
  return { text: fold(text), items, toView: ([x0 = 0, y0 = 0, x1 = 0, y1 = 0]) => [...viewport.convertToViewportPoint(x0, y0), ...viewport.convertToViewportPoint(x1, y1)] as number[] };
}

/** Where each hit stands on its page. A run of text is measured as a whole, so a place inside it is worked out by its share. */
function hitsOf(pages: PageText[], wanted: string) {
  const out: Array<{ page: number; boxes: Array<{ x: number; y: number; w: number; h: number }> }> = [];
  pages.forEach((p, index) => {
    for (const start of placesOf(p.text, wanted)) {
      const end = start + wanted.length;
      const boxes = p.items.filter((i) => i.length && i.from < end && i.from + i.length > start).map((i) => {
        const a = (Math.max(start, i.from) - i.from) / i.length; const b = (Math.min(end, i.from + i.length) - i.from) / i.length;
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = p.toView([i.x + i.w * a, i.y - i.h * 0.2, i.x + i.w * b, i.y + i.h * 0.85]);
        return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
      });
      if (boxes.length) out.push({ page: index + 1, boxes });
    }
  });
  return out;
}

interface Pair { name: string; value: string }
interface PageWords { page: number; fields: Pair[]; rows: Array<string | Pair> }
/** What a page says, to be read without its layout: the filled fields by name, then its lines. */
async function wordsOf(pdf: PDFDocumentProxy, n: number, t: Words): Promise<PageWords> {
  const page = await pdf.getPage(n); const [notes, content] = await Promise.all([page.getAnnotations(), page.getTextContent()]); const fields: PageWords['fields'] = []; const named = new Set<string>();
  for (const a of notes as Array<{ subtype?: string; fieldName?: string; alternativeText?: string; fieldValue?: unknown; checkBox?: boolean; radioButton?: boolean; pushButton?: boolean; buttonValue?: string }>) {
    if (a.subtype !== 'Widget' || !a.fieldName || a.pushButton || named.has(a.fieldName)) continue; named.add(a.fieldName);
    const name = a.alternativeText || a.fieldName.split('.').at(-1)!.replace(/\[\d+\]$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '); const v = Array.isArray(a.fieldValue) ? a.fieldValue.join(', ') : String(a.fieldValue ?? '');
    fields.push({ name, value: a.checkBox ? (v && v !== 'Off' ? t.yes : t.no) : a.radioButton && v === 'Off' ? '' : v });
  }
  // Runs of text on the same height are one line; a wide gap in it starts a new column. A line of names over a line of values, column for column, is read as pairs.
  const lines: Array<{ y: number; runs: Array<{ x: number; to: number; text: string }> }> = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue; const x = item.transform[4] as number; const y = item.transform[5] as number;
    let line = lines.find((r) => Math.abs(r.y - y) < 3); if (!line) lines.push(line = { y, runs: [] }); line.runs.push({ x, to: x + item.width, text: item.str.trim() });
  }
  const columns = lines.sort((a, b) => b.y - a.y).map((l) => l.runs.sort((a, b) => a.x - b.x).reduce<typeof l.runs>((out, r) => { const last = out.at(-1); if (last && r.x - last.to < 14) { last.text += ` ${r.text}`; last.to = r.to; } else out.push({ ...r }); return out; }, []));
  const rows: PageWords['rows'] = [];
  for (let i = 0; i < columns.length; i++) {
    const names = columns[i]!; const values = columns[i + 1];
    if (names.length > 1 && values?.length === names.length && values.every((v) => names.some((c) => Math.abs(c.x - v.x) < 4))) { rows.push(...names.map((c) => ({ name: c.text, value: values.find((v) => Math.abs(c.x - v.x) < 4)?.text ?? '' }))); i++; }
    else rows.push(...names.map((c) => c.text));
  }
  return { page: n, fields, rows };
}
function Listed({ pdf, t, label, recognized }: { pdf: PDFDocumentProxy; t: Words; label: (n: number) => string; recognized?: () => Promise<string> }) {
  const [all, setAll] = useState<PageWords[] | null>(null); const [scan, setScan] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => { const out: PageWords[] = []; for (let n = 1; n <= pdf.numPages && !cancelled; n++) out.push(await wordsOf(pdf, n, t)); if (cancelled) return; if (recognized && out.every((p) => !p.rows.length && !p.fields.length)) setScan(await recognized().catch(() => '')); if (!cancelled) setAll(out); })();
    return () => { cancelled = true; };
  }, [pdf, t, recognized]);
  if (!all) return <div className="ss-center-block"><Spin /></div>;
  if (all.every((p) => !p.rows.length && !p.fields.length)) return scan.trim() ? <p className="ss-pdf-words ss-longtext">{scan}</p> : <p className="ss-pdf-words">{t.noWords}</p>;
  const pair = (f: Pair, i: number) => <div key={i}><dt>{f.name}</dt><dd>{f.value || <span className="ss-quiet">{t.empty}</span>}</dd></div>;
  return <div className="ss-pdf-words">{all.map((p) => <section key={p.page}>{all.length > 1 && <h4>{label(p.page)}</h4>}{p.fields.length > 0 && <dl>{p.fields.map(pair)}</dl>}{p.rows.map((r, i) => (typeof r === 'string' ? <p key={i}>{r}</p> : <dl key={i}>{pair(r, i)}</dl>))}</section>)}</div>;
}

export function PdfPages({ data, overlay, onLoaded, className, zoom, onZoom, pageLabel, reader = !overlay, lang, recognized, problemText }: {
  data: ArrayBuffer | null;
  /** SVG content for a page, in that page's own points. */
  overlay?: (page: PageInfo) => ReactNode;
  onLoaded?: (pages: PageInfo[]) => void;
  className?: string;
  /** Set by a caller with its own zoom buttons; left out, the reader has them. */
  zoom?: number;
  /** Two fingers on the page change that caller's zoom. */
  onZoom?: (zoom: number) => void;
  pageLabel?: (page: number, of: number) => string;
  /** The sentence when the file cannot be drawn, for a screen in another language. */
  problemText?: string;
  /** Page numbers, thumbnails, search and page keys. On where a document is only read; off where boxes are being placed on it. */
  reader?: boolean;
  /** The language of the words around the pages. Left out, the page's own. */
  lang?: 'en' | 'es';
  /** The text read from a scan, asked for only when the file itself holds none. */
  recognized?: () => Promise<string>;
}) {
  const t: Words = WORDS[lang ?? (document.documentElement.lang.startsWith('es') ? 'es' : 'en')];
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [problem, setProblem] = useState(false);
  const [current, setCurrent] = useState(1);
  const [own, setOwn] = useState(1);
  const [asList, setAsList] = useState(false); const pinch = useRef<{ from: number; zoom: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [wanted, setWanted] = useState('');
  const [texts, setTexts] = useState<PageText[] | null>(null);
  const [scanned, setScanned] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLInputElement | null>(null);
  const loadedRef = useRef(onLoaded);
  useEffect(() => { loadedRef.current = onLoaded; }, [onLoaded]);

  useEffect(() => {
    setPdf(null); setPages([]); setProblem(false); setTexts(null); setScanned(null); setCurrent(1); setSearching(false); setWanted('');
    if (!data) return undefined;
    let cancelled = false;
    // pdf.js takes ownership of the bytes it is given, so it gets its own copy.
    const task = getDocument({ data: new Uint8Array(data.slice(0)) });
    task.promise.then(async (doc) => {
      const list: PageInfo[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const viewport = (await doc.getPage(n)).getViewport({ scale: 1 });
        list.push({ number: n, width: viewport.width, height: viewport.height });
      }
      if (cancelled) return;
      setPdf(doc);
      setPages(list);
      loadedRef.current?.(list);
    }).catch(() => { if (!cancelled) setProblem(true); });
    return () => { cancelled = true; void task.destroy(); };
  }, [data]);

  // The text is read once, when somebody first searches.
  useEffect(() => {
    if (!searching || !pdf || texts) return undefined;
    let cancelled = false;
    void (async () => {
      const all: PageText[] = [];
      for (let n = 1; n <= pdf.numPages && !cancelled; n++) all.push(await textOf(pdf, n));
      if (cancelled) return;
      if (all.every((p) => !p.text.trim()) && recognized) setScanned(fold(await recognized().catch(() => '')));
      if (!cancelled) setTexts(all);
    })();
    return () => { cancelled = true; };
  }, [searching, pdf, texts, recognized]);

  const needle = fold(wanted.trim());
  const hits = useMemo(() => (texts && needle ? hitsOf(texts, needle) : []), [texts, needle]);
  useEffect(() => { setAt(0); }, [needle]);
  const shownAt = hits.length ? Math.min(at, hits.length - 1) : 0;
  useEffect(() => { if (hits.length) root.current?.querySelector(`[data-hit="${shownAt}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' }); }, [hits, shownAt]);
  const step = (by: number) => { if (hits.length) setAt((shownAt + by + hits.length) % hits.length); };
  const hasText = !texts || texts.some((p) => p.text.trim());

  const goTo = useCallback((n: number) => {
    const page = Math.max(1, Math.min(pages.length, n));
    root.current?.querySelector(`.ss-pdf-page[data-page="${page}"]`)?.scrollIntoView({ block: 'start', inline: 'nearest' });
    setCurrent(page);
  }, [pages.length]);
  const seen = useCallback((n: number) => setCurrent(n), []);

  // Ctrl or Cmd F searches the document, not the screen around it. With several on a screen, the first takes it.
  const ready = Boolean(pdf) && reader;
  useEffect(() => {
    if (!ready) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f' || document.querySelector('.ss-pdf-reader') !== root.current) return;
      e.preventDefault(); setSearching(true); window.setTimeout(() => box.current?.focus(), 0);
    };
    window.addEventListener('keydown', onKey);
    // So that the page keys work at once where the document is the whole screen.
    if (root.current?.closest('[aria-modal="true"]')) root.current.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [ready]);
  const keys = (e: ReactKey) => {
    if ((e.target as HTMLElement).matches('input, textarea')) return;
    const to = e.key === 'PageDown' ? current + 1 : e.key === 'PageUp' ? current - 1 : e.key === 'Home' ? 1 : e.key === 'End' ? pages.length : null;
    if (to === null) return;
    e.preventDefault(); e.stopPropagation(); goTo(to);
  };
  const closeSearch = () => { setSearching(false); setWanted(''); root.current?.focus({ preventScroll: true }); };

  if (problem) return <Alert type="warning" showIcon title={problemText ?? t.broken} />;
  if (!pdf) return <div className="ss-center-block"><Spin /></div>;
  const size = zoom ?? own;
  const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1) * 1.5);
  const label = (n: number) => (pageLabel ? pageLabel(n, pages.length) : t.pageOf(n, pages.length));
  const list = (
    <div className={`ss-pdf-pages ss-pdf-zoom-${Math.round(size * 100)} ${className ?? ''}`}>
      {pages.map((page) => <Page key={page.number} pdf={pdf} page={page} scale={scale} label={label(page.number)} overlay={overlay?.(page)} at={shownAt} onSeen={seen}
        hits={hits.flatMap((h, i) => (h.page === page.number ? h.boxes.map((b) => ({ hit: i, ...b })) : []))} />)}
    </div>
  );
  if (!reader) return list;
  const count = !needle ? '' : !texts ? t.reading : !hasText ? (scanned === null ? t.noText : t.scan(placesOf(scanned, needle).length)) : hits.length ? t.hits(shownAt + 1, hits.length) : t.none;
  const zoomAt = ZOOMS.indexOf(own);
  return (
    <div ref={root} className={`ss-pdf-reader${pages.length > 1 ? ' is-long' : ''}`} role="group" aria-label={t.doc} tabIndex={-1} onKeyDown={keys}>
      <div className="ss-pdf-bar">
        {pages.length > 1 && (
          <span className="ss-pdf-nav l-mid l-iflex l-g4 l-nowrap">
            <Button type="text" aria-label={t.prevPage} icon={<Icon name="up" />} disabled={current <= 1} onClick={() => goTo(current - 1)} />
            <label>{t.page} <InputNumber aria-label={t.page} min={1} max={pages.length} controls={false} value={current} onPressEnter={(e) => goTo(Number((e.target as HTMLInputElement).value) || current)} onBlur={(e) => { const n = Number(e.target.value); if (n && n !== current) goTo(n); }} /> {t.of(pages.length)}</label>
            <Button type="text" aria-label={t.nextPage} icon={<Icon name="down" />} disabled={current >= pages.length} onClick={() => goTo(current + 1)} />
          </span>
        )}
        <span className="ss-toolbar-spacer" />
        {zoom === undefined && (
          <span className="ss-pdf-nav l-mid l-iflex l-g4 l-nowrap">
            <Button type="text" aria-label={t.zoomOut} disabled={zoomAt <= 0} onClick={() => setOwn(ZOOMS[zoomAt - 1]!)}>−</Button>
            <Button type="text" aria-label={`${Math.round(own * 100)}%. ${t.fit}`} title={t.fit} onClick={() => setOwn(1)}>{Math.round(own * 100)}%</Button>
            <Button type="text" aria-label={t.zoomIn} icon={<Icon name="plus" />} disabled={zoomAt >= ZOOMS.length - 1} onClick={() => setOwn(ZOOMS[zoomAt + 1]!)} />
          </span>
        )}
        <Button type="text" aria-label={asList ? t.asPages : t.asList} title={asList ? t.asPages : t.asList} aria-pressed={asList} icon={<Icon name={asList ? 'file' : 'list'} />} onClick={() => { setAsList(!asList); closeSearch(); }} />
        <Button type="text" disabled={asList} aria-label={t.search} title={t.search} aria-expanded={searching} icon={<Icon name="search" />} onClick={() => { if (searching) closeSearch(); else { setSearching(true); window.setTimeout(() => box.current?.focus(), 0); } }} />
      </div>
      {searching && (
        <div className="ss-pdf-find" role="search">
          <Input ref={(el) => { box.current = el?.input ?? null; }} type="search" aria-label={t.search} placeholder={t.searchBox} value={wanted} onChange={(e) => setWanted(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); } }} />
          <Button type="text" aria-label={t.prev} icon={<Icon name="up" />} disabled={!hits.length} onClick={() => step(-1)} />
          <Button type="text" aria-label={t.next} icon={<Icon name="down" />} disabled={!hits.length} onClick={() => step(1)} />
          <Button type="text" aria-label={t.close} icon={<Icon name="close" />} onClick={closeSearch} />
          <span className="ss-pdf-count" role="status">{count}</span>
        </div>
      )}
      {asList ? <Listed pdf={pdf} t={t} label={label} recognized={recognized} /> : <div className="ss-pdf-body l-top l-flex l-g8 l-min0" onTouchStart={(e) => { pinch.current = (zoom === undefined || onZoom) && e.touches.length === 2 ? { from: apart(e.touches), zoom: size } : null; }} onTouchEnd={() => { pinch.current = null; }}
        onTouchMove={(e) => { const p = pinch.current; if (!p || e.touches.length !== 2) return; const to = (p.zoom * apart(e.touches)) / p.from; const least = zoom === undefined ? 0.5 : 1; (onZoom ?? setOwn)(ZOOMS.filter((z) => z >= least && z <= (onZoom ? 2 : 3)).reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a))); }}>
        {pages.length > 1 && <nav className="ss-pdf-thumbs" aria-label={t.thumbs}>{pages.map((page) => <Thumb key={page.number} pdf={pdf} page={page} label={label(page.number)} current={page.number === current} onPick={() => goTo(page.number)} />)}</nav>}
        {list}
      </div>}
    </div>
  );
}
