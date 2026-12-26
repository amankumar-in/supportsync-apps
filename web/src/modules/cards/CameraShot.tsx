// The camera, with a frame the size of a card. The photo is cut to the frame, so the reader sees the card and not the desk.
import { CameraOutlined } from '@ant-design/icons';
import { Alert, Button, Select, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';

const CAMERA = 'ss-card-camera';
/** Extra around the frame that is kept, so a card held a little off is not cut. */
const MARGIN = 0.06;

export function CameraShot({ side, onShot, onFile }: { side: 'front' | 'back'; onShot: (file: File) => void; onFile: () => void }) {
  const video = useRef<HTMLVideoElement | null>(null); const frame = useRef<HTMLDivElement | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [wanted, setWanted] = useState<string | null>(() => localStorage.getItem(CAMERA));
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null; let gone = false;
    const open = async () => {
      setReady(false); setProblem(null);
      if (!navigator.mediaDevices?.getUserMedia) { setProblem('This browser can’t use the camera.'); return; }
      const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
      try {
        const device = (exact: boolean) => navigator.mediaDevices.getUserMedia({ video: wanted && exact ? { deviceId: { exact: wanted }, ...size } : { facingMode: { ideal: 'environment' }, ...size } });
        const got = await device(true).catch((e: DOMException) => (e.name === 'NotAllowedError' || !wanted ? Promise.reject(e) : device(false)));
        if (gone) { got.getTracks().forEach((t) => t.stop()); return; }
        stream = got;
        if (video.current) { video.current.srcObject = got; await video.current.play().catch(() => undefined); }
        setReady(true);
        setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId));
      } catch (e) {
        if (!gone) setProblem((e as DOMException).name === 'NotAllowedError' ? 'The browser is blocking the camera. Allow it in the address bar, or choose a file.' : 'No camera was found. Choose a file instead.');
      }
    };
    void open();
    return () => { gone = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [wanted]);

  const shoot = () => {
    const v = video.current; const box = frame.current;
    if (!v || !box || !v.videoWidth) return;
    // The picture fills its area and is cut at the sides, so the frame is measured back to the camera's own pixels.
    const area = v.getBoundingClientRect(); const f = box.getBoundingClientRect();
    const scale = Math.max(area.width / v.videoWidth, area.height / v.videoHeight);
    const left = (v.videoWidth - area.width / scale) / 2; const top = (v.videoHeight - area.height / scale) / 2;
    const w = f.width / scale; const h = f.height / scale;
    const x = Math.max(0, left + (f.left - area.left) / scale - w * MARGIN); const y = Math.max(0, top + (f.top - area.top) / scale - h * MARGIN);
    const width = Math.min(v.videoWidth - x, w * (1 + 2 * MARGIN)); const height = Math.min(v.videoHeight - y, h * (1 + 2 * MARGIN));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(width); canvas.height = Math.round(height);
    canvas.getContext('2d')?.drawImage(v, x, y, width, height, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => { if (blob) onShot(new File([blob], `${side}.jpg`, { type: 'image/jpeg' })); }, 'image/jpeg', 0.92);
  };

  if (problem) return <Alert type="warning" showIcon title={problem} action={<Button size="small" onClick={onFile}>Choose file</Button>} />;
  return (
    <div className="l-grid l-g8">
      <div className="cs-camera-view">
        <video ref={video} playsInline muted aria-label={`Camera: ${side} of card`} />
        <div ref={frame} className="cs-camera-frame" aria-hidden />
        {!ready && <Spin className="cs-camera-wait" />}
      </div>
      <div className="cs-camera-bar">
        {cameras.length > 1 ? <Select size="small" className="cs-camera-pick" aria-label="Camera" value={wanted ?? undefined} placeholder="Camera" options={cameras.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }))} onChange={(id: string) => { localStorage.setItem(CAMERA, id); setWanted(id); }} /> : <span />}
        <Button type="primary" icon={<CameraOutlined />} disabled={!ready} onClick={shoot}>{side === 'front' ? 'Take photo of front' : 'Take photo of back'}</Button>
      </div>
    </div>
  );
}
