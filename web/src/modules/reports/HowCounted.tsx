// "How this is counted" for a report or a dashboard tile: what each figure counts, what it is out of, where its rule comes from and what is left out.
// Precedent: Looker's field descriptions and Tableau's data guide.
import { Button, Drawer, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { Nothing, Section, Status } from '../../ui/Page';
import type { ReportDefinition } from './api';

interface Part { label: string; only: string[] }
/** A count under another name than the records it is made from says both, or "1 Member" beside "Counts: Episodes" reads like two things. */
const counted = (m: { label: string; what: string }) => (m.label !== m.what && m.label.toLowerCase().startsWith('member') && !m.what.startsWith('Member') ? `${m.what}. A member with two ${m.what.toLowerCase()} is counted twice.` : m.what);

export interface Counted { id: string; label: string; what: string; only: string[]; top?: Part; out_of?: Part; metric?: { key: string; name: string; version: number; basis: string; basis_label: string; source: string | null; means: string; newer: boolean } }
export interface HowCountedAnswer { records: string; only: string[]; logic: string | null; measures: Counted[]; period: string | null; left_out: string[]; readers: string }

const list = (items: string[]) => (items.length === 1 ? items[0] : <ul className="rp-list">{items.map((x) => <li key={x}>{x}</li>)}</ul>);
const part = (p: Part) => <>{p.label}{p.only.length > 0 && <small className="l-quiet l-block l-small">Only {p.only.join('; ')}</small>}</>;

/** A heading over plain lines: a column of labels beside values reads like a query and squeezes the words. */
const Said = ({ head, children }: { head: string; children: ReactNode }) => <div className="l-grid l-g8 ss-gap-bottom"><b>{head}</b><div>{children}</div></div>;

/** The body, also on the page of a released copy. */
export function HowCountedBody({ how, said }: { how: HowCountedAnswer; /** What it counts stands above already, in words. */ said?: boolean }) {
  const one = how.measures.length === 1 ? how.measures[0]! : null; const only = [...new Set([...how.only, ...(one?.only ?? [])])];
  const metric = one?.metric; const by = metric && `Defined by ${metric.basis_label}, version ${metric.version}.`;
  return (
    <>
      {one ? (!said && <Said head="What is counted">{counted(one)}</Said>) : <Said head="Looks at">{how.records}</Said>}
      {only.length > (said ? 1 : 0) && <Said head="Only records where">{list(only)}</Said>}
      {how.logic && <p>{how.logic === 'any' ? 'A record needs to match one of these.' : `These are combined as ${how.logic}.`}</p>}
      {how.period && <Said head="Period">By {how.period.toLowerCase()}</Said>}
      {how.left_out.length > 0 && <Said head="Not counted">{list(how.left_out)}</Said>}
      {!one && how.measures.map((m) => (
        <Section key={m.id} title={m.label} extra={m.metric && <Status tone="none">{m.metric.basis_label}</Status>}>
          {m.metric && <p className="rp-means">{m.metric.means}</p>}
          <Said head="Counts">{m.top ? part(m.top) : m.what}</Said>
          {m.out_of && <Said head="Out of">{part(m.out_of)}</Said>}
          {m.only.length > 0 && <Said head="Only records where">{list(m.only)}</Said>}
          {m.metric && <p className="l-quiet l-small">{m.metric.source ? `Source: ${m.metric.source}. ` : ''}Version {m.metric.version}{m.metric.newer ? ', a newer one exists' : ''}.</p>}
        </Section>
      ))}
      {(metric?.source || by) && <p className="l-quiet l-small">{metric?.source && `Source: ${metric.source}. `}{by}</p>}
      <p className="l-quiet l-small">{how.readers}.</p>
    </>
  );
}

export function HowCounted({ open, onClose, reportId, definition, title }: { open: boolean; onClose: () => void; reportId?: string; definition?: ReportDefinition; title: string }) {
  const how = useQuery({ queryKey: ['reports', 'how-counted', reportId ?? definition], queryFn: () => api<HowCountedAnswer>('/api/reports/how-counted', { json: reportId ? { reportId } : { definition } }), enabled: open, retry: false });
  return (
    <Drawer open={open} onClose={onClose} size={480} title="How this is counted" extra={<Link to="/reports?view=metrics">All definitions</Link>} destroyOnHidden>
      {title && <h3 className="rp-panel-name">{title}</h3>}
      {how.isLoading ? <Skeleton active /> : how.data ? <HowCountedBody how={how.data} /> : <Nothing title="Could not load" action={<Button onClick={() => void how.refetch()}>Try again</Button>}>{(how.error as Error | null)?.message}</Nothing>}
    </Drawer>
  );
}

/** A report without a single record says so once, with the filters that are on: a chart, a table and a list that are all empty say it three times. */
export function NoRows({ reportId, things }: { reportId: string; things: string }) {
  const how = useQuery({ queryKey: ['reports', 'how-counted', reportId], queryFn: () => api<HowCountedAnswer>('/api/reports/how-counted', { json: { reportId } }), retry: false });
  return <Nothing title={`No ${things} match`}>{how.data && how.data.only.length > 0 && <span className="l-grid l-g4"><b>Filters in this report</b>{how.data.only.map((x) => <span key={x}>{x}</span>)}</span>}</Nothing>;
}
