// Admin › Package: what the agency holds, what ended and what is planned, and the way to ask SupportSync. No prices and no promotion.
// Precedents: Atlassian product access; Salesforce company information.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Grid, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Head, MoreActions, Page, Status as Tag } from '../../ui/Page';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';
import { SeatsTab } from './SeatsTab';
import { UsageTab } from './UsageTab';

interface Module { key: string; name: string; description: string; always: boolean; state: 'held' | 'closing' | 'read_only' | 'absent'; starts: string | null; ends: string | null; /** Null: everybody. */ roles: Array<{ id: string; name: string }> | null }
interface Data { package: string | null; status: string; status_label: string; reason: string | null; next: { from: string; ends: string[] } | null; may_ask: boolean; modules: Module[]; endings: Array<{ module: string; ended_on: string; open: Array<{ label: string; path: string; n: number }> }> }
const Status = ({ m }: { m: Module }) => (m.state === 'held' ? <Tag tone="good">{m.always ? 'Always included' : 'Included'}</Tag> : m.state === 'closing' ? <Tag tone="warn">Ended, finishing open work</Tag> : m.state === 'read_only' ? <Tag tone="warn">Ended, readable</Tag> : <Tag tone="none">Not included</Tag>);
function Left({ m, d }: { m: Module; d: Data }) { const e = d.endings.find((x) => x.module === m.key); return !e ? null : !e.open.length ? <div>None open</div> : <>{e.open.map((o) => <div key={o.label}><a href={o.path}>{o.label[0]!.toUpperCase() + o.label.slice(1)}: {formatNumber(o.n)}</a></div>)}</>; }
function Roles({ m, link, few }: { m: Module; link: boolean; /** On a phone only their number, which opens. */ few?: boolean }) {
  const [all, setAll] = useState(false); if (m.state === 'absent') return null; if (!m.roles) return <>Everyone</>; if (!m.roles.length) return <>No role</>; if (few && !all) return <Button type="link" size="small" className="st-link" onClick={() => setAll(true)}>{m.roles.length === 1 ? '1 role' : `${m.roles.length} roles`}</Button>; const shown = all ? m.roles : m.roles.slice(0, 4);
  return <>{shown.map((r, i) => <span key={r.id}>{i > 0 && ', '}{link ? <Link to={`/setup/roles/${r.id}`}>{r.name}</Link> : r.name}</span>)}{m.roles.length > 4 && <> <Button type="link" size="small" onClick={() => setAll(!all)}>{all ? 'Show less' : `${m.roles.length - 4} more`}</Button></>}</>;
}
function ModulesTab({ asking, onClose }: { asking: boolean; onClose: () => void }) {
  const wide = Grid.useBreakpoint().md !== false; const { can } = useMeta();
  const query = useQuery({ queryKey: ['package'], queryFn: () => api<Data>('/api/package') }); const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const ask = async (v: { text: string }) => { setBusy(true); setProblem(null); try { await api('/api/package/ask', { json: v }); onClose(); setSent(true); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <>
      <Loadable query={query}>{(d) => <>
        {sent && <Alert type="success" showIcon closable className="ss-gap-bottom" title="Request sent" />}
        {d.status !== 'active' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Your agency’s access is ${d.status_label.toLowerCase()}`} description={d.reason} />}
        {d.next && <Alert type="info" showIcon className="ss-gap-bottom" title={`Your package changes on ${formatDate(d.next.from)}`} description={d.next.ends.length ? `Ends: ${d.next.ends.join(', ')}. Records stay readable.` : undefined} />}
        <DataTable<Module> className="pg-rows" showHeader={wide} rowKey="key" pagination={false} opens={null} dataSource={d.modules} columns={[
          { title: 'Module', render: (_, m) => <>{wide ? <strong>{m.name}</strong> : <div className="l-flex l-mid l-g8 l-between"><strong>{m.name}</strong><Status m={m} /></div>}<div className="l-quiet"><span className={wide ? undefined : 'l-clamp'}>{m.description}</span></div>{!wide && (m.starts || m.ends) && <Space wrap>{m.starts && <span>Started {formatDate(m.starts)}</span>}{m.ends && <span>Ends {formatDate(m.ends)}</span>}</Space>}{!wide && m.state !== 'absent' && <div className="l-small"><Roles m={m} link={can('setup.roles')} few /></div>}{!wide && <Left m={m} d={d} />}</> },
          ...(wide ? [{ title: 'Status', width: 170, render: (_: unknown, m: Module) => <Status m={m} /> }, ...(d.modules.some((m) => m.starts) ? [{ title: 'Start date', width: 130, render: (_: unknown, m: Module) => formatDate(m.starts) }] : []), { title: 'Roles', width: 260, render: (_: unknown, m: Module) => <Roles m={m} link={can('setup.roles')} /> }, ...(d.modules.some((m) => m.ends) ? [{ title: 'Ends', width: 130, render: (_: unknown, m: Module) => formatDate(m.ends) }, { title: 'Open when it ended', width: 240, render: (_: unknown, m: Module) => <Left m={m} d={d} /> }] : [])] : []),
        ]} />
      </>}</Loadable>
      <Modal open={asking} title="Ask SupportSync" okText="Send" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Form form={form} layout="vertical" preserve={false} onFinish={(v) => void ask(v)}><Form.Item name="text" label="What you need" rules={[{ required: true, whitespace: true, message: 'Tell us what you need.' }]}><Input.TextArea rows={4} maxLength={2000} /></Form.Item></Form></Modal>
    </>
  );
}

export function PackagePage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const [asking, setAsking] = useState(params.has('ask') && can('setup.agency')); const tab = params.get('tab') ?? 'modules';
  return (
    <Page cards parts>
      <Head title="Package" actions={can('setup.agency') && <MoreActions items={[]}><Button onClick={() => { setParams({}, { replace: true }); setAsking(true); }}>Ask SupportSync</Button></MoreActions>} />
      <PartTabs activeKey={tab} onChange={(t) => setParams(t === 'modules' ? {} : { tab: t }, { replace: true })} destroyOnHidden items={[
        { key: 'modules', label: 'Modules', children: <ModulesTab asking={asking} onClose={() => setAsking(false)} /> },
        ...(can('setup.users') ? [{ key: 'seats', label: 'Seats', children: <SeatsTab /> }] : []),
        ...(can('setup.agency') ? [{ key: 'usage', label: 'Usage and order', children: <UsageTab /> }] : []),
      ]} />
    </Page>
  );
}
