// What the chart says against a medication, and the reason for going on all the same. Precedent: the drug-allergy alert of Epic, with its required override reason.
import { Form, Input, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { answerWarningsWith, type MedicationWarning } from '../../lib/medication-warning';
import { Notice } from '../../ui/Page';
import { RestrictedMatch } from '../security/RestrictedMatch';

export function MedicationWarningDialog() {
  const [warnings, setWarnings] = useState<MedicationWarning[] | null>(null); const [form] = Form.useForm<{ reason: string }>(); const done = useRef<((reason: string | null) => void) | null>(null);
  useEffect(() => { answerWarningsWith((w) => new Promise((resolve) => { done.current = resolve; setWarnings(w); })); return () => answerWarningsWith(null); }, []);
  const finish = (reason: string | null) => { setWarnings(null); done.current?.(reason); done.current = null; };
  return (
    <Modal open={warnings !== null} title="Check before you continue" okText="Continue" cancelText="Go back" onCancel={() => finish(null)} onOk={() => form.submit()} width={520} zIndex={1150} destroyOnHidden>
      <Notice of={(warnings ?? []).map((w) => ({ tone: 'bad' as const, title: w.text, action: w.match_id ? <RestrictedMatch id={w.match_id} /> : w.to ? <Link to={w.to} target="_blank">Open</Link> : undefined }))} />
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => finish(v.reason.trim())}>
        <Form.Item name="reason" label="Reason for continuing" extra="Kept in the record with your name." rules={[{ required: true, whitespace: true, message: 'Reason for continuing is required.' }]}><Input maxLength={500} autoFocus /></Form.Item>
      </Form>
    </Modal>
  );
}
