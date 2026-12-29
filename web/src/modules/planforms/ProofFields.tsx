// Proof that staff sent something themselves: a confirmation number or a file. One of the two is required, and the form says so before it is saved.
import { Alert, App, Button, Form, Input, Upload, Space } from 'antd';
import { useState } from 'react';
import { useFieldProblem } from '../../ui/field-problem';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { errorText, fetchBytes, saveBytes, uploadFile } from '../documents/api';
import { ScanDialog } from '../documents/files/Scan';

export interface ProofFile { id: string; name: string }
/** A file for one record, uploaded to it at once. Without a record it goes to the agency's own files. */
export function FileField({ object, record, value, onChange, label = 'Select file', accept = '.pdf,.png,.jpg,.jpeg,.tif,.tiff', proof }: { /** The file proves that something was sent or decided. */ proof?: boolean; /** Other kinds of files than a scan or a picture. */ accept?: string; object?: string; record?: string; value?: ProofFile; onChange?: (f: ProofFile) => void; label?: string }) {
  const [problem, setProblem] = useState<string | null>(null); const phone = useSize() === 'phone'; const [scan, setScan] = useState(false);
  const [sending, setSending] = useState(false); useFieldProblem(sending ? 'Wait until the file is saved.' : null); // A save pressed meanwhile would leave the file behind.
  return <>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Space wrap><Upload accept={accept} maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => { setProblem(null); setSending(true); uploadFile('/api/documents/upload', file as File, { ...(object && record ? { object, record_id: record } : {}), on_duplicate: 'keep_both', ...(proof ? { kind: 'evidence' } : {}) }, () => undefined).done.then((r) => { const doc = (r.results ?? []).find((x) => x.document)?.document; if (!doc) throw new Error((r.results ?? [])[0]?.message ?? 'The file was not saved.'); onChange?.({ id: doc.id, name: doc.name }); onSuccess?.(doc); setSending(false); }).catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); setSending(false); }); }}><Button icon={<Icon name="upload" />}>{value ? value.name : label}</Button></Upload>{phone && object && record && <Button icon={<Icon name="camera" />} onClick={() => setScan(true)}>Scan pages</Button>}</Space>{scan && object && record && <ScanDialog target={{ record: { object, id: record }, label }} onClose={(id) => { setScan(false); if (id) onChange?.({ id, name: 'Scan' }); }} />}</>;
}

/** Opens the proof that is on file. */
export function ProofLink({ id, label = 'Proof' }: { id: string; label?: string }) {
  const { message } = App.useApp(); const open = async () => { const f = await fetchBytes(`/api/documents/${id}/content`); saveBytes(f.data, f.type, f.name); };
  return <Button type="link" size="small" icon={<Icon name="file" />} onClick={(e) => { e.stopPropagation(); void open().catch((x) => message.error(errorText(x))); }}>{label}</Button>;
}
/** `also` names another field of the form that proves it as well, such as the payer's claim number. */
export function ProofFields({ object, record, max = 200, also }: { object?: string; record?: string; max?: number; also?: string }) {
  const oneOf = ({ getFieldValue }: { getFieldValue: (n: string) => unknown }) => ({ validator: () => (String(getFieldValue('reference') ?? '').trim() || getFieldValue('proof') || (also && String(getFieldValue(also) ?? '').trim()) ? Promise.resolve() : Promise.reject(new Error('A confirmation number or a file is required.'))) });
  return (
    <Form.Item label="Proof of sending: a number or a file" required>
      <Form.Item name="reference" dependencies={also ? ['proof', also] : ['proof']} rules={[oneOf]}><Input maxLength={max} placeholder="Confirmation number" aria-label="Confirmation number" /></Form.Item>
      <Form.Item name="proof" noStyle><FileField proof object={object} record={record} label="Select file, such as the fax report" /></Form.Item>
    </Form.Item>
  );
}
