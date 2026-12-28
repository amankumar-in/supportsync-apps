// Records that may be the same, after the duplicate queue of Salesforce and HubSpot: the likeliest first, merge one pair
// at a time, and say "not duplicates" for many at once. Nothing is merged in bulk (SCRM-160, MEMB-114). A page of cards (docs/design-rules.md, 14).
import { useQueries } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { count } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Choose } from '../../ui/Choose';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { FilterLines, ListViews } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { PlaceHelp } from '../help/PlaceHelp';
import { Head, Nothing, Page, Panel, Status } from '../../ui/Page';
import { Helped } from '../members/GroupsPage';
import '../../styles/member-list.css';
import { useMayMergeMembers } from './Duplicates';
import { MergeModal } from './MergeModal';

interface Side { id: string; name: string; detail: string | null }
interface Pair { a: Side; b: Side; reasons: string[]; score: number; not_sure_since: string | null; age_days: number }
const OBJECTS = ['member', 'lead', 'contact', 'organization'] as const;
/** From this many points on, two records are very likely one. */
const VERY = 85;
const keyOf = (p: Pair) => `${p.a.id}:${p.b.id}`;

function Merge({ object, pair, pairs, onClose }: { object: string; pair: Pair; pairs: Pair[]; onClose: (merged: boolean) => void }) {
  const { meta } = useMeta();
  const def = meta.objects.find((o) => o.key === object)!;
  const { data: master } = useRecord(object, pair.a.id);
  // Another record that pairs with either of the two can be merged with them.
  const ofThese = [pair.a.id, pair.b.id];
  const others = pairs.flatMap((p) => (ofThese.includes(p.a.id) && !ofThese.includes(p.b.id) ? [p.b] : ofThese.includes(p.b.id) && !ofThese.includes(p.a.id) ? [p.a] : []));
  const once = [...new Map(others.map((o) => [o.id, { id: o.id, name: o.detail ? `${o.name} · ${o.detail}` : o.name }])).values()];
  return master ? <MergeModal def={def} master={master} duplicateId={pair.b.id} others={once} onClose={onClose} /> : null;
}

export function DuplicatesPage() {
  const phone = useSize() === 'phone'; const { can, meta } = useMeta(); const { message } = App.useApp(); const [params, setParams] = useSearchParams();
  const allowed = OBJECTS.filter((o) => can(`${o}.edit`)); const object = allowed.find((o) => o === params.get('tab')) ?? allowed[0];
  const lists = useQueries({ queries: allowed.map((o) => ({ queryKey: ['duplicate-pairs', o], queryFn: () => api<{ pairs: Pair[] }>('/api/actions/list_duplicate_pairs', { json: { object: o } }) })) }); const pairs = lists[allowed.indexOf(object!)];
  const mayMembers = useMayMergeMembers(); const [picked, setPicked] = useState<string[]>([]); const [merging, setMerging] = useState<Pair | null>(null); const [likely, setLikely] = useState(false);
  const all = pairs?.data?.pairs ?? []; const rows = likely ? all.filter((p) => p.score >= VERY) : all; const merges = Boolean(object && can(`${object}.delete`) && (object !== 'member' || mayMembers));
  const answer = async (chosen: Pair[], said: 'different' | 'not_sure') => {
    try {
      await api('/api/actions/answer_duplicate_pairs', { json: { object, pairs: chosen.map((p) => ({ a: p.a.id, b: p.b.id })), answer: said } });
      void message.success(said === 'different' ? `Marked as different: ${count(chosen.length, 'pair')}` : 'Marked as not sure');
      setPicked([]); await pairs?.refetch();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  if (!object) return <Page cards><Panel><Nothing title="Your role can’t review duplicates">Somebody who may change members can: ask your supervisor.</Nothing></Panel></Page>;
  // Nothing to compare in any of the lists: then no names of lists stand over it.
  const bare = lists.every((l) => l.data && !l.data.pairs.length);
  const plural = (key: string) => meta.objects.find((o) => o.key === key)?.plural ?? key;
  const mixed = all.some((p) => p.score >= VERY) && all.some((p) => p.score < VERY);
  const which = <Choose view label="Show" value={likely ? 'likely' : 'all'} onChange={(v) => { setPicked([]); setLikely(v === 'likely'); }} options={[{ value: 'all', label: 'All pairs' }, { value: 'likely', label: 'Very likely' }]} />;
  return (
    <Page cards className="lk">
      <Helped place="duplicates"><Head title="Duplicates" /></Helped>
      {!bare && <ListViews label="Duplicates" help={<PlaceHelp object="member" place="duplicates" />} items={allowed.map((o, i) => ({ key: o, label: plural(o), count: lists[i]?.data?.pairs.length, on: o === object, onPick: () => { setPicked([]); setParams({ tab: o }, { replace: true }); } }))}>
        {mixed && which}
      </ListViews>}
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected pairs"><b aria-live="polite">{picked.length} selected</b><Button size="small" type="text" onClick={() => setPicked([])}>Clear</Button><Button size="small" type="text" icon={<Icon name="check" />} onClick={() => void answer(all.filter((p) => picked.includes(keyOf(p))), 'different')}>Not duplicates</Button></div>}
      {bare ? <Panel className="lk-card is-rows"><Nothing sign="copy" title="No possible duplicates" action={can('member.view') && <Link to="/o/member"><Button>Go to members</Button></Link>}>Records that share a name, birth date, phone number or ID show here side by side.</Nothing></Panel> : <Panel className="lk-card">
        {phone && mixed && <div className="ss-list-toolbar lk-bar"><span className="lk-count">{count(rows.length, 'pair')}</span><FilterLines set={likely ? 1 : 0} lines={[{ label: 'Show', children: which }]} /></div>}
        {pairs?.error ? <Nothing title="Duplicates could not load" action={<Button onClick={() => void pairs.refetch()}>Try again</Button>} /> : (
          <DataTable<Pair> opens={merges ? { run: (p) => setMerging(p) } : null} rowKey={keyOf} className="ml-pairs" loading={pairs?.isLoading} dataSource={rows} cards={['Why']} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="copy" title="No possible duplicates">Records that share a name, birth date, phone number or ID show here side by side.</Nothing> }}
            rowSelection={{ selectedRowKeys: picked, onChange: (keys) => setPicked(keys.map(String)), getCheckboxProps: (p) => ({ 'aria-label': `Select ${p.a.name} and ${p.b.name}` }) as object }}
            columns={[
              { title: 'Records', key: 'pair', render: (_, p) => <span className="ml-pair">{[p.a, p.b].map((r) => <span key={r.id} className="lk-who"><Face name={r.name} /><span className="lk-words"><Link to={recordPath(object, r.id)} className="ss-row-link">{r.name}</Link>{r.detail && <small>{r.detail}</small>}</span></span>)}</span> },
              { title: 'Why', key: 'why', render: (_, p) => <span className="ml-why"><span><Status tone={p.score >= VERY ? 'bad' : 'warn'}>{p.score >= VERY ? 'Very likely' : p.score >= 70 ? 'Likely' : 'Possible'}</Status>{p.not_sure_since && <Status tone="none">Not sure</Status>}</span><span>{p.reasons.join(', ')}</span><small>{p.age_days > 0 ? `Open for ${count(p.age_days, 'day')}` : 'Found today'}</small></span> },
              { title: <span className="ss-sr-only">Actions</span>, key: 'do', width: 260, render: (_, p) => <span className="ml-row-do">
                {merges && <Button size="small" onClick={() => setMerging(p)}>Compare and merge</Button>}
                <Button size="small" onClick={() => void answer([p], 'different')}>Not duplicates</Button>
                {!p.not_sure_since && <Button size="small" type="text" onClick={() => void answer([p], 'not_sure')}>Not sure</Button>}
              </span> },
            ]} />
        )}
      </Panel>}
      {merging && <Merge object={object} pair={merging} pairs={all} onClose={(merged) => { setMerging(null); if (merged) void pairs?.refetch(); }} />}
    </Page>
  );
}
