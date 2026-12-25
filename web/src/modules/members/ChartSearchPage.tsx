// One box over a member's notes, completed forms and documents, with the words around each hit: a panel on the member's page, opened by the
// search button of its head. The old address /o/member/:id/search opens the member with the panel. Precedent: Chart Search in Epic.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Input, Skeleton, Tabs } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { LeftOut } from '../../platform/LeftOut';
import { Icon } from '../../ui/Icon';
import { Count, Head, Nothing, Page } from '../../ui/Page';
import { Stopped } from '../../platform/Stopped';
import { act } from '../cards/data';
import { errorText } from '../documents/api';

interface Hit { kind: 'note' | 'form' | 'document'; id: string; title: string; on: string | null; by: string | null; snippet: string | null }
const TO = { note: '/notes/', form: '/forms/responses/', document: '/o/document/' } as const;
const KINDS: Array<[Hit['kind'], string, string]> = [['note', 'Notes', 'note.view'], ['form', 'Forms', 'form_response.view'], ['document', 'Documents', 'document.view']];
/** The server puts each hit between [[ and ]]. */
const Marked = ({ text }: { text: string }) => <>{text.split(/(\[\[.*?\]\])/).map((part, i) => (part.startsWith('[[') ? <mark key={i}>{part.slice(2, -2)}</mark> : part))}</>;

/** The old address. Whoever can open the member gets the member's page with the panel; anybody else the answer the member gives. */
export function ChartSearchPage() {
  const { id = '' } = useParams(); const [params] = useSearchParams(); const member = useRecord('member', id);
  if (member.data) return <Navigate to={`/o/member/${id}?find=${encodeURIComponent(params.get('q') ?? '') || '1'}`} replace />;
  if (member.error) return <Stopped error={member.error} onRetry={() => void member.refetch()} />;
  return <Page><Head title="Search chart" /><Skeleton active /></Page>;
}

export function ChartSearchDrawer({ id, first, onClose }: { id: string; first: string; onClose: () => void }) {
  return <Drawer open onClose={onClose} title="Search chart" size={640} destroyOnHidden><ChartSearch id={id} first={first} /></Drawer>;
}

function ChartSearch({ id, first }: { id: string; first: string }) {
  const { can } = useMeta(); const [q, setQ] = useState(first); const [tab, setTab] = useState('all'); const [text, setText] = useState(first);
  const found = useQuery({ queryKey: ['chart-search', id, q], enabled: q.trim().length > 1, queryFn: () => act<{ hits: Hit[]; more: boolean }>('search_chart', { member_id: id, q }) });
  const hits = found.data?.hits ?? []; const kinds = KINDS.filter(([, , right]) => can(right)); const shown = tab === 'all' ? hits : hits.filter((h) => h.kind === tab);
  return (
    <>
      <Input.Search className="chs-box" size="large" autoFocus allowClear value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => { setQ(v.trim()); setTab('all'); }} loading={found.isFetching} placeholder="Notes, forms and documents" aria-label="Search this chart" />
      {!q ? null : found.error ? <Nothing title="The search did not run" action={<Button onClick={() => void found.refetch()}>Try again</Button>}>{errorText(found.error)}</Nothing> : !found.data ? <Skeleton active /> : (
        <>
          {hits.length > 0 && <Tabs activeKey={tab} onChange={setTab} items={[['all', 'All', hits.length] as const, ...kinds.map(([key, label]) => [key, label, hits.filter((h) => h.kind === key).length] as const)].map(([key, label, n]) => ({ key, label: <>{label} <Count n={n} /></> }))} />}
          {shown.length === 0 ? <Nothing title={`Nothing found for “${q}”`} /> : (
            <ul className="chs-hits">{shown.map((h) => (
              <li key={`${h.kind}${h.id}`}><Link to={`${TO[h.kind]}${h.id}`}><Icon name={h.kind === 'note' ? 'note' : h.kind === 'form' ? 'assessment' : 'file'} />{h.title}</Link><small>{[h.on && formatDate(h.on), h.by].filter(Boolean).join(', ')}</small>{h.snippet && <p><Marked text={h.snippet} /></p>}</li>
            ))}</ul>
          )}
          {found.data.more && <p className="ss-quiet">These are the newest 200 results. Add a word to narrow them.</p>}
          <LeftOut what="Restricted records are not searched here." />
        </>
      )}
    </>
  );
}
