// Full-screen preview, modelled on Google Drive's: the file fills the screen on a dark backdrop,
// the top bar has the name, download, print and details, arrows step through the other files in
// the list, and Escape closes it. PDFs show every page with zoom; images zoom and rotate; text,
// audio and video play in place. Each open is recorded by the server.
import { CloseOutlined, DownloadOutlined, InfoCircleOutlined, LeftOutlined, MinusOutlined, PlusOutlined, PrinterOutlined, RightOutlined, RotateRightOutlined } from '@ant-design/icons';
import { Alert, App, Button, Space, Spin, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { contentPath, errorText, fetchBytes, formatBytes, previewKind, saveBytes, type DocumentRow } from '../api';
import { PdfPages } from '../PdfPages';
import { fileTypeLabel, needsReason } from './data';
import { FileIcon } from './FileIcon';
import { useReasonPrompt } from './reason';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function Preview({ docs, index, onIndex, onClose, onDetails }: { docs: DocumentRow[]; index: number; onIndex: (i: number) => void; onClose: () => void; onDetails?: (doc: DocumentRow) => void }) {
  const doc = docs[index]!;
  const { message } = App.useApp();
  const [ask, reasonDialog] = useReasonPrompt();
  const [file, setFile] = useState<{ data: ArrayBuffer; type: string; url: string; text?: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotate, setRotate] = useState(0);
  const [reason, setReason] = useState<string | undefined>(undefined);
  const kind = previewKind(doc);

  useEffect(() => {
    let cancelled = false;
    let url = '';
    setFile(null); setProblem(null); setZoom(1); setRotate(0);
    if (kind === 'none') return undefined;
    const load = async (why?: string) => {
      try {
        const got = await fetchBytes(contentPath(doc.id, { reason: why }));
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([got.data], { type: got.type }));
        const text = kind === 'text' ? new TextDecoder().decode(got.data.slice(0, 2_000_000)) : undefined;
        setFile({ data: got.data, type: got.type, url, text });
      } catch (error) {
        if (cancelled) return;
        if (needsReason(error)) {
          const answer = await ask(`“${doc.name}”`);
          if (answer) { setReason(answer); await load(answer); } else onClose();
        } else setProblem(errorText(error, 'This file could not be opened.'));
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
    // The print is recorded as its own access before the browser's print dialog opens.
    try { await fetchBytes(contentPath(doc.id, { print: true, reason })); } catch (error) { message.error(errorText(error)); return; }
    const frame = document.createElement('iframe');
    frame.className = 'dx-print-frame';
    frame.src = file.url;
    frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000); };
    document.body.appendChild(frame);
  };

  const zoomable = kind === 'pdf' || kind === 'image';
  const zoomIndex = ZOOMS.indexOf(zoom);
  const body = useMemo(() => {
    if (problem) return <Alert type="warning" showIcon title={problem} className="dx-preview-alert" />;
    if (kind === 'none') {
      return (
        <div className="dx-preview-none">
          <FileIcon doc={doc} size="large" />
          <Typography.Title level={4}>No preview for this kind of file</Typography.Title>
          <Typography.Text>{fileTypeLabel(doc)} · {formatBytes(doc.size)}</Typography.Text>
          <Button type="primary" icon={<DownloadOutlined />} onClick={() => void download()}>Download</Button>
        </div>
      );
    }
    if (!file) return <div className="dx-preview-loading"><Spin size="large" /></div>;
    if (kind === 'pdf') return <PdfPages data={file.data} zoom={zoom} className="dx-preview-pdf" />;
    if (kind === 'image') return <div className="dx-preview-image"><img src={file.url} alt={doc.name} className={`dx-zoom-${Math.round(zoom * 100)} dx-rotate-${rotate}`} /></div>;
    if (kind === 'text') return <pre className="dx-preview-text">{file.text}</pre>;
    if (kind === 'audio') return <div className="dx-preview-media"><audio controls src={file.url} aria-label={doc.name} /></div>;
    return <div className="dx-preview-media"><video controls src={file.url} aria-label={doc.name} className="dx-preview-video" /></div>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem, kind, file, zoom, rotate, doc]);

  return createPortal(
    <div className="dx-preview" role="dialog" aria-modal="true" aria-label={`Preview of ${doc.name}`}>
      <header className="dx-preview-bar">
        <Space size={10} className="dx-preview-title">
          <Button type="text" className="dx-preview-btn" aria-label="Close preview" icon={<CloseOutlined />} onClick={onClose} />
          <FileIcon doc={doc} />
          <div className="dx-preview-name">
            <Typography.Text strong ellipsis className="dx-preview-text-light">{doc.name}</Typography.Text>
            <Typography.Text className="dx-preview-sub">{doc.number} · version {doc.version}{doc.member_name ? ` · ${doc.member_name}` : ''}</Typography.Text>
          </div>
        </Space>
        <Space size={2}>
          {zoomable && (
            <>
              <Tooltip title="Zoom out"><Button type="text" className="dx-preview-btn" aria-label="Zoom out" icon={<MinusOutlined />} disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[zoomIndex - 1]!)} /></Tooltip>
              <Typography.Text className="dx-preview-text-light dx-preview-zoom">{Math.round(zoom * 100)}%</Typography.Text>
              <Tooltip title="Zoom in"><Button type="text" className="dx-preview-btn" aria-label="Zoom in" icon={<PlusOutlined />} disabled={zoomIndex >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zoomIndex + 1]!)} /></Tooltip>
            </>
          )}
          {kind === 'image' && <Tooltip title="Rotate"><Button type="text" className="dx-preview-btn" aria-label="Rotate" icon={<RotateRightOutlined />} onClick={() => setRotate((rotate + 90) % 360)} /></Tooltip>}
          {(kind === 'pdf' || kind === 'image' || kind === 'text') && <Tooltip title="Print"><Button type="text" className="dx-preview-btn" aria-label="Print" icon={<PrinterOutlined />} disabled={!file} onClick={() => void print()} /></Tooltip>}
          <Tooltip title="Download"><Button type="text" className="dx-preview-btn" aria-label="Download" icon={<DownloadOutlined />} onClick={() => void download()} /></Tooltip>
          {onDetails && <Tooltip title="Details"><Button type="text" className="dx-preview-btn" aria-label="Details" icon={<InfoCircleOutlined />} onClick={() => onDetails(doc)} /></Tooltip>}
        </Space>
      </header>
      <div className="dx-preview-stage" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {index > 0 && <Button shape="circle" size="large" className="dx-preview-nav dx-prev" aria-label="Previous file" icon={<LeftOutlined />} onClick={() => onIndex(index - 1)} />}
        <div className="dx-preview-content">{body}</div>
        {index < docs.length - 1 && <Button shape="circle" size="large" className="dx-preview-nav dx-next" aria-label="Next file" icon={<RightOutlined />} onClick={() => onIndex(index + 1)} />}
      </div>
      <footer className="dx-preview-foot">{index + 1} of {docs.length}</footer>
      {reasonDialog}
    </div>,
    document.body,
  );
}
