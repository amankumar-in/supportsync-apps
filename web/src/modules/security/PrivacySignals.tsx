// Signals about access to records, for the privacy officer. Precedent: the alert list of Imprivata FairWarning: what was noticed,
// the facts, and one decision by a person.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Radio, Segmented, Select, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useSize } from '../../ui/size';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import '../../styles/security.css';

interface Signal {
  id: string; title: string; user_name: string | null; first_at: string; last_at: string; facts: Array<{ name: string; value: string | number }>;
  reviewed_at: string | null; reviewed_by_name: string | null; outcome: string | null; note: string | null; incident_id: string | null; incident_number: string | null;
}
const OUTCOME: Record<string, [string, string]> = { explained: ['Explained', 'green'], incident: ['Incident opened', 'red'] };

export function PrivacySignals() {
  const { picklist } = useMeta(); const phone = useSize() === 'phone'; const { message } = App.useApp(); const client = useQueryClient();
  const [status, setStatus] = useState<'to_review' | 'all'>('to_review');
  const q = useQuery({ queryKey: ['privacy-signals', status], queryFn: () => act<{ signals: Signal[]; country_known: boolean | null }>('list_privacy_signals', { status }) });
  const [picked, setPicked] = useState<Signal | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [form] = Form.useForm(); const outcome = Form.useWatch('outcome', form) as string | undefined;
  const open = picked && !picked.reviewed_at;
  const close = () => { setPicked(null); setError(null); form.resetFields(); };
  const choices = (list: string) => (picklist(list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async () => {
    if (!open) { close(); return; }
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true); setError(null);
    try {
      const r = await act<{ incident: { number: string } | null }>('review_privacy_signal', { signal_id: picked.id, ...v });
      void message.success(r.incident ? `Review saved. Incident ${r.incident.number} opened` : 'Review saved');
      void client.invalidateQueries({ queryKey: ['privacy-signals'] }); void client.invalidateQueries({ queryKey: ['compliance'] }); close();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Not saved. Try again.'); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="cp-bar"><Segmented value={status} onChange={setStatus} options={[{ value: 'to_review', label: 'To review' }, { value: 'all', label: 'All' }]} /></div>
      {q.isError && <Alert type="error" showIcon className="ss-gap-bottom" title="The signals could not be loaded. Try again." />}
      <DataTable<Signal> rowKey="id" loading={q.isLoading} dataSource={q.data?.signals ?? []} cards={['title', 'user', 'review']} opens={{ run: (s) => setPicked(s) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No signals. Unusual openings of records and sign-ins appear here for review.' }} columns={[
        { title: 'Signal', key: 'title', render: (_, s) => <strong>{s.title}</strong> }, { title: 'Staff', key: 'user', render: (_, s) => (phone ? `${s.user_name ?? ''}, ${formatDateTime(s.last_at)}` : s.user_name) },
        { title: 'Activity', key: 'facts', render: (_, s) => <span className="cp-stack">{s.facts.map((f) => `${f.name}: ${f.value}`).join('. ')}<small>Last detected {formatDateTime(s.last_at)}</small></span> },
        { title: 'Review', key: 'review', render: (_, s) => { const o = s.outcome ? OUTCOME[s.outcome] : null; return o ? <Tag color={o[1]}>{o[0]}</Tag> : <Button size="small" onClick={() => setPicked(s)}>Review</Button>; } },
      ]} />
      {q.data?.country_known === false && <p className="l-quiet l-small ss-gap-top">Sign-ins from a new country aren’t flagged: SupportSync doesn’t receive the sign-in country.</p>}
      {picked && <Modal open title={picked.title} okText={open ? 'Save review' : 'Close'} okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={close} width={560} destroyOnHidden cancelButtonProps={{ hidden: !open }}>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <dl className="sec-facts">
          <dt>Staff</dt><dd>{picked.user_name}</dd>
          {picked.facts.map((f) => [<dt key={f.name}>{f.name}</dt>, <dd key={`${f.name}-value`}>{f.value}</dd>])}
          <dt>First detected</dt><dd>{formatDateTime(picked.first_at)}</dd><dt>Last detected</dt><dd>{formatDateTime(picked.last_at)}</dd>
          {picked.reviewed_at && <><dt>Review</dt><dd>{picked.outcome ? OUTCOME[picked.outcome]?.[0] : ''}, {picked.reviewed_by_name}, {formatDateTime(picked.reviewed_at)}. {picked.note}</dd></>}
          {picked.incident_id && <><dt>Incident</dt><dd><Link to={`/o/privacy_incident/${picked.incident_id}`}>{picked.incident_number}</Link></dd></>}
        </dl>
        {open && <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="outcome" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: 'explained', label: 'Explained' }, { value: 'incident', label: 'Open a privacy incident' }]} /></Form.Item>
          {outcome === 'incident' && <>
            <Form.Item name="category" label="Category" rules={[{ required: true, message: 'Category is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={choices('privacy_category')} /></Form.Item>
            <Form.Item name="severity" label="Severity" rules={[{ required: true, message: 'Severity is required.' }]}><Select options={choices('privacy_severity')} /></Form.Item>
          </>}
          <Form.Item name="note" label="Comments" rules={[{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>}
      </Modal>}
    </>
  );
}
