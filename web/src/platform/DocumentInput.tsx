// A field that holds a file: choose one that is already stored, or upload it here. Precedent: the attachment field of Airtable and of HubSpot records.
import { App, Button, Upload } from 'antd';
import { useState } from 'react';
import { useMeta } from '../lib/meta';
import { uploadFile } from '../modules/documents/api';
import { Icon } from '../ui/Icon';
import { LookupInput } from './FieldInput';

type Props = Omit<Parameters<typeof LookupInput>[0], 'object'>;
export function DocumentInput({ value, onChange, disabled, initialLabel, ...rest }: Props) {
  const { can } = useMeta(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [name, setName] = useState<{ id: string; label: string } | null>(null);
  const add = async (file: File) => {
    setBusy(true);
    try {
      const [first] = (await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both' }, () => undefined).done).results ?? [];
      if (!first?.document?.id) throw new Error(first?.message ?? 'The file could not be uploaded.');
      setName({ id: first.document.id, label: file.name }); onChange?.(first.document.id);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The file could not be uploaded.'); } finally { setBusy(false); }
  };
  const label = name && name.id === value ? name.label : initialLabel;
  return (
    <div className="ss-file-field">
      <LookupInput key={name?.id ?? 'chosen'} {...rest} value={value} onChange={onChange} disabled={disabled || busy} object="document" initialLabel={label} />
      {!disabled && can('document.create') && <Upload showUploadList={false} maxCount={1} beforeUpload={(f) => { void add(f); return false; }}><Button icon={<Icon name="upload" />} loading={busy}>Upload</Button></Upload>}
    </div>
  );
}
