// A file as the value of a field: chosen from the device or already on file. It is kept in Documents and attached to the record when the record is saved.
import { App, Button, Progress } from 'antd';
import { useRef, useState } from 'react';
import { useMeta } from '../lib/meta';
import { uploadFile } from '../modules/documents/api';
import { Icon } from '../ui/Icon';
import { LookupInput } from './FieldInput';

export function FileInput({ value, onChange, id, disabled, initialLabel }: { value?: string | null; onChange?: (value: string | null) => void; id?: string; disabled?: boolean; initialLabel?: string }) {
  const { can } = useMeta(); const { message } = App.useApp(); const input = useRef<HTMLInputElement>(null); const [percent, setPercent] = useState<number | null>(null); const [name, setName] = useState<string | undefined>(initialLabel);
  const take = async (file: File) => {
    setPercent(0);
    try {
      const sent = await uploadFile('/api/documents/upload', file, {}, setPercent).done; const r = sent.results?.[0]; const kept = r?.document?.id ?? (r?.status === 'duplicate' ? r.existing?.id : undefined);
      if (!kept) throw new Error(r?.message ?? 'The file could not be uploaded.'); setName(r?.document?.name ?? r?.existing?.name ?? file.name); onChange?.(kept);
    } catch (e) { message.error(e instanceof Error ? e.message : 'The file could not be uploaded.'); } finally { setPercent(null); if (input.current) input.current.value = ''; }
  };
  return (
    <div className="ss-file">
      <LookupInput key={value ?? 'none'} id={id} object="document" disabled={disabled || percent !== null} value={value ?? undefined} onChange={(v) => onChange?.(v)} initialLabel={value ? name ?? initialLabel : undefined} placeholder="Search documents" />
      {can('document.create') && !disabled && <><input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); }} /><Button icon={<Icon name="upload" />} loading={percent !== null} onClick={() => input.current?.click()}>Upload</Button></>}
      {percent !== null && <Progress percent={percent} size="small" showInfo={false} />}
    </div>
  );
}
