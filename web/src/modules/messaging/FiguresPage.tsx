// Messaging metrics (messaging/figures.ts): how fast members' messages are opened, what was held back, and opt-outs.
import { useQuery } from '@tanstack/react-query';
import { Button, Segmented, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Head, Nothing, Page } from '../../ui/Page';
import { errorText } from './data';
import '../../styles/messaging.css';

interface Figures {
  days: number; received: number; opened: number; minutes_to_open: number | null; escalated: number; texts_sent: number; texts_simulated: number; texts_blocked: number;
  blocked_reasons: Array<{ reason: string; n: number }>; opt_outs: number; opt_out_percent: number | null; stop_minutes: number | null; stop_longest: number | null;
}
const span = (minutes: number | null) => (minutes === null ? 'No data' : minutes < 1 ? 'Immediately' : minutes < 90 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`);
interface Line { name: string; value: string | number; note: string }
const lines = (f: Figures): Line[] => [
  { name: 'Median time to first open', value: span(f.minutes_to_open), note: `${f.opened} of ${f.received} incoming messages opened by staff` },
  { name: 'Overdue conversations', value: f.escalated, note: 'Conversations past the reply target' },
  { name: 'Texts sent', value: f.texts_sent, note: f.texts_simulated ? `Not counted: ${f.texts_simulated} simulated, which reached no one` : 'In this period' },
  { name: 'Texts blocked', value: f.texts_blocked, note: 'Stopped by a sending rule' },
  { name: 'Opt-outs', value: f.opt_outs, note: 'Numbers that replied STOP or asked to stop texts' },
  { name: 'Opt-out rate', value: f.opt_out_percent === null ? 'No data' : `${f.opt_out_percent}%`, note: 'Numbers that opted out, of the numbers texted' },
  { name: 'Median opt-out processing time', value: span(f.stop_minutes), note: 'Time from a STOP reply until texts are blocked. Target: immediately' },
  { name: 'Longest opt-out processing time', value: span(f.stop_longest), note: 'In this period' },
];
const PERIODS = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }, { value: 365, label: '1 year' }];

export function FiguresPage() {
  const { can } = useMeta(); const [days, setDays] = useState(30); const mayView = can('messaging.members') && can('conversation.view');
  const figures = useQuery({ queryKey: ['messaging', 'figures', days], queryFn: () => api<Figures>(`/api/messaging/figures?days=${days}`), enabled: mayView });
  if (!mayView) return <Page><Nothing title="Your role cannot see messaging metrics" /></Page>;
  if (figures.error) return <Page><Nothing title="Messaging metrics could not load" action={<Button onClick={() => void figures.refetch()}>Try again</Button>}>{errorText(figures.error)}</Nothing></Page>;
  const f = figures.data;
  return (
    <Page>
      <Head title="Messaging metrics" tab="Messaging metrics" back={can('reports.view') ? { to: '/reports?tab=reports', label: 'Reports' } : undefined} actions={<Segmented aria-label="Period" options={PERIODS} value={days} onChange={setDays} />} />
      {!f ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <>
          <DataTable<Line> rowKey="name" opens={null} pagination={false} dataSource={lines(f)}
            columns={[{ title: 'Metric', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Value', dataIndex: 'value', align: 'right', width: 110 }, { title: 'Definition', dataIndex: 'note' }]} />
          <Typography.Title level={2} className="msg-figures-title">Why texts were blocked</Typography.Title>
          <DataTable<Figures['blocked_reasons'][number]> rowKey="reason" opens={null} pagination={false} dataSource={f.blocked_reasons} locale={{ emptyText: 'No blocked texts' }}
            columns={[{ title: 'Reason', dataIndex: 'reason' }, { title: 'Texts', dataIndex: 'n', align: 'right', width: 90 }]} />
          <Typography.Paragraph type="secondary">A text can be blocked for more than one reason. Conversations with a sensitive tag are not counted.</Typography.Paragraph>
        </>
      )}
    </Page>
  );
}
