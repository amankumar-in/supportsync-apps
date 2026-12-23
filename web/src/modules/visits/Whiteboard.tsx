// The shared whiteboard of a video visit: everyone in the room sees the same drawing as it is made. The host opens it
// and decides whether others may draw. It is not kept with the visit: "Save picture" downloads it to this device.
import { Button, Switch } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../ui/Icon';
import { Ask } from './Ask';
import type { VisitStrings } from './strings';
import type { BoardState, BoardStroke } from './useRoom';

const COLORS = ['#1f2937', '#1d4ed8', '#b91c1c', '#15803d', '#b45309', '#7e22ce'];
const WIDTHS = [2, 4, 8];

function paint(canvas: HTMLCanvasElement, strokes: BoardStroke[], live: BoardStroke | null) {
  const g = canvas.getContext('2d'); if (!g) return;
  const w = canvas.width; const h = canvas.height;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const s of live ? [...strokes, live] : strokes) {
    g.strokeStyle = s.color; g.lineWidth = s.width * (w / 1000);
    g.beginPath();
    for (let i = 0; i < s.points.length; i += 2) { const x = s.points[i]! * w; const y = s.points[i + 1]! * h; if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    if (s.points.length === 2) g.lineTo(s.points[0]! * w + 0.01, s.points[1]! * h + 0.01);
    g.stroke();
  }
}

export function Whiteboard({ t, board, me, host, onStroke, onUndo, onClear, onClose, onEveryone, onFile }: {
  t: VisitStrings; board: BoardState; me: string; host: boolean; onStroke: (s: BoardStroke) => void; onUndo: () => void; onClear: () => void; onClose: () => void; onEveryone: (on: boolean) => void; /** Files the drawing with the member. */ onFile?: (picture: Blob) => Promise<unknown>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null); const [filing, setFiling] = useState(false);
  const drawing = useRef<BoardStroke | null>(null);
  const [color, setColor] = useState(COLORS[0]!);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [, tick] = useState(0); const [clear, setClear] = useState(false);
  const mayDraw = host || board.everyone;

  const redraw = useCallback(() => { if (canvas.current) paint(canvas.current, board.strokes, drawing.current); }, [board.strokes]);
  // The drawing surface keeps a 16:9 shape and is as sharp as the screen it is on.
  useEffect(() => {
    const el = canvas.current; if (!el) return;
    const fit = () => { const r = el.getBoundingClientRect(); const ratio = window.devicePixelRatio || 1; el.width = Math.max(320, Math.round(r.width * ratio)); el.height = Math.round(el.width * 9 / 16); redraw(); };
    fit();
    const observer = new ResizeObserver(fit); observer.observe(el);
    return () => observer.disconnect();
  }, [redraw]);
  useEffect(() => { redraw(); }, [redraw]);

  const point = (e: React.PointerEvent): [number, number] => { const r = canvas.current!.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
  const down = (e: React.PointerEvent) => {
    if (!mayDraw) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const [x, y] = point(e);
    drawing.current = { id: `${me.slice(0, 8)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, by: me, color, width, points: [x, y] };
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    const s = drawing.current; if (!s) return;
    const [x, y] = point(e); const n = s.points.length;
    // Points closer together than a couple of pixels add nothing; a very long line is ended and continued as a new one.
    if (Math.hypot(x - s.points[n - 2]!, y - s.points[n - 1]!) < 0.003) return;
    s.points.push(x, y);
    if (s.points.length >= 1000) { onStroke(s); drawing.current = { ...s, id: `${s.id.slice(0, 20)}-${Math.random().toString(36).slice(2, 6)}`, points: [x, y] }; }
    redraw();
  };
  const up = () => { const s = drawing.current; drawing.current = null; if (s) { onStroke(s); tick((n) => n + 1); } };
  const save = () => {
    const el = canvas.current; if (!el) return;
    const a = document.createElement('a'); a.download = 'whiteboard.png'; a.href = el.toDataURL('image/png'); a.click();
  };
  const file = () => canvas.current?.toBlob((blob) => { if (!blob || !onFile) return; setFiling(true); void onFile(blob).finally(() => setFiling(false)); }, 'image/png');
  const mine = board.strokes.some((s) => s.by === me);

  return (
    <div className="vv-board" role="group" aria-label={t.board}>
      <div className="vv-board-bar">
        {mayDraw && <div className="vv-board-pens">
          <div className="vv-board-set">{COLORS.map((c, i) => <button key={c} type="button" className={`vv-board-color vv-board-c${i}${color === c ? ' is-on' : ''}`} aria-label={t.pen(t.pens[i]!)} aria-pressed={color === c} onClick={() => setColor(c)}><span /></button>)}</div>
          <div className="vv-board-set">{WIDTHS.map((w, i) => <button key={w} type="button" className={`vv-board-width${width === w ? ' is-on' : ''}`} aria-label={t.lines[i]} aria-pressed={width === w} onClick={() => setWidth(w)}><span className={`vv-board-dot vv-board-dot${i}`} /></button>)}</div>
          <Button type="text" icon={<Icon name="undo" />} disabled={!mine} onClick={onUndo}>{t.undoLine}</Button>
          {host && <Button type="text" icon={<Icon name="trash" />} disabled={!board.strokes.length} onClick={() => setClear(true)}>{t.clearBoard}</Button>}
        </div>}
        {!mayDraw && <span className="vv-quiet">{t.onlyHostDraws}</span>}
        <div className="vv-board-do">
          {host && <label className="vv-board-toggle"><Switch size="small" checked={board.everyone} onChange={onEveryone} aria-label={t.everyoneDraws} />{t.everyoneDraws}</label>}
          <Button type="text" icon={<Icon name="download" />} onClick={save}>{t.savePicture}</Button>
          {onFile && <Button type="text" icon={<Icon name="documents" />} loading={filing} disabled={!board.strokes.length} onClick={file}>Save to documents</Button>}
          {host && <Button icon={<Icon name="close" />} onClick={onClose}>{t.closeBoard}</Button>}
        </div>
      </div>
      <canvas ref={canvas} className={`vv-board-canvas${mayDraw ? ' is-draw' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label={t.boardArea} />
      {clear && <Ask title="Clear whiteboard" ok="Clear whiteboard" danger onClose={() => setClear(false)} onOk={async () => { onClear(); }}><p>The drawing is cleared for everyone in the visit.</p></Ask>}
    </div>
  );
}
