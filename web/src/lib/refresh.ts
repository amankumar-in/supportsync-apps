// After anything is changed, every panel on the page reloads, so none shows what was true before. Requests that only
// read, that save a draft while someone types, or that say who is writing (asked every few seconds) are left out.
// A named action is not judged by its name: the server says in its answer when nothing changed (header `x-unchanged`, api/src/platform/actions.ts, onlyAsks).
import type { QueryClient } from '@tanstack/react-query';

const CHANGED = 'supportsync:changed';
/** This tab saved something itself: what was typed is no longer only on the screen (ui/antd.tsx, 8). */
export const SAVED = 'supportsync:saved';
/** After a change, everything on the page was read again and nothing is still on its way. */
export const SHOWN = 'supportsync:shown';
/** A change did not go through. */
export const REFUSED = 'supportsync:refused';
let sending = 0;
export const changeSent = (by: 1 | -1) => { sending += by; };
const READS = /\/(query|aggregate|lookup|check|preview|options|read|presence|typing|draft|entries|run|run-widget|test|ecm-summary|signal|heartbeat|preferences|directions|how-counted|conflicts|free-busy|search|find-time|calendar\/settings)$|^\/api\/auth\/|^\/api\/public\/secure-email\/|^\/api\/portal\/recovery\/start$|^\/api\/reports\/schedules\/recipients$/;

// What a panel asks to fill itself (`useQuery`) is a question, also when it is sent as a POST. Without this its own answer would reload the page, which asks again, without end.
let filling = false;
/** Whether a request made now fills a panel. `api` reads it before its first wait: the mark stands only while the question is being sent. */
export const fillsPanel = () => filling;

export function announceChange(path: string, method: string) {
  const at = path.split('?')[0]!; if (method === 'GET' || (!at.startsWith('/api/actions/') && READS.test(at))) return;
  window.dispatchEvent(new Event(SAVED)); window.dispatchEvent(new Event(CHANGED));
}

/** Something changed on the server that this tab did not send itself. */
export const announceChanged = () => { window.dispatchEvent(new Event(CHANGED)); };

export function refreshOnChange(client: QueryClient) {
  const defaults = client.defaultQueryOptions.bind(client);
  client.defaultQueryOptions = ((options: Parameters<typeof defaults>[0]) => {
    const all = defaults(options); const ask = all.queryFn; if (all === options || typeof ask !== 'function') return all;
    return { ...all, queryFn: (context: Parameters<typeof ask>[0]) => { const before = filling; filling = true; try { return ask(context); } finally { filling = before; } } };
  }) as typeof client.defaultQueryOptions;
  let timer: number | undefined;
  window.addEventListener(CHANGED, () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void client.invalidateQueries().then(() => { if (!sending) window.dispatchEvent(new Event(SHOWN)); }), 150);
  });
}
