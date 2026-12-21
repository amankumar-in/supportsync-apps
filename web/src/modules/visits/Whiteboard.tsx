// The shared whiteboard of a video visit: everyone in the room sees the same drawing as it is made. The host opens it
// and decides whether others may draw. It is not saved with the visit: "Save a picture" downloads it to this device.
import { ClearOutlined, CloseOutlined, DownloadOutlined, UndoOutlined } from '@ant-design/icons';
import { Button, Popconfirm, Space, Switch, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardState, BoardStroke } from './useRoom';

const COLORS = ['#1f2937', '#1d4ed8', '#b91c1c', '#15803d', '#b45309', '#7e22ce'];
const COLOR_NAMES = ['Black', 'Blue', 'Red', 'Green', 'Orange', 'Purple'];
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

export function Whiteboard({ board, me, host, onStroke, onUndo, onClear, onClose, onEveryone }: {
  board: BoardState; me: string; host: boolean; onStroke: (s: BoardStroke) => void; onUndo: () => void; onClear: () => void; onClose: () => void; onEveryone: (on: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<BoardStroke | null>(null);
  const [color, setColor] = useState(COLORS[0]!);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [, tick] = useState(0);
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
    const a = document.createElement('a'); a.download = `whiteboard-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`; a.href = el.toDataURL('image/png'); a.click();
  };
  const mine = board.strokes.some((s) => s.by === me);

  return (
    <div className="vv-board" role="group" aria-label="Whiteboard">
      <div className="vv-board-bar">
        <Space wrap size={6}>
          {mayDraw && COLORS.map((c, i) => <button key={c} type="button" className={`vv-board-color vv-board-c${i}${color === c ? ' is-on' : ''}`} aria-label={`${COLOR_NAMES[i]} pen`} aria-pressed={color === c} onClick={() => setColor(c)} />)}
          {mayDraw && WIDTHS.map((w, i) => <button key={w} type="button" className={`vv-board-width${width === w ? ' is-on' : ''}`} aria-label={['Thin', 'Medium', 'Thick'][i] + ' line'} aria-pressed={width === w} onClick={() => setWidth(w)}><span className={`vv-board-dot vv-board-dot${i}`} /></button>)}
          {mayDraw && <Tooltip title="Take back my last line"><Button size="small" icon={<UndoOutlined />} disabled={!mine} onClick={onUndo} aria-label="Take back my last line" /></Tooltip>}
          {host && <Popconfirm title="Clear the whole board for everyone?" okText="Clear" onConfirm={onClear}><Button size="small" icon={<ClearOutlined />}>Clear</Button></Popconfirm>}
        </Space>
        <Space wrap size={8}>
          {host && <label className="vv-board-toggle"><Switch size="small" checked={board.everyone} onChange={onEveryone} aria-label="Everyone can draw" /> Everyone can draw</label>}
          {!mayDraw && <Typography.Text type="secondary">Only the host is drawing</Typography.Text>}
          <Tooltip title="Saves the picture to this device. The whiteboard is not kept with the visit."><Button size="small" icon={<DownloadOutlined />} onClick={save}>Save a picture</Button></Tooltip>
          {host && <Button size="small" icon={<CloseOutlined />} onClick={onClose}>Close the whiteboard</Button>}
        </Space>
      </div>
      <canvas ref={canvas} className={`vv-board-canvas${mayDraw ? ' is-draw' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Shared drawing area" />
    </div>
  );
}
