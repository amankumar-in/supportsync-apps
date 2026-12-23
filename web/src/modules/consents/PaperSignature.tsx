// Records a signature given on paper: the scan, the date on the paper, and the answers copied from it.
import { UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Modal, Radio, Skeleton, Upload } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { errorText, useToday } from '../clinical/api';
import { uploadFile } from '../documents/api';
import type { PlacedField, RequestDetail } from '../documents/sign/types';

/** The questions on a document that one signer answers, each with its answer boxes. */
export function choiceQuestions(fields: PlacedField[], signerId: string): Array<{ question: string; answers: Array<{ id: string; label: string }> }> {
  const out = new Map<string, Array<{ id: string; label: string }>>();
  for (const f of fields) if (f.type === 'checkbox' && f.choice && f.signer_id === signerId) out.set(f.choice, [...(out.get(f.choice) ?? []), { id: f.id, label: f.label ?? '' }]);
  return [...out].map(([question, answers]) => ({ question, answers }));
}
/** One required answer per question. The chosen box ids are in the form under `marks`. */
export function ChoiceAnswers({ fields, signerId }: { fields: PlacedField[]; signerId: string }) {
  return <>{choiceQuestions(fields, signerId).map((q, i) => <Form.Item key={q.question} name={['marks', String(i)]} label={q.question} rules={[{ required: true, message: 'Answer is required.' }]}><Radio.Group options={q.answers.map((a) => ({ value: a.id, label: a.label }))} /></Form.Item>)}</>;
}

export function PaperSignature({ requestId, signerId, onClose, onSaved }: { requestId: string; signerId: string; onClose: () => void; onSaved?: () => void }) {
  const { message } = App.useApp();
  const today = useToday();
  const detail = useQuery({ queryKey: ['esign-request', requestId], queryFn: () => api<RequestDetail>(`/api/esign/requests/${requestId}`) });
  const [form] = Form.useForm<{ signed_on: string; marks?: Record<string, string> }>();
  const [scan, setScan] = useState<{ id: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const signer = detail.data?.signers.find((s) => s.id === signerId);
  const upload = async (file: File) => {
    setUploading(true); setProblem(null);
    try {
      const memberId = detail.data?.request.member_id;
      const result = await uploadFile('/api/documents/upload', file, { ...(memberId ? { object: 'member', record_id: memberId } : {}), on_duplicate: 'keep_both' }, () => undefined).done;
      const doc = result.results?.find((r) => r.document)?.document;
      if (!doc) throw new Error(result.results?.[0]?.message ?? 'Scan not saved.');
      setScan({ id: doc.id, name: doc.name });
    } catch (e) { setProblem(errorText(e)); } finally { setUploading(false); }
  };
  const save = async (v: { signed_on: string; marks?: Record<string, string> }) => {
    if (!scan) { setTried(true); return; }
    setBusy(true); setProblem(null);
    try {
      await act('record_paper_signature', { request_id: requestId, signer_id: signerId, scan_id: scan.id, signed_on: v.signed_on, ticked: Object.values(v.marks ?? {}) });
      void message.success('Paper signature recorded'); onSaved?.(); onClose();
    } catch (e) { setProblem(errorText(e)); if (e instanceof ApiError) form.setFields(e.fields.filter((f) => f.path === 'signed_on').map((f) => ({ name: 'signed_on' as const, errors: [f.message] }))); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={`Record paper signature${signer ? ` from ${signer.name}` : ''}`} okText="Record signature" confirmLoading={busy} okButtonProps={{ disabled: !detail.data || uploading }} onOk={() => { setTried(true); form.submit(); }} onCancel={onClose} width={600}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {detail.error ? <Alert type="error" showIcon title={errorText(detail.error)} /> : !detail.data ? <Skeleton active /> : (
        <Form form={form} layout="vertical" initialValues={{ signed_on: today }} onFinish={(v) => void save(v)}>
          <Form.Item label="Scan of the signed paper" required {...(tried && !scan ? { validateStatus: 'error' as const, help: 'Scan of the signed paper is required.' } : {})}>
            <Upload accept=".pdf,.jpg,.jpeg,.png" maxCount={1} showUploadList={false} customRequest={({ file }) => void upload(file as File)}><Button danger={tried && !scan} icon={<UploadOutlined />} loading={uploading}>{scan ? `Uploaded: ${scan.name}` : 'Upload scan'}</Button></Upload>
          </Form.Item>
          <Form.Item name="signed_on" label="Date signed" rules={[{ required: true, message: 'Date signed is required.' }]}><DateInput /></Form.Item>
          <ChoiceAnswers fields={detail.data.fields} signerId={signerId} />
        </Form>
      )}
    </Modal>
  );
}
