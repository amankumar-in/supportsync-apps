// The front and back of a card, each from the camera, a scanner's file, or a photo already taken.
import { CameraOutlined, DeleteOutlined, PictureOutlined } from '@ant-design/icons';
import { App, Button, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { CameraShot } from './CameraShot';
import type { Side } from './data';

export type Photos = Record<Side, File | null>;
const TITLE: Record<Side, string> = { front: 'Front', back: 'Back (optional)' };

function Picked({ file, side, onRemove }: { file: File; side: Side; onRemove: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => { const made = URL.createObjectURL(file); setUrl(made); return () => URL.revokeObjectURL(made); }, [file]);
  return <div className="cs-picked l-grid l-g8 l-left"><img src={url} alt={`${side === 'front' ? 'Front' : 'Back'} of card`} /><Button size="small" icon={<DeleteOutlined />} onClick={onRemove}>Remove</Button></div>;
}

export function CapturePhotos({ photos, onChange, first }: { photos: Photos; onChange: (next: Photos) => void; first: 'camera' | 'file' | null }) {
  const { message } = App.useApp();
  const [camera, setCamera] = useState<Side | null>(first === 'camera' ? 'front' : null);
  const take = (side: Side, file: File) => {
    if (!['image/jpeg', 'image/png'].includes(file.type)) { void message.error('Use a JPG or PNG photo.'); return; }
    if (file.size > 15 * 1024 * 1024) { void message.error('The photo is larger than 15 MB.'); return; }
    onChange({ ...photos, [side]: file });
    // After the front, the camera moves on to the back.
    setCamera(camera === 'front' && side === 'front' && !photos.back ? 'back' : null);
  };
  return (
    <div className="cs-sides l-grid l-g16 l-two">
      {(['front', 'back'] as const).map((side) => (
        <section key={side} className="cs-side" aria-label={TITLE[side]}>
          <h4>{TITLE[side]}</h4>
          {photos[side] ? <Picked file={photos[side]} side={side} onRemove={() => onChange({ ...photos, [side]: null })} />
            : camera === side ? <CameraShot side={side} onShot={(f) => take(side, f)} onFile={() => setCamera(null)} />
              : (
                <Upload.Dragger openFileDialogOnClick={false} accept="image/jpeg,image/png" showUploadList={false} beforeUpload={(f) => { take(side, f); return false; }} className="cs-drop">
                  <p className="cs-drop-text">Drop a photo here</p>
                  <div className="cs-drop-buttons l-flex l-wrap l-g8 l-center">
                    <Button icon={<CameraOutlined />} onClick={() => setCamera(side)}>Use camera</Button>
                    <Upload accept="image/jpeg,image/png" showUploadList={false} beforeUpload={(f) => { take(side, f); return false; }}><Button icon={<PictureOutlined />}>Choose file</Button></Upload>
                  </div>
                </Upload.Dragger>
              )}
        </section>
      ))}
    </div>
  );
}
