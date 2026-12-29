// The rules no setting can turn off, each with where it comes from and how often a change was refused because of it, and the way to ask about one. Precedent: Epic's list of locked build.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Input, Select, Space } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import '../../styles/setup.css';
import { Facts, Head, Notice, Page } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { AskSupportSync } from './home/SetupRequests';

interface Rule { key: string; name: string; about: string; source: string; source_label: string; cite: string; refused: number; last_refused: string | null }
export function ProtectedRulesPage() {
  const go = useNavigate(); const phone = useSize() === 'phone'; const q = useQuery({ queryKey: ['protected-rules'], queryFn: () => act<{ rules: Rule[] }>('list_protected_rules') }); const [find, setFind] = useState(''); const [source, setSource] = useState('all'); const [open, setOpen] = useState<Rule | null>(null); const [ask, setAsk] = useState(false); const rules = q.data?.rules ?? [];
  const rows = rules.filter((r) => (source === 'all' || r.source === source) && `${r.name} ${r.about} ${r.cite}`.toLowerCase().includes(find.trim().toLowerCase()));
  return <Page cards parts>
    <Head title="Protected rules" tab="Protected rules" about="No setting, role or package turns these off." />
    <Notice of={[q.error && { tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />
    <section className="pg-sheet"><div className="ss-list-toolbar"><Input.Search allowClear placeholder="Search" aria-label="Search protected rules" className="ss-list-search" value={find} onChange={(e) => setFind(e.target.value)} />
      <Select value={source} onChange={setSource} aria-label="Reason" popupMatchSelectWidth={false} options={[{ value: 'all', label: 'All reasons' }, ...[...new Map(rules.map((r) => [r.source, r.source_label]))].map(([value, label]) => ({ value, label }))]} /></div>
    <DataTable<Rule> className="pg-rows" rowKey="key" loading={q.isLoading} pagination={false} dataSource={rows} opens={{ run: setOpen }} cards={['Source']} locale={{ emptyText: 'No rules' }} columns={[
      { title: 'Rule', key: 'name', render: (_, r) => <><strong>{r.name}</strong><div className="st-about">{r.about}</div></> }, { title: 'Source', key: 'source', width: 260, render: (_, r) => (phone ? <small className="l-quiet">{r.source_label} · {r.cite}</small> : <>{r.source_label}<div className="st-about">{r.cite}</div></>) }, ...(rules.some((r) => r.refused) ? [{ title: 'Refused in 90 days', key: 'n', width: 160, render: (_: unknown, r: Rule) => (r.refused ? r.refused : '') }] : []),
    ]} /></section>
    {open && !ask && <Drawer open size={520} className="ss-form-drawer" title={open.name} onClose={() => setOpen(null)} footer={<Space className="l-end ss-full"><Button onClick={() => setOpen(null)}>Close</Button><Button type="primary" onClick={() => setAsk(true)}>Ask SupportSync</Button></Space>}><p>{open.about}</p><Facts items={[['Source', open.source_label], ['Reference', open.cite], ['Refused in 90 days', String(open.refused)], open.last_refused && ['Last refused', formatDateTime(open.last_refused)]]} /></Drawer>}
    {open && ask && <AskSupportSync area="rule" rule={open.key} title={`About the rule “${open.name}”`} page="/setup/protected-rules" onClose={() => setAsk(false)} onSent={() => go('/admin?tab=requests')} />}
  </Page>;
}
