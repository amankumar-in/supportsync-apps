// What goes into the file: the format, the part of the report, how letters are written in a CSV, which pages. The preview shows the pages as they will print.
// Precedent: Salesforce report export (formatted or details only, encoding), Looker download options.
import { Alert, App, Button, Drawer, Form, InputNumber, Modal, Select, Skeleton, Space } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { act } from '../../lib/act';
import { download, fileBytes } from '../../lib/api';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { count } from './format';

const PdfPages = lazy(() => import('../documents/PdfPages').then((m) => ({ default: m.PdfPages })));

/** Where a report's file comes from: its address and what is always sent along (the filters, or the unsaved report). */
export interface FileSource { path: string; body: Record<string, unknown>; /** Its records name members. */ phi?: boolean; /** It has groups, and records under them. */ figures: boolean; records: boolean; /** Columns in the reader's own order. */ columns?: string[]; /** Saved, so it can also run on its own and be fetched later. */ reportId?: string }
interface Choices { format: 'xlsx' | 'csv' | 'pdf'; contents: 'all' | 'records' | 'totals'; encoding: 'utf-8' | 'utf-16' | 'windows-1252'; from?: number; to?: number }

export const PhiNote = () => <Alert className="ss-gap-bottom" type="warning" showIcon title="This file names members" description="Keep it only where member records may be kept. The export is in the audit log with your name." />;

export function ExportDialog({ source, open, onClose }: { source: FileSource; open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<Choices>(); const [busy, setBusy] = useState(false); const [slow, setSlow] = useState(false); const format = Form.useWatch('format', form) ?? 'xlsx';
  const both = source.figures && source.records; const contents = Form.useWatch('contents', form) ?? 'all';
  // A CSV file holds one table, so it is either the records or the figures.
  const oneTable = format === 'csv';
  useEffect(() => { if (oneTable && both && form.getFieldValue('contents') === 'all') form.setFieldValue('contents', 'records'); }, [oneTable, both, form, contents]);
  const chosen = (v: Choices) => ({ ...source.body, format: v.format, contents: both ? v.contents : 'all', columns: source.columns, ...(v.format === 'csv' ? { encoding: v.encoding } : {}), ...(v.format === 'pdf' && (v.from || v.to) ? { pages: { from: v.from ?? 1, to: v.to ?? 9999 } } : {}) });
  const run = async (v: Choices) => {
    setBusy(true);
    try { await download(source.path, chosen(v)); onClose(); }
    catch (error) { const e = error as Error & { code?: string }; if (e.code === 'report_too_slow' && source.reportId) setSlow(true); else void message.error(e.message); } finally { setBusy(false); }
  };
  const later = async () => {
    setBusy(true);
    try { await act('run_report_in_background', { id: source.reportId, format: form.getFieldValue('format'), filters: source.body.dashboard ?? null }); void message.success('You get a notification when the file is ready'); onClose(); }
    catch (error) { void message.error((error as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Export" width={480} onCancel={onClose} destroyOnHidden afterClose={() => setSlow(false)}
      footer={<><Button onClick={onClose}>Cancel</Button>{source.reportId && <Button loading={busy && slow} disabled={busy && !slow} onClick={() => void later()}>Run in the background</Button>}<Button type="primary" loading={busy && !slow} onClick={() => form.submit()}>Download</Button></>}>
      {slow && <Alert className="ss-gap-bottom" type="info" showIcon title="This report takes too long to wait for" description="Run it in the background. The file is then under Deliveries." />}
      {source.phi && !(both && contents === 'totals') && <PhiNote />}
      <Form form={form} layout="vertical" initialValues={{ format: 'xlsx', contents: 'all', encoding: 'utf-8' }} onFinish={(v) => void run(v)}>
        <Form.Item name="format" label="Format" rules={[{ required: true, message: 'Format is required.' }]}><Choose options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }]} /></Form.Item>
        {both && <Form.Item name="contents" label="Contents" rules={[{ required: true, message: 'Contents are required.' }]}><Choose options={[...(oneTable ? [] : [{ value: 'all', label: 'Figures and records' }]), { value: 'records', label: 'Records only' }, { value: 'totals', label: 'Figures only' }]} /></Form.Item>}
        {format === 'csv' && <Form.Item name="encoding" label="Text encoding"><Select options={[{ value: 'utf-8', label: 'Unicode (UTF-8)' }, { value: 'utf-16', label: 'Unicode (UTF-16), for older Excel' }, { value: 'windows-1252', label: 'Western European (Windows-1252)' }]} /></Form.Item>}
        {format === 'pdf' && <Form.Item label="Pages"><Space><Form.Item name="from" noStyle><InputNumber min={1} precision={0} placeholder="First" aria-label="First page" /></Form.Item>to<Form.Item name="to" noStyle dependencies={['from']} rules={[({ getFieldValue }) => ({ validator: async (_, v: number | null) => { if (v && getFieldValue('from') > v) throw new Error('The last page comes after the first one.'); } })]}><InputNumber min={1} precision={0} placeholder="Last" aria-label="Last page" /></Form.Item></Space></Form.Item>}
      </Form>
    </Modal>
  );
}

const ZOOMS = [50, 75, 100, 125, 150, 200];
/** The report as pages, to look through and print. The server logs it as a print. */
export function PrintPreview({ source, open, onClose, title }: { source: FileSource; open: boolean; onClose: () => void; title: string }) {
  const [data, setData] = useState<ArrayBuffer | null>(null); const [problem, setProblem] = useState<string | null>(null); const [pages, setPages] = useState(0); const [page, setPage] = useState(1); const [zoom, setZoom] = useState(100);
  const asked = JSON.stringify({ ...source.body, format: 'pdf', columns: source.columns, print: true });
  useEffect(() => {
    if (!open) return undefined; let gone = false; setData(null); setProblem(null); setPage(1); setPages(0);
    fileBytes(source.path, JSON.parse(asked)).then((bytes) => { if (!gone) setData(bytes); }, (error: Error) => { if (!gone) setProblem(error.message); });
    return () => { gone = true; };
  }, [open, source.path, asked]);
  const go = (n: number) => { const next = Math.max(1, Math.min(pages, n)); setPage(next); document.querySelectorAll('.rp-pages .ss-pdf-page')[next - 1]?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  // The file itself is printed, not the screen: a hidden frame opens the browser's print window with the same pages.
  const print = () => {
    if (!data) return; const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' })); const frame = document.createElement('iframe'); frame.className = 'rp-print-frame'; frame.src = url;
    frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); }; document.body.append(frame); setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 120_000);
  };
  return (
    <Drawer open={open} onClose={onClose} size={960} title={title} destroyOnHidden extra={<Button type="primary" icon={<Icon name="print" />} disabled={!data} onClick={print}>Print</Button>}>
      {source.phi && <PhiNote />}
      {problem ? <Nothing title="Could not make the pages">{problem}</Nothing> : !data ? <Skeleton active paragraph={{ rows: 10 }} /> : (
        <>
          <div className="l-mid l-flex l-g8 l-mb12">
            <Button type="text" icon={<Icon name="left" />} aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)} />
            <span aria-live="polite">{pages ? <>Page <InputNumber size="small" min={1} max={pages} value={page} controls={false} aria-label="Page" onChange={(n) => n && go(n)} /> of {pages}</> : ''}</span>
            <Button type="text" icon={<Icon name="right" />} aria-label="Next page" disabled={page >= pages} onClick={() => go(page + 1)} />
            <Select size="small" aria-label="Zoom" value={zoom} options={ZOOMS.map((z) => ({ value: z, label: `${z}%` }))} onChange={setZoom} />
            <span className="rp-top">{pages ? count(pages, 'page') : ''}</span>
          </div>
          <div className="rp-pages"><Suspense fallback={<Skeleton active />}><PdfPages data={data} zoom={zoom / 100} className={`ss-pdf-zoom-${zoom}`} onLoaded={(list) => setPages(list.length)} pageLabel={(n, of) => `Page ${n} of ${of}`} /></Suspense></div>
        </>
      )}
    </Drawer>
  );
}
