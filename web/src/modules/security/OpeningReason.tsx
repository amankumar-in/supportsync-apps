// Asks why a restricted record is opened. Precedent: Break-the-Glass in Epic. A record that carries a sensitive tag asks in RestrictedRecords.tsx.
import { Alert, Form, Input, Modal, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useMeta } from '../../lib/meta';
import { answerReasonWith, type Restricted } from '../../lib/opening-reason';
import { act } from '../cards/data';

export function OpeningReason() {
  const { picklist } = useMeta(); const [about, setAbout] = useState<Restricted | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm<{ reason: string; details?: string }>(); const done = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => { answerReasonWith((a) => new Promise((resolve) => { done.current = resolve; setProblem(null); setAbout(a); })); return () => answerReasonWith(null); }, []);
  const finish = (ok: boolean) => { setAbout(null); done.current?.(ok); done.current = null; };
  const open = async (v: { reason: string; details?: string }) => { setBusy(true); setProblem(null); try { await act('give_opening_reason', { ...about, reason: v.reason, details: v.details || null }); finish(true); } catch (e) { setProblem(e instanceof Error ? e.message : 'Not opened. Try again.'); } finally { setBusy(false); } };
  return (
    <Modal open={about !== null} title="Open restricted record" okText="Open record" confirmLoading={busy} onCancel={() => finish(false)} onOk={() => form.submit()} width={480} zIndex={1150} destroyOnHidden>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => void open(v)}>
        <Form.Item name="reason" label="Reason" extra="The audit log keeps your reason." rules={[{ required: true, message: 'Reason is required.' }]}><Select options={(picklist('restricted_open_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="details" label="Details (optional)"><Input maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
