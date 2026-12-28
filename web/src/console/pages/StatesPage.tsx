// Which state comes next, how far each one is, and the public pages where a new opening would show first.
// Precedents: Salesforce's opportunity list (stage, score, next step, owner) and Linear's triage for what was found.
import { Button, Form, Input, Modal, Select, Space } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { STATE_NAMES } from '../../lib/us-states';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { ListViews, NewButton } from '../../ui/ListBar';
import { Page, Section } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, ListCard, QueryState, Status } from '../bits';
import { ReasonModal } from '../ReasonModal';
import { useSave } from '../useSave';
import { FindingDrawer, UseModal, type Finding } from './StateFindings';
import { need, StageTag, type Score, type Stage } from './state-parts';
import { WatchDrawer, type Watch } from './WatchDrawer';

interface Row { code: string; name: string; stage: Stage; base: boolean; score: Score | null; next: string | null; owner: string | null; again: string | null; againDue: boolean; waits: boolean }
interface Option { value: string; label: string }
interface List { today: string; states: Row[]; people: Option[]; watches: Watch[]; findings: Finding[]; others: Option[] }
const ROOT = '/api/console/states'; const quiet = (words: string) => <span className="pc-quiet">{words}</span>;

export function StatesPage() {
  const query = useConsole<List>(['states'], ROOT); const { data: me } = useOperator(); const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId); const [params, setParams] = useSearchParams(); const go = useNavigate(); const { save, busy, problem, clear } = useSave();
  const lookout = params.get('view') === 'lookout'; const [adding, setAdding] = useState(false); const [page, setPage] = useState<Watch | 'new' | null>(null); const [found, setFound] = useState<Watch | null>(null); const [using, setUsing] = useState<Finding | null>(null); const [closing, setClosing] = useState<Finding | null>(null);
  return (
    <Page cards sheet className="lk">
      <PageHead title="States" actions={may && (lookout ? <NewButton words="Add a page" onClick={() => setPage('new')} /> : <NewButton words="Add state" onClick={() => setAdding(true)} />)} />
      {!closing && <Problem error={problem} />}
      <QueryState query={query}>{(d) => <>
        <ListViews label="States" items={[{ key: 'states', label: 'States', count: d.states.length, on: !lookout, onPick: () => setParams({}, { replace: true }) }, { key: 'lookout', label: 'Lookout', count: d.findings.length || undefined, on: lookout, onPick: () => setParams({ view: 'lookout' }, { replace: true }) }]} />
        {!lookout && <ListCard><DataTable<Row> rowKey="code" pagination={false} scroll={{ x: 'max-content' }} cards={['Stage', 'Score', 'Next step']} dataSource={d.states} opens={{ to: (s) => `/console/states/${s.code}` }} locale={{ emptyText: 'No states' }} columns={[
          { title: 'State', render: (_, s) => <strong>{s.name}</strong> }, { title: 'Stage', render: (_, s) => <Space orientation="vertical" size={2}><StageTag stage={s.stage} />{s.waits && <Status tone="info">Waiting for a decision</Status>}</Space> },
          { title: 'Score', render: (_, s) => (s.score ? <>{s.score.points} of {s.score.of}{s.score.first && <div className="pc-quiet">First judgment</div>}</> : s.base ? '' : quiet('Not scored')) }, { title: 'Not known', align: 'right', render: (_, s) => s.score?.unknown ?? '' },
          { title: 'Next step', render: (_, s) => s.next ?? '' }, { title: 'Owner', render: (_, s) => s.owner ?? (s.base ? '' : quiet('Nobody')) }, { title: 'Look again', render: (_, s) => (s.again ? s.againDue ? <Status tone="warn">{formatDate(s.again)}</Status> : formatDate(s.again) : '') },
        ]} /></ListCard>}
        {lookout && <>
          {d.findings.length > 0 && <Section title="Openings to sort" count={d.findings.length}><DataTable<Finding> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Found']} dataSource={d.findings} opens={may ? { run: (f) => setUsing(f) } : null} columns={[
            { title: 'Opening', render: (_, f) => <><strong>{f.title}</strong><div className="pc-quiet">{f.what}</div></> }, { title: 'State', render: (_, f) => (f.us_state ? STATE_NAMES[f.us_state] : '') }, { title: 'Source', render: (_, f) => <>{f.source_link ? <a href={f.source_link} target="_blank" rel="noopener noreferrer">{f.source_title}</a> : f.source_title}<div className="pc-quiet">{f.publisher}{f.certainty === 'excerpt' && ', excerpt only'}</div></> },
            { title: 'Found', render: (_, f) => <>{formatDate(f.found_on)}<div className="pc-quiet">{f.created_by_name}</div></> }, ...(may ? [{ title: 'Action', render: (_: unknown, f: Finding) => <Space wrap><Button size="small" aria-label={`Use, ${f.title}`} onClick={() => setUsing(f)}>Use</Button><Button size="small" aria-label={`Not for us, ${f.title}`} onClick={() => { clear(); setClosing(f); }}>Not for us</Button></Space> }] : []),
          ]} /></Section>}
          <Section title="Pages to watch" count={d.watches.length}><DataTable<Watch> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Next look', 'Who looks']} dataSource={d.watches} opens={may ? { run: (w) => setPage(w) } : null} locale={{ emptyText: 'No pages' }} columns={[
            { title: 'Page', render: (_, w) => <><a href={w.link} target="_blank" rel="noopener noreferrer">{w.title}</a><div className="pc-quiet">{w.publisher}</div></> }, { title: 'State', render: (_, w) => (w.usState ? STATE_NAMES[w.usState] : 'All') }, { title: 'Who looks', render: (_, w) => w.owner ?? quiet('Nobody') }, { title: 'How often', render: (_, w) => `Every ${count(w.every, 'day')}` },
            { title: 'Last looked', render: (_, w) => (w.lastOn ? <>{formatDate(w.lastOn)}<div className="pc-quiet">{w.lastBy}, {w.lastResult === 'change' ? 'found something' : 'nothing new'}</div></> : 'Never') }, { title: 'Next look', render: (_, w) => (w.late ? <Status tone="bad">Late since {formatDate(w.due)}</Status> : w.due === d.today ? <Status tone="warn">Today</Status> : formatDate(w.due)) },
            ...(may ? [{ title: 'Result', render: (_: unknown, w: Watch) => <Space className="pc-two"><Button data-saves size="small" disabled={busy} aria-label={`Nothing new, ${w.title}`} onClick={() => void save(`/api/console/rule-changes/sources/${w.id}/nothing`, 'POST', {}, 'Saved')}>Nothing new</Button><Button size="small" aria-label={`Found something, ${w.title}`} onClick={() => setFound(w)}>Found something</Button></Space> }] : []),
          ]} /></Section>
        </>}
        {adding && <AddState d={d} onClose={() => setAdding(false)} onSaved={(code) => go(`/console/states/${code}`)} />}
        {page && <WatchDrawer opening source={page === 'new' ? null : page} people={d.people} onClose={() => setPage(null)} />}
        {found && <FindingDrawer watch={found} onClose={() => setFound(null)} />}
        {using && <UseModal finding={using} listed={d.states.map((s) => ({ value: s.code, label: s.name }))} others={d.others} onClose={() => setUsing(null)} onSaved={(code) => go(`/console/states/${code}`)} />}
        {closing && <ReasonModal title="Not for us" act="Close opening" busy={busy} error={problem} onClose={() => setClosing(null)} onSend={async (reason) => { if (await save(`${ROOT}/findings/${closing.id}/not-for-us`, 'POST', { reason }, 'Opening closed')) setClosing(null); }} />}
      </>}</QueryState>
    </Page>
  );
}

function AddState({ d, onClose, onSaved }: { d: List; onClose: () => void; onSaved: (code: string) => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="Add state" okText="Add state" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} />
    <Form form={form} layout="vertical" onFinish={async (v) => { const made = await save<{ code: string }>(ROOT, 'POST', v, 'State added'); if (made) onSaved(made.code); }}>
      <Form.Item name="code" label="State" rules={need('State')}><Select showSearch={searchBox(d.others.length)} options={d.others} placeholder="Select" /></Form.Item><Form.Item name="owner_id" label="Owner"><Select allowClear showSearch={searchBox(d.people.length)} options={d.people} placeholder="Select" /></Form.Item><Form.Item name="next_step" label="Next step"><Input maxLength={200} /></Form.Item></Form></Modal>;
}
