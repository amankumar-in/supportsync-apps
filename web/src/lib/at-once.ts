// A changed value of a record stands on the screen the moment it is chosen: in the list, on the page and in the panel beside it. When the
// server refuses the change, the earlier value comes back, and the screen that asked says why. Precedent: Linear.
// A linked person or record waits for the server, because only the server knows its name, and so does whatever is worked out from the change.
import type { QueryClient, QueryKey } from '@tanstack/react-query';

type Row = Record<string, unknown>;
const RECORD = /^\/api\/o\/[a-z0-9_]+\/([0-9a-f-]{36})$/; const plain = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const simple = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
let kept: QueryClient | undefined;
export const showChangesAtOnce = (client: QueryClient) => { kept = client; };

/** The same data with the fields of one record exchanged. What did not change stays the same object, so nothing else is drawn again. */
function exchange(data: unknown, id: string, change: (row: Row) => Row): unknown {
  if (Array.isArray(data)) { let other = false; const next = data.map((v) => { const n = exchange(v, id, change); if (n !== v) other = true; return n; }); return other ? next : data; }
  if (!plain(data)) return data;
  let next = data; for (const [key, v] of Object.entries(data)) if (typeof v === 'object' && v !== null) { const n = exchange(v, id, change); if (n !== v) next = { ...next, [key]: n }; }
  return next.id === id ? change(next) : next;
}

const nothing = () => undefined;
/** Shows a change that is on its way to the server. Returns what takes it back. */
export function showAtOnce(path: string, method: string, json: unknown): () => void {
  const id = method === 'PATCH' ? RECORD.exec(path)?.[1] : undefined; const client = kept; if (!id || !client || !plain(json)) return nothing;
  const values = Object.entries(json).filter(([, v]) => simple(v)); if (!values.length) return nothing;
  const before: Array<[QueryKey, Array<[string, unknown, unknown]>]> = [];
  const put = (key: QueryKey, change: (row: Row) => Row) => { const query = client.getQueryCache().find({ queryKey: key, exact: true }); const data = query?.state.data; if (data === undefined) return; const next = exchange(data, id, change); if (next !== data) client.setQueryData(key, next, { updatedAt: query!.state.dataUpdatedAt }); };
  for (const query of client.getQueryCache().getAll()) {
    const were: Array<[string, unknown, unknown]> = [];
    put(query.queryKey, (row) => {
      const named = plain(row._labels) ? row._labels : {}; const mine = values.filter(([key, v]) => key in row && simple(row[key]) && row[key] !== v && !(key in named) && !key.endsWith('_id')); if (!mine.length) return row;
      were.push(...mine.map(([key, v]): [string, unknown, unknown] => [key, row[key], v])); return { ...row, ...Object.fromEntries(mine) };
    });
    if (were.length) before.push([query.queryKey, were]);
  }
  // Only what still shows this change goes back: a newer answer of the server, or a second change, stays.
  return () => { for (const [key, were] of before) put(key, (row) => { const back = were.filter(([field, , v]) => row[field] === v); return back.length ? { ...row, ...Object.fromEntries(back.map(([field, was]) => [field, was])) } : row; }); };
}
