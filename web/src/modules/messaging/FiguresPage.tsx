// Messaging metrics (messaging/figures.ts): how fast members' messages are opened, what was held back, and opt-outs.
import { useQuery } from '@tanstack/react-query';
import { Button, Segmented, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Head, Nothing, Page, Panel } from '../../ui/Page';
import { errorText } from './data';
import '../../styles/messaging.css';

interface Figures {
  days: number; received: number; opened: number; minutes_to_open: number | null; escalated: number; texts_sent: number; texts_simulated: number; texts_blocked: number;
  blocked_reasons: Array<{ reason: string; n: number }>; opt_outs: number; opt_out_percent: number | null; stop_minutes: number | null; stop_longest: number | null;
}
const span = (minutes: number | null) => (minutes === null ? 'No data' : minutes < 1 ? 'Immediately' : minutes < 90 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`);
interface Line { name: string; value: string | number; note: string }
const answers = (f: Figures): Line[] => [
  { name: 'Median time to first open', value: span(f.minutes_to_open), note: `${f.opened} of ${f.received} incoming messages opened by staff` },
  { name: 'Overdue conversations', value: f.escalated, note: 'Conversations past the reply target' },
];
const optOuts = (f: Figures): Line[] => [
  { name: 'Opt-outs', value: f.opt_outs, note: 'Numbers that replied STOP or asked to stop texts' },
  { name: 'Opt-out rate', value: f.opt_out_percent === null ? 'No data' : `${f.opt_out_percent}%`, note: 'Numbers that opted out, of the numbers texted' },
  { name: 'Median opt-out processing time', value: span(f.stop_minutes), note: 'Time from a STOP reply until texts are blocked. Target: immediately' },
  { name: 'Longest opt-out processing time', value: span(f.stop_longest), note: 'In this period' },
];
const texts = (f: Figures): Line[] => [
  { name: 'Texts sent', value: f.texts_sent, note: f.texts_simulated ? `Not counted: ${f.texts_simulated} simulated, which reached no one` : 'In this period' },
  { name: 'Texts blocked', value: f.texts_blocked, note: 'Stopped by a sending rule' },
];
/** Each figure with what it counts. A figure without data stays quiet. */
const Lines = ({ of }: { of: Line[] }) => <dl className="msg-lines">{of.map((l) => <div key={l.name}><dt>{l.name}<span>{l.note}</span></dt><dd className={l.value === 'No data' ? 'is-none' : undefined}>{l.value}</dd></div>)}</dl>;
const PERIODS = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }, { value: 365, label: '1 year' }];

export function FiguresPage() {
  const { can } = useMeta(); const [days, setDays] = useState(30); const mayView = can('messaging.members') && can('conversation.view');
  const figures = useQuery({ queryKey: ['messaging', 'figures', days], queryFn: () => api<Figures>(`/api/messaging/figures?days=${days}`), enabled: mayView });
  if (!mayView) return <Page cards parts className="msg-ground"><Nothing title="Your role cannot see messaging metrics" /></Page>;
  if (figures.error) return <Page cards parts className="msg-ground"><Nothing title="Messaging metrics could not load" action={<Button onClick={() => void figures.refetch()}>Try again</Button>}>{errorText(figures.error)}</Nothing></Page>;
  const f = figures.data;
  return (
    <Page cards parts className="msg-ground">
      <Head title="Messaging metrics" tab="Messaging metrics" back={can('reports.view') ? { to: '/reports?tab=reports', label: 'Reports' } : undefined} actions={<Segmented aria-label="Period" options={PERIODS} value={days} onChange={setDays} />} />
      {!f ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <div className="msg-figures">
          <div><Panel title="Replies"><Lines of={answers(f)} /></Panel><Panel title="Opt-outs"><Lines of={optOuts(f)} /></Panel></div>
          <div>
            <Panel title="Texts"><Lines of={texts(f)} /></Panel>
            <Panel title="Why texts were blocked">
              {f.blocked_reasons.length ? <><ul className="msg-reason-counts l-list">{f.blocked_reasons.map((r) => <li key={r.reason}><strong>{r.n}</strong><span>{r.reason}</span></li>)}</ul><p className="l-quiet l-small">A text can be blocked for more than one reason. Conversations with a sensitive tag are not counted.</p></> : <Nothing title="No blocked texts">Conversations with a sensitive tag are not counted.</Nothing>}
            </Panel>
          </div>
        </div>
      )}
    </Page>
  );
}
