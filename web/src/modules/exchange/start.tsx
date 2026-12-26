// Starting with a file: receive one, prepare one, or record one that went by hand. The name of a received file says which plan and which file it is.
// Precedent: the file upload of the clearinghouses (Waystar, Availity): drop first, and the rest is read from the file.
import { App, Button, Drawer, Form, Input, InputNumber, Select, Upload } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { DateInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice, type Situation } from '../../ui/Page';
import { count, errorText, FormDialog, FormError, required } from '../billing/shared';
import { act } from '../cards/data';
import { FileField, type ProofFile } from '../planforms/ProofFields';
import { uploadFile, useExchangeRefresh } from './data';
import { FILE_ROUTES, paths } from './shared';
import type { FileKind, FileView, Options, ProfileOption, SendRoute } from './types';

export interface Start { kind?: string | null; payer?: string | null; from?: string | null; to?: string | null }
const planOf = (o: Options, payer?: string | null): ProfileOption | undefined => o.profiles.find((p) => p.payer_id === payer);
const onlyPlan = (o: Options) => { const mine = [...new Set(o.profiles.map((p) => p.payer_id).filter(Boolean))]; return mine.length === 1 ? mine[0]! : undefined; };
export const PlanSelect = ({ options, value, onChange, id }: { options: Options; value?: string; onChange?: (v: string) => void; id?: string }) => <Select id={id} value={value} onChange={onChange} placeholder="Select" showSearch={searchBox(options.payers.length)} options={options.payers.map((p) => ({ value: p.id, label: p.name }))} />;

function setupGap(options: Options, payer: string | undefined, go: (to: string) => void): Situation | false {
  return Boolean(payer) && !planOf(options, payer) && { tone: 'warn', title: 'This plan has no file setup', action: options.can.createSetup && <Button size="small" onClick={() => go(`${paths.setup}&newFor=${payer}`)}>Add setup</Button> };
}

export function ReceiveFile({ options, start, onClose }: { options: Options; start: Start; onClose: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useExchangeRefresh(); const [form] = Form.useForm<{ kind: string; payerId: string; scope: string }>();
  const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [collected, setCollected] = useState<string[]>([]); const kind = Form.useWatch('kind', form); const payer = Form.useWatch('payerId', form);
  const servers = options.connections.filter((c) => ['sftp', 'ftps'].includes(String(c.route)) && c.status !== 'inactive' && c.secretIsSet); const inbound = options.files.filter((f) => f.direction === 'inbound');
  const take = async (f: File) => {
    setFile(f); setError(null);
    try { const { match } = await api<{ match: { payerId: string; kind: FileKind; scope: 'full' | 'additions' | null } | null }>('/api/exchange/recognize', { json: { fileName: f.name } }); if (match) form.setFieldsValue({ kind: match.kind, payerId: match.payerId, scope: match.scope ?? 'auto' }); } catch (e) { setError(errorText(e)); }
  };
  const save = async () => {
    if (!file) { setError('File is required.'); return; } const v = await form.validateFields().catch(() => null); if (!v) return; setBusy('save'); setError(null);
    try {
      const view = await uploadFile<FileView>('/api/exchange/inbound', file, { kind: v.kind, payerId: v.payerId, ...(v.kind === 'MIF' ? { scope: v.scope ?? 'auto' } : {}) });
      if (view.duplicate) message.info(`This file was already received as ${view.file.number}.`); refresh(); void navigate(paths.file(view.file.id));
    } catch (e) { setError(errorText(e)); setBusy(null); }
  };
  const collect = async (id: string) => {
    setBusy(id); setError(null); setCollected([]);
    try {
      const r = await api<{ found: number; files: Array<{ id: string }>; notRecognized: string[]; problems: string[] }>(`/api/exchange/connections/${id}/pull`, { json: {} }); refresh();
      const left = [...r.problems, ...r.notRecognized.map((n) => `${n}: the name matches no file setup`)];
      if (r.files.length === 1 && !left.length) { void navigate(paths.file(r.files[0]!.id)); return; }
      if (r.found) message.success(`${count(r.found, 'file')} collected`); if (left.length) setCollected(left); else if (r.found) { onClose(); void navigate(paths.tab('files')); } else message.info('No new files on the server'); setBusy(null);
    } catch (e) { setError(errorText(e)); setBusy(null); }
  };
  return (
    <Drawer open size={640} rootClassName="bl-phone-drawer" title="Receive file" onClose={onClose} destroyOnHidden footer={<div className="bl-dialog-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy === 'save'} disabled={!file || Boolean(payer && !planOf(options, payer))} onClick={() => void save()}>Receive</Button></div>}>
      <Notice of={[setupGap(options, payer, (to) => void navigate(to)), collected.length > 0 && { tone: 'warn', title: `${count(collected.length, 'file')} left on the server`, details: <ul>{collected.map((x) => <li key={x}>{x}</li>)}</ul> }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: inbound.some((f) => f.id === start.kind) ? start.kind : undefined, payerId: start.payer ?? onlyPlan(options), scope: 'auto' }}>
        <Form.Item label="File" required><Upload.Dragger accept=".csv,.xlsx,.txt" multiple={false} maxCount={1} fileList={file ? [{ uid: '1', name: file.name }] : []} onRemove={() => setFile(null)} beforeUpload={(f) => { void take(f); return false; }}><p className="ant-upload-drag-icon"><Icon name="upload" size={24} /></p><p>Drop a CSV or Excel file, or select one</p></Upload.Dragger></Form.Item>
        <Form.Item name="payerId" label="Health plan" rules={[required('Health plan')]}><PlanSelect options={options} /></Form.Item>
        <Form.Item name="kind" label="File type" rules={[required('File type')]}><Select placeholder="Select" options={inbound.map((f) => ({ value: f.id as string, label: f.name }))} /></Form.Item>
        {kind === 'MIF' && <Form.Item name="scope" label="Lists"><Choose options={[{ value: 'auto', label: 'Read from the file' }, { value: 'full', label: 'All assigned members' }, { value: 'additions', label: 'New members only' }]} /></Form.Item>}
      </Form>
      <FormError>{error}</FormError>
      {servers.length > 0 && <div className="bl-row">{servers.map((c) => <Button key={c.id} loading={busy === c.id} disabled={Boolean(busy)} onClick={() => void collect(c.id)}>Collect from {c.name}</Button>)}</div>}
    </Drawer>
  );
}

export function PrepareFile({ options, start, onClose }: { options: Options; start: Start; onClose: () => void }) {
  const navigate = useNavigate(); const refresh = useExchangeRefresh(); const outbound = options.files.filter((f) => f.direction === 'outbound'); const last = dayjs(options.today).subtract(1, 'month'); const quarter = last.month() - (last.month() % 3);
  const presets = [{ label: 'Last month', value: [last.startOf('month'), last.endOf('month')] as [Dayjs, Dayjs] }, { label: 'This month', value: [dayjs(options.today).startOf('month'), dayjs(options.today).endOf('month')] as [Dayjs, Dayjs] }, { label: 'Quarter of last month', value: [last.month(quarter).startOf('month'), last.month(quarter + 2).endOf('month')] as [Dayjs, Dayjs] }];
  return (
    <FormDialog<{ kind: string; payerId: string; range: [Dayjs, Dayjs] }> title="Prepare file" ok="Prepare" wide onClose={onClose} initial={{ kind: outbound.some((f) => f.id === start.kind) ? start.kind! : undefined, payerId: start.payer ?? onlyPlan(options), range: start.from && start.to ? [dayjs(start.from), dayjs(start.to)] : [last.startOf('month'), last.endOf('month')] }}
      onSave={async (v) => { const view = await api<FileView>('/api/exchange/outbound', { json: { kind: v.kind, payerId: v.payerId, periodStart: v.range[0].format('YYYY-MM-DD'), periodEnd: v.range[1].format('YYYY-MM-DD') } }); refresh(); void navigate(paths.file(view.file.id)); }}>
      <Form.Item noStyle shouldUpdate>{(f) => <Notice of={[setupGap(options, f.getFieldValue('payerId') as string | undefined, (to) => void navigate(to)), planOf(options, f.getFieldValue('payerId') as string | undefined)?.status === 'not_confirmed' && { tone: 'warn', title: 'The plan has not confirmed its file layout', why: 'This is a practice file. It can’t be sent.' }]} />}</Form.Item>
      <Form.Item name="payerId" label="Health plan" rules={[required('Health plan')]}><PlanSelect options={options} /></Form.Item>
      <Form.Item name="kind" label="File type" rules={[required('File type')]}><Select placeholder="Select" options={outbound.map((f) => ({ value: f.id as string, label: f.name }))} /></Form.Item>
      <Form.Item name="range" label="Reporting period" rules={[required('Reporting period')]}><DatePicker.RangePicker className="ss-full" format={DATE_FORMATS} presets={presets} /></Form.Item>
    </FormDialog>
  );
}

const asRoutes = (Object.keys(FILE_ROUTES) as SendRoute[]).map((value) => ({ value, label: FILE_ROUTES[value] }));
/** A file that went or came outside the product. */
export function RecordByHand({ options, onClose }: { options: Options; onClose: () => void }) {
  const navigate = useNavigate(); const refresh = useExchangeRefresh(); const last = dayjs(options.today).subtract(1, 'month');
  return (
    <FormDialog<{ direction: 'outbound' | 'inbound'; kind: string; payer_id: string; range: [Dayjs, Dayjs]; route: SendRoute; at: string; note: string; reference?: string; rows?: number; proof?: ProofFile }> title="Record a file sent or received manually" ok="Record" wide onClose={onClose}
      initial={{ direction: 'outbound', payer_id: onlyPlan(options), range: [last.startOf('month'), last.endOf('month')] }}
      onSave={async (v) => {
        const r = await act<{ file_id: string }>('record_plan_file_by_hand', { direction: v.direction, kind: v.kind, payer_id: v.payer_id, period_start: v.range[0].format('YYYY-MM-DD'), period_end: v.range[1].format('YYYY-MM-DD'), route: v.route, at: v.at, note: v.note, reference: v.reference || null, rows: v.rows ?? null, document_ids: v.proof ? [v.proof.id] : null });
        refresh(); void navigate(paths.file(r.file_id));
      }}>
      {(form) => <>
        <Form.Item name="direction" label="Direction" rules={[required('Direction')]}><Choose options={[{ value: 'outbound', label: 'Sent' }, { value: 'inbound', label: 'Received' }]} onChange={() => form.setFieldValue('kind', undefined)} /></Form.Item>
        <Form.Item name="payer_id" label="Health plan" rules={[required('Health plan')]}><PlanSelect options={options} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a, b) => a.direction !== b.direction}>{() => <Form.Item name="kind" label="File type" rules={[required('File type')]}><Select placeholder="Select" options={options.files.filter((f) => f.direction === form.getFieldValue('direction')).map((f) => ({ value: f.id as string, label: f.name }))} /></Form.Item>}</Form.Item>
        <Form.Item name="range" label="Reporting period" rules={[required('Reporting period')]}><DatePicker.RangePicker className="ss-full" format={DATE_FORMATS} /></Form.Item>
        <SentHow />
        <Form.Item name="note" label="Details" extra="What was sent, and who it went to or came from." rules={[required('Details'), { min: 10, message: 'Enter at least 10 characters.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
        <Form.Item name="rows" label="Rows"><InputNumber min={0} precision={0} className="ss-full" /></Form.Item>
        <Form.Item name="proof" label="Receipt or file"><FileField /></Form.Item>
      </>}
    </FormDialog>
  );
}
/** How and when a file went by hand, with the number the plan gave. */
export const SentHow = ({ routes = asRoutes }: { routes?: Array<{ value: SendRoute; label: string; note?: string; disabled?: boolean }> }) => <>
  <Form.Item name="route" label="Submission method" rules={[required('Submission method')]}><Choose options={routes} /></Form.Item>
  <div className="bl-form-row"><Form.Item name="at" label="Date and time" rules={[required('Date and time')]}><DateInput what="Date and time" max="today" showTime /></Form.Item><Form.Item name="reference" label="Confirmation number"><Input maxLength={250} /></Form.Item></div>
</>;
