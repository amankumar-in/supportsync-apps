// Sending an authorization request to the plan (X12 278) from an authorization record, and the history of requests.
import { AuditOutlined } from '@ant-design/icons';
import { Alert, App, Button, Col, Form, Input, InputNumber, Modal, Row, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { formatDate, formatDateTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { billingPost, useBillingRefresh } from './data';
import { errorText, LoadError } from './shared';

interface Values { units: number; startDate: string; endDate: string; serviceCode?: string; diagnosis?: string; note?: string }
const DECISION: Record<string, { label: string; color: string }> = { approved: { label: 'Approved', color: 'green' }, partial: { label: 'Partly approved', color: 'orange' }, pended: { label: 'Pended', color: 'gold' }, denied: { label: 'Denied', color: 'red' } };

export function AuthRequestButton({ authorization }: { authorization: RecordRow }) {
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  if (!can('authorization.edit')) return null;
  const decided = ['approved', 'partial'].includes(String(authorization.status));
  return (
    <>
      <Button icon={<AuditOutlined />} onClick={() => setOpen(true)}>{decided ? 'Ask the plan for more (278)' : 'Request from the plan (278)'}</Button>
      <AuthRequestModal open={open} authorization={authorization} onClose={() => setOpen(false)} />
    </>
  );
}

function AuthRequestModal({ open, authorization, onClose }: { open: boolean; authorization: RecordRow; onClose: () => void }) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const start = (authorization.end_date as string | null) && dayjs(String(authorization.end_date)).isAfter(agencyDay()) ? dayjs(String(authorization.end_date)).add(1, 'day') : agencyDay();
  const close = () => { form.resetFields(); setError(null); setAnswer(null); onClose(); };
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true); setError(null);
    try {
      const r = await billingPost<{ summary: string }>(`/authorizations/${authorization.id}/request`, { units: v.units, startDate: v.startDate, endDate: v.endDate, serviceCode: v.serviceCode?.trim().toUpperCase() || null, diagnosis: v.diagnosis?.trim().toUpperCase() || null, note: v.note?.trim() || null });
      setAnswer(r.summary); refresh(); message.success('The plan answered.');
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Request services from the plan (278)" okText={answer ? 'Done' : 'Send the request'} okButtonProps={{ loading: busy }} onOk={() => (answer ? close() : void submit())} onCancel={close} width={640} destroyOnHidden>
      <div className="bl-stack">
        <Typography.Paragraph type="secondary">Sends an electronic services review request (X12 278) to the plan and records its answer on this authorization. Until the plan or clearinghouse connection is set up, the answer comes from the plan simulator. For ECM, CenCal usually sends the authorization in its member file, so check the plan’s rules before asking.</Typography.Paragraph>
        {error && <Alert type="error" showIcon title={error} />}
        {answer ? <Alert type="info" showIcon title="The plan’s answer" description={answer} /> : (
          <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ units: authorization.units_requested ?? authorization.units_authorized ?? undefined, startDate: start.format('YYYY-MM-DD'), endDate: start.add(6, 'month').subtract(1, 'day').format('YYYY-MM-DD'), serviceCode: authorization.service_code ?? undefined, diagnosis: authorization.diagnosis_code ?? undefined }}>
            <Row gutter={12}>
              <Col xs={24} sm={8}><Form.Item name="units" label="Units to ask for" rules={[{ required: true, message: 'Enter the units.' }]}><InputNumber min={1} max={10000} className="ss-full" /></Form.Item></Col>
              <Col xs={12} sm={8}><Form.Item name="startDate" label="From" rules={[{ required: true }]}><DateInput /></Form.Item></Col>
              <Col xs={12} sm={8}><Form.Item name="endDate" label="Until" rules={[{ required: true }]}><DateInput /></Form.Item></Col>
              <Col xs={12}><Form.Item name="serviceCode" label="Procedure code" rules={[{ pattern: /^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, message: 'A 5-character code.' }]}><Input maxLength={5} className="bl-mono" placeholder="G9008" /></Form.Item></Col>
              <Col xs={12}><Form.Item name="diagnosis" label="Diagnosis" help="The plan needs one to review the request."><Input maxLength={8} className="bl-mono" placeholder="Z59.00" /></Form.Item></Col>
            </Row>
            <Form.Item name="note" label="Note for the record"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
          </Form>
        )}
      </div>
    </Modal>
  );
}

/** Requests sent for this authorization, newest first. */
export function AuthRequestHistory({ authorization }: { authorization: RecordRow }) {
  const list = useRecords('authorization_request', { filters: [{ field: 'authorization_id', op: 'eq', value: authorization.id }], sort: [{ field: 'sent_at', dir: 'desc' }], pageSize: 20 });
  const [open, setOpen] = useState<RecordRow | null>(null);
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  const rows = (list.data?.records ?? []) as RecordRow[];
  if (!list.isLoading && !rows.length) return null;
  return (
    <section className="bl-stack-tight">
      <Typography.Title level={5} className="bl-section-title">Requests sent to the plan (278)</Typography.Title>
      <Table
        className="bl-table" size="small" rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Sent', key: 'at', render: (_, r) => formatDateTime(r.sent_at) },
          { title: 'Through', key: 'src', render: (_, r) => (r.source === 'simulator' ? <Tag color="gold" variant="filled">Plan simulator</Tag> : String(r.source ?? '')) },
          { title: 'Decision', key: 'd', render: (_, r) => { const d = DECISION[String(r.decision)]; return <Tag color={d?.color} variant="filled">{d?.label ?? String(r.decision ?? '')}</Tag>; } },
          { title: 'Asked / approved', key: 'u', align: 'right', render: (_, r) => `${r.units_requested ?? '—'} / ${r.units_approved ?? '—'}` },
          { title: 'Dates', key: 'dt', render: (_, r) => `${formatDate(r.start_date)} – ${formatDate(r.end_date)}` },
          { title: 'Plan’s number', key: 'n', render: (_, r) => (r.plan_reference ? <span className="bl-code">{String(r.plan_reference)}</span> : '—') },
          { title: 'What the plan said', key: 's', render: (_, r) => <span className="bl-wrap">{String(r.summary ?? '')}</span> },
          { title: '', key: 'f', render: (_, r) => <Button size="small" onClick={() => setOpen(r)}>Files</Button> },
        ]}
      />
      <Modal open={Boolean(open)} title={open ? `Request ${String(open.number ?? '')}` : ''} footer={null} onCancel={() => setOpen(null)} width={820} destroyOnHidden>
        {open && <div className="bl-stack"><Typography.Text strong>278 sent</Typography.Text><pre className="bl-pre">{String(open.request_x12 ?? '')}</pre><Typography.Text strong>278 answer</Typography.Text><pre className="bl-pre">{String(open.response_x12 ?? '')}</pre></div>}
      </Modal>
    </section>
  );
}
