// A card's button. The request comes from the server, and this browser sends it with the person's own session: what they typed, chose or got back
// stays here. The assistant hears only that it was done, and the ids the card names in `tell`.
import { api, download } from '../../lib/api';
import { saveCsv, saveText } from '../billing/shared';
import { pushOff, pushOn } from '../../lib/push';

export interface Ask { key: string; label: string; kind: 'secret' | 'text' | 'long' | 'date' | 'choice' | 'check' | 'file'; options?: Array<[string | boolean, string]>; optional?: true; accept?: string; max?: number; many?: true; local?: true; clears?: true; value?: string }
export interface CardSpec { does: 'file' | 'link' | 'sign' | 'decide' | 'upload' | 'secret' | 'go'; button: string; asks?: Ask[]; show?: Array<{ key: string | string[]; label: string; kind: 'link' | 'code' | 'text'; before?: string }>; tell?: string[]; send?: 'form' | 'raw' | 'text'; go?: string; browser?: 'push_on' | 'push_off' | 'calendar_account' | 'table'; save?: { name?: string; text: string }; note?: string }
export type Answer = string | boolean | File[] | undefined;
export interface Shown { label: string; value: string; kind: 'link' | 'code' | 'text' }
export interface Ran { shown: Shown[]; told: Record<string, unknown>; /** An address that opens now. */ to?: string }
interface Taken { method: string; url: string; body?: Record<string, unknown> }

/** Whether the person gave everything the card needs. */
export const complete = (asks: Ask[], given: Record<string, Answer>) => asks.every((a) => a.optional || (a.kind === 'check' ? given[a.key] === true : a.kind === 'file' ? (given[a.key] as File[] | undefined)?.length : a.kind === 'choice' ? given[a.key] !== undefined : String(given[a.key] ?? '').trim()));

const at = (body: unknown, key: string): unknown => key.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), body);
const put = (body: Record<string, unknown>, key: string, value: unknown) => { const [first, ...rest] = key.split('.') as [string, ...string[]]; if (!rest.length) { body[first] = value; return; } const inner = { ...(body[first] as Record<string, unknown> | undefined) }; put(inner, rest.join('.'), value); body[first] = inner; };
const plain = (k: string) => { const t = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
/** A short answer in words: what a check of a file or a photo found. Ids and lists of rows are left out. */
const facts = (v: unknown): Shown[] => Object.entries((v ?? {}) as Record<string, unknown>).flatMap(([k, x]): Shown[] => (x === null || x === '' || /(^|_)id$|Id$/.test(k) ? [] : typeof x === 'object' ? (Array.isArray(x) ? (x.length && x.every((y) => typeof y !== 'object') ? [{ label: plain(k), value: x.join(', '), kind: 'text' }] : [{ label: plain(k), value: String(x.length), kind: 'text' }]) : facts(x)) : [{ label: plain(k), value: typeof x === 'boolean' ? (x ? 'Yes' : 'No') : String(x), kind: 'text' }])).slice(0, 14);
const full = (address: string) => (address.startsWith('/') ? `${window.location.origin}${address}` : address);

async function send(t: Taken, card: CardSpec, given: Record<string, Answer>): Promise<unknown> {
  const asks = (card.asks ?? []).filter((a) => !a.local); const body: Record<string, unknown> = { ...t.body }; const files: Array<[string, File]> = [];
  for (const a of asks) {
    const v = given[a.key]; if (a.kind === 'file') { (v as File[] | undefined)?.forEach((f, i) => files.push([a.many ? `${a.key}${i + 1}` : a.key, f])); continue; }
    if (v !== undefined && v !== '') put(body, a.key, typeof v === 'string' && a.kind !== 'secret' ? v.trim() : v); else if (a.clears) put(body, a.key, null);
  }
  if (card.send === 'text') { const [key, file] = files[0]!; const words = await file.text(); let read: unknown = words; if (/\.json$/i.test(file.name)) { try { const all = JSON.parse(words) as { definition?: unknown }; read = all.definition ?? all; } catch { throw new Error('This is not a form file. Choose a file saved with Export.'); } } return api(t.url, { method: t.method, json: { ...body, [key]: read } }); }
  if (card.send === 'raw') { const file = files[0]![1]; const url = new URL(t.url, window.location.origin); if (!url.searchParams.has('name')) url.searchParams.set('name', file.name); return api(`${url.pathname}${url.search}`, { method: t.method, body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } }); }
  if (files.length) { const form = new FormData(); /* The fields go first, so that the server knows where the file belongs before it arrives. */ for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null && v !== '') form.append(k, String(v)); for (const [k, f] of files) form.append(k, f, f.name); return api(t.url, { method: t.method, body: form }); }
  return api(t.url, { method: t.method, ...(t.method === 'DELETE' && !Object.keys(body).length ? {} : { json: body }) });
}

/** Runs a card. What goes wrong is thrown with the server's own sentence. */
export async function runCard(id: string, card: CardSpec, given: Record<string, Answer>, again: boolean, taken: () => void): Promise<Ran> {
  const t = await api<Taken>(`/api/assistant/steps/${id}/take`, { json: { again } }); taken();
  if (card.browser === 'table') { const b = t.body as unknown as { name: string; columns: string[]; rows: Array<Array<string | number | boolean | null>> }; saveCsv(`${b.name}.csv`, b.columns, b.rows); return { shown: [], told: {} }; }
  if (card.save) { const r = await api<unknown>(t.url, t.method === 'GET' ? {} : { method: t.method, json: t.body ?? {} }); const text = at(r, card.save.text); const name = String(at(r, card.save.name ?? '') ?? 'file'); saveText(typeof text === 'string' ? name : `${name}.json`, typeof text === 'string' ? text : JSON.stringify(text, null, 2)); return { shown: [], told: {} }; }
  if (card.does === 'file') {
    const extra = Object.fromEntries((card.asks ?? []).filter((a) => given[a.key]).map((a) => [a.key, given[a.key]]));
    if (t.method === 'GET') { const url = new URL(t.url, window.location.origin); for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, String(v)); await download(`${url.pathname}${url.search}`); } else await download(t.url, { ...t.body, ...extra });
    return { shown: [], told: {} };
  }
  if (card.browser === 'push_on') { const p = await api<{ push: { publicKey: string | null } }>('/api/messaging/notification-preferences'); if (!p.push.publicKey) throw new Error('Notifications aren’t set up for your agency yet. Ask your administrator.'); await pushOn(p.push.publicKey); return { shown: [], told: {} }; }
  if (card.browser === 'push_off') { await pushOff(); return { shown: [], told: {} }; }
  if (card.browser === 'calendar_account') { const r = await api<{ url: string }>(t.url, { json: { ...t.body, redirect_uri: `${window.location.origin}/settings/accounts` } }); return { shown: [], told: {}, to: r.url }; }
  const answer = await send(t, card, given);
  const shown = (card.show ?? []).flatMap((s): Shown[] => { if (s.key === '*') return facts(answer); const v = [s.key].flat().map((k) => at(answer, k)).find((x) => x !== undefined && x !== null && x !== ''); return v === undefined ? [] : [{ label: s.label, kind: s.kind, value: s.kind === 'link' ? full(`${s.before ?? ''}${String(v)}`) : Array.isArray(v) ? v.join(', ') : String(v) }]; });
  return { shown, told: Object.fromEntries((card.tell ?? []).map((k) => [k, at(answer, k)]).filter(([, v]) => v !== undefined && v !== null)), ...(card.go ? { to: String(at(answer, card.go) ?? '') } : {}) };
}
export const absolute = full;
