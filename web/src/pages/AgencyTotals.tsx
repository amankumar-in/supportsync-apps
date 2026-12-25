// The executive director's Home begins with the agency's totals (api modules/home/agency-totals.ts). No names; a small number reads “Not shown”.
// Precedent: the overview of Stripe's and Mercury's Home: a few figures, each opening what it is made of.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Panel } from '../ui/Page';

interface Total { key: string; label: string; value: number | null; by: string; parts: Array<{ label: string; value: number | null }>; under?: number }
const said = (v: number | null) => (v === null ? 'Not shown' : formatNumber(v));

export function AgencyTotals() {
  const { meta, can } = useMeta(); const director = (meta.role.based_on ?? meta.role.key) === 'executive_director' && can('reports.view');
  const q = useQuery({ queryKey: ['home', 'agency-totals'], queryFn: () => api<{ totals: Total[] }>('/api/home/agency-totals'), enabled: director });
  const [open, setOpen] = useState<string | null>(null);
  if (!director) return null;
  return (
    <Panel title="Your agency" flush>
      {q.isPending ? <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 6 }} /></div>
        : q.error || !q.data ? <div className="mw-pad"><Alert type="error" showIcon title="The totals could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} /></div>
          : q.data.totals.map((t) => (
            <div key={t.key} className={open === t.key ? 'mw-item is-open' : 'mw-item'}>
              <button type="button" aria-expanded={open === t.key} onClick={() => setOpen(open === t.key ? null : t.key)}>
                                <span className="dy-what"><span>{t.label}</span></span>
                <span className="dy-date hm-total">{t.under ? `Under ${t.under}` : said(t.value)}</span>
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
          ))}
    </Panel>
  );
}
