// A worker adds one item to their own file: what it is, its dates, the file. HR looks at it before it counts.
// Precedent: "Upload document" of Deel's compliance documents: one dialog, one file, the kind already chosen when it was asked for.
import { Form, Input, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Ask } from '../../programs/Ask';
import { DropPage, pagesForm } from '../people/OfficialPage';
import { HEALTH, HR_RECORDS, NAMED, type FileItem } from './model';

export type Wanted = { kind: 'credential' | 'document'; type: string; title?: string };
export const wantedOf = (i: FileItem): Wanted | undefined => (i.type && (i.kind === 'credential' || i.kind === 'document') ? { kind: i.kind, type: i.type, title: i.id || i.kind === 'document' ? i.title : undefined } : undefined);

/** `wanted`: the item this was opened from. Then nobody chooses the kind again. */
export function AddItem({ wanted, onClose }: { wanted?: Wanted; onClose: () => void }) {
  const { picklist, option } = useMeta(); const [files, setFiles] = useState<File[]>([]); const [missing, setMissing] = useState<string | null>(null); const [chosen, setChosen] = useState<string | undefined>(wanted && `${wanted.kind}:${wanted.type}`);
  const list = (kind: string, key: string, not: string[] = []) => (picklist(key)?.options ?? []).filter((o) => o.active !== false && !not.includes(o.value)).map((o) => ({ value: `${kind}:${o.value}`, label: o.label }));
  const [kind, type = ''] = (chosen ?? '').split(':'); const health = kind === 'credential' && HEALTH.includes(type); const license = type === 'professional_license'; const named = kind === 'document' || NAMED.includes(type);
  const label = wanted?.title ?? (wanted ? option(wanted.kind === 'credential' ? 'wf_credential_type' : 'wf_document_category', wanted.type)?.label : undefined);
  const ends = Boolean(kind) && !health && !['confidentiality_agreement', 'device_encryption'].includes(type);
  return (
    <Ask title={label ? `Add ${label}` : 'Add to my file'} ok="Send to HR" done="Sent to HR" onClose={onClose} initial={{ what: chosen, title: wanted?.title }}
      run={async (v) => {
        if (!health && !files.length) { setMissing('Add the file first.'); throw new Error('Add the file first.'); }
        await api('/api/workforce/my-file', { method: 'POST', body: pagesForm({ kind, type, title: named ? v.title : undefined, number: v.number, expires_on: v.expires_on, done_on: v.done_on }, health ? [] : files) });
      }}>
      {!wanted && <Form.Item name="what" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" onChange={setChosen} options={[{ label: 'Licenses and certificates', options: list('credential', 'wf_credential_type', HR_RECORDS) }, { label: 'Other documents', options: list('document', 'wf_document_category', ['health', 'performance']) }]} /></Form.Item>}
      {named && !wanted?.title && <Form.Item name="title" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={200} /></Form.Item>}
      {(license || type === 'dea') && <Form.Item name="number" label={license ? 'License number' : 'Registration number'} rules={license ? [{ required: true, whitespace: true, message: 'License number is required.' }] : undefined}><Input maxLength={60} /></Form.Item>}
      {health && <Form.Item name="done_on" label="Date it was done" rules={[{ required: true, message: 'Date is required.' }]} extra="Only the date is kept. Do not send the health record."><DateInput max="today" /></Form.Item>}
      {(ends || health) && <Form.Item name="expires_on" label="Expires on" rules={license ? [{ required: true, message: 'Expiration date is required.' }] : undefined}><DateInput min="today" /></Form.Item>}
      {Boolean(kind) && !health && <Form.Item label="File" required><DropPage files={files} onChange={(f) => { setFiles(f.slice(-1)); setMissing(null); }} missing={missing} label="Choose a file or drop it here" /></Form.Item>}
    </Ask>
  );
}
