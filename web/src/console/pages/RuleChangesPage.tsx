// Changes of outside rules by the day they take effect, and the public sources where such changes are announced.
// Precedents: a regulatory horizon by date (RegScan, Thomson Reuters Regulatory Intelligence) and Vanta's recurring tasks for the sources.
import { Button, Space } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { ListViews, NewButton } from '../../ui/ListBar';
import { Nothing, Page, Panel, Section } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, ListCard, QueryState, Status } from '../bits';
import { useSave } from '../useSave';
import { ChangeDrawer } from './RuleChangeForm';
import { StateTag, type Brief } from './rule-change-parts';
import { WatchDrawer, type Watch } from './WatchDrawer';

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
    <Page cards sheet className="lk">
      <PageHead title="Rule changes" actions={may && (view === 'sources' ? <NewButton words="Add a source" onClick={() => setSource('new')} /> : <NewButton words="Add a change" onClick={() => setAdding({})} />)} />
      <Problem error={problem} />
      <QueryState query={query}>{(d) => {
        const open = d.changes.filter((c) => c.open); const soon = open.filter((c) => c.effectiveOn && c.effectiveOn >= d.today && c.effectiveOn <= d.soon); const later = open.filter((c) => c.effectiveOn && c.effectiveOn > d.soon); const none = open.filter((c) => !c.effectiveOn); const past = open.filter((c) => c.effectiveOn && c.effectiveOn < d.today).reverse();
        return <>
          <ListViews label="Rule changes" items={([['open', 'Open', open.length], ['closed', 'Closed'], ['sources', 'Sources to watch', d.watches.length]] as Array<[View, string, number?]>).map(([key, label, count]) => ({ key, label, count, on: view === key, onPick: () => setParams(key === 'open' ? {} : { view: key }, { replace: true }) }))} />
          {view === 'open' && (open.length ? <>
            <Section title="Next 120 days" count={soon.length}>{table(soon)}</Section>{past.length > 0 && <Section title="Took effect, still open" count={past.length}>{table(past)}</Section>}{later.length > 0 && <Section title="Later" count={later.length}>{table(later)}</Section>}{none.length > 0 && <Section title="No date" count={none.length}>{table(none)}</Section>}
          </> : <Panel><Nothing title="No open changes" /></Panel>)}
          {view === 'closed' && <ListCard>{table(d.changes.filter((c) => !c.open).reverse())}</ListCard>}
          {view === 'sources' && <ListCard><DataTable<Watch> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Next look', 'Who looks']} dataSource={d.watches} opens={may ? { run: (w) => setSource(w) } : null} locale={{ emptyText: 'No sources' }} columns={[
            { title: 'Source', render: (_, w) => <><a href={w.link} target="_blank" rel="noopener noreferrer">{w.title}</a><div className="pc-quiet">{w.publisher}</div></> }, { title: 'Who looks', render: (_, w) => w.owner ?? <span className="pc-quiet">Nobody</span> }, { title: 'How often', render: (_, w) => `Every ${count(w.every, 'day')}` },
            { title: 'Last looked', render: (_, w) => (w.lastOn ? <>{formatDate(w.lastOn)}<div className="pc-quiet">{w.lastBy}, {w.lastResult === 'change' ? 'found a change' : 'nothing new'}</div></> : 'Never') }, { title: 'Next look', render: (_, w) => (w.late ? <Status tone="bad">Late since {formatDate(w.due)}</Status> : w.due === d.today ? <Status tone="warn">Today</Status> : formatDate(w.due)) },
            ...(may ? [{ title: 'Result', render: (_: unknown, w: Watch) => <Space className="pc-two"><Button data-saves size="small" disabled={busy} aria-label={`Nothing new, ${w.title}`} onClick={() => void save(`${ROOT}/sources/${w.id}/nothing`, 'POST', {}, 'Saved')}>Nothing new</Button><Button size="small" aria-label={`Found a change, ${w.title}`} onClick={() => setAdding({ watch: w })}>Found a change</Button></Space> }] : []),
          ]} /></ListCard>}
          {adding && <ChangeDrawer start={adding.watch ? { publisher: adding.watch.publisher, source_link: adding.watch.link } : {}} watchId={adding.watch?.id} onClose={() => setAdding(null)} onSaved={(id) => go(`/console/rule-changes/${id}`)} />}
          {source && <WatchDrawer source={source === 'new' ? null : source} people={d.people} onClose={() => setSource(null)} />}
        </>;
      }}</QueryState>
    </Page>
  );
}
