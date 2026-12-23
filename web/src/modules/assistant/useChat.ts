// One conversation with the assistant: what is shown, what is running, and the calls that move it on. It lives as long as the
// app is open, so the answer goes on while the person moves from page to page.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError, apiStream } from '../../lib/api';
import { announceChanged } from '../../lib/refresh';

export interface CardStep { id: string; title: string; button: string; details: Array<{ label: string; value: string; path?: string }>; status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled' | 'expired'; result: string | null; expires_at: string | null }
export interface Question { question: string; options: string[]; answer?: 'choice' | 'text' | 'date' }
/** A step the assistant took. `read` says which records it read, `one` is shared by steps of which only the last counts, `link` leads to its result. */
export interface StepItem { kind: 'step'; title: string; ok: boolean; read?: { one: string; many: string; ids: string[] }; did?: { verb: string; one: string; many: string; id?: string }; one?: string; link?: { path: string; title: string } }
const noDash = (s: string) => s.replace(/\s*—\s*/g, ', ');
export type Item =
  | { kind: 'user'; text: string; files?: string[] } | { kind: 'text'; text: string } | StepItem | { kind: 'confirm'; step_id: string }
  | { kind: 'ask'; questions: Question[] } | { kind: 'open'; path: string; title: string } | { kind: 'error'; text: string };
type Event = { type: 'text'; delta: string } | { type: 'shown'; item: Item; step?: CardStep } | { type: 'working'; title: string } | { type: 'changed' } | { type: 'clear' } | { type: 'done'; status: string };
interface Stored { id: string; title: string; running: boolean; items: Item[]; steps: CardStep[] }

const KEY = 'supportsync.assistant';
const remembered = (): string | null => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
const remember = (id: string | null) => { try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY); } catch { /* private window: the conversation is still in the list */ } };
const words = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export function useChat() {
  const navigate = useNavigate();
  const [id, setId] = useState<string | null>(remembered); const [items, setItems] = useState<Item[]>([]); const [steps, setSteps] = useState<Record<string, CardStep>>({});
  const [live, setLive] = useState(''); const [working, setWorking] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false);
  const current = useRef<string | null>(id); const streaming = useRef(false);

  const load = useCallback(async (which: string) => {
    const c = await api<Stored>(`/api/assistant/conversations/${which}`); if (current.current !== which || streaming.current) return c;
    setItems(c.items); setSteps(Object.fromEntries(c.steps.map((s) => [s.id, s]))); setBusy(c.running); setWorking(null); return c;
  }, []);
  const open = useCallback((which: string | null) => {
    current.current = which; remember(which); setId(which); setItems([]); setSteps({}); setLive(''); setWorking(null); setBusy(false);
    if (which) { setLoading(true); load(which).catch(() => { if (current.current === which) { current.current = null; remember(null); setId(null); } }).finally(() => setLoading(false)); }
  }, [load]);
  // The conversation from before a reload is picked up again.
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; if (current.current) open(current.current); } }, [open]);
  // Working somewhere else (another tab, or before a reload): look again until it is done.
  useEffect(() => {
    if (!busy || streaming.current || !id) return undefined;
    const t = setInterval(() => { void load(id).then((c) => { if (!c.running) announceChanged(); }).catch(() => undefined); }, 2500); return () => clearInterval(t);
  }, [busy, id, load]);

  const run = useCallback(async (path: string, body: unknown, mine: string | null) => {
    streaming.current = true; setBusy(true); setLive(''); setWorking(null); let where = mine; const here = () => current.current === where;
    const on = (e: Event) => {
      if (!here()) { if (e.type === 'changed') announceChanged(); return; }
      if (e.type === 'text') { setWorking(null); setLive((t) => noDash(t + e.delta)); }
      else if (e.type === 'clear') setLive('');
      else if (e.type === 'working') setWorking(e.title);
      else if (e.type === 'changed') announceChanged();
      else if (e.type === 'shown') {
        if (e.step) { const s = e.step; setSteps((all) => ({ ...all, [s.id]: s })); }
        if (e.item.kind === 'text') setLive('');
        setWorking(null); const item = e.item;
        setItems((all) => (item.kind === 'confirm' && all.some((x) => x.kind === 'confirm' && x.step_id === item.step_id) ? all : [...all, item]));
        if (item.kind === 'open') navigate(item.path);
      }
    };
    try {
      await apiStream<Event>(path, body, on, (h) => { const made = h.get('x-conversation'); if (made && !where) { where = made; current.current = made; remember(made); setId(made); } });
    } catch (e) { if (here()) setItems((all) => [...all, { kind: 'error', text: words(e) }]); }
    finally { streaming.current = false; if (here()) { setBusy(false); setLive(''); setWorking(null); } }
  }, [navigate]);

  const say = useCallback(async (text: string, files: Array<{ id: string; name: string }> = []) => {
    // New words call off a card that still waited, as the server does.
    setSteps((all) => Object.fromEntries(Object.entries(all).map(([k, s]) => [k, s.status === 'waiting' ? { ...s, status: 'cancelled' as const } : s])));
    setItems((all) => [...all, { kind: 'user', text, ...(files.length ? { files: files.map((f) => f.name) } : {}) }]);
    await run('/api/assistant/say', { conversation_id: current.current, text, page: { path: `${window.location.pathname}${window.location.search}`, title: document.title }, documents: files.map((f) => f.id) }, current.current);
  }, [run]);
  const decide = useCallback(async (step: string, confirm: boolean) => {
    setSteps((all) => (all[step] ? { ...all, [step]: { ...all[step]!, status: confirm ? 'running' : 'cancelled' } } : all));
    await run(`/api/assistant/steps/${step}`, { confirm }, current.current); if (current.current) void load(current.current).catch(() => undefined);
  }, [run, load]);
  const stop = useCallback(() => { if (current.current) void api(`/api/assistant/conversations/${current.current}/stop`, { json: {} }).catch(() => undefined); }, []);
  return { id, items, steps, live, working, busy, loading, open, say, decide, stop };
}
export type Chat = ReturnType<typeof useChat>;
