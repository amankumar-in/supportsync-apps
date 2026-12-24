// The edge of a column, dragged or moved with the arrow keys, to make it wider or narrower.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type ThHTMLAttributes } from 'react';

export interface Widths { of: Record<string, number>; onChange: (widths: Record<string, number>) => void }
const LEAST = 64; const STEP = 16;
type HeadProps = ThHTMLAttributes<HTMLTableCellElement> & { 'data-col'?: string; 'data-name'?: string; widths?: Widths; children?: ReactNode };

/** The widths as they are drawn now: once one column has a width of its own, the others keep theirs. */
const drawnNow = (th: HTMLElement): Record<string, number> => Object.fromEntries([...(th.parentElement?.querySelectorAll<HTMLElement>('th[data-col]') ?? [])].map((c) => [c.dataset.col!, Math.round(c.getBoundingClientRect().width)]));

export function HeadCell({ widths, children, ...th }: HeadProps) {
  const cell = useRef<HTMLTableCellElement>(null); const from = useRef<{ x: number; width: number; all: Record<string, number> } | null>(null); const col = th['data-col'];
  // A column keeps the width that the browser gave it until somebody changes it; the edge says that one.
  const [drawn, setDrawn] = useState(LEAST); useEffect(() => { if (cell.current) setDrawn(Math.round(cell.current.getBoundingClientRect().width)); }, []);
  if (!widths || !col) return <th {...th}>{children}</th>;
  const down = (e: PointerEvent<HTMLSpanElement>) => { e.preventDefault(); e.stopPropagation(); const all = drawnNow(cell.current!); from.current = { x: e.clientX, width: all[col]!, all }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent<HTMLSpanElement>) => { const f = from.current; if (f) widths.onChange({ ...f.all, [col]: Math.max(LEAST, Math.round(f.width + e.clientX - f.x)) }); };
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => { const by = e.key === 'ArrowRight' ? STEP : e.key === 'ArrowLeft' ? -STEP : 0; if (!by) return; e.preventDefault(); e.stopPropagation(); const all = drawnNow(cell.current!); widths.onChange({ ...all, [col]: Math.max(LEAST, all[col]! + by) }); };
  return (
    <th {...th} ref={cell}>{children}
      <span className="ls-edge" role="separator" aria-orientation="vertical" aria-label={`Width of ${th['data-name'] ?? 'the column'}`} aria-valuemin={LEAST} aria-valuenow={widths.of[col] ?? drawn} aria-valuetext={widths.of[col] ? `${widths.of[col]} pixels` : 'Automatic'} tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} onClick={(e) => e.stopPropagation()} onKeyDown={keys} />
    </th>
  );
}
