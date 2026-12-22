// Small shared pieces every console screen uses, so loading, empty and error states look the same everywhere.
import { Alert, Button, Result, Spin, Typography } from 'antd';
import type { ReactNode } from 'react';
import { ApiError, errorText } from './api';

export function PageHead({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ss-page-head">
      <div>
        <Typography.Title level={3} className="ss-page-title">{title}</Typography.Title>
        {subtitle && <Typography.Text type="secondary">{subtitle}</Typography.Text>}
      </div>
      {actions}
    </header>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="ss-center-block" role="status" aria-live="polite"><Spin size="large" /><span className="ss-sr-only">{label}</span></div>;
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const forbidden = error instanceof ApiError && error.status === 403;
  return <Result status={forbidden ? '403' : 'warning'} title={forbidden ? 'You can’t open this page' : 'This page did not load'} subTitle={errorText(error)} extra={onRetry && !forbidden ? <Button type="primary" onClick={onRetry}>Try again</Button> : undefined} />;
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
