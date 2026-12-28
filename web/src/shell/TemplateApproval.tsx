// Approving a document template for real members: on its page, and at the moment somebody uses one that is not approved. Precedent: DocuSign CLM and Veeva Vault, where a document says who approved which version.
import { App, Button, Form, Input, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { act } from '../lib/act';
import { ApiError } from '../lib/api';
import { answerUnapprovedWith, type Unapproved } from '../lib/template-approval';

const said = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
export function ApproveTemplate({ template: t, draft = false, unwritten = '', onClose }: { template: Unapproved; draft?: boolean; /** What is still to be written, in one sentence. */ unwritten?: string; onClose: (approved: boolean) => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<{ lawyer_approval?: string; translator_review?: string }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const translated = t.language.toLowerCase() !== 'english';
  const run = async (work: () => Promise<unknown>, done: string, approved: boolean) => { setBusy(true); setProblem(null); try { await work(); message.success(done); onClose(approved); } catch (e) { setProblem(said(e)); if (e instanceof ApiError) form.setFields(e.fields.map((f) => ({ name: f.path as 'translator_review', errors: [f.message] }))); } finally { setBusy(false); } };
  const approve = async () => { const v = await form.validateFields().catch(() => null); if (v) await run(() => act('approve_document_template', { template_id: t.template_id, draft, lawyer_approval: v.lawyer_approval || null, translator_review: v.translator_review || null }), 'Template approved', true); };
  return <Modal open title={t.can_approve ? 'Approve template' : 'Template not approved'} width={480} zIndex={1150} onCancel={() => onClose(false)} destroyOnHidden footer={<><Button onClick={() => onClose(false)}>Cancel</Button>{t.can_approve ? <Button type="primary" loading={busy} onClick={() => void approve()}>Approve</Button> : <Button type="primary" loading={busy} onClick={() => void run(() => act('ask_template_approval', { template_id: t.template_id }), 'Administrators notified', false)}>Ask for approval</Button>}</>}>
    {problem && <p className="dx-problem" role="alert">{problem}</p>}
    {t.can_approve && unwritten && <p><b>{unwritten}</b></p>}
    {t.can_approve ? <><p>“{t.name}” can be used with real members once you approve its wording. Your name and today’s date are recorded.</p>
      <Form form={form} layout="vertical">
        <Form.Item name="lawyer_approval" label="Lawyer’s reference"><Input maxLength={300} placeholder="Name, date" /></Form.Item>
        {translated && <Form.Item name="translator_review" label="Translation reviewed by" rules={[{ required: true, whitespace: true, message: 'Enter who reviewed the translation.' }]}><Input maxLength={300} placeholder="Name, date" /></Form.Item>}
      </Form></> : <p>An administrator must approve “{t.name}” before it can be used with real members.</p>}
  </Modal>;
}
/** Mounted once in the shell. */
export function TemplateApprovals() {
  const [about, setAbout] = useState<Unapproved | null>(null); const done = useRef<((yes: boolean) => void) | null>(null);
  useEffect(() => { answerUnapprovedWith((t) => new Promise((resolve) => { done.current?.(false); done.current = resolve; setAbout(t); })); return () => answerUnapprovedWith(null); }, []);
  return about && <ApproveTemplate template={about} onClose={(yes) => { setAbout(null); done.current?.(yes); done.current = null; }} />;
}
