// What waits for a person whose work comes from several lists: one line per kind with its count, late work in red (api modules/home/waiting.ts).
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { act } from '../modules/cards/data';
import { Nothing, Section } from '../ui/Page';
import '../styles/home.css';

interface Line { key: string; label: string; count: number; late: number; to: string }
export function Waiting() {
  const q = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => act<{ lines: Line[] }>('get_waiting_work', {}), refetchInterval: 120_000 });
  if (q.isPending) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (q.error || !q.data) return <Nothing title="What waits for you could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  // A role without any of these lists has its schedule and its tasks above.
  if (!q.data.lines.length) return null;
  return (
    <Section title="Waiting for you" className="hm-below">
      <ul className="hm-counts">{q.data.lines.map((l) => <li key={l.key}><Link to={l.to} className={l.late ? 'is-late' : l.count ? undefined : 'is-none'}><span>{l.label}{l.late > 0 && <small>{l.late} late</small>}</span><b>{l.count}</b></Link></li>)}</ul>
    </Section>
  );
}
