// What the signing screens share: the status words and their tone, and the staff member's own saved signature.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Modal } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { Status, type Tone } from '../../../ui/Page';
import { errorText } from '../api';
import { Miss } from './Miss';
import { SignaturePad } from './SignaturePad';
import '../../../styles/documents-sign.css';

const TONE: Record<string, Tone> = { draft: 'none', sent: 'info', viewed: 'info', partly_signed: 'info', completed: 'good', declined: 'bad', expired: 'bad', voided: 'none' };
export function RequestStatus({ value }: { value: string }) {
  const { option } = useMeta();
  return <Status tone={TONE[value] ?? 'none'}>{option('signature_status', value)?.label ?? value}</Status>;
}

/** Only the signed-in person's own picture. It is placed on a document only by their own click after their password. */
export function MySignature({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['my-signature'], queryFn: () => api<{ image: string | null }>('/api/esign/my-signature') });
  const [drawn, setDrawn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const save = async (image: string | null) => {
    setBusy(true);
    try { await api('/api/esign/my-signature', { method: 'PUT', json: { image } }); await client.invalidateQueries({ queryKey: ['my-signature'] }); message.success(image ? 'Signature saved' : 'Signature removed'); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="My signature" onCancel={onClose} destroyOnHidden footer={[
      data?.image ? <Button key="remove" danger className="sg-left" loading={busy} onClick={() => void save(null)}>Remove signature</Button> : null,
      <Button key="cancel" onClick={onClose}>Cancel</Button>,
      <Button key="save" type="primary" loading={busy} onClick={() => (drawn ? void save(drawn) : setTried(true))}>Save signature</Button>,
    ]}>
      {error && <p role="alert">{errorText(error)}</p>}
      {data?.image && <div className="ss-sign-upload-preview ss-gap-bottom"><img src={data.image} alt="Your saved signature" /></div>}
      <div className={tried && !drawn ? 'is-missing sg-pad' : 'sg-pad'}><SignaturePad onChange={setDrawn} clearLabel="Clear" label="Signature drawing area" /></div>
      <Miss on={tried && !drawn} text="Draw your signature." />
    </Modal>
  );
}
