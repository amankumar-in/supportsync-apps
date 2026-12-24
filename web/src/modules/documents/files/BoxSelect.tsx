// Selecting by dragging a box over a list or grid, as in Drive and in a computer's own file windows. It starts on an empty
// place or on a row outside its name, and takes every [data-row-key] that it touches. With Ctrl, Command or Shift it adds to what is selected.
import { useEffect, useRef, type ReactNode } from 'react';

const START = 6;
const KEEP = 'button, a, input, label, select, textarea, [role="menu"], [draggable="true"], .ant-pagination, thead';

export function BoxSelect({ on, selected, onSelect, children }: { on: boolean; selected: string[]; onSelect: (keys: string[]) => void; children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const now = useRef({ selected, onSelect });
  useEffect(() => { now.current = { selected, onSelect }; });

  useEffect(() => {
    const el = area.current;
    if (!on || !el) return undefined;
    let stop: (() => void) | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType !== 'mouse' || (e.target as Element).closest(KEEP)) return;
      const base = e.ctrlKey || e.metaKey || e.shiftKey ? now.current.selected : [];
      // Measured on the page and not on the window, so that scrolling while dragging keeps the first corner in its place.
      const from = { x: e.clientX, y: e.clientY - el.getBoundingClientRect().top };
      let drawing = false; let last = '';
      const move = (m: PointerEvent) => {
        const edge = el.getBoundingClientRect(); const top = from.y + edge.top;
        if (!drawing) {
          if (Math.hypot(m.clientX - from.x, m.clientY - top) < START) return;
          drawing = true; window.getSelection()?.removeAllRanges(); el.classList.add('is-boxing');
        }
        m.preventDefault();
        const r = { left: Math.min(from.x, m.clientX), right: Math.max(from.x, m.clientX), top: Math.min(top, m.clientY), bottom: Math.max(top, m.clientY) };
        if (box.current) Object.assign(box.current.style, { left: `${r.left - edge.left}px`, top: `${r.top - edge.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
        const touched = [...el.querySelectorAll<HTMLElement>('[data-row-key][data-file]')].filter((row) => { const at = row.getBoundingClientRect(); return at.left < r.right && at.right > r.left && at.top < r.bottom && at.bottom > r.top; }).map((row) => row.dataset.rowKey!);
        const keys = [...new Set([...base, ...touched])];
        if (keys.join() !== last) { last = keys.join(); now.current.onSelect(keys); }
      };
      const up = () => {
        stop?.();
        if (!drawing) return;
        // The click that ends the box must not open the row under it.
        const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      };
      stop = () => { el.classList.remove('is-boxing'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); stop = null; };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    };
    el.addEventListener('pointerdown', down);
    return () => { stop?.(); el.removeEventListener('pointerdown', down); };
  }, [on]);

  return <div ref={area} className="dx-box-area">{children}<div ref={box} className="dx-box" aria-hidden /></div>;
}
