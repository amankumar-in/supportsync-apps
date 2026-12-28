// The two ways a consent stops: the member takes it back (a revocation, with its form and its days), or it ends for another reason.
import { App, Checkbox, Form, Input, Modal } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Notice } from '../../../ui/Page';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { isAscmiType, type ConsentRow } from './data';

const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : null);

export function RevokeDialog({ consent, onClose }: { consent: ConsentRow | null; onClose: () => void }) {
  const { picklist } = useMeta(); const { modal } = App.useApp(); const today = useToday(); const refresh = useRefreshClinical();
  const [signedOn, setSignedOn] = useState<string | null>(today); const [receivedOn, setReceivedOn] = useState<string | null>(today); const [method, setMethod] = useState<string | null>(null);
  const [notes, setNotes] = useState(''); const [error, setError] = useState<string | null>(null); const [saving, setSaving] = useState(false);
  useEffect(() => { if (consent) { setSignedOn(today); setReceivedOn(today); setMethod(null); setNotes(''); setError(null); } }, [consent, today]);
  useEffect(() => setError(null), [signedOn, receivedOn, method]);
  const ascmi = isAscmiType(consent?.type); const applies = later(signedOn, receivedOn);
  const save = async () => {
    if (!consent) return;
    if (!signedOn || !receivedOn) { setError('Date signed and date received are required.'); return; }
    if (receivedOn < signedOn) { setError('Date received cannot be before date signed.'); return; }
    if (!method) { setError('Signature method is required.'); return; }
    setSaving(true); setError(null);
    try {
      const result = await cPost<{ effectiveOn: string; note: string | null }>(`/consents/${consent.id}/revoke`, { signedOn, receivedOn, method, notes: notes.trim() || null });
      refresh(); onClose();
      modal.success({ title: `Consent ends ${formatDate(result.effectiveOn)}`, content: result.note ?? 'Disclosures that rely on this consent are blocked from that date.' });
    } catch (e) { setError(errorText(e)); } finally { setSaving(false); }
  };
  return (
    <Modal title="Record revocation" open={Boolean(consent)} onCancel={onClose} okText="Record revocation" okButtonProps={{ danger: true, loading: saving }} onOk={() => void save()} destroyOnHidden>
      <p>The member takes this consent back. It covers every permission on the form.{ascmi ? ' The form is DHCS 0310, signed on paper or electronically.' : ''}</p>
      <Form layout="vertical">
        <div className="mpp-two">
          <Form.Item label="Date signed" required htmlFor="clc-rev-signed"><DateInput id="clc-rev-signed" value={signedOn ?? undefined} onChange={setSignedOn} /></Form.Item>
          <Form.Item label="Date received" required htmlFor="clc-rev-received"><DateInput id="clc-rev-received" value={receivedOn ?? undefined} onChange={setReceivedOn} /></Form.Item>
        </div>
        <Form.Item label="Signature method" required><Choose label="Signature method" value={method} onChange={setMethod} options={(picklist('consent_method')?.options ?? []).filter((o) => !(ascmi && o.value === 'verbal')).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item label="Notes" htmlFor="clc-rev-notes"><Input.TextArea id="clc-rev-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Form.Item>
      </Form>
      {applies && <p><strong>Consent ends {formatDate(applies)}.</strong></p>}
      <Notice of={[error && { tone: 'bad', title: error }]} />
    </Modal>
  );
}

export function EndDialog({ consent, onClose }: { consent: ConsentRow | null; onClose: () => void }) {
  const { message } = App.useApp(); const today = useToday(); const refresh = useRefreshClinical();
  const [endedOn, setEndedOn] = useState<string | null>(today); const [reason, setReason] = useState(''); const [guardianship, setGuardianship] = useState(false); const [error, setError] = useState<string | null>(null); const [saving, setSaving] = useState(false);
  useEffect(() => { if (consent) { setEndedOn(today); setReason(''); setGuardianship(false); setError(null); } }, [consent, today]);
  useEffect(() => setError(null), [endedOn, reason]);
  const save = async () => {
    if (!consent) return;
    if (!endedOn) { setError('End date is required.'); return; }
    if (reason.trim().length < 3) { setError('Reason is required.'); return; }
    setSaving(true); setError(null);
    try { await cPost(`/consents/${consent.id}/end`, { endedOn, reason: reason.trim(), guardianshipChanged: guardianship }); message.success('Consent ended'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setSaving(false); }
  };
  return (
    <Modal title="End consent" open={Boolean(consent)} onCancel={onClose} okText="End consent" okButtonProps={{ loading: saving }} onOk={() => void save()} destroyOnHidden>
      <p>For a reason other than the member taking it back.</p>
      <Form layout="vertical">
        <Form.Item label="End date" required htmlFor="clc-end-on"><DateInput id="clc-end-on" value={endedOn ?? undefined} onChange={setEndedOn} /></Form.Item>
        <Form.Item><Checkbox checked={guardianship} onChange={(e) => { setGuardianship(e.target.checked); if (e.target.checked && !reason) setReason('Guardianship changed'); }}>Guardianship changed on this date</Checkbox></Form.Item>
        <Form.Item label="Reason" required htmlFor="clc-end-reason"><Input id="clc-end-reason" maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} /></Form.Item>
      </Form>
      <Notice of={[error && { tone: 'bad', title: error }]} />
    </Modal>
  );
}
