// Every way to add a file to a person, in one window: drop it or choose it, scan it, ask for it, write it from a template, or take one that is here already.
// Precedent, looked at on Mobbin on 2026-12-28: Dropbox and Deel, "Upload".
import { Modal } from 'antd';
import { useRef, useState } from 'react';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import '../../../styles/member-papers.css';

export function AddFile({ about, onFiles, others, onClose }: { /** Where it goes: "Dao Nguyen". */ about: string; onFiles: (files: FileList) => void; others: RowItem[]; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null); const [over, setOver] = useState(false);
  return (
    <Modal open title={`Upload a file for ${about}`} footer={null} onCancel={onClose} destroyOnHidden>
      <button type="button" className={over ? 'mpp-drop is-over' : 'mpp-drop'} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); }}>
        <Icon name="upload" size={24} /><b>Choose files</b><small>or drop them here</small>
      </button>
      <input ref={input} type="file" multiple hidden aria-label="Files" tabIndex={-1} onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); }} />
      <Rows label="Other ways" items={others} />
    </Modal>
  );
}
