// On an opportunity in SupportSync's own sales workspace: ask for a demo tenant, and follow the agency request after a won sale.
import { App, Alert, Button, Form, Input, InputNumber, Modal, Space } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { errorText } from '../../console/api';
import { agencyToday, formatDate } from '../../lib/format';
import { isCompany, useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';

interface Row { id: string; kind: 'demo' | 'agency'; status: 'open' | 'done' | 'declined'; tenant_id: string | null; tenant_name: string | null; requested_at: string; note: string | null; ends_on?: string | null }

export function OpportunityRequests({ opportunity }: { opportunity: RecordRow }) {
  const { meta, can } = useMeta();
  const company = isCompany(meta);
  const client = useQueryClient();
  const { message } = App.useApp();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const query = useQuery({ queryKey: ['sales-requests', opportunity.id], enabled: company, queryFn: () => api<{ company: boolean; operator?: boolean; requests: Row[] }>(`/api/sales/requests?opportunity=${opportunity.id}`) });
  if (!company || !query.data?.company) return null;
  const { requests, operator } = query.data;
  const send = async (v: { days: number; warnDays: number; note?: string }) => { setBusy(true); try { await api('/api/sales/requests', { json: { opportunityId: opportunity.id, ...v } }); await client.invalidateQueries({ queryKey: ['sales-requests', opportunity.id] }); setAsking(false); void message.success('Demo requested'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const demoOpen = requests.some((r) => r.kind === 'demo' && (r.status === 'open' || (r.status === 'done' && Boolean(r.ends_on) && r.ends_on!.slice(0, 10) >= agencyToday())));
  return (
    <Space orientation="vertical" className="ss-full ss-gap-bottom">
      {requests.map((r) => {
        const what = r.kind === 'demo' ? 'Demo' : 'New agency';
        return <Alert key={r.id} type={r.status === 'declined' ? 'warning' : 'info'} showIcon title={r.status === 'open' ? `${what} requested ${formatDate(r.requested_at)}` : r.status === 'done' ? `${what} ready: ${r.tenant_name ?? 'deleted'}` : `${what} request declined: ${r.note ?? ''}`}
          description={r.kind === 'demo' && r.status === 'done' && r.ends_on ? <>Ends {formatDate(r.ends_on)}. Sign in at <a href="/sign-in">{`${window.location.origin}/sign-in`}</a></> : undefined}
          action={operator ? (r.status === 'open' ? <Link to="/console/requests"><Button size="small">Open request</Button></Link> : r.tenant_id ? <Link to={`/console/agencies/${r.tenant_id}`}><Button size="small">Open agency</Button></Link> : undefined) : undefined} />;
      })}
      {can('opportunity.edit') && !demoOpen && <Button onClick={() => setAsking(true)}>Request demo agency</Button>}
      <Modal open={asking} title="Request demo agency" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(false)} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} initialValues={{ days: 14, warnDays: 7 }} onFinish={(v) => void send(v)}>
          <Form.Item name="days" label="Days of access" rules={[{ required: true, message: 'Days of access is required.' }]}><InputNumber min={1} max={90} /></Form.Item>
          <Form.Item name="warnDays" label="Remind me this many days before it ends" rules={[{ required: true, message: 'Days before is required.' }]}><InputNumber min={1} max={30} /></Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
