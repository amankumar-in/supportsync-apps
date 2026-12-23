// Admin › Package: what the agency holds, what ended and what is planned, and the way to ask SupportSync. No prices and no promotion.
// Precedents: Atlassian product access; Salesforce company information.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Grid, Input, Modal, Space, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';
import { SeatsTab } from './SeatsTab';
import { UsageTab } from './UsageTab';

interface Module { key: string; name: string; description: string; always: boolean; state: 'held' | 'closing' | 'read_only' | 'absent'; ends: string | null }
interface Data { package: string | null; status: string; status_label: string; reason: string | null; next: { from: string; ends: string[] } | null; may_ask: boolean; modules: Module[]; endings: Array<{ module: string; ended_on: string; open: Array<{ label: string; path: string; n: number }> }> }
const Status = ({ m }: { m: Module }) => (m.state === 'held' ? <Tag color="green">{m.always ? 'Always included' : 'Included'}</Tag> : m.state === 'closing' ? <Tag color="gold">Ended, open work being finished</Tag> : m.state === 'read_only' ? <Tag color="gold">Ended, readable</Tag> : <Tag>Not included</Tag>);
function Left({ m, d }: { m: Module; d: Data }) { const e = d.endings.find((x) => x.module === m.key); return !e ? null : !e.open.length ? <div>None open</div> : <>{e.open.map((o) => <div key={o.label}><a href={o.path}>{o.label[0]!.toUpperCase() + o.label.slice(1)}: {formatNumber(o.n)}</a></div>)}</>; }
function ModulesTab({ asking, onClose }: { asking: boolean; onClose: () => void }) {
  const wide = Grid.useBreakpoint().md !== false;
  const query = useQuery({ queryKey: ['package'], queryFn: () => api<Data>('/api/package') }); const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const ask = async (v: { text: string }) => { setBusy(true); setProblem(null); try { await api('/api/package/ask', { json: v }); onClose(); setSent(true); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <>
      <Loadable query={query}>{(d) => <>
        {sent && <Alert type="success" showIcon closable className="ss-gap-bottom" title="Request sent" />}
        {d.status !== 'active' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Your agency’s access is ${d.status_label.toLowerCase()}`} description={d.reason} />}
        {d.next && <Alert type="info" showIcon className="ss-gap-bottom" title={`Your package changes on ${formatDate(d.next.from)}`} description={d.next.ends.length ? `Ends: ${d.next.ends.join(', ')}. Records stay readable.` : undefined} />}
        {d.package && <Typography.Paragraph strong>{d.package}</Typography.Paragraph>}
        <DataTable<Module> rowKey="key" pagination={false} opens={null} dataSource={d.modules} columns={[
          { title: 'Module', render: (_, m) => <><strong>{m.name}</strong><div><Typography.Text type="secondary">{m.description}</Typography.Text></div>{!wide && <Space wrap><Status m={m} />{m.ends && <span>Ends {formatDate(m.ends)}</span>}</Space>}{!wide && <Left m={m} d={d} />}</> },
          ...(wide ? [{ title: 'Status', width: 170, render: (_: unknown, m: Module) => <Status m={m} /> }, { title: 'Ends', width: 130, render: (_: unknown, m: Module) => formatDate(m.ends) }, { title: 'Open when it ended', width: 300, render: (_: unknown, m: Module) => <Left m={m} d={d} /> }] : []),
        ]} />
      </>}</Loadable>
      <Modal open={asking} title="Ask SupportSync" okText="Send" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Form form={form} layout="vertical" preserve={false} onFinish={(v) => void ask(v)}><Form.Item name="text" label="What you need" rules={[{ required: true, whitespace: true, message: 'What you need is required.' }]}><Input.TextArea rows={4} maxLength={2000} /></Form.Item></Form></Modal>
    </>
  );
}

export function PackagePage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const [asking, setAsking] = useState(false); const tab = params.get('tab') ?? 'modules';
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Package</Typography.Title>{can('setup.agency') && <Button type="primary" onClick={() => { setParams({}, { replace: true }); setAsking(true); }}>Ask SupportSync</Button>}</header>
      <Tabs activeKey={tab} onChange={(t) => setParams(t === 'modules' ? {} : { tab: t }, { replace: true })} destroyOnHidden items={[
        { key: 'modules', label: 'Modules', children: <ModulesTab asking={asking} onClose={() => setAsking(false)} /> },
        ...(can('setup.users') ? [{ key: 'seats', label: 'Seats', children: <SeatsTab /> }] : []),
        ...(can('setup.agency') ? [{ key: 'usage', label: 'Usage and order', children: <UsageTab /> }] : []),
      ]} />
    </div>
  );
}
