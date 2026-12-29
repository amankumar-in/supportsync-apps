// A box to draw a signature in, with a finger, stylus or mouse. Gives back a PNG picture.
import { Button } from 'antd';
import { useEffect, useRef, useState } from 'react';
import '../../../styles/documents-sign.css';

const WIDTH = 600;
const HEIGHT = 200;

export function SignaturePad({ onChange, clearLabel, label }: { onChange: (png: string | null) => void; clearLabel: string; label: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const length = useRef(0);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    context.lineWidth = 3.2;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = '#0b1a5c'; /* own: the ink of a signature on paper */
  }, []);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * WIDTH, y: ((event.clientY - box.top) / box.height) * HEIGHT };
  };
  const down = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    last.current = point(event);
  };
  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const context = event.currentTarget.getContext('2d');
    if (!context) return;
    const next = point(event);
    context.beginPath();
    context.moveTo(last.current.x, last.current.y);
    context.lineTo(next.x, next.y);
    context.stroke();
    length.current += Math.hypot(next.x - last.current.x, next.y - last.current.y);
    last.current = next;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    // A dot or a slip of the finger is not a signature.
    if (length.current > 40 && ref.current) { setEmpty(false); onChange(ref.current.toDataURL('image/png')); }
  };
  const clear = () => {
    ref.current?.getContext('2d')?.clearRect(0, 0, WIDTH, HEIGHT);
    length.current = 0;
    setEmpty(true);
    onChange(null);
  };
  return (
    <div className="l-grid l-g8">
      <canvas ref={ref} width={WIDTH} height={HEIGHT} className="ss-sign-pad" role="img" aria-label={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      <div className="ss-sign-pad-foot l-flex l-end"><Button onClick={clear} disabled={empty}>{clearLabel}</Button></div>
    </div>
  );
}

/** Turns a chosen picture into a PNG no larger than the signature box. */
export function imageFileToPng(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, WIDTH / image.width, HEIGHT / image.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      URL.revokeObjectURL(url);
      if (!context) { reject(new Error('no canvas')); return; }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      // White paper becomes see-through so the signature sits on the page like ink.
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const light = (pixels.data[i]! + pixels.data[i + 1]! + pixels.data[i + 2]!) / 3;
        if (light > 205) pixels.data[i + 3] = 0;
      }
      context.putImageData(pixels, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    image.src = url;
  });
}
