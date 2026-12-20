// Small shared pieces every console screen uses, so loading, empty and error states look the same everywhere.
import { Alert, Button, Empty, Result, Spin, Typography } from 'antd';
import type { ReactNode } from 'react';
import { ApiError, errorText } from './api';

export function PageHead({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="pc-page-head">
      <div className="pc-page-head-text">
        <Typography.Title level={3} className="pc-page-title">{title}</Typography.Title>
        {subtitle && <Typography.Text type="secondary">{subtitle}</Typography.Text>}
      </div>
      {actions && <div className="pc-page-actions">{actions}</div>}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="pc-center" role="status" aria-live="polite"><Spin size="large" /><span className="ss-sr-only">{label}</span></div>;
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const forbidden = error instanceof ApiError && error.status === 403;
  return <Result status={forbidden ? '403' : 'warning'} title={forbidden ? 'You cannot open this' : 'This did not load'} subTitle={errorText(error)} extra={onRetry && !forbidden ? <Button type="primary" onClick={onRetry}>Try again</Button> : undefined} />;
}

export function Nothing({ text, action }: { text: ReactNode; action?: ReactNode }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text}>{action}</Empty>;
}

export function Problem({ error }: { error: unknown }) {
  return error ? <Alert type="error" showIcon title={errorText(error)} className="ss-gap-bottom" /> : null;
}

/** Wraps a query result: shows the loading, error or empty state, otherwise the children. */
export function QueryState<T>({ query, children, empty }: { query: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown }; children: (data: T) => ReactNode; empty?: (data: T) => ReactNode | null }) {
  if (query.isLoading) return <Loading />;
  if (query.error || query.data === undefined) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  const blank = empty?.(query.data);
  return <>{blank ?? children(query.data)}</>;
}
