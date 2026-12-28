// What members sent from the member website, and what they have not: one queue across the caseload, so nothing a member does waits for someone to happen to open their record.
// Precedent: the MyChart In Basket review queue. A page of cards (docs/design-rules.md, 14): what waits as chips with counts, each row with what was sent beside what is on file and the one thing to do.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { later } from '../../lib/ahead';
import { api } from '../../lib/api';
import { agencyToday, dueWords, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { ReviewDialog, type ReviewItem } from '../../portal/staff/ReviewDialog';
import { todoAnswer } from '../../portal/staff/todo-words';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { ListViews } from '../../ui/ListBar';
import { PlaceHelp } from '../help/PlaceHelp';
import { Head, Nothing, Page, Panel, Status } from '../../ui/Page';
import { Helped } from './GroupsPage';
import '../../styles/member-list.css';

const ContactDialog = later(() => import('./ContactDialog'), 'ContactDialog', true);
type Bucket = 'verify' | 'call' | 'change' | 'overdue' | 'paper' | 'explain' | 'release';
type Item = ReviewItem & { bucket: Bucket };
/** In the order in which they press: a person who waits for a call comes before a paper to look at. */
const KINDS: Array<[Bucket, string]> = [['verify', 'To verify'], ['call', 'Call requested'], ['change', 'Change requested'], ['overdue', 'Overdue'], ['paper', 'Paper requested'], ['explain', 'Needs staff explanation'], ['release', 'Records sent to others']];
const SENT: Bucket[] = ['verify', 'change', 'release'];
const PART = 50;

export function TodoQueuePage() {
  const [params, setParams] = useSearchParams(); const { can } = useMeta(); const client = useQueryClient(); const today = agencyToday();
  const q = useQuery({ queryKey: ['member-todos'], queryFn: () => api<{ items: Item[] }>('/api/members/portal-queue') });
  const [open, setOpen] = useState<Item | null>(null); const [calling, setCalling] = useState<string | null>(null); const [words, setWords] = useState(''); const [most, setMost] = useState(PART);
  const items = q.data?.items ?? []; const count = (b: Bucket) => items.filter((i) => i.bucket === b).length; const asked = KINDS.find(([key]) => key === params.get('tab'))?.[0] ?? null;
  const pick = (b: Bucket | null) => { setMost(PART); setParams(b ? { tab: b } : {}, { replace: true }); }; const find = words.trim().toLowerCase();
  const rows = items.filter((i) => !asked || i.bucket === asked).filter((i) => !find || `${i.member_name} ${i.title}`.toLowerCase().includes(find));
  const by = (i: Item) => (i.responded_as === 'helper' ? `sent by their helper ${i.responded_name}` : i.responded_as === 'staff' ? `entered by ${i.responded_name}` : null);
  const note = (i: Item): ReactNode => {
    const kind = !asked && KINDS.find(([k]) => k === i.bucket)![1]; const sent = SENT.includes(i.bucket);
    return <span className="ml-said"><span>{[kind, i.title, i.question].filter(Boolean).join(' · ')}</span>{sent && <span>{i.bucket === 'release' ? 'Send to: ' : 'Sent, not verified: '}<b>{i.reported ?? todoAnswer(i)}</b>{by(i) && ` (${by(i)})`}</span>}{sent && <span>{i.bucket === 'release' ? 'Release: ' : 'On file: '}{i.on_file ?? 'nothing to compare'}</span>}</span>;
  };
  const row = (i: Item): RowItem => {
    const due = dueWords(i.due_on, today); const at = i.bucket === 'overdue' ? due.words || formatDate(i.due_on) : i.bucket === 'call' ? i.call_requested_at && `Asked ${formatDateTime(i.call_requested_at)}` : i.responded_at && `${i.bucket === 'paper' ? 'Asked' : 'Sent'} ${formatDateTime(i.responded_at)}`;
    const act = SENT.includes(i.bucket) ? <Button onClick={() => setOpen(i)}>Review</Button> : i.bucket === 'call' && can('outreach_attempt.create') ? <Button icon={<Icon name="phone" />} onClick={() => setCalling(i.member_id)}>Call</Button> : i.bucket === 'overdue' && can('conversation.view') ? <Link to={`${memberAddress(i.member_id, 'messages')}&add=message`}><Button>Remind</Button></Link> : undefined;
    return { key: `${i.type}:${i.id}`, face: i.member_name, title: i.member_name, note: note(i), end: at || undefined, late: i.bucket === 'overdue', actions: act, ...(SENT.includes(i.bucket) ? { onClick: () => setOpen(i) } : { to: i.to }) };
  };
  return (
    <Page cards className="lk">
      <Helped place="todos"><Head title="Member to-dos" status={items.length > 0 && count('call') > 0 ? <Status tone="warn">{count('call') === 1 ? '1 person waits for a call' : `${count('call')} people wait for a call`}</Status> : undefined} /></Helped>
      {items.length > 0 && <ListViews label="What waits" help={<PlaceHelp object="member" place="todos" />} items={[{ key: 'all', label: 'All', count: items.length, on: !asked, onPick: () => pick(null) }, ...KINDS.filter(([k]) => count(k) > 0 || k === asked).map(([key, label]) => ({ key, label, count: count(key), late: key === 'overdue', on: asked === key, onPick: () => pick(key) }))]} />}
      <Panel className="lk-card is-rows">
        {items.length > 8 && <div className="ss-list-toolbar lk-bar"><Input className="lk-search" allowClear prefix={<Icon name="search" />} placeholder="Member or to-do" aria-label="Search to-dos" value={words} onChange={(e) => setWords(e.target.value)} /></div>}
        {q.isLoading ? <Skeleton active /> : q.error ? <Nothing title="Could not load member to-dos" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing>
          : !items.length ? <Nothing sign="inbox" title="Nothing waits for you" action={can('member.view') && <Link to="/o/member"><Button>Go to members</Button></Link>}>Answers, photos, new phone numbers and calls that members ask for on their website come here.</Nothing>
            : !rows.length ? <Nothing title="No to-dos found" action={<Button onClick={() => { setWords(''); pick(null); }}>Show all</Button>} />
              : <><Rows label="To-dos" items={rows.slice(0, most).map(row)} />{rows.length > most && <Button type="link" onClick={() => setMost(most + PART)}>Show more ({formatNumber(rows.length - most)})</Button>}</>}
      </Panel>
      <ReviewDialog item={open} onClose={() => setOpen(null)} />
      {calling && <ContactDialog memberId={calling} onClose={(logged) => { setCalling(null); if (logged) void client.invalidateQueries({ queryKey: ['member-todos'] }); }} />}
    </Page>
  );
}
