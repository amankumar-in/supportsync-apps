// "Could not load" is never shown as "nothing there". When something an open page needs could not be loaded and the page itself says nothing, one notice says so and
// offers to try again. Pages with their own message keep it. Mounted once, around everything a signed-in person sees (meta.tsx).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useEffect } from 'react';
import { ApiError } from './api';

const KEY = 'load-failures';
/** Closed to this person (403) or gone (404) is an answer, not a failure; 401 leads to sign-in by itself. The AI service being away is said, in calm words,
 *  by every part that asks the AI (`ai_away`): the rest of the page is whole, so no red line stands above it. */
const failed = (e: unknown) => !(e instanceof ApiError) || (e.code !== 'ai_away' && (e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500 || e.status === 400));
export function LoadFailures() {
  const client = useQueryClient(); const { notification } = App.useApp();
  useEffect(() => {
    let timer: number | undefined; let shown = false;
    const lost = () => client.getQueryCache().getAll().filter((q) => q.getObserversCount() > 0 && q.state.status === 'error' && q.state.data === undefined && failed(q.state.error));
    const look = () => {
      const said = document.querySelector('main .ant-alert-error, main .ant-result-warning, main .ant-result-error, .ant-drawer .ant-alert-error, .ant-modal .ant-alert-error') !== null; const list = lost();
      if (!list.length || said) { if (shown) notification.destroy(KEY); shown = false; return; }
      if (shown) return; shown = true;
      notification.error({ key: KEY, duration: 0, title: 'Part of this page could not be loaded', onClose: () => { shown = false; }, actions: <Button size="small" onClick={() => { notification.destroy(KEY); shown = false; for (const q of lost()) void q.fetch(); }}>Retry</Button> });
    };
    // Looked at a moment later, once the page has had the time to say it itself.
    const stop = client.getQueryCache().subscribe(() => { window.clearTimeout(timer); timer = window.setTimeout(look, 600); });
    return () => { stop(); window.clearTimeout(timer); notification.destroy(KEY); };
  }, [client, notification]);
  return null;
}
