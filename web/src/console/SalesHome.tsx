// Sales in the console, before any of its pages: who comes here is asked of the server first, and the server opens it (api/src/modules/platform-console/sales/door.ts).
// Whoever may not work in sales goes on to the page of the console that is theirs. Precedent: Shopify's Partner Dashboard, which has its own sales pages beside the stores.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { SALES, salesCompany } from '../lib/sales-home';
import { StoppedPage } from '../platform/Stopped';
import { capi, useOperator, type OperatorMe } from './api';
import { LoadError, Loading } from './bits';
import { useSave } from './useSave';

const Operator = createContext<OperatorMe | null>(null);
/** The Operator at work in Sales, or null in an agency's app. */
export const useSalesOperator = (): OperatorMe | null => useContext(Operator);

function Leave({ to }: { to: string }) { useEffect(() => { window.location.replace(to); }, [to]); return <Loading />; }

export function SalesHome({ children }: { children: ReactNode }) {
  const me = useOperator(); const client = useQueryClient(); const { save, busy, problem } = useSave();
  const o = me.data; const may = Boolean(o && !o.scopeAgencyId && o.keys.includes('sales.work')); const ready = may && !o!.twoStep.missing;
  const opened = useQuery({ queryKey: ['sales-open'], enabled: ready && Boolean(o!.company), retry: false, staleTime: Infinity, refetchOnMount: false, queryFn: async () => { const { id } = await capi<{ id: string }>('/api/console/sales/open', { json: {} }); salesCompany.set(id); return id; } });
  if (me.isLoading) return <Loading />;
  if (!o) return <div className="ss-center-screen"><LoadError error={me.error} /></div>;
  if (o.twoStep.missing) return <Leave to={`/sign-in/confirm?next=${encodeURIComponent(window.location.pathname + window.location.search)}`} />;
  if (!may) return <Leave to="/console" />;
  if (!o.company) return <div className="ss-center-screen"><StoppedPage kind="missing" title="Sales is not set up yet" why={o.keys.includes('sales.settings') ? 'This makes the pipeline, its stages and the demo page.' : 'A sales manager sets it up.'} to={{ path: '/console', label: 'Home' }} />
    {o.keys.includes('sales.settings') && <Button loading={busy} onClick={() => void save('/api/console/company', 'POST', {}, '').then((made) => { if (made) void client.invalidateQueries({ queryKey: ['console', 'me'] }); })}>Set up Sales</Button>}{problem && <p role="alert">{problem}</p>}</div>;
  if (opened.error) return <div className="ss-center-screen"><LoadError error={opened.error} /></div>;
  if (!opened.data || salesCompany.get() !== opened.data) return <Loading />;
  return <Operator value={o}>{children}</Operator>;
}
/** An older address of a sales page, at the agency app: the same page in Sales. */
export const ToSales = ({ path }: { path: string }) => <Leave to={`${SALES}${path === '/' ? '' : path}`} />;
