// The short dialogs of the note page: billing, privacy, an assessment to attach.
import { Form, Modal, Select, Switch } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { PicklistInput } from '../../../platform/FieldInput';
import { useChart } from '../api';
import type { Attached, NoteRow } from './data';
import { BillingSection } from './EditorParts';

export function BillingModal({ note, set, onClose }: { note: NoteRow; set: (patch: Partial<NoteRow>) => void; onClose: () => void }) {
  const [now, setNow] = useState<Partial<NoteRow>>({}); const save = () => { if (Object.keys(now).length) set(now); onClose(); };
  return <Modal open title="Billing" okText="Save" width={640} onCancel={onClose} onOk={save}><BillingSection note={{ ...note, ...now } as NoteRow} set={(p) => setNow((was) => ({ ...was, ...p }))} marks={{}} /></Modal>;
}
export function PrivacyModal({ note, set, onClose }: { note: NoteRow; set: (patch: Partial<NoteRow>) => void; onClose: () => void }) {
  const [form] = Form.useForm(); const on = Form.useWatch('sensitive', form) ?? note.sensitive === true;
  return (
    <Modal open title="Privacy" okText="Save" onCancel={onClose} onOk={() => void form.validateFields().then((v: { sensitive: boolean; restriction_reason?: string }) => { set({ sensitive: v.sensitive, restriction_reason: v.sensitive ? v.restriction_reason ?? null : null }); onClose(); }).catch(() => undefined)}>
      <Form form={form} layout="vertical" initialValues={{ sensitive: note.sensitive === true, restriction_reason: note.restriction_reason ?? undefined }}>
        <Form.Item name="sensitive" label="Restricted note" valuePropName="checked" required extra="Only people with access to restricted records can open it. Attached files become restricted too."><Switch /></Form.Item>
        {on && <Form.Item name="restriction_reason" label="Reason" rules={[{ required: true, message: 'Restriction reason is required.' }]}><PicklistInput picklist="note_restriction_reason" /></Form.Item>}
      </Form>
    </Modal>
  );
}
export function AttachAssessment({ note, onPick, onClose }: { note: NoteRow; onPick: (a: Attached) => void; onClose: () => void }) {
  const { can } = useMeta(); const chart = useChart(note.member_id); const [id, setId] = useState<string | null>(null); const taken = (note.attached ?? []).map((a) => a.id); const list = (chart.data?.screenings ?? []).filter((s) => !taken.includes(s.id)); const one = list.find((s) => s.id === id);
  return (
    <Modal open title="Attach a completed assessment" okText="Attach" okButtonProps={{ disabled: !one }} onCancel={onClose} onOk={() => { onPick({ object: 'form_response', id: one!.id, label: `${one!.form_name}${one!.number ? ` ${String(one!.number)}` : ''}` }); onClose(); }}>
      {!can('form_response.view') ? <p className="pl-none">Your role cannot open assessments.</p> : !chart.isLoading && !list.length ? <p className="pl-none">No completed assessments</p> : <Select className="ss-full" loading={chart.isLoading} placeholder="Choose an assessment" aria-label="Assessment" value={id ?? undefined} onChange={setId} options={list.map((s) => ({ value: s.id, label: `${s.form_name}, ${formatDate(s.administered_on)}${s.total_score !== null ? `, score ${s.total_score}` : ''}` }))} />}
    </Modal>
  );
}
