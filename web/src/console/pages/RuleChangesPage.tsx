// Changes of outside rules by the day they take effect, and the public sources where such changes are announced.
// Precedents: a regulatory horizon by date (RegScan, Thomson Reuters Regulatory Intelligence) and Vanta's recurring tasks for the sources.
import { Button, Drawer, Form, Input, InputNumber, Select, Space } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Nothing, Page, Section, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { ChangeDrawer } from './RuleChangeForm';
import { StateTag, type Brief } from './rule-change-parts';

interface Watch { id: string; publisher: string; title: string; link: string; ownerId: string | null; owner: string | null; every: number; lastOn: string | null; lastBy: string | null; lastResult: 'nothing' | 'change' | null; due: string; late: boolean }
interface List { today: string; soon: string; changes: Brief[]; watches: Watch[]; people: Array<{ value: string; label: string }> }
const ROOT = '/api/console/rule-changes'; type View = 'open' | 'closed' | 'sources';

export function RuleChangesPage() {
  const query = useConsole<List>(['rule-changes'], ROOT); const { data: me } = useOperator(); const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId); const [params, setParams] = useSearchParams(); const go = useNavigate();
  const given = params.get('view'); const view: View = given === 'closed' || given === 'sources' ? given : 'open'; const [adding, setAdding] = useState<{ watch?: Watch } | null>(null); const [source, setSource] = useState<Watch | 'new' | null>(null); const { save, busy, problem } = useSave();
  const table = (rows: Brief[]) => <DataTable<Brief> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Takes effect', 'State', 'Who checks it']} dataSource={rows} opens={{ to: (c) => `/console/rule-changes/${c.id}` }} locale={{ emptyText: 'No changes' }} columns={[
    { title: 'Change', render: (_, c) => <><strong>{c.title}</strong><div className="pc-quiet">{c.publisher}{c.scope.length ? `, ${c.scope.join(', ')}` : ''}</div></> }, { title: 'Takes effect', render: (_, c) => (c.effectiveOn ? formatDate(c.effectiveOn) : 'Not known') },
    { title: 'State', render: (_, c) => <Space orientation="vertical" size={2}><StateTag c={c} />{c.open && c.certainty === 'excerpt' && <span className="pc-quiet">Read only in an excerpt</span>}</Space> }, { title: 'Who checks it', render: (_, c) => c.owner ?? <span className="pc-quiet">Nobody</span> }, { title: 'Agencies', align: 'right', dataIndex: 'agencies' },
  ]} />;
  return (
    <Page>
      <PageHead title="Rule changes" actions={may && (view === 'sources' ? <Button type="primary" onClick={() => setSource('new')}>Add a source</Button> : <Button type="primary" onClick={() => setAdding({})}>Add a change</Button>)} />
      <Problem error={problem} />
      <QueryState query={query}>{(d) => {
        const open = d.changes.filter((c) => c.open); const soon = open.filter((c) => c.effectiveOn && c.effectiveOn >= d.today && c.effectiveOn <= d.soon); const later = open.filter((c) => c.effectiveOn && c.effectiveOn > d.soon); const none = open.filter((c) => !c.effectiveOn); const past = open.filter((c) => c.effectiveOn && c.effectiveOn < d.today).reverse();
        return <>
          <div className="ss-gap-bottom"><Choose<View> view label="Show" value={view} onChange={(v) => setParams(v === 'open' ? {} : { view: v }, { replace: true })} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'sources', label: 'Sources to watch' }]} /></div>
          {view === 'open' && (open.length ? <>
            <Section title="Next 120 days" count={soon.length}>{table(soon)}</Section>{past.length > 0 && <Section title="Took effect, still open" count={past.length}>{table(past)}</Section>}{later.length > 0 && <Section title="Later" count={later.length}>{table(later)}</Section>}{none.length > 0 && <Section title="No date" count={none.length}>{table(none)}</Section>}
          </> : <Nothing title="No open changes" />)}
          {view === 'closed' && table(d.changes.filter((c) => !c.open).reverse())}
          {view === 'sources' && <DataTable<Watch> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Next look', 'Who looks']} dataSource={d.watches} opens={may ? { run: (w) => setSource(w) } : null} locale={{ emptyText: 'No sources' }} columns={[
            { title: 'Source', render: (_, w) => <><a href={w.link} target="_blank" rel="noopener noreferrer">{w.title}</a><div className="pc-quiet">{w.publisher}</div></> }, { title: 'Who looks', render: (_, w) => w.owner ?? <span className="pc-quiet">Nobody</span> }, { title: 'How often', render: (_, w) => `Every ${count(w.every, 'day')}` },
            { title: 'Last looked', render: (_, w) => (w.lastOn ? <>{formatDate(w.lastOn)}<div className="pc-quiet">{w.lastBy}, {w.lastResult === 'change' ? 'found a change' : 'nothing new'}</div></> : 'Never') }, { title: 'Next look', render: (_, w) => (w.late ? <Status tone="bad">Late since {formatDate(w.due)}</Status> : w.due === d.today ? <Status tone="warn">Today</Status> : formatDate(w.due)) },
            ...(may ? [{ title: 'Result', render: (_: unknown, w: Watch) => <Space wrap><Button data-saves size="small" disabled={busy} aria-label={`Nothing new, ${w.title}`} onClick={() => void save(`${ROOT}/sources/${w.id}/nothing`, 'POST', {}, 'Saved')}>Nothing new</Button><Button size="small" aria-label={`Found a change, ${w.title}`} onClick={() => setAdding({ watch: w })}>Found a change</Button></Space> }] : []),
          ]} />}
          {adding && <ChangeDrawer start={adding.watch ? { publisher: adding.watch.publisher, source_link: adding.watch.link } : {}} watchId={adding.watch?.id} onClose={() => setAdding(null)} onSaved={(id) => go(`/console/rule-changes/${id}`)} />}
          {source && <SourceDrawer source={source === 'new' ? null : source} people={d.people} onClose={() => setSource(null)} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

function SourceDrawer({ source, people, onClose }: { source: Watch | null; people: List['people']; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
  return (
    <Drawer open size={640} className="ss-form-drawer" title={source?.title ?? 'Add a source'} onClose={onClose} extra={source && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(`${ROOT}/sources/${source.id}`, 'DELETE', undefined, 'Source removed')) onClose(); }}>Stop watching</Button>} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>Save source</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={source ? { publisher: source.publisher, title: source.title, link: source.link, owner_id: source.ownerId, every_days: source.every } : { every_days: 30 }} onFinish={async (v) => { if (await save(source ? `${ROOT}/sources/${source.id}` : `${ROOT}/sources`, source ? 'PUT' : 'POST', v, 'Source saved')) onClose(); }}>
        <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={200} /></Form.Item><Form.Item name="publisher" label="Publisher" rules={need('Publisher')}><Input maxLength={120} /></Form.Item>
        <Form.Item name="link" label="Link" rules={[...need('Link'), { type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <Form.Item name="owner_id" label="Who looks"><Select allowClear showSearch={searchBox(people.length)} options={people} placeholder="Select" /></Form.Item><Form.Item name="every_days" label="Look every, in days" rules={[{ required: true, message: 'Look every is required.' }]}><InputNumber min={1} max={365} precision={0} /></Form.Item>
      </Form>
    </Drawer>
  );
}
