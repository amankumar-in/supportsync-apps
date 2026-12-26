// Scanning with the camera: several pages, the paper's edges found in the picture, four corners to drag when the guess is
// off, and one PDF. Everything happens in the browser; the photos as taken are kept with the scan.
import { restrictedHeader } from '../../../lib/restricted';
import { App, Button, Input, Modal } from 'antd';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { API_URL } from '../../../config';
import { activeAgency } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { useRefreshDocuments } from './data';
import type { UploadTarget } from './uploads';
import { findPaper, flatten, type Corner } from './edges';
import { WhoseFiles } from './WhoseFiles';

interface Shot { id: number; photo: HTMLCanvasElement; url: string; corners: Corner[] }
let next = 0;

async function load(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}
const jpeg = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The photo could not be saved.'))), 'image/jpeg', 0.85));

function Crop({ shot, onChange }: { shot: Shot; onChange: (corners: Corner[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<number | null>(null);
  const move = (e: PointerEvent) => {
    if (held.current === null || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const point: Corner = [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    onChange(shot.corners.map((c, i) => (i === held.current ? point : c)));
  };
  const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
  return (
    <div ref={box} className="dx-crop" onPointerMove={move} onPointerUp={() => { held.current = null; }}>
      <img src={shot.url} alt="Scanned page" draggable={false} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden><polygon points={shot.corners.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')} /></svg>
      {shot.corners.map(([x, y], i) => (
        <svg key={i} className="dx-handle-at" aria-hidden><svg x={`${x * 100}%`} y={`${y * 100}%`} overflow="visible">
          <circle r="14" className="dx-handle" onPointerDown={(e) => { held.current = i; box.current?.setPointerCapture(e.pointerId); }}><title>{names[i]}</title></circle>
        </svg></svg>
      ))}
    </div>
  );
}

export function ScanDialog({ target, unfiled, onClose }: { target: UploadTarget; unfiled?: boolean; onClose: (documentId?: string) => void }) {
  const { message, modal } = App.useApp();
  const refresh = useRefreshDocuments();
  const [shots, setShots] = useState<Shot[]>([]);
  const [at, setAt] = useState(0);
  const [name, setName] = useState('Scan');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = async (files: FileList) => {
    setProblem(null);
    try {
      const made: Shot[] = [];
      for (const file of Array.from(files)) {
        const photo = await load(file);
        const url = URL.createObjectURL(await jpeg(photo));
        urls.current.push(url);
        made.push({ id: ++next, photo, url, corners: findPaper(photo) });
      }
      setShots((s) => { setAt(s.length); return [...s, ...made]; });
    } catch { setProblem('A photo could not be read. Take it again.'); }
  };
  const [asking, setAsking] = useState(false);
  // Without a record and outside the queue of unfiled ones, the scan would be the agency's own: asked first.
  const save = async (member?: string | null) => {
    if (member === undefined && !target.record && !unfiled) { setAsking(true); return; }
    setBusy(true); setProblem(null);
    try {
      const form = new FormData();
      form.append('name', name.trim() || 'Scan');
      if (target.folderId) form.append('folder_id', target.folderId);
      if (target.record) { form.append('object', target.record.object); form.append('record_id', target.record.id); }
      if (member) { form.append('object', 'member'); form.append('record_id', member); }
      if (target.category) form.append('category', target.category);
      if (unfiled) form.append('unfiled', 'true');
      for (const [i, shot] of shots.entries()) { form.append(`original${i + 1}`, await jpeg(shot.photo), `original${i + 1}.jpg`); form.append(`page${i + 1}`, await jpeg(flatten(shot.photo, shot.corners)), `page${i + 1}.jpg`); }
      const id = activeAgency.get();
      const response = await fetch(`${API_URL}/api/documents/scan`, { method: 'POST', credentials: 'include', headers: { ...(id ? { 'x-agency-id': id } : {}), ...restrictedHeader() }, body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message ?? 'The scan could not be saved.');
      void message.success('Scan saved');
      await refresh(); onClose(body.id);
    } catch (error) { setProblem(error instanceof Error ? error.message : 'The scan could not be saved.'); }
    finally { setBusy(false); }
  };
  const shot = shots[at];
  const cancel = () => (shots.length ? modal.confirm({ title: 'Discard this scan?', content: 'The pages you took are not saved.', okText: 'Discard', onOk: () => onClose() }) : onClose());
  return (
    <Modal open title="Scan" width={640} onCancel={cancel} destroyOnHidden
      footer={[<Button key="c" onClick={cancel}>Cancel</Button>, <Button key="s" type="primary" disabled={!shots.length} loading={busy} onClick={() => void save()}>Save scan</Button>]}>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      {asking && <WhoseFiles files={[new File([], `${name.trim() || 'Scan'}.pdf`, { type: 'application/pdf' })]} folderId={target.folderId ?? null} onCancel={() => setAsking(false)} onDone={([member]) => { setAsking(false); void save(member ?? null); }} />}
      <input ref={input} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ''; }} />
      {shots.length > 0 && <label className="l-grid l-g4 l-mb12">Name<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={150} /></label>}
      {shot && <Crop key={shot.id} shot={shot} onChange={(corners) => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, corners } : x)))} />}
      <div className="dx-scan-bar">
        {shots.length > 1 && <span><Button type="text" icon={<Icon name="left" />} aria-label="Previous page" disabled={at === 0} onClick={() => setAt(at - 1)} />Page {at + 1} of {shots.length}<Button type="text" icon={<Icon name="right" />} aria-label="Next page" disabled={at === shots.length - 1} onClick={() => setAt(at + 1)} /></span>}
        {shot && <Button onClick={() => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, corners: [[0, 0], [1, 0], [1, 1], [0, 1]] } : x)))}>Whole photo</Button>}
        {shot && <Button icon={<Icon name="trash" />} onClick={() => { setShots((s) => s.filter((x) => x.id !== shot.id)); setAt(Math.max(0, at - 1)); }}>Remove page</Button>}
        <Button icon={<Icon name="plus" />} onClick={() => input.current?.click()}>{shots.length ? 'Add page' : 'Take photo'}</Button>
      </div>
    </Modal>
  );
}
