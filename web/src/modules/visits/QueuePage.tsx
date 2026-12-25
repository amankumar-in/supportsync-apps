// Visits: who is waiting and what comes next today, the person's own sessions that still need an outcome or a signed note, and every past session.
// One list, split by state. Precedent: Doxy.me's waiting room queue for today, Epic's telehealth encounter list for the rest. Requirements: TELE-002, 022, 063.
import { StatusTag } from '../calendar/shared';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Skeleton, Tabs } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatClock } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Head, MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { CalHost, useCalHost } from '../calendar/host';
import { act } from '../cards/data';
import '../../styles/visits.css';
import { getQueue, getSessions, openVisitFor, placeWord, type QueueVisit } from './api';
import { Ask, errorText } from './Ask';
import { SessionList } from './HistoryPage';

/** Visits in person stand on the calendar and the day sheet, not here. */
const NAME = 'Video and phone visits';
type Tab = 'today' | 'finish' | 'past';
const since = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)); return m < 1 ? 'less than 1 min' : `${m} min`; };

export function VisitQueuePage() { return <CalHost><Queue /></CalHost>; }
function Queue() {
  const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const { can } = useMeta(); const [link, setLink] = useState(false);
  const tab = (['finish', 'past'].includes(params.get('tab') ?? '') ? params.get('tab') : 'today') as Tab;
  const q = useQuery({ queryKey: ['visit-queue'], queryFn: getQueue, refetchInterval: 5000 }); const finish = useQuery({ queryKey: ['visit-history', 'finish=1'], queryFn: () => getSessions('finish=1') });
  const room = useQuery({ queryKey: ['my-video-room'], queryFn: () => act<{ on: boolean; url: string | null }>('get_my_video_room', {}) });
  const mine = useMemo(() => (q.data?.visits ?? []).filter((v) => v.mine), [q.data]); const waiting = mine.reduce((n, v) => n + v.waiting.length, 0);
  // A new arrival is heard as well as seen, with nothing about the member in the sound or in the title of the browser tab.
  const before = useRef(0);
  useEffect(() => {
    if (waiting > before.current && typeof AudioContext !== 'undefined') {
      const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
      gain.gain.value = 0.08; osc.frequency.value = 660; osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.18); window.setTimeout(() => void ctx.close(), 400);
    }
    before.current = waiting;
  }, [waiting]);
  const menu = [
    ...(room.data?.on ? [{ key: 'link', label: 'My video link', icon: <Icon name="link" />, onClick: () => setLink(true) }] : []),
    ...(can('setup.customize') ? [{ key: 'settings', label: 'Video visit settings', icon: <Icon name="settings" />, onClick: () => navigate('/admin/video-visits') }] : []),
  ];
  return (
    <Page>
      <Head title={NAME} tab={waiting ? `(${waiting}) ${NAME}` : NAME} actions={<>{menu.length > 0 && <MoreActions items={menu} />}{can('note.create') && <Button icon={<Icon name="mic" />} onClick={() => navigate('/dictations')}>Dictations</Button>}</>} />
      <Tabs activeKey={tab} onChange={(k) => setParams(k === 'today' ? {} : { tab: k }, { replace: true })} items={[
        { key: 'today', label: <>Today <Count n={mine.length} /></> }, { key: 'finish', label: <>Incomplete{finish.data ? <> <Count n={finish.data.sessions.length} /></> : null}</> }, { key: 'past', label: 'All sessions' },
      ]} />
      {tab === 'today' ? <Today pending={q.isPending} error={q.error} retry={() => void q.refetch()} visits={q.data?.visits ?? []} now={q.data ? new Date(q.data.now).getTime() : 0} /> : <SessionList key={tab} finish={tab === 'finish'} />}
      {link && <MyLink url={room.data?.url ?? ''} onClose={() => setLink(false)} onNew={() => void room.refetch()} />}
    </Page>
  );
}

/** What happens in the visit itself comes first; else the status of the appointment, in the words of the calendar and the day sheet. */
function StateOf({ v, now }: { v: QueueVisit; now: number }): ReactNode {
  const at = v.appointment;
  if (v.waiting.length) return <Status tone="warn">{`Waiting ${since(v.waiting.reduce((a, w) => (w.since < a ? w.since : a), v.waiting[0]!.since), now)}`}</Status>;
  if (v.outcome) return <Status tone={v.outcome === 'Completed' ? 'good' : 'none'}>{v.outcome}</Status>;
  if (v.status === 'ended') return <Status tone="warn">Outcome not set</Status>;
  if (v.status === 'open') return <Status tone="info">In progress</Status>;
  const late = ['scheduled', 'confirmed', 'checked_in'].includes(at.status) && new Date(v.start).getTime() < now;
  return <><StatusTag status={at.status} own={at.agency_status} />{late && <>{' '}<Status tone="bad">Not started</Status></>}</>;
}
/** Nothing today: the way to the next one, with the kind of visit filled in. */
function NoVisits() {
  const { can } = useMeta(); const host = useCalHost();
  return <Nothing title="No video or phone visits today" action={can('calendar_event.create') && <Button onClick={() => host.newEntry({ kind: 'appointment', location_type: 'telehealth' })}>Schedule a video visit</Button>} />;
}
/** Nothing today: the way to the next one, with the kind of visit filled in. */
function NoVisits() {
  const { can } = useMeta(); const host = useCalHost();
  return <Nothing title="No video or phone visits today" action={can('calendar_event.create') && <Button onClick={() => host.newEntry({ kind: 'appointment', location_type: 'telehealth' })}>Schedule a video visit</Button>} />;
}
function Today({ visits, now, pending, error, retry }: { visits: QueueVisit[]; now: number; pending: boolean; error: unknown; retry: () => void }) {
  const navigate = useNavigate(); const { message } = App.useApp(); const [scope, setScope] = useState<'mine' | 'all'>('mine'); const [opening, setOpening] = useState<string | null>(null);
  // Whoever waits stands first.
  const rows = (scope === 'mine' ? visits.filter((v) => v.mine) : [...visits]).sort((a, b) => Number(b.waiting.length > 0) - Number(a.waiting.length > 0)); const waits = rows.some((v) => v.waiting.length); const others = visits.some((v) => !v.mine);
  const open = async (v: QueueVisit) => { setOpening(v.eventRef); try { navigate(`/visits/${v.visitId ?? (await openVisitFor(v.eventRef)).id}`); } catch (e) { void message.error(errorText(e, 'The visit could not be opened.')); setOpening(null); } };
  if (error && !visits.length) return <Nothing title="The visits could not be loaded" action={<Button onClick={retry}>Try again</Button>}>{errorText(error)}</Nothing>;
  if (pending) return <Skeleton active />;
  if (!rows.length && !others) return <NoVisits />;
  return (
    <>
      {others && <div className="vv-tools"><Choose label="Staff" options={[{ value: 'mine', label: 'My visits' }, { value: 'all', label: 'All' }]} value={scope} onChange={setScope} /></div>}
      <DataTable<QueueVisit> opens={{ run: (v) => void open(v), to: (v) => (v.visitId ? `/visits/${v.visitId}` : null) }} rowKey="eventRef" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} cards={['Status', 'Time', 'Type', 'Wait time']} locale={{ emptyText: 'No video or phone visits today' }} columns={[
        { title: 'Member', key: 'member', render: (_, v) => <strong>{v.memberName ?? v.title}</strong> },
        { title: 'Time', key: 'time', render: (_, v) => `${formatClock(v.start)} to ${formatClock(v.end)}` },
        { title: 'Type', key: 'type', render: (_, v) => placeWord[v.place] },
        ...(scope === 'all' ? [{ title: 'Staff', key: 'staff', render: (_: unknown, v: QueueVisit) => v.staffName ?? '' }] : []),
        { title: 'Status', key: 'status', render: (_, v) => <StateOf v={v} now={now} /> },
        ...(waits ? [{ title: 'Wait time', key: 'waiting', render: (_: unknown, v: QueueVisit) => v.waiting.map((w) => w.name).join(', ') }] : []),
        { title: '', key: 'go', align: 'right', render: (_, v) => (v.outcome || v.window === 'expired' || (v.status === 'not_started' && ['completed', 'no_show'].includes(v.appointment.status)) ? null : <Button type={v.waiting.length ? 'primary' : 'default'} loading={opening === v.eventRef} onClick={() => void open(v)}>{v.status === 'ended' ? 'Set outcome' : v.status === 'open' ? 'Join visit' : v.window === 'early' ? 'Prepare' : 'Start visit'}</Button>) },
      ]} />
    </>
  );
}
/** The person's own link: the same for every visit, until they replace it. */
function MyLink({ url, onClose, onNew }: { url: string; onClose: () => void; onNew: () => void }) {
  const { message } = App.useApp(); const [renew, setRenew] = useState(false);
  if (renew) return <Ask title="Replace video link" ok="Replace link" danger onClose={onClose} onOk={async () => { await act('renew_my_video_room', {}); onNew(); void message.success('Link replaced'); }}><p>The old link stops working immediately, including where you already shared it.</p></Ask>;
  const copy = () => navigator.clipboard.writeText(url).then(() => message.success('Link copied'), () => message.error('The link could not be copied. Select it and copy it yourself.'));
  return <Ask title="My video link" onClose={onClose} third={<Button onClick={() => setRenew(true)}>Replace link</Button>}><p>Members with a visit at that time join it with this link.</p><div className="vv-copy"><Input readOnly value={url} aria-label="My video link" onFocus={(e) => e.target.select()} /><Button icon={<Icon name="copy" />} onClick={() => void copy()}>Copy</Button></div></Ask>;
}
