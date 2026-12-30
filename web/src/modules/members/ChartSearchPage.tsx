// One box over a member's notes, completed forms and documents, with the words around each hit: a panel on the member's page, opened by the
// search button of its head. The old address /o/member/:id/search opens the member with the panel. Precedent: Chart Search in Epic.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { LeftOut } from '../../platform/LeftOut';
import { Chips, Rows } from '../../ui/Cards';
import { Head, Nothing, Page } from '../../ui/Page';
import { Stopped } from '../../platform/Stopped';
import { act } from '../cards/data';
import { errorText } from '../documents/api';
import '../../styles/member-papers.css';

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
  return <Page cards parts className="is-setup"><Head title="Search chart" /><Skeleton active /></Page>;
}

export function ChartSearchDrawer({ id, first, onClose }: { id: string; first: string; onClose: () => void }) {
  return <Drawer open onClose={onClose} title="Search chart" size={640} destroyOnHidden><ChartSearch id={id} first={first} /></Drawer>;
}

function ChartSearch({ id, first }: { id: string; first: string }) {
  const { can } = useMeta(); const [q, setQ] = useState(first); const [tab, setTab] = useState('all'); const [text, setText] = useState(first);
  const found = useQuery({ queryKey: ['chart-search', id, q], enabled: q.trim().length > 1, queryFn: () => act<{ hits: Hit[]; more: boolean }>('search_chart', { member_id: id, q }) });
  const hits = found.data?.hits ?? []; const kinds = KINDS.filter(([, , right]) => can(right)); const shown = tab === 'all' ? hits : hits.filter((h) => h.kind === tab);
  return (
    <div className="mpp-stack">
      <Input.Search size="large" autoFocus allowClear value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => { setQ(v.trim()); setTab('all'); }} loading={found.isFetching} placeholder="A word, a medicine, a name" aria-label="Search this chart" />
      {q.trim().length < 2 ? <p className="l-quiet">Searches the words of {kinds.map(([, l]) => l.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')}. Type at least two letters.</p> : found.error ? <Nothing title="The search did not run" action={<Button onClick={() => void found.refetch()}>Try again</Button>}>{errorText(found.error)}</Nothing> : !found.data ? <Skeleton active /> : (
        <>
          {hits.length > 0 && <Chips label="Where to look" items={[{ key: 'all', label: 'All', count: hits.length, on: tab === 'all', onPick: () => setTab('all') }, ...kinds.map(([key, label]) => ({ key, label, count: hits.filter((h) => h.kind === key).length, on: tab === key, onPick: () => setTab(key) }))]} />}
          {shown.length === 0 ? <Nothing title={`Nothing found for “${q}”`}>Try another word or fewer letters.</Nothing> : <Rows label="Found" items={shown.map((h) => ({ key: `${h.kind}${h.id}`, icon: h.kind === 'note' ? 'note' : h.kind === 'form' ? 'assessment' : 'file', to: `${TO[h.kind]}${h.id}`, title: h.title, note: <>{[h.on && formatDate(h.on), h.by].filter(Boolean).join(', ')}{h.snippet && <span className="mpp-line mpp-hit"><Marked text={/[.!?…]$/.test(h.snippet.trim()) ? h.snippet : `${h.snippet.trim()}…`} /></span>}</> }))} />}
          {found.data.more && <p className="l-quiet">These are the newest 200 results. Add a word to narrow them.</p>}
          <LeftOut what="Restricted records are not searched here." />
        </>
      )}
    </div>
  );
}
