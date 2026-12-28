// "How this is counted" for a report or a dashboard tile: what each figure counts, what it is out of, where its rule comes from and what is left out.
// Precedent: Looker's field descriptions and Tableau's data guide.
import { Button, Drawer, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { Facts, Nothing, Section, Status } from '../../ui/Page';
import type { ReportDefinition } from './api';

interface Part { label: string; only: string[] }
/** A count under another name than the records it is made from says both, or "1 Member" beside "Counts: Episodes" reads like two things. */
const counted = (m: { label: string; what: string }) => (m.label !== m.what && m.label.toLowerCase().startsWith('member') ? `${m.label}, one for each of their ${m.what.toLowerCase()}` : m.what);

export interface Counted { id: string; label: string; what: string; only: string[]; top?: Part; out_of?: Part; metric?: { key: string; name: string; version: number; basis: string; basis_label: string; source: string | null; means: string; newer: boolean } }
export interface HowCountedAnswer { records: string; only: string[]; logic: string | null; measures: Counted[]; period: string | null; left_out: string[]; readers: string }

const list = (items: string[]) => (items.length === 1 ? items[0] : <ul className="rp-list">{items.map((x) => <li key={x}>{x}</li>)}</ul>);
const part = (p: Part) => <>{p.label}{p.only.length > 0 && <small className="l-quiet l-block l-small">Only {p.only.join('; ')}</small>}</>;

/** The body, also on the page of a released copy. */
export function HowCountedBody({ how }: { how: HowCountedAnswer }) {
  return (
    <>
      <Facts items={[
        how.measures.length !== 1 && ['Looks at', how.records], how.only.length > 0 && ['Where', list(how.only)], how.logic && ['Filters', how.logic === 'any' ? 'Match any' : `Combined as ${how.logic}`],
        how.period && ['Period', `By ${how.period.toLowerCase()}`], ['Who sees what', how.readers], how.left_out.length > 0 && ['Not counted', list(how.left_out)],
      ]} />
      {how.measures.length === 1 ? <Facts items={[['Counts', counted(how.measures[0]!)], how.measures[0]!.only.length > 0 && ['Where', list(how.measures[0]!.only)], how.measures[0]!.metric && ['Defined by', how.measures[0]!.metric.basis_label], how.measures[0]!.metric?.source && ['Source', how.measures[0]!.metric.source], how.measures[0]!.metric && ['Version', how.measures[0]!.metric.version]]} /> : how.measures.map((m) => (
        <Section key={m.id} title={m.label} extra={m.metric && <Status tone="none">{m.metric.basis_label}</Status>}>
          {m.metric && <p className="rp-means">{m.metric.means}</p>}
          <Facts items={[
            ...(m.top && m.out_of ? [['Counts', part(m.top)] as [string, ReactNode], ['Out of', part(m.out_of)] as [string, ReactNode]] : [['Counts', m.what] as [string, ReactNode]]),
            m.only.length > 0 && ['Where', list(m.only)], m.metric?.source && ['Source', m.metric.source], m.metric && ['Version', m.metric.newer ? `${m.metric.version}, a newer one exists` : m.metric.version],
          ]} />
        </Section>
      ))}
    </>
  );
}

export function HowCounted({ open, onClose, reportId, definition, title }: { open: boolean; onClose: () => void; reportId?: string; definition?: ReportDefinition; title: string }) {
  const how = useQuery({ queryKey: ['reports', 'how-counted', reportId ?? definition], queryFn: () => api<HowCountedAnswer>('/api/reports/how-counted', { json: reportId ? { reportId } : { definition } }), enabled: open, retry: false });
  return (
    <Drawer open={open} onClose={onClose} size={480} title="How this is counted" extra={<Link to="/reports?view=metrics">All definitions</Link>} destroyOnHidden>
      <h3 className="rp-panel-name">{title}</h3>
      {how.isLoading ? <Skeleton active /> : how.data ? <HowCountedBody how={how.data} /> : <Nothing title="Could not load" action={<Button onClick={() => void how.refetch()}>Try again</Button>}>{(how.error as Error | null)?.message}</Nothing>}
    </Drawer>
  );
}

/** A report without a single record says so once, with the filters that are on: a chart, a table and a list that are all empty say it three times. */
export function NoRows({ reportId, things }: { reportId: string; things: string }) {
  const how = useQuery({ queryKey: ['reports', 'how-counted', reportId], queryFn: () => api<HowCountedAnswer>('/api/reports/how-counted', { json: { reportId } }), retry: false });
  return <Nothing title={`No ${things} match`}>{how.data && how.data.only.length > 0 && <span className="l-grid l-g4"><b>Filters in this report</b>{how.data.only.map((x) => <span key={x}>{x}</span>)}</span>}</Nothing>;
}
