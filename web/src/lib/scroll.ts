// Back returns to the place on the page where the person was, also when the page has to load its list again; a new page starts at its top.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

const KEY = 'supportsync.scroll'; const MOST = 60;
let places: Record<string, number> | null = null;
const load = () => { if (!places) try { places = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, number>; } catch { places = {}; } return places!; };
const keep = (key: string, y: number) => { const all = load(); delete all[key]; all[key] = y; const old = Object.keys(all); for (const k of old.slice(0, Math.max(0, old.length - MOST))) delete all[k]; try { sessionStorage.setItem(KEY, JSON.stringify(all)); } catch { /* Kept until the page is reloaded. */ } };

export function useScrollPlace(): void {
  const { key: entry, pathname, search, hash } = useLocation();
  // A page that was just loaded (a reload, a typed address, a link from outside) has no entry of its own in the history: its place is kept by its address, so that only a reload of the same page returns to it.
  const key = entry === 'default' ? `default:${pathname}${search}` : entry; const how = useNavigationType(); const shown = useRef(pathname);
  useEffect(() => { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; }, []);
  // Noted while the page stands, because at the moment of leaving the next page is drawn already.
  useEffect(() => { let t = 0; const on = () => { window.clearTimeout(t); t = window.setTimeout(() => keep(key, window.scrollY), 80); }; window.addEventListener('scroll', on, { passive: true }); return () => { window.clearTimeout(t); window.removeEventListener('scroll', on); }; }, [key]);
  useLayoutEffect(() => {
    const moved = shown.current !== pathname; shown.current = pathname; if (hash) return undefined;
    if (how !== 'POP') { if (moved) window.scrollTo(0, 0); return undefined; }
    const y = load()[key]; if (!y) { if (moved) window.scrollTo(0, 0); return undefined; }
    // The page grows while its data arrives. The person's own scrolling ends the attempt.
    const until = Date.now() + 4000; let timer = 0; const stop = () => { window.clearInterval(timer); for (const e of ['wheel', 'pointerdown', 'keydown'] as const) window.removeEventListener(e, stop); };
    // The place must hold for a second: for a moment the page before still stands, then the list is short while it loads.
    let held = 0; const go = () => { if (Math.abs(window.scrollY - y) < 2) held += 1; else { held = 0; window.scrollTo(0, y); } if (held > 15 || Date.now() > until) stop(); };
    timer = window.setInterval(go, 60); go(); for (const e of ['wheel', 'pointerdown', 'keydown'] as const) window.addEventListener(e, stop, { passive: true }); return stop;
  }, [key, pathname, hash, how]);
}
