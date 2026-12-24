import { count } from '../../lib/format';
import { InboxOutlined } from '@ant-design/icons';
import { Alert, App, Modal, Upload } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import type { RecordRow } from '../../lib/types';

/** Takes one file: a C-CDA or CCR document, a FHIR file or HL7 messages. */
export function UploadRecord({ memberId, onClose }: { memberId?: string; onClose: () => void }) {
  const navigate = useNavigate(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const send = async (file: File) => {
    setBusy(true); setProblem(null); const body = new FormData(); body.append('file', file);
    try { const done = await api<{ records: RecordRow[] }>(`/api/health-exchange/records${memberId ? `?member=${memberId}` : ''}`, { method: 'POST', body }); onClose(); if (done.records.length === 1) navigate(`/clinical/outside-records/${done.records[0]!.id}`); else { void message.success(`${count(done.records.length, 'record')} received`); navigate('/clinical/outside-records?tab=unmatched'); } }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'The file could not be sent. Please try again.'); setBusy(false); }
  };
  return (
    <Modal open title="Upload outside record" footer={null} onCancel={onClose} destroyOnHidden>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Upload.Dragger accept=".xml,.cda,.ccd,.json,.hl7,.txt" multiple={false} showUploadList={false} disabled={busy} beforeUpload={(file) => { void send(file as unknown as File); return false; }}><p><InboxOutlined className="hx-drop" /></p><p>{busy ? 'Reading the file…' : 'Choose or drop a file'}</p><p className="hx-quiet">C-CDA, CCR, FHIR or HL7, up to 20 MB</p></Upload.Dragger>
    </Modal>
  );
}
