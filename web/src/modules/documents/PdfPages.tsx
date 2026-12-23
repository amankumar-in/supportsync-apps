// Draws the pages of a PDF with pdf.js. Each page is a canvas with an SVG layer on top whose
// coordinates are the page's own points (0,0 at the top left), so callers can place boxes on the
// page with plain SVG attributes.
import { Alert, Spin } from 'antd';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState, type ReactNode } from 'react';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface PageInfo { number: number; width: number; height: number }

function PageCanvas({ pdf, page, scale, label }: { pdf: PDFDocumentProxy; page: PageInfo; scale: number; label: string }) {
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
  return <canvas ref={ref} className="ss-pdf-canvas" role="img" aria-label={label} />;
}

export function PdfPages({ data, overlay, onLoaded, className, zoom = 1, pageLabel, problemText }: {
  data: ArrayBuffer | null;
  /** SVG content for a page, in that page's own points. */
  overlay?: (page: PageInfo) => ReactNode;
  onLoaded?: (pages: PageInfo[]) => void;
  className?: string;
  zoom?: number;
  pageLabel?: (page: number, of: number) => string;
  /** The sentence when the file cannot be drawn, for a screen in another language. */
  problemText?: string;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const loadedRef = useRef(onLoaded);
  useEffect(() => { loadedRef.current = onLoaded; }, [onLoaded]);

  useEffect(() => {
    setPdf(null);
    setPages([]);
    setProblem(null);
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
    }).catch(() => { if (!cancelled) setProblem('PDF could not be displayed. Download it to open it.'); });
    return () => { cancelled = true; void task.destroy(); };
  }, [data]);

  if (problem) return <Alert type="warning" showIcon title={problemText ?? problem} />;
  if (!pdf) return <div className="ss-center-block"><Spin /></div>;
  const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1) * 1.5);
  return (
    <div className={`ss-pdf-pages ss-pdf-zoom-${Math.round(zoom * 100)} ${className ?? ''}`}>
      {pages.map((page) => (
        <div key={page.number} className="ss-pdf-page" data-page={page.number}>
          <PageCanvas pdf={pdf} page={page} scale={scale} label={pageLabel ? pageLabel(page.number, pages.length) : `Page ${page.number} of ${pages.length}`} />
          {overlay && <svg className="ss-pdf-overlay" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none">{overlay(page)}</svg>}
          <span className="ss-pdf-page-number">{pageLabel ? pageLabel(page.number, pages.length) : `Page ${page.number} of ${pages.length}`}</span>
        </div>
      ))}
    </div>
  );
}
