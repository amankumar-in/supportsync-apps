// Records that may be the same, after the duplicate queue of Salesforce and HubSpot: the likeliest first, merge one pair
// at a time, and say "not duplicates" for many at once. Nothing is merged in bulk (SCRM-160, MEMB-114).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { count } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import { useMayMergeMembers } from './Duplicates';
import { MergeModal } from './MergeModal';

interface Side { id: string; name: string; detail: string | null }
interface Pair { a: Side; b: Side; reasons: string[]; score: number; not_sure_since: string | null; age_days: number }
const OBJECTS = ['member', 'lead', 'contact', 'organization'] as const;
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
  const { can, meta } = useMeta();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const allowed = OBJECTS.filter((o) => can(`${o}.edit`));
  const object = allowed.find((o) => o === params.get('tab')) ?? allowed[0];
  const pairs = useQuery({ queryKey: ['duplicate-pairs', object], enabled: Boolean(object), queryFn: () => api<{ pairs: Pair[] }>('/api/actions/list_duplicate_pairs', { json: { object } }) });
  const mayMembers = useMayMergeMembers();
  const [picked, setPicked] = useState<string[]>([]);
  const [merging, setMerging] = useState<Pair | null>(null);
  const rows = pairs.data?.pairs ?? [];
  const merges = object && can(`${object}.delete`) && (object !== 'member' || mayMembers);
  const answer = async (chosen: Pair[], said: 'different' | 'not_sure') => {
    try {
      await api('/api/actions/answer_duplicate_pairs', { json: { object, pairs: chosen.map((p) => ({ a: p.a.id, b: p.b.id })), answer: said } });
      void message.success(said === 'different' ? `Marked as different: ${count(chosen.length, 'pair')}` : 'Marked as not sure');
      setPicked([]); await pairs.refetch();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  if (!object) return <Page><Nothing title="Your role can’t review duplicates" /></Page>;
  const plural = (key: string) => meta.objects.find((o) => o.key === key)?.plural ?? key;
  return (
    <Page>
      <Head title="Duplicates" actions={picked.length > 0 ? <Button onClick={() => void answer(rows.filter((p) => picked.includes(keyOf(p))), 'different')}>Not duplicates ({picked.length})</Button> : undefined} />
      <Tabs activeKey={object} onChange={(tab) => { setPicked([]); setParams({ tab }, { replace: true }); }} items={allowed.map((o) => ({ key: o, label: plural(o) }))} />
      <DataTable<Pair> opens={null} rowKey={keyOf} loading={pairs.isLoading} dataSource={rows} locale={{ emptyText: 'No possible duplicates' }} cards={['pair', 'why']}
        rowSelection={{ selectedRowKeys: picked, onChange: (keys) => setPicked(keys.map(String)) }}
        columns={[
          { title: 'Records', key: 'pair', render: (_, p) => <>{[p.a, p.b].map((r) => <div key={r.id}><Link to={recordPath(object, r.id)}>{r.name}</Link>{r.detail ? <Typography.Text type="secondary"> {r.detail}</Typography.Text> : null}</div>)}</> },
          { title: 'Why', key: 'why', render: (_, p) => p.reasons.join(', ') },
          { title: 'Match', key: 'score', width: 130, render: (_, p) => <Status tone={p.score >= 85 ? 'bad' : 'warn'}>{p.score >= 85 ? 'Very likely' : p.score >= 70 ? 'Likely' : 'Possible'}</Status> },
          { title: 'Open for', key: 'age', width: 140, render: (_, p) => <>{count(p.age_days, 'day')}{p.not_sure_since && <><br /><Status tone="warn">Not sure</Status></>}</> },
          { title: '', key: 'do', width: 260, render: (_, p) => <>
            {merges && <Button size="small" onClick={() => setMerging(p)}>Merge</Button>}{' '}
            <Button size="small" onClick={() => void answer([p], 'different')}>Not duplicates</Button>{' '}
            {!p.not_sure_since && <Button size="small" type="text" onClick={() => void answer([p], 'not_sure')}>Not sure</Button>}
          </> },
        ]} />
      {merging && <Merge object={object} pair={merging} pairs={rows} onClose={(merged) => { setMerging(null); if (merged) void pairs.refetch(); }} />}
    </Page>
  );
}
