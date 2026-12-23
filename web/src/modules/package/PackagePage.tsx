// Admin › Package: what the agency holds, what ended and what is planned, and the way to ask SupportSync. No prices and no promotion.
// Precedents: Atlassian product access; Salesforce company information.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';

interface Module { key: string; name: string; description: string; always: boolean; state: 'held' | 'closing' | 'read_only' | 'absent'; ends: string | null }
interface Data { package: string | null; status: string; status_label: string; reason: string | null; next: { from: string; ends: string[] } | null; may_ask: boolean; modules: Module[]; endings: Array<{ module: string; ended_on: string; open: Array<{ label: string; path: string; n: number }> }> }
export function PackagePage() {
  const query = useQuery({ queryKey: ['package'], queryFn: () => api<Data>('/api/package') }); const [asking, setAsking] = useState(false); const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const ask = async (v: { text: string }) => { setBusy(true); setProblem(null); try { await api('/api/package/ask', { json: v }); setAsking(false); setSent(true); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Package</Typography.Title>{query.data?.may_ask && <Button type="primary" onClick={() => setAsking(true)}>Ask SupportSync</Button>}</header>
      <Loadable query={query}>{(d) => <>
        {sent && <Alert type="success" showIcon closable className="ss-gap-bottom" title="Request sent" />}
        {d.status !== 'active' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Your agency’s access is ${d.status_label.toLowerCase()}`} description={d.reason} />}
        {d.next && <Alert type="info" showIcon className="ss-gap-bottom" title={`Your package changes on ${formatDate(d.next.from)}`} description={d.next.ends.length ? `Ends: ${d.next.ends.join(', ')}. Records stay readable.` : undefined} />}
        {d.package && <Typography.Paragraph strong>{d.package}</Typography.Paragraph>}
        <DataTable<Module> rowKey="key" pagination={false} opens={null} dataSource={d.modules} columns={[{ title: 'Module', render: (_, m) => <><strong>{m.name}</strong><div><Typography.Text type="secondary">{m.description}</Typography.Text></div></> }, { title: 'Status', width: 170, render: (_, m) => (m.state === 'held' ? <Tag color="green">{m.always ? 'Always included' : 'Included'}</Tag> : m.state === 'closing' ? <Tag color="gold">Ended, open work being finished</Tag> : m.state === 'read_only' ? <Tag color="gold">Ended, readable</Tag> : <Tag>Not included</Tag>) }, { title: 'Ends', width: 130, responsive: ['md'], render: (_, m) => formatDate(m.ends) }, { title: 'Open when it ended', responsive: ['md'], render: (_, m) => { const e = d.endings.find((x) => x.module === m.key); return !e ? null : !e.open.length ? 'None' : e.open.map((o) => <div key={o.label}><a href={o.path}>{formatNumber(o.n)} {o.label}</a></div>); } }]} />
      </>}</Loadable>
      <Modal open={asking} title="Ask SupportSync" okText="Send" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(false)} destroyOnHidden>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Form form={form} layout="vertical" preserve={false} onFinish={(v) => void ask(v)}><Form.Item name="text" label="What you need" rules={[{ required: true, whitespace: true, message: 'What you need is required.' }]}><Input.TextArea rows={4} maxLength={2000} /></Form.Item></Form></Modal>
    </div>
  );
}
