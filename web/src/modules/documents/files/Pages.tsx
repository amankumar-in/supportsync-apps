// The page tools of a PDF, as a PDF editor has them: arrange (order, turn, take out, split), mark up, and redact. Every
// one makes a new document or version; the original is never changed. For redaction this browser draws each redacted page
// with its boxes burned in, and the server builds the new file from those pictures, so what was under a box is gone.
import { restrictedHeader } from '../../../lib/restricted';
import { App, Button, Input, Segmented, Skeleton } from 'antd';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { API_URL } from '../../../config';
import { activeAgency, ApiError } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { act, contentPath, errorText, fetchBytes, type DocumentRow } from '../api';
import { PdfPages } from '../PdfPages';
import { needsReason, useRefreshDocuments } from './data';
import { useReasonPrompt } from './reason';
import { SosBell } from '../../../shell/SosBell';

GlobalWorkerOptions.workerSrc = workerUrl;

export type PageMode = 'arrange' | 'mark' | 'redact';
type Tool = 'highlight' | 'box' | 'ink' | 'text' | 'stamp';
interface Mark { page: number; type: Tool | 'redact'; x: number; y: number; w: number; h: number; text?: string; points?: Array<[number, number]> }
interface Sheet { page: number; rotate: number; keep: boolean; thumb?: string }

const TITLE: Record<PageMode, string> = { arrange: 'Arrange pages', mark: 'Mark up', redact: 'Redact' };
const STAMPS = ['Received', 'Approved', 'Copy', 'Confidential'];

/** One page as a picture, with its boxes painted black. */
async function burn(pdf: PDFDocumentProxy, number: number, boxes: Mark[]): Promise<Blob> {
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const paint = canvas.getContext('2d')!;
  paint.fillStyle = 'black';
  for (const b of boxes) paint.fillRect(b.x * canvas.width, b.y * canvas.height, b.w * canvas.width, b.h * canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The page could not be drawn.'))), 'image/jpeg', 0.9));
}

export function PageTools({ doc, mode, unfiled, onClose }: { doc: DocumentRow; mode: PageMode; /** In the unfiled queue, arranging saves a new version of the same document. */ unfiled?: boolean; onClose: (made?: string) => void }) {
  const { message, modal } = App.useApp();
  const refresh = useRefreshDocuments();
  const [ask, reasonDialog] = useReasonPrompt();
  const [data, setData] = useState<ArrayBuffer | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [tool, setTool] = useState<Tool>('highlight');
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [draft, setDraft] = useState<Mark | null>(null);
  const pdf = useRef<PDFDocumentProxy | null>(null);
  const start = useRef<[number, number] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (reason?: string) => {
      try {
        const file = await fetchBytes(contentPath(doc.id, { reason }));
        const loaded = await getDocument({ data: new Uint8Array(file.data.slice(0)) }).promise;
        if (cancelled) return;
        pdf.current = loaded; setData(file.data);
        const list: Sheet[] = [];
        for (let n = 1; n <= loaded.numPages; n++) list.push({ page: n, rotate: 0, keep: true });
        setSheets(list);
        if (mode !== 'arrange') return;
        for (let n = 1; n <= loaded.numPages && !cancelled; n++) {
          const page = await loaded.getPage(n);
          const viewport = page.getViewport({ scale: 180 / page.getViewport({ scale: 1 }).width });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const thumb = canvas.toDataURL('image/jpeg', 0.7);
          setSheets((s) => s.map((x) => (x.page === n ? { ...x, thumb } : x)));
        }
      } catch (error) {
        if (needsReason(error)) { const reason = await ask(`“${doc.name}”`); if (reason) await load(reason); else onClose(); }
        else if (!cancelled) setProblem(errorText(error, 'This PDF could not be opened.'));
      }
    };
    void load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  const changed = mode === 'arrange' ? sheets.some((s, i) => s.page !== i + 1 || s.rotate || !s.keep) : marks.length > 0;
  const close = () => (changed ? modal.confirm({ title: 'Discard changes?', content: 'The changes to these pages are not saved.', okText: 'Discard', onOk: () => onClose() }) : onClose());

  const save = async (kind: 'all' | 'selected') => {
    setBusy(true); setProblem(null);
    try {
      let made: string | undefined;
      if (mode === 'redact') {
        const form = new FormData();
        for (const n of [...new Set(marks.map((m) => m.page))]) form.append(`page${n}`, await burn(pdf.current!, n, marks.filter((m) => m.page === n)), `page${n}.jpg`);
        const id = activeAgency.get();
        const response = await fetch(`${API_URL}/api/documents/${doc.id}/redact`, { method: 'POST', credentials: 'include', headers: { ...(id ? { 'x-agency-id': id } : {}), ...restrictedHeader() }, body: form });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The redacted copy could not be saved.');
        made = body.id;
      } else if (mode === 'mark') made = (await act<{ id: string }>('mark_up_document', { document_id: doc.id, marks: marks.filter((m) => m.type !== 'redact') })).id;
      else {
        const pages = sheets.filter((s) => s.keep).map((s) => ({ page: s.page, rotate: s.rotate as 0 | 90 | 180 | 270 }));
        if (!pages.length) throw new Error('Keep at least one page.');
        if (unfiled && kind === 'all') await act('arrange_unfiled_pages', { document_id: doc.id, pages });
        else made = (await act<{ id: string }>('extract_document_pages', { document_id: doc.id, pages })).id;
      }
      void message.success(made ? 'New document saved' : 'Pages saved');
      await refresh(); onClose(made);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };

  const at = (e: PointerEvent<HTMLDivElement>): [number, number] => { const box = e.currentTarget.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)), Math.min(1, Math.max(0, (e.clientY - box.top) / box.height))]; };
  const kind = mode === 'redact' ? 'redact' : tool;
  const down = (page: number) => (e: PointerEvent<HTMLDivElement>) => {
    const [x, y] = at(e);
    if (kind === 'text' || kind === 'stamp') {
      if (!words.trim()) { void message.info(kind === 'stamp' ? 'Choose the stamp first.' : 'Type the text first.'); return; }
      setMarks((m) => [...m, { page, type: kind, x, y, w: 0, h: 0, text: words.trim() }]); return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = [x, y];
    setDraft({ page, type: kind, x, y, w: 0, h: 0, points: kind === 'ink' ? [[x, y]] : undefined });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current || !draft) return;
    const [x, y] = at(e); const [sx, sy] = start.current;
    setDraft(draft.type === 'ink' ? { ...draft, points: [...draft.points!, [x, y]] } : { ...draft, x: Math.min(x, sx), y: Math.min(y, sy), w: Math.abs(x - sx), h: Math.abs(y - sy) });
  };
  const up = () => { if (draft && (draft.type === 'ink' ? draft.points!.length > 1 : draft.w > 0.005 && draft.h > 0.003)) setMarks((m) => [...m, draft]); setDraft(null); start.current = null; };

  const layer = (page: { number: number; width: number; height: number }) => (
    <>
      {[...marks, ...(draft ? [draft] : [])].filter((m) => m.page === page.number).map((m, i) => (m.type === 'ink'
        ? <polyline key={i} className="dx-mk-ink" points={m.points!.map(([x, y]) => `${x * page.width},${y * page.height}`).join(' ')} />
        : m.type === 'text' || m.type === 'stamp' ? <text key={i} x={m.x * page.width} y={m.y * page.height} className={`dx-mk-${m.type}`}>{m.type === 'stamp' ? m.text!.toUpperCase() : m.text}</text>
        : <rect key={i} className={`dx-mk-${m.type}`} x={m.x * page.width} y={m.y * page.height} width={m.w * page.width} height={m.h * page.height} />))}
    </>
  );

  const move1 = (from: number, to: number) => setSheets((s) => { const next = [...s]; const [item] = next.splice(from, 1); next.splice(to, 0, item!); return next; });
  return createPortal(
    <div className="dx-work" role="dialog" aria-modal="true" aria-label={`${TITLE[mode]}: ${doc.name}`}>
      <header className="dx-work-bar">
        <Button type="text" icon={<Icon name="close" />} aria-label="Close" onClick={close} />
        <span className="dx-work-name"><b>{TITLE[mode]}</b><small>{doc.name}</small></span>
        <SosBell />
        {mode === 'arrange' && <Button data-saves disabled={!sheets.some((s) => !s.keep) && !changed} loading={busy} onClick={() => void save(unfiled ? 'selected' : 'selected')}>Save as new document</Button>}
        {mode === 'arrange' && unfiled && <Button type="primary" disabled={!changed} loading={busy} onClick={() => void save('all')}>Save pages</Button>}
        {mode !== 'arrange' && <Button icon={<Icon name="undo" />} disabled={!marks.length} onClick={() => setMarks((m) => m.slice(0, -1))} aria-label="Undo">Undo</Button>}
        {mode === 'mark' && <Button type="primary" disabled={!marks.length} loading={busy} onClick={() => void save('all')}>Save copy</Button>}
        {mode === 'redact' && <Button type="primary" disabled={!marks.length} loading={busy} onClick={() => modal.confirm({ title: 'Make the redacted copy?', content: 'What is under the boxes is removed from the new copy. The original stays as it is.', okText: 'Save redacted copy', onOk: () => save('all') })}>Save redacted copy</Button>}
      </header>
      {mode === 'mark' && (
        <div className="dx-work-tools">
          <Segmented value={tool} onChange={(v) => { setTool(v as Tool); setWords(''); }} options={[{ value: 'highlight', label: 'Highlight' }, { value: 'box', label: 'Box' }, { value: 'ink', label: 'Draw' }, { value: 'text', label: 'Text' }, { value: 'stamp', label: 'Stamp' }]} />
          {tool === 'text' && <Input value={words} onChange={(e) => setWords(e.target.value)} maxLength={200} placeholder="Enter text, then select where to place it" aria-label="Text" />}
          {tool === 'stamp' && <Segmented value={words || undefined} onChange={(v) => setWords(String(v))} options={STAMPS} />}
        </div>
      )}
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <div className="dx-work-stage">
        {!data ? <Skeleton active paragraph={{ rows: 10 }} /> : mode === 'arrange' ? (
          <ol className="dx-sheets">
            {sheets.map((s, i) => (
              <li key={s.page} className={s.keep ? undefined : 'is-out'} draggable onDragStart={() => setDragging(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragging !== null) move1(dragging, i); setDragging(null); }}>
                <span className={`dx-sheet-pic dx-rotate-${s.rotate}`}>{s.thumb ? <img src={s.thumb} alt={`Page ${s.page}`} /> : <Skeleton.Image active />}</span>
                <span className="dx-sheet-name">Page {s.page}{s.keep ? '' : '(removed)'}</span>
                <span>
                  <Button type="text" icon={<Icon name="left" />} aria-label={`Move page ${s.page} earlier`} disabled={i === 0} onClick={() => move1(i, i - 1)} />
                  <Button type="text" icon={<Icon name="right" />} aria-label={`Move page ${s.page} later`} disabled={i === sheets.length - 1} onClick={() => move1(i, i + 1)} />
                  <Button type="text" icon={<Icon name="refresh" />} aria-label={`Rotate page ${s.page}`} onClick={() => setSheets((all) => all.map((x) => (x === s ? { ...x, rotate: (x.rotate + 90) % 360 } : x)))} />
                  <Button type="text" icon={<Icon name={s.keep ? 'trash' : 'undo'} />} aria-label={s.keep ? `Leave out page ${s.page}` : `Restore page ${s.page}`} onClick={() => setSheets((all) => all.map((x) => (x === s ? { ...x, keep: !x.keep } : x)))} />
                </span>
              </li>
            ))}
          </ol>
        ) : <Drawable data={data} down={down} move={move} up={up} layer={layer} />}
      </div>
      {reasonDialog}
    </div>,
    document.body,
  );
}

/** The pages with a layer above each that takes the pointer. */
function Drawable({ data, down, move, up, layer }: { data: ArrayBuffer; down: (page: number) => (e: PointerEvent<HTMLDivElement>) => void; move: (e: PointerEvent<HTMLDivElement>) => void; up: () => void; layer: (page: { number: number; width: number; height: number }) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const page = (e: PointerEvent<HTMLDivElement>) => (e.target as Element).closest('[data-page]') as HTMLElement | null;
  const on = useRef<HTMLElement | null>(null);
  const relay = (e: PointerEvent<HTMLDivElement>, el: HTMLElement) => ({ ...e, currentTarget: el, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId }) as unknown as PointerEvent<HTMLDivElement>;
  return (
    <div ref={ref} className="dx-draw" onPointerDown={(e) => { const el = page(e); if (!el) return; on.current = el; down(Number(el.dataset.page))(relay(e, el)); }} onPointerMove={(e) => { if (on.current) move(relay(e, on.current)); }} onPointerUp={() => { on.current = null; up(); }}>
      <PdfPages data={data} overlay={layer} />
    </div>
  );
}
