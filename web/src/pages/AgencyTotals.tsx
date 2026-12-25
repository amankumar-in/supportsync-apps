// The executive director's Home begins with the agency's totals (api modules/home/agency-totals.ts). No names; a small number reads “Not shown”.
// Precedent: the overview of Stripe's and Mercury's Home: a few figures, each opening what it is made of.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Panel } from '../ui/Page';

interface Total { key: string; label: string; value: number | null; by: string; parts: Array<{ label: string; value: number | null }>; under?: number }
const said = (v: number | null) => (v === null ? 'Not shown' : formatNumber(v));

const useTotals = () => {
  const { meta, can } = useMeta(); const director = (meta.role.based_on ?? meta.role.key) === 'executive_director' && can('reports.view');
  return { director, q: useQuery({ queryKey: ['home', 'agency-totals'], queryFn: () => api<{ totals: Total[] }>('/api/home/agency-totals'), enabled: director }) };
};
const PRESSING = ['late', 'unpaid'];
const counted = (t: Total | undefined) => (!t ? null : t.value ? formatNumber(t.value) : t.under ? `Under ${t.under}` : null);

/** The director's greeting names what is worst in the agency: what is late, in red, then what is not paid. Null for everybody else and where nothing presses; '' in `late` while it is not known. */
export function useAgencyWorst(): { late: string; rest: string } | null {
  const { director, q } = useTotals(); if (!director) return null; if (!q.data) return { late: '', rest: '' };
  const late = counted(q.data.totals.find((t) => t.key === 'late')); const unpaid = counted(q.data.totals.find((t) => t.key === 'unpaid'));
  return late || unpaid ? { late: late ? `${late} tasks in the agency are late.` : '', rest: unpaid ? `${unpaid} claims are not paid.` : '' } : null;
}

/** What presses (`part` "attention"), with the way to all of it, or the rest of the agency's figures. */
export function AgencyTotals({ part }: { part: 'attention' | 'agency' }) {
  const { can } = useMeta(); const { director, q } = useTotals();
  const [open, setOpen] = useState<string | null>(null);
  if (!director) return null;
  if (part === 'agency' && (q.isPending || q.error || !q.data)) return null;
  if (q.isPending) return <Panel title="Your agency"><Skeleton active title={false} paragraph={{ rows: 6 }} /></Panel>;
  if (q.error || !q.data) return <Panel title="Your agency"><Alert type="error" showIcon title="The totals could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} /></Panel>;
  const row = (t: Total) => (
    <div key={t.key} className={open === t.key ? 'mw-item hm-figure is-open' : 'mw-item hm-figure'}>
      <button type="button" aria-expanded={open === t.key} onClick={() => setOpen(open === t.key ? null : t.key)}>
        <span className="dy-what"><span>{t.label}</span></span>
        <span className={t.key === 'late' && t.value !== 0 ? 'dy-date hm-total hm-bad' : 'dy-date hm-total'}>{t.under ? `Under ${t.under}` : said(t.value)}</span>
        <Icon name={open === t.key ? 'up' : 'down'} size={12} />
      </button>
      {open === t.key && (
        <div className="mw-details">
          <span>{t.by}</span>
          {t.parts.length ? <dl className="hm-facts">{t.parts.map((p) => <div key={p.label}><dt>{p.label}</dt><dd>{said(p.value)}</dd></div>)}</dl> : <span>None</span>}
          {t.parts.some((p) => p.value === null) && <span>Small numbers are not shown, and some beside them, so that nobody can be picked out.</span>}
        </div>
      )}
    </div>
  );
  const pressing = q.data.totals.filter((t) => PRESSING.includes(t.key) && t.value !== 0);
  if (part === 'agency') return <Panel title="Your agency" flush>{q.data.totals.filter((t) => !pressing.includes(t)).map(row)}</Panel>;
  if (!pressing.length) return null;
  const all = [pressing.some((t) => t.key === 'late') && can('task.view') ? { to: '/tasks', label: 'All tasks' } : null, pressing.some((t) => t.key === 'unpaid') && can('claim.view') ? { to: '/billing/claims', label: 'All claims' } : null].filter((x) => x !== null);
  return (
    <Panel title="Needs attention" flush>
      {pressing.map(row)}
      {all.length > 0 && <p className="mw-all">{all.map((x, i) => <Fragment key={x.to}>{i > 0 && ' · '}<Link to={x.to}>{x.label}</Link></Fragment>)}</p>}
    </Panel>
  );
}
