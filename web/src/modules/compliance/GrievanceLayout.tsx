// The columns a health plan wants in the grievance log: load the plan's blank, match each heading to a fact, record who confirmed it. And the
// export itself. Precedent: the column matching of a HubSpot or Salesforce import, used here for a file that leaves.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Popover, Select, Skeleton, Upload } from 'antd';
import { useState } from 'react';
import { api, ApiError, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { MoreActions, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';

interface Column { heading: string; field: string | null; text?: string | null; words?: Record<string, string> | null }
interface Layout { edition: string; file_type: 'csv' | 'xlsx'; date_format: string; columns: Column[]; confirmed_with: string | null; confirmed_on: string | null; confirmed_by: string | null }
interface Data { layout: Layout | null; fields: Array<{ key: string; label: string }>; lists: Record<string, string>; dates: Array<{ value: string; example: string }> }
const said = (e: unknown, other: string) => (e instanceof ApiError ? e.message : other);
const useLayout = (payerId: string) => useQuery({ queryKey: ['compliance', 'grievance-layout', payerId], queryFn: () => act<Data>('get_grievance_layout', { payer_id: payerId }) });
const FIXED = '__text';

export function GrievanceLayout({ payerId }: { payerId: string }) {
  const q = useLayout(payerId); const { message, modal } = App.useApp(); const client = useQueryClient(); const [loaded, setLoaded] = useState<{ columns: Column[]; file_type: 'csv' | 'xlsx' } | null>(null); const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false);
  if (!q.data) return q.error ? <Alert type="error" showIcon title={said(q.error, 'The layout did not load.')} action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} /> : <Skeleton active />;
  const { layout } = q.data; const start = loaded ? { ...(layout ?? { edition: '', date_format: 'MM/DD/YYYY' }), ...loaded, confirmed_with: null, confirmed_on: null, confirmed_by: null } : editing ? layout : null;
  const read = async (file: File) => { setBusy(true); const body = new FormData(); body.append('file', file); try { setLoaded(await api('/api/compliance/grievance-layout/read', { method: 'POST', body })); } catch (e) { void message.error(said(e, 'The file could not be read. Try again.')); } finally { setBusy(false); } };
  const done = () => { setLoaded(null); setEditing(false); void client.invalidateQueries({ queryKey: ['compliance', 'grievance-layout'] }); };
  const remove = () => modal.confirm({ title: 'Delete this layout?', content: 'The log for this health plan is then exported in our standard columns.', okText: 'Delete layout', okButtonProps: { danger: true }, onOk: async () => { try { await act('delete_grievance_layout', { payer_id: payerId }); done(); } catch (e) { void message.error(said(e, 'Could not delete. Try again.')); } } });
  if (start) return <Editor key={loaded ? 'new' : 'edit'} payerId={payerId} start={start as Layout} data={q.data} onClose={done} />;
  const load = (label: string, primary: boolean) => <Upload accept=".xlsx,.csv" showUploadList={false} beforeUpload={(f) => { void read(f as unknown as File); return false; }}><Button type={primary ? 'primary' : 'default'} loading={busy} icon={<Icon name="upload" />}>{label}</Button></Upload>;
  if (!layout) return <Section title="Grievance log"><p>The log for this health plan is exported in our standard columns. If the plan sent you a blank log, load it here.</p>{load('Load the plan’s blank log', true)}</Section>;
  const name = (c: Column) => (c.field ? q.data.fields.find((f) => f.key === c.field)?.label ?? c.field : c.text ? `“${c.text}” on every line` : 'Left empty');
  return (
    <Section title={layout.edition} extra={<><Status tone={layout.confirmed_on ? 'good' : 'warn'}>{layout.confirmed_on ? 'Confirmed' : 'Not confirmed'}</Status><Button size="small" onClick={() => setEditing(true)}>Edit</Button><MoreActions items={[{ key: 'delete', label: 'Delete layout', danger: true, onClick: remove }]} /></>}>
      <p>{layout.confirmed_on ? `Confirmed with ${layout.confirmed_with} on ${formatDate(layout.confirmed_on)}. ${layout.file_type === 'xlsx' ? 'Excel' : 'CSV'} file, dates as ${layout.date_format}.` : 'The log is exported in our standard columns until you record who at the health plan confirmed this layout.'}</p>
      <DataTable<Column & { at: number }> rowKey="at" pagination={false} opens={null} dataSource={layout.columns.map((c, at) => ({ ...c, at }))} columns={[{ title: 'Plan’s column', render: (_, c) => <strong>{c.heading || 'No heading'}</strong> }, { title: 'Filled with', render: (_, c) => name(c) }]} />
      <div className="ss-gap-top">{load('Load a new edition', false)}</div>
    </Section>
  );
}

interface Values { edition: string; file_type: 'csv' | 'xlsx'; date_format: string; columns: Array<{ field?: string; text?: string; words?: Record<string, string> }>; confirmed_with?: string; confirmed_on?: string }
function Editor({ payerId, start, data, onClose }: { payerId: string; start: Layout; data: Data; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const now = Form.useWatch('columns', form);
  const save = async (v: Values) => {
    setBusy(true); setProblem(null);
    try {
      await act('save_grievance_layout', { payer_id: payerId, edition: v.edition, file_type: v.file_type, date_format: v.date_format, confirmed_with: v.confirmed_with || null, confirmed_on: v.confirmed_on || null, columns: start.columns.map((c, i) => { const x = v.columns[i]; const field = x?.field && x.field !== FIXED ? x.field : null; return { heading: c.heading, field, text: x?.field === FIXED ? x.text ?? null : null, words: field && data.lists[field] ? x?.words ?? null : null }; }) });
      void message.success('Layout saved'); onClose();
    } catch (e) { setProblem(said(e, 'Could not save. Try again.')); if (e instanceof ApiError) form.setFields(e.fields.map((f) => ({ name: f.path as never, errors: [f.message] }))); } finally { setBusy(false); }
  };
  const taken = new Set((now ?? []).map((c) => c?.field).filter(Boolean)); const open = (now ?? start.columns).filter((c) => !c?.field).length;
  return (
    <Form form={form} layout="vertical" onFinish={(v) => void save(v)} scrollToFirstError initialValues={{ ...start, confirmed_with: start.confirmed_with ?? undefined, confirmed_on: start.confirmed_on ?? undefined, columns: start.columns.map((c) => ({ field: c.field ?? (c.text ? FIXED : undefined), text: c.text ?? undefined, words: c.words ?? undefined })) }}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <div className="cp-two"><Form.Item name="edition" label="Edition" extra="As the plan names it, or the date on it." rules={[{ required: true, whitespace: true, message: 'Edition is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="file_type" label="File type" required><Select options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></Form.Item></div>
      <Form.Item name="date_format" label="Dates" required><Select options={data.dates.map((d) => ({ value: d.value, label: `${d.value} (${d.example})` }))} /></Form.Item>
      <h2 className="cp-heading">Columns</h2>
      {open > 0 && <p className="cp-quiet">{open === 1 ? '1 column stays empty.' : `${open} columns stay empty.`}</p>}
      <div className="l-grid l-g8 ss-gap-bottom" role="group" aria-label="Columns">
        {start.columns.map((c, i) => { const field = now?.[i]?.field; const list = field ? data.lists[field] : undefined; return (
          <div key={i} className="cp-map-row"><strong>{c.heading || `Column ${i + 1}`}</strong>
            <Form.Item name={['columns', i, 'field']} noStyle><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Left empty" aria-label={`Fill ${c.heading || `column ${i + 1}`} with`} options={[...data.fields.map((f) => ({ value: f.key, label: f.label, disabled: taken.has(f.key) && f.key !== field })), { value: FIXED, label: 'The same text on every line' }]} /></Form.Item>
            {field === FIXED ? <Form.Item name={['columns', i, 'text']} noStyle><Input maxLength={300} aria-label={`Text for ${c.heading}`} placeholder="Text" /></Form.Item> : list ? <Words at={i} list={list} heading={c.heading} /> : <span />}
          </div>); })}
      </div>
      <h2 className="cp-heading">Confirmation</h2>
      <div className="cp-two"><Form.Item name="confirmed_with" label="Confirmed with" extra="The person at the health plan, or the document that says so."><Input maxLength={200} /></Form.Item><Form.Item name="confirmed_on" label="Date confirmed"><DateInput /></Form.Item></div>
      <div className="l-end ss-full l-flex l-g8"><Button onClick={onClose}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Save layout</Button></div>
    </Form>
  );
}

/** A plan often wants its own code in place of our word. */
function Words({ at, list, heading }: { at: number; list: string; heading: string }) {
  const { picklist } = useMeta(); const options = (picklist(list)?.options ?? []).filter((o) => o.active !== false); const form = Form.useFormInstance(); const words = (Form.useWatch(['columns', at, 'words'], form) ?? {}) as Record<string, string>; const n = Object.values(words).filter(Boolean).length;
  return (
    <Popover trigger="click" placement="bottomRight" forceRender title="The plan’s words or codes" content={<div className="cp-words">{options.map((o) => <label key={o.value}><span>{o.label}</span><Form.Item name={['columns', at, 'words', o.label]} noStyle><Input size="small" maxLength={200} placeholder={o.label} /></Form.Item></label>)}</div>}>
      <Button title={heading}>{n ? `${n} own ${n === 1 ? 'word' : 'words'}` : 'Plan’s words'}<span className="ss-sr-only">, {heading}</span></Button>
    </Popover>
  );
}

export function ExportLog({ from, to, onClose }: { from: string; to: string; onClose: () => void }) {
  const [payer, setPayer] = useState<string | undefined>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const plans = useQuery({ queryKey: ['compliance', 'grievance-layout', 'plans'], queryFn: () => act<{ plans: Array<{ id: string; name: string; edition: string | null; confirmed: boolean }> }>('list_grievance_log_plans', {}) }).data?.plans; const l = plans?.find((p) => p.id === payer);
  const go = async () => { setBusy(true); setProblem(null); try { await download('/api/compliance/reports/grievance-log', { from, to, payer_id: payer ?? null }); onClose(); } catch (e) { setProblem(said(e, 'The file could not be made. Try again.')); } finally { setBusy(false); } };
  return (
    <Modal open title="Export grievance log" okText="Export" confirmLoading={busy} onOk={() => void go()} onCancel={onClose}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <p>Received {formatDate(from)} to {formatDate(to)}</p>
      <Form layout="vertical"><Form.Item label="Health plan" extra={!l ? undefined : l.confirmed ? `In the plan’s columns: ${l.edition}.` : l.edition ? `In our standard columns. ${l.edition} is not confirmed yet.` : 'In our standard columns. Load the plan’s own columns under Compliance settings, Health plan requirements.'}><Select allowClear showSearch={{ optionFilterProp: 'label' }} aria-label="Health plan" value={payer} onChange={(v?: string) => setPayer(v)} placeholder="All health plans" options={(plans ?? []).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item></Form>
    </Modal>
  );
}
