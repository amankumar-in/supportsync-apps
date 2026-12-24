// A new page inside the app loads no document, so a screen reader hears nothing of it (WCAG 2.4.3, 4.1.3). After each change of address the name of the page is said, as the
// browser tab has it (never a person), and the focus goes to the page when what was pressed is gone.
import { useEffect, useRef } from 'react';
import { announce } from './announce';

export function useSpokenPage(path: string): void {
  const last = useRef<{ path: string; title: string } | null>(null);
  useEffect(() => {
    if (last.current === null) { last.current = { path, title: document.title }; return; }
    if (last.current.path === path) return;
    // The title is set and the old page is gone a moment after the address changed.
    const wait = window.setTimeout(() => {
      const title = document.title; if (title !== last.current?.title) announce(title.split(' · ')[0]!); last.current = { path, title };
      const main = document.querySelector<HTMLElement>('main'); if (main && (!document.activeElement || document.activeElement === document.body)) { if (!main.hasAttribute('tabindex')) main.tabIndex = -1; main.focus({ preventScroll: true }); }
    }, 400);
    return () => window.clearTimeout(wait);
  }, [path]);
}
