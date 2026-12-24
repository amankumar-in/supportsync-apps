// Two panes side by side with a line between them that is dragged, or moved with the arrow keys. The width is remembered with the person's account.
// Precedents: Outlook and Salesforce split view; keyboard behavior after the ARIA window splitter pattern.
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { usePreference } from '../lib/preference';

const LEAST = 280; const STEP = 24;
export function Split({ place, children, beside, label }: { /** What remembers its own width. */ place: string; children: ReactNode; beside: ReactNode; /** What the pane shows, for the line between. */ label: string }) {
  const [kept = {}, keep] = usePreference<Record<string, number>>('pane_widths'); const [now, setNow] = useState<number | null>(null); const width = now ?? kept[place] ?? 420;
  const box = useRef<HTMLDivElement>(null); const from = useRef<{ x: number; width: number } | null>(null);
  const most = () => Math.max(LEAST, Math.round((box.current?.clientWidth ?? 1200) * 0.6)); const fit = (w: number) => Math.round(Math.min(most(), Math.max(LEAST, w))); const done = (w: number) => { setNow(w); keep({ ...kept, [place]: w }); };
  const key = (e: KeyboardEvent) => { const to = e.key === 'ArrowLeft' ? width + STEP : e.key === 'ArrowRight' ? width - STEP : e.key === 'Home' ? most() : e.key === 'End' ? LEAST : null; if (to === null) return; e.preventDefault(); done(fit(to)); };
  const move = (e: PointerEvent) => { if (from.current) setNow(fit(from.current.width + from.current.x - e.clientX)); };
  const drawn = (el: HTMLDivElement | null) => { box.current = el; el?.style.setProperty('--ss-pane', `${width}px`); };
  return (
    <div className="ss-split" ref={drawn}>
      <div className="ss-split-main">{children}</div>
      <div className="ss-split-line" role="separator" aria-orientation="vertical" aria-label={`Width of ${label.toLowerCase()}`} aria-valuenow={width} aria-valuemin={LEAST} aria-valuemax={1600} tabIndex={0} onKeyDown={key}
        onPointerDown={(e) => { from.current = { x: e.clientX, width }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={move} onPointerUp={() => { if (from.current) { from.current = null; done(width); } }} />
      <aside className="ss-split-beside" aria-label={label}>{beside}</aside>
    </div>
  );
}
