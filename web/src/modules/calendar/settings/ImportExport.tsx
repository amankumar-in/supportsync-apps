// Import with a look first, and export of one calendar. Precedent: Google Calendar import and export, with the row check
// that spreadsheet imports have.
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Segmented, Select, Space, Typography, Upload } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { act } from '../../cards/data';
import { errorText, useRefreshCalendar } from '../api';
import { DayPicker } from '../shared';
import type { Day } from '../time';
import type { CalendarInfo } from '../types';
import { Section } from './common';

interface Preview { total: number; new: number; update: number; problem_count: number; problems: Array<{ line: number; title: string; problem: string }>; first: Array<{ line: number; title: string; all_day: boolean; start_at: string | null; start_date: string | null; end_date: string | null; repeats: boolean; known: boolean }> }

const save = (name: string, text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };

export function ImportExport({ calendar, canImport }: { calendar: CalendarInfo; canImport: boolean }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const refresh = useRefreshCalendar();
  const [file, setFile] = useState<{ name: string; type: 'ics' | 'csv'; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [kind, setKind] = useState('event');
  const [show, setShow] = useState<'entries' | 'problems'>('entries');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const choose = async (f: File) => {
    const type = /\.csv$/i.test(f.name) ? 'csv' as const : 'ics' as const;
    try {
      const text = await f.text();
      const p = await act<Preview>('preview_calendar_import', { calendar_id: calendar.id, file_type: type, text });
      setFile({ name: f.name, type, text }); setPreview(p); setShow(p.new + p.update ? 'entries' : 'problems');
    } catch (e) { void message.error(errorText(e)); }
  };
  const close = () => { setFile(null); setPreview(null); };
  const run = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await act<{ created: number; updated: number; skipped: number }>('import_calendar_entries', { calendar_id: calendar.id, file_type: file.type, text: file.text, kind });
      void message.success(`${r.created} added · ${r.updated} updated${r.skipped ? ` · ${r.skipped} skipped` : ''}`, 6);
      refresh(); close();
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const ready = (preview?.new ?? 0) + (preview?.update ?? 0);
  return (
    <Section title="Import and export">
      <Space wrap>
        {canImport && calendar.type !== 'external' && <Upload accept=".ics,.csv,text/calendar,text/csv" showUploadList={false} beforeUpload={(f) => { void choose(f); return false; }}><Button icon={<UploadOutlined />}>Import .ics or .csv</Button></Upload>}
        <Button icon={<DownloadOutlined />} onClick={() => setExporting(true)}>Export</Button>
      </Space>
      {preview && file && (
        <Modal open title={`Import ${file.name}`} width={720} okText={ready ? `Import ${ready} ${ready === 1 ? 'entry' : 'entries'}` : 'Import'} okButtonProps={{ disabled: !ready, loading: busy }} onCancel={close} onOk={() => void run()} destroyOnHidden>
          <Typography.Paragraph>{[`${preview.new} new`, preview.update ? `${preview.update} already exist and will be updated` : null, preview.problem_count ? `${preview.problem_count} can’t be read` : null].filter(Boolean).join(' · ')}</Typography.Paragraph>
          <Space wrap className="ss-gap-bottom">
            <Select aria-label="Import as" value={kind} onChange={setKind} options={[{ value: 'event', label: 'Events' }, { value: 'blocked', label: 'Blocked time' }, { value: 'out_of_office', label: 'As out of office' }]} />
            {preview.problem_count > 0 && <Segmented value={show} onChange={(v) => setShow(v as 'entries' | 'problems')} options={[{ value: 'entries', label: 'Entries' }, { value: 'problems', label: `Problems (${preview.problem_count})` }]} />}
          </Space>
          {show === 'problems' ? (
            <DataTable opens={null} size="small" rowKey="line" dataSource={preview.problems} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Row', dataIndex: 'line', width: 70 }, { title: 'Title', dataIndex: 'title' }, { title: 'Problem', dataIndex: 'problem' }]} />
          ) : (
            <DataTable opens={null} size="small" rowKey="line" dataSource={preview.first} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[
              { title: 'Title', dataIndex: 'title', render: (t: string) => <strong>{t}</strong> },
              { title: 'Date', key: 'd', render: (_: unknown, r: Preview['first'][number]) => `${r.all_day ? formatDate(r.start_date) : formatDateTime(r.start_at)}${r.repeats ? ' · Repeats' : ''}` },
              { title: '', key: 'k', width: 90, render: (_: unknown, r: Preview['first'][number]) => (r.known ? 'Update' : 'New') },
            ]} />
          )}
          {ready > preview.first.length && show === 'entries' && <Typography.Text type="secondary">First {preview.first.length} of {ready}</Typography.Text>}
        </Modal>
      )}
      {exporting && <ExportDialog calendar={calendar} mayDetail={can('data.export&calendar_event.export')} onClose={() => setExporting(false)} />}
    </Section>
  );
}

function ExportDialog({ calendar, mayDetail, onClose }: { calendar: CalendarInfo; mayDetail: boolean; onClose: () => void }) {
  const [from, setFrom] = useState<Day | null>(null);
  const [to, setTo] = useState<Day | null>(null);
  const [details, setDetails] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const r = await act<{ file_name: string; ics: string }>('export_calendar', { calendar_id: calendar.id, ...(from ? { from } : {}), ...(to ? { to } : {}), details, ...(details && reason.trim() ? { reason: reason.trim() } : {}) });
      save(r.file_name, r.ics); onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Export ${calendar.name}`} okText="Export" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void run()} width={480} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form layout="vertical">
        <div className="l-flex l-wrap l-g12">
          <Form.Item label="First day" htmlFor="ex-from" className="calf-grow"><DayPicker id="ex-from" ariaLabel="First day" className="ss-full" allowClear placeholder="All" value={from} onChange={setFrom} /></Form.Item>
          <Form.Item label="Last day" htmlFor="ex-to" className="calf-grow"><DayPicker id="ex-to" ariaLabel="Last day" className="ss-full" allowClear placeholder="All" value={to} min={from ?? undefined} onChange={setTo} /></Form.Item>
        </div>
        {mayDetail && <Form.Item extra="Without this, entries show only “Appointment” or “Busy” and the time."><Checkbox checked={details} onChange={(e) => setDetails(e.target.checked)}>Include titles, notes and places</Checkbox></Form.Item>}
        {details && <Form.Item required={details} label="Reason" htmlFor="ex-why"><Input id="ex-why" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></Form.Item>}
      </Form>
    </Modal>
  );
}
