// What the plan answered to a file it received: accepted, rejected or to be corrected, with its report. A rejection leads to a
// corrected version. Precedent: the payer response history of a claims clearinghouse (Waystar).
import { App, Button, Form, Input, Modal, Select, Tag, Typography, Upload } from 'antd';
import { DatePicker } from '../../platform/pickers';
import { UploadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate } from '../../lib/format';
import { act } from '../cards/data';
import { uploadFile } from '../documents/api';
import { errorText } from './shared';

export interface Reply { answer: 'accepted' | 'rejected' | 'correction'; on: string; reference: string | null; note: string | null; document_id: string | null; by: string }
const WORD = { accepted: { label: 'Accepted', color: 'green' }, rejected: { label: 'Rejected', color: 'red' }, correction: { label: 'Correction requested', color: 'orange' } } as const;

export function PlanAnswer({ fileId, replies, canWork, onSaved }: { fileId: string; replies: Reply[]; canWork: boolean; onSaved: () => void }) {
  const { message } = App.useApp(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [report, setReport] = useState<File | null>(null); const [form] = Form.useForm(); const answer = Form.useWatch('answer', form); const bad = answer === 'rejected' || answer === 'correction';
  const save = async (v: { answer: Reply['answer']; on: Dayjs; reference?: string; note?: string; due_on?: Dayjs }) => {
    if (bad && !report && !v.note?.trim()) { message.error('Describe the problem or attach the plan’s report.'); return; } setBusy(true);
    try {
      let document_id: string | null = null; if (report) { const r = await uploadFile('/api/documents/upload', report, { on_duplicate: 'keep_both', description: 'Plan’s report on a data file' }, () => undefined).done; document_id = (r.results?.[0] as { document?: { id: string } } | undefined)?.document?.id ?? null; }
      await act('record_plan_file_answer', { file_id: fileId, answer: v.answer, on: v.on.format('YYYY-MM-DD'), reference: v.reference || null, note: v.note || null, document_id, due_on: bad ? v.due_on?.format('YYYY-MM-DD') : null });
      message.success('Answer recorded'); setOpen(false); setReport(null); form.resetFields(); onSaved();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="ss-gap-top">
      <Typography.Title level={5}>Plan’s answer</Typography.Title>
      {replies.map((r, i) => <div key={i} className="exch-row-tight"><Tag color={WORD[r.answer].color}>{WORD[r.answer].label}</Tag><span>{formatDate(r.on)}{r.reference ? ` · ${r.reference}` : ''} · {r.by}{r.note ? ` · ${r.note}` : ''}</span>{r.document_id && <Link to={`/o/document/${r.document_id}`}>Report</Link>}</div>)}
      {!replies.length && !canWork && <Typography.Text type="secondary">None recorded</Typography.Text>}
      {canWork && <Button onClick={() => setOpen(true)}>Record answer</Button>}
      <Modal open={open} title="Record the plan’s answer" okText="Record answer" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ on: dayjs(agencyToday()) }} onFinish={(v) => void save(v)}>
          <Form.Item name="answer" label="Answer" rules={[{ required: true, message: 'Answer is required.' }]}><Select placeholder="Select" options={Object.entries(WORD).map(([value, w]) => ({ value, label: w.label }))} /></Form.Item>
          <Form.Item name="on" label="Date of the answer" rules={[{ required: true, message: 'Date of the answer is required.' }]}><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
          <Form.Item name="reference" label="Reference"><Input maxLength={250} /></Form.Item>
          {bad && <><Form.Item name="note" label="What is wrong"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
            <Form.Item label="Plan’s report"><Upload maxCount={1} beforeUpload={(f) => { setReport(f); return false; }} onRemove={() => { setReport(null); }}><Button icon={<UploadOutlined />}>Choose file</Button></Upload></Form.Item>
            <Form.Item name="due_on" label="Corrected file due" rules={[{ required: true, message: 'Corrected file due is required.' }]}><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item></>}
        </Form>
      </Modal>
    </div>
  );
}
