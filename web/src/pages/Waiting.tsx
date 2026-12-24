// What waits for a person whose work comes from several lists: one line per kind with its count, late work in red (api modules/home/waiting.ts).
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { act } from '../modules/cards/data';
import { Nothing, Section } from '../ui/Page';
import '../styles/home.css';

interface Line { key: string; label: string; count: number; late: number; to: string }
/** `only`: beside the work of a role. Then a kind of work without anything in it is left out, and `not` names what the page shows by itself. */
export function Waiting({ only = false, not = [] }: { only?: boolean; not?: string[] }) {
  const q = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => act<{ lines: Line[] }>('get_waiting_work', {}), refetchInterval: 120_000 });
  if (q.isPending) return only ? null : <Skeleton active paragraph={{ rows: 6 }} />;
  if (q.error || !q.data) return <Nothing title="Couldn’t load your pending items" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  // A role without any of these lists has its schedule and its tasks above.
  // An empty queue is left out: a row that says 0 is nothing to do, and six of them hid the two that had work.
  const lines = q.data.lines.filter((l) => !not.includes(l.key) && l.count > 0); if (!lines.length) return only ? null : <Section title="Waiting for you" className="hm-below"><p className="dy-none">Nothing is waiting for you</p></Section>;
  return (
    <Section title="Waiting for you" className="hm-below">
      <ul className="hm-counts">{lines.map((l) => <li key={l.key}><Link to={l.to} className={l.late ? 'is-late' : l.count ? undefined : 'is-none'}><span>{l.label}{l.late > 0 && <small>{l.late} late</small>}</span><b>{l.count}</b></Link></li>)}</ul>
    </Section>
  );
}
