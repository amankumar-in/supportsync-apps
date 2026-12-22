// Today's video visits and who is waiting: the list a staff member keeps an eye on between visits. Starting a visit
// from here opens the same visit as starting it from the appointment or the chart.
import { VideoCameraOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Segmented, Skeleton, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatClock } from '../../lib/format';
import '../../styles/visits.css';
import { getQueue, openVisitFor, type QueueVisit } from './api';

const since = (iso: string, now: number) => { const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000)); return m < 1 ? 'just now' : `${m} min`; };

export function VisitQueuePage() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [opening, setOpening] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['visit-queue'], queryFn: getQueue, refetchInterval: 5000 });
  const all = useMemo(() => q.data?.visits ?? [], [q.data]);
  const rows = scope === 'mine' ? all.filter((v) => v.mine) : all;
  const now = q.data ? new Date(q.data.now).getTime() : 0;
  const waiting = all.filter((v) => v.mine).reduce((n, v) => n + v.waiting.length, 0);
  // A new arrival is heard as well as seen, with nothing about the member in the sound or the page title.
  const before = useRef(0);
  useEffect(() => {
    document.title = waiting ? `(${waiting}) Video visits` : 'Video visits';
    if (waiting > before.current && typeof AudioContext !== 'undefined') {
      const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
      gain.gain.value = 0.08; osc.frequency.value = 660; osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.18);
      window.setTimeout(() => void ctx.close(), 400);
    }
    before.current = waiting;
  }, [waiting]);
  const open = async (v: QueueVisit) => {
    setOpening(v.eventRef);
    try { navigate(`/visits/${v.visitId ?? (await openVisitFor(v.eventRef)).id}`); }
    catch (e) { void message.error(e instanceof ApiError ? e.message : 'The visit could not be opened.'); }
    finally { setOpening(null); }
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Video visits</Typography.Title>
          <Typography.Text type="secondary">Today’s video appointments and who is in the waiting room. This list updates by itself.</Typography.Text>
        </div>
        <Space wrap>
          <Segmented value={scope} onChange={(v) => setScope(v as 'mine' | 'all')} options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Everyone I can see' }]} aria-label="Whose visits" />
          <Button onClick={() => navigate('/visits/history')}>Session history</Button>
          <Button onClick={() => navigate('/calendar')}>Calendar</Button>
        </Space>
      </header>
      {q.error && <Alert type="error" showIcon title="The list could not be loaded" description={q.error instanceof ApiError ? q.error.message : undefined} className="vv-gap" />}
      {q.isPending ? <Skeleton active /> : (
        <Table<QueueVisit>
          rowKey="eventRef" dataSource={rows} pagination={false} scroll={{ x: 760 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={scope === 'mine' ? 'You have no video visits today. To make one, add an appointment and choose “Video visit” for where it happens.' : 'There are no video visits today.'} /> }}
          rowClassName={(v) => (v.waiting.length ? 'vv-row-waiting' : '')}
          columns={[
            { title: 'Time', key: 'time', width: 150, render: (_, v) => <span className="ss-num">{formatClock(v.start)} – {formatClock(v.end)}</span> },
            { title: 'Member', key: 'member', render: (_, v) => v.memberName ?? <Typography.Text type="secondary">{v.title}</Typography.Text> },
            { title: 'Waiting room', key: 'waiting', render: (_, v) => (v.waiting.length ? <Space size={4} wrap>{v.waiting.map((w) => <Tag key={w.id} color="gold">{w.name} · {since(w.since, now)}</Tag>)}</Space> : <Typography.Text type="secondary">Nobody</Typography.Text>) },
            { title: 'Status', key: 'status', width: 170, render: (_, v) => (v.outcome ? <Tag>{v.outcome}</Tag> : v.status === 'ended' ? <Tag color="orange">Ended, outcome needed</Tag> : v.status === 'open' ? <Tag color="green">In progress · {v.inVisit} in the visit</Tag> : v.window === 'early' ? <Tag>Link not open yet</Tag> : <Tag color="blue">Not started</Tag>) },
            { title: '', key: 'go', width: 150, align: 'right', render: (_, v) => <Button type={v.waiting.length || v.status === 'open' ? 'primary' : 'default'} icon={<VideoCameraOutlined />} loading={opening === v.eventRef} onClick={() => void open(v)}>{v.status === 'ended' ? 'Open' : v.status === 'open' ? 'Join' : 'Start'}</Button> },
          ]}
        />
      )}
    </div>
  );
}
