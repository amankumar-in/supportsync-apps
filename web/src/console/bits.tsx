// Small shared pieces every console screen uses, so loading, empty and error states look the same everywhere.
import { StoppedPage } from '../platform/Stopped';
import { Alert, Spin } from 'antd';
import type { ReactNode } from 'react';
import { Head } from '../ui/Page';
import { errorText } from './api';

/** The head of a console page. `subtitle` is one line about the thing itself, never about the feature. */
export const PageHead = ({ title, status, subtitle, actions, back }: { title: ReactNode; status?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) => <Head title={title} status={status} about={subtitle} actions={actions} back={back} />;

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="ss-center-block" role="status" aria-live="polite"><Spin size="large" /><span className="ss-sr-only">{label}</span></div>;
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <StoppedPage error={error} ask={errorText(error)} to={{ path: '/console', label: 'Agencies' }} onRetry={onRetry} />;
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
