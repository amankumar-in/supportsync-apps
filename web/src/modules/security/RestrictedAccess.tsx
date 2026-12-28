// Who opened or asks to open one restricted entry for an order, for the privacy officer: decide a request, review an emergency, and turn the emergency
// way on. The record of each disclosure has what 42 CFR 2.51(c) asks for. Precedent: the break-the-glass review list of Epic.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Radio, Segmented, Select, Switch, Tag } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { TagApprovals } from './TagApprovals';
import { Nothing } from '../../ui/Page';
import '../../styles/security.css';

interface Opening {
  id: string; kind: 'emergency' | 'request'; member_name: string; user_name: string; affiliation: string | null; need: string; no_consent: string | null; created_at: string; disclosed_by_name: string | null; disclosed_at: string | null; closes_at: string | null;
  decision: string | null; decided_by_name: string | null; decided_at: string | null; note: string | null; incident_id: string | null; incident_number: string | null;
}
interface Settings { emergency: boolean; minutes: number }
const KIND = { emergency: 'Medical emergency', request: 'Request' };
const DECIDED: Record<string, [string, string | undefined]> = { approved: ['Approved', 'green'], refused: ['Refused', undefined], in_order: ['In order', 'green'], incident: ['Privacy incident', 'red'] };
const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function RestrictedAccessTab() {
  const { picklist } = useMeta(); const { message } = App.useApp(); const client = useQueryClient();
  const [params] = useSearchParams(); const [status, setStatus] = useState<'to_decide' | 'all' | 'tags'>(params.get('view') === 'tags' ? 'tags' : 'to_decide'); const [picked, setPicked] = useState<Opening | null>(null); const [setup, setSetup] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['restricted-openings', status], queryFn: () => act<{ settings: Settings; openings: Opening[] }>('list_restricted_openings', { status }), enabled: status !== 'tags' });
  const [form] = Form.useForm(); const decision = Form.useWatch('decision', form) as string | undefined; const [setupForm] = Form.useForm<Settings>();
  const close = () => { setPicked(null); setSetup(false); setError(null); form.resetFields(); };
  const choices = (list: string) => (picklist(list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const run = async (work: () => Promise<string>) => { setBusy(true); setError(null); try { const said = await work(); void message.success(said); void client.invalidateQueries({ queryKey: ['restricted-openings'] }); void client.invalidateQueries({ queryKey: ['compliance'] }); close(); } catch (e) { setError(text(e)); } finally { setBusy(false); } };
  const open = picked && !picked.decision;
  const save = async () => { if (!open) { close(); return; } const v = await form.validateFields().catch(() => null); if (v) await run(async () => { const r = await act<{ incident: { number: string } | null }>('decide_restricted_opening', { opening_id: picked.id, ...v }); return r.incident ? `Decision saved. Incident ${r.incident.number} opened` : 'Decision saved'; }); };
  const saveSetup = async () => { const v = await setupForm.validateFields().catch(() => null); if (v) await run(async () => { await act('set_restricted_emergency', { ...v }); return 'Settings saved'; }); };
  const on = q.data?.settings.emergency;
  const { meta } = useMeta();
  return (
    <>
      <div className="cp-bar"><Segmented value={status} onChange={setStatus} options={[{ value: 'to_decide', label: 'To decide' }, { value: 'all', label: 'All' }, { value: 'tags', label: 'Sensitive tags' }]} /></div>
      {status !== 'tags' && q.data && <div className="cp-bar cp-setting"><span>Medical emergency access is {on ? 'on' : 'off'}</span><Button size="small" onClick={() => setSetup(true)}>Change</Button></div>}
      {q.isError && <Alert type="error" showIcon className="ss-gap-bottom" title="The list could not be loaded. Try again." />}
      {status === 'tags' ? <TagApprovals me={meta.user.id} /> : <DataTable<Opening> rowKey="id" loading={q.isLoading} dataSource={q.data?.openings ?? []} cards={['user', 'kind']} opens={{ run: (o) => setPicked(o) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title="No requests or openings">Requests to open sensitive records are decided here.</Nothing> }} columns={[
        { title: 'Staff', key: 'user', render: (_, o) => <strong>{o.user_name}</strong> }, { title: 'Type', key: 'kind', render: (_, o) => KIND[o.kind] }, { title: 'Member', dataIndex: 'member_name' }, { title: 'Date and time', key: 'at', render: (_, o) => formatDateTime(o.created_at) },
        { title: 'Decision', key: 'decision', render: (_, o) => { const d = o.decision ? DECIDED[o.decision] : null; return d ? <Tag color={d[1]}>{d[0]}</Tag> : 'To decide'; } },
      ]} />}
      {picked && <Modal open title={KIND[picked.kind]} okText={open ? 'Save decision' : 'Close'} okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={close} width={560} destroyOnHidden cancelButtonProps={{ hidden: !open }}>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <dl className="sec-facts">
          <dt>Staff</dt><dd>{[picked.user_name, picked.affiliation].filter(Boolean).join(', ')}</dd><dt>Member</dt><dd>{picked.member_name}</dd>
          <dt>{picked.kind === 'emergency' ? 'Nature of the emergency' : 'Reason'}</dt><dd>{picked.need}</dd>{picked.no_consent && <><dt>Reason written consent can’t be obtained</dt><dd>{picked.no_consent}</dd></>}
          <dt>Date and time</dt><dd>{formatDateTime(picked.created_at)}</dd>
          <dt>Disclosed</dt><dd>{picked.disclosed_at ? `${formatDateTime(picked.disclosed_at)}, by ${picked.disclosed_by_name ?? ''}. Open until ${formatDateTime(picked.closes_at)}` : 'Not opened'}</dd>
          {picked.decision && <><dt>Decision</dt><dd>{DECIDED[picked.decision]?.[0]}, {picked.decided_by_name}, {formatDateTime(picked.decided_at)}{picked.note ? `. ${picked.note}` : ''}</dd></>}
          {picked.incident_id && <><dt>Incident</dt><dd><Link to={`/o/privacy_incident/${picked.incident_id}`}>{picked.incident_number}</Link></dd></>}
        </dl>
        {open && <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={picked.kind === 'request' ? [{ value: 'approved', label: 'Approve for one-time access' }, { value: 'refused', label: 'Refuse' }] : [{ value: 'in_order', label: 'In order' }, { value: 'incident', label: 'Open a privacy incident' }]} /></Form.Item>
          {decision === 'incident' && <>
            <Form.Item name="category" label="Category" rules={[{ required: true, message: 'Category is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={choices('privacy_category')} /></Form.Item>
            <Form.Item name="severity" label="Severity" rules={[{ required: true, message: 'Severity is required.' }]}><Select options={choices('privacy_severity')} /></Form.Item>
          </>}
          <Form.Item name="note" label="Comments" rules={decision === 'approved' ? [] : [{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>}
      </Modal>}
      {setup && q.data && <Modal open title="Medical emergency" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void saveSetup()} onCancel={close} width={520} destroyOnHidden>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <Form form={setupForm} layout="vertical" requiredMark={false} initialValues={q.data.settings}>
          <Form.Item name="emergency" label="Let the ordering provider open the matching entry" valuePropName="checked" extra="Only the entry relevant to the order opens. You’re notified each time."><Switch /></Form.Item>
          <Form.Item name="minutes" label="Access duration" extra="Not confirmed. Ask counsel." rules={[{ required: true, message: 'Access duration is required.' }]}><InputNumber min={5} max={240} suffix="minutes" className="ss-full" /></Form.Item>
        </Form>
      </Modal>}
    </>
  );
}
