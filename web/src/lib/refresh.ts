// After anything is changed, every panel on the page reloads, so none shows what was true before. Requests that only
// read, that save a draft while someone types, or that say who is writing (asked every few seconds) are left out.
// A named action is not judged by its name: the server says in its answer when nothing changed (header `x-unchanged`, api/src/platform/actions.ts, onlyAsks).
import type { QueryClient } from '@tanstack/react-query';

const CHANGED = 'supportsync:changed';
const READS = /\/(query|aggregate|lookup|check|preview|options|read|presence|typing|draft|entries|run|run-widget|test|ecm-summary|signal|heartbeat|preferences|directions|how-counted)$|^\/api\/auth\/|^\/api\/public\/secure-email\/|^\/api\/portal\/recovery\/start$|^\/api\/reports\/schedules\/recipients$/;

export function announceChange(path: string, method: string) {
  const at = path.split('?')[0]!; if (method === 'GET' || (!at.startsWith('/api/actions/') && READS.test(at))) return;
  window.dispatchEvent(new Event(CHANGED));
}

/** Something changed on the server that this tab did not send itself. */
export const announceChanged = () => { window.dispatchEvent(new Event(CHANGED)); };

export function refreshOnChange(client: QueryClient) {
  let timer: number | undefined;
  window.addEventListener(CHANGED, () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void client.invalidateQueries(), 150);
  });
}
