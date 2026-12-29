// Full-screen preview, modelled on Google Drive's: the file fills the screen on a dark backdrop,
// the top bar has the name, download, print and details, arrows step through the other files in
// the list, and Escape closes it. PDFs show every page with zoom; images zoom and rotate; text,
// audio and video play in place. Each open is recorded by the server.
import { StartSigningButton } from '../sign/StartSigning';
import { useMeta } from '../../../lib/meta';
import { App, Button, Spin, Tooltip } from 'antd';
import { useEffect, useMemo, useState, type ClipboardEvent, type DragEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { contentPath, errorText, fetchBytes, formatBytes, previewKind, isOffice, printBytes, saveBytes, type DocumentRow } from '../api';
import { PdfPages } from '../PdfPages';
import { fileTypeLabel, needsReason } from './data';
import { FileIcon } from './FileIcon';
import { useReasonPrompt } from './reason';
import { SosBell } from '../../../shell/SosBell';

/** A document to be read on the screen only is not copied, saved from its menu or dragged out. */
export const KEPT = { onCopy: (e: ClipboardEvent) => e.preventDefault(), onContextMenu: (e: MouseEvent) => e.preventDefault(), onDragStart: (e: DragEvent) => e.preventDefault() };
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function Preview({ docs, index, onIndex, onClose, onDetails }: { docs: DocumentRow[]; index: number; onIndex: (i: number) => void; onClose: () => void; onDetails?: (doc: DocumentRow) => void }) {
  const { can } = useMeta();
  const doc = docs[index]!;
  const { message } = App.useApp();
  const [ask, reasonDialog] = useReasonPrompt();
  const [file, setFile] = useState<{ data: ArrayBuffer; type: string; url: string; text?: string; previewOnly: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotate, setRotate] = useState(0);
  const [reason, setReason] = useState<string | undefined>(undefined);
  const kind = isOffice(doc) ? 'office' as const : previewKind(doc);
  const [html, setHtml] = useState<string | null>(null);
  const [find, setFind] = useState('');

  useEffect(() => {
    let cancelled = false;
    let url = '';
    setFile(null); setProblem(null); setZoom(1); setRotate(0); setHtml(null); setFind('');
    if (kind === 'none') return undefined;
    const load = async (why?: string) => {
      try {
        // Word, Excel, and CSV files are turned into plain safe text and tables by our own server.
        if (kind === 'office') {
          const view = await api<{ html: string }>(`/api/documents/${doc.id}/view${why ? `?reason=${encodeURIComponent(why)}` : ''}`);
          if (!cancelled) setHtml(view.html);
          return;
        }
        const got = await fetchBytes(contentPath(doc.id, { reason: why }));
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([got.data], { type: got.type }));
        const text = kind === 'text' ? new TextDecoder().decode(got.data.slice(0, 2_000_000)) : undefined;
        setFile({ data: got.data, type: got.type, url, text, previewOnly: got.previewOnly });
      } catch (error) {
        if (cancelled) return;
        if (needsReason(error)) {
          const answer = await ask(`“${doc.name}”`);
          if (answer) { setReason(answer); await load(answer); } else onClose();
        } else setProblem(errorText(error, 'Document could not be opened.'));
      }
    };
    void load(reason);
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    // The reason is asked once per file; re-asking on every render would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, kind]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight' && index < docs.length - 1) onIndex(index + 1);
      else if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, docs.length, onIndex, onClose]);

  const download = async () => {
    try {
      const got = await fetchBytes(contentPath(doc.id, { download: true, reason }));
      saveBytes(got.data, got.type, got.name);
    } catch (error) {
      if (needsReason(error)) { const answer = await ask(`“${doc.name}”`); if (answer) { setReason(answer); const got = await fetchBytes(contentPath(doc.id, { download: true, reason: answer })); saveBytes(got.data, got.type, got.name); } }
      else message.error(errorText(error));
    }
  };
  const print = async () => {
    if (!file) return;
    // The print is recorded as its own access, and the copy to print says who printed it.
    try { const copy = await fetchBytes(contentPath(doc.id, { print: true, reason })); printBytes(copy.data, copy.type); } catch (error) { message.error(errorText(error)); }
  };

  const zoomable = kind === 'pdf' || kind === 'image';
  const zoomIndex = ZOOMS.indexOf(zoom);
  const body = useMemo(() => {
    if (problem) return <p className="dx-preview-none" role="alert">{problem}</p>;
    if (kind === 'none') {
      return (
        <div className="dx-preview-none">
          <FileIcon doc={doc} size="large" />
          <h2>No preview for this file type</h2>
          <p>{fileTypeLabel(doc)} · {formatBytes(doc.size)}</p>
          {can('feature.print') && <Button type="primary" icon={<Icon name="download" />} onClick={() => void download()}>Download</Button>}
        </div>
      );
    }
    if (kind === 'office') return html === null ? <div className="dx-preview-loading"><Spin size="large" /></div> : <div className="dx-preview-office" dangerouslySetInnerHTML={{ __html: html }} />;
    if (!file) return <div className="dx-preview-loading"><Spin size="large" /></div>;
    // A scan holds no words of its own: a search looks through what was read from it.
    if (kind === 'pdf') return <PdfPages data={file.data} zoom={zoom} onZoom={setZoom} recognized={() => api<{ text: string }>(`/api/documents/${doc.id}/text${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`).then((r) => r.text)} className={`dx-preview-pdf dx-rotate-pages-${rotate}`} />;
    if (kind === 'image') return <div className="dx-preview-image l-top l-flex l-center"><img src={file.url} alt={doc.name} className={`dx-zoom-${Math.round(zoom * 100)} dx-rotate-${rotate}`} /></div>;
    if (kind === 'text') return <pre className="dx-preview-text">{file.text}</pre>;
    if (kind === 'audio') return <div className="l-mid l-flex l-center ss-full"><audio controls src={file.url} aria-label={doc.name} /></div>;
    return <div className="l-mid l-flex l-center ss-full"><video controls src={file.url} aria-label={doc.name} className="dx-preview-video" /></div>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem, kind, file, zoom, rotate, doc, html]);

  const full = () => { const el = document.querySelector('.dx-preview'); if (document.fullscreenElement) void document.exitFullscreen(); else void el?.requestFullscreen?.(); };
  const tool = (label: string, icon: Parameters<typeof Icon>[0]['name'], run: () => void, disabled?: boolean) => <Tooltip title={label}><Button type="text" className="dx-preview-btn" aria-label={label} icon={<Icon name={icon} size={20} />} disabled={disabled} onClick={run} /></Tooltip>;

  return createPortal(
    <div className="dx-preview" role="dialog" aria-modal="true" aria-label={`Preview of ${doc.name}`}>
      <header className="dx-preview-bar">
        <span className="dx-preview-title">
          {tool('Close preview', 'close', onClose)}
          <span className="dx-preview-name l-grid l-min0">
            <b>{doc.name}</b>
            <small>{doc.number} · version {doc.version}{doc.member_name ? ` · ${doc.member_name}` : ''}</small>
          </span>
        </span>
        <span className="dx-preview-tools">
          <SosBell />
          {doc.mime === 'application/pdf' && !doc.locked && !doc.deleted_at && <StartSigningButton documentId={doc.id} documentName={doc.name} memberId={doc.member_id} />}
          {kind === 'text' && <input className="dx-preview-find" type="search" value={find} placeholder="Find" aria-label="Find in document" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && find) (window as unknown as { find?: (s: string, a?: boolean, b?: boolean, c?: boolean) => boolean }).find?.(find, false, e.shiftKey, true); }} />}
          {zoomable && (
            <>
              <Button type="text" className="dx-preview-btn" aria-label="Zoom out" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[zoomIndex - 1]!)}>−</Button>
              <Button type="text" className="dx-preview-btn dx-preview-zoom" aria-label={`Zoom ${Math.round(zoom * 100)}%. Fit width`} title="Fit width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</Button>
              {tool('Zoom in', 'plus', () => setZoom(ZOOMS[zoomIndex + 1]!), zoomIndex >= ZOOMS.length - 1)}
              {tool('Rotate', 'refresh', () => setRotate((rotate + 90) % 360))}
            </>
          )}
          <Button type="text" className="dx-preview-btn dx-preview-full" onClick={full}>Full screen</Button>
          {can('feature.print') && !file?.previewOnly && (kind === 'pdf' || kind === 'image' || kind === 'text') && tool('Print', 'print', () => void print(), !file)}
          {can('feature.print') && !file?.previewOnly && tool('Download', 'download', () => void download())}
          {onDetails && tool('Details', 'info', () => onDetails(doc))}
        </span>
      </header>
      <div className="dx-preview-stage" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {index > 0 && <Button shape="circle" size="large" className="dx-preview-nav dx-prev" aria-label="Previous document" icon={<Icon name="left" size={20} />} onClick={() => onIndex(index - 1)} />}
        <div className={`dx-preview-content${file?.previewOnly ? ' is-kept' : ''}`} {...(file?.previewOnly ? KEPT : {})}>{body}</div>
        {index < docs.length - 1 && <Button shape="circle" size="large" className="dx-preview-nav dx-next" aria-label="Next document" icon={<Icon name="right" size={20} />} onClick={() => onIndex(index + 1)} />}
      </div>
      <footer className="dx-preview-foot">{index + 1} of {docs.length}</footer>
      {reasonDialog}
    </div>,
    document.body,
  );
}
