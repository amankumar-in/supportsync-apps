// Small shared pieces every console screen uses, so loading, empty and error states look the same everywhere.
import { StoppedPage } from '../platform/Stopped';
import { Alert, Input, Spin } from 'antd';
import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NameSlot } from '../ui/Frame';
import { Icon } from '../ui/Icon';
import { FilterLines, ViewSwitch } from '../ui/ListBar';
import { Head, Panel } from '../ui/Page';
import { useSize } from '../ui/size';
import { errorText } from './api';
import '../styles/member-list.css';

export { Standing as Status } from '../ui/Page';

/** The head of a console page. `subtitle` is one line about the thing itself, never about the feature. */
export const PageHead = ({ title, status, subtitle, actions, back }: { title: ReactNode; status?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) => <Head title={title} status={status} about={subtitle} actions={actions} back={back} />;

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="ss-center-block" role="status" aria-live="polite"><Spin size="large" /><span className="ss-sr-only">{label}</span></div>;
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <StoppedPage error={error} ask={errorText(error)} to={{ path: '/console/today', label: 'Home' }} onRetry={onRetry} />;
}

export function Problem({ error }: { error: unknown }) {
  return error ? <Alert type="error" showIcon title={typeof error === 'string' ? error : errorText(error)} className="ss-gap-bottom" /> : null;
}

/** Wraps a query result: shows the loading or error state, otherwise the children. */
export function QueryState<T>({ query, children }: { query: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown }; children: (data: T) => ReactNode }) {
  if (query.isLoading) return <Loading />;
  if (query.error || query.data === undefined) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children(query.data)}</>;
}

/** The name of a list without views: on a phone it stands in the top bar with its count, as the view of every other list does. */
export function ListName({ name, count }: { name: string; count?: number }) {
  return useContext(NameSlot) ? <ViewSwitch views={[{ key: 'all', name, count }]} value="all" /> : null;
}

/** A list of the console on its white card, after the lists of members (styles/member-list.css): one line with the search and what narrows it, then the rows.
 *  `narrow` are the choices, each with its name: on a phone they stand behind Filter. */
export function ListCard({ children, search, narrow = [], extra }: { children: ReactNode; search?: { what: string; value: string; onChange: (text: string) => void }; narrow?: Array<{ label: string; set: boolean; children: ReactNode }>; extra?: ReactNode }) {
  const phone = useSize() === 'phone'; const name = useContext(NameSlot); const filter = narrow.length > 0 && (phone ? <FilterLines set={narrow.filter((n) => n.set).length} lines={narrow} /> : narrow.map((n) => <span key={n.label}>{n.children}</span>));
  const up = Boolean(phone && name && !search && !extra); const bar = search || (filter && !up) || extra; // A filter alone goes up beside the name of the list, so the first row stands high.
  return (
    <Panel className="lk-card">
      {up && filter && createPortal(filter, name!)}
      {bar && <div className="ss-list-toolbar lk-bar">
        {search && <Input className="lk-search" allowClear prefix={<Icon name="search" />} placeholder={search.what} aria-label={`Search: ${search.what}`} value={search.value} onChange={(e) => search.onChange(e.target.value)} />}
        {filter}
        {extra}
      </div>}
      {children}
    </Panel>
  );
}
