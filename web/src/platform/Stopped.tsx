// The page in place of a page: closed to this person, not there, not loaded, or no connection. What happened, whom to ask, and one next step.
// An error number stands here when the server gave one, so that support can look it up. Precedent: the error pages of Stripe and Linear.
import { Button, Result } from 'antd';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, isMissing } from '../lib/api';
import { MAY_BE_DELETED, useAskAdmin } from './denied';

type Kind = 'refused' | 'missing' | 'failed' | 'offline';
interface Props {
  kind?: Kind; /** What went wrong, when it came from the server: decides the kind and brings the sentence. */ error?: unknown;
  title?: ReactNode; why?: ReactNode;
  /** The one next step. Without it: home, or trying again. */ to?: { path: string; label: string }; onRetry?: () => void;
}
const kindOf = (error: unknown): Kind => { const status = error instanceof ApiError ? error.status : null; return status === 403 ? 'refused' : isMissing(error) ? 'missing' : status === 0 || !navigator.onLine ? 'offline' : 'failed'; };
const LOOK = { refused: '403', missing: '404', failed: 'warning', offline: 'warning' } as const;

/** For pages that know who is an administrator here. */
export function Stopped(props: Props) { return <StoppedPage {...props} ask={useAskAdmin()} />; }

/** The same page where no agency is open: SupportSync's own console and public pages. */
export function StoppedPage({ kind, error, title, why, to, onRetry, ask }: Props & { ask?: string }) {
  const k = kind ?? kindOf(error); const retry = useRef(onRetry); useEffect(() => { retry.current = onRetry; });
  // Without a connection the page waits and loads by itself.
  useEffect(() => { if (k !== 'offline') return undefined; const again = () => (retry.current ? retry.current() : window.location.reload()); window.addEventListener('online', again); return () => window.removeEventListener('online', again); }, [k]);
  const words: Record<Kind, [string, ReactNode]> = {
    refused: ['You do not have access to this page', ask], missing: ['Page not found', MAY_BE_DELETED],
    failed: ['This page did not load', error instanceof Error ? error.message : 'Try again in a moment.'], offline: ['No internet connection', 'The page loads by itself when you are back online.'],
  };
  const again = (k === 'failed' || k === 'offline') && <Button type="primary" onClick={() => (onRetry ? onRetry() : window.location.reload())}>Try again</Button>; const place = to ?? { path: '/', label: 'Home' };
  return <Result status={LOOK[k]} title={title ?? words[k][0]} subTitle={why ?? words[k][1]} extra={again || <Link to={place.path}><Button type="primary">{place.label}</Button></Link>} />;
}
