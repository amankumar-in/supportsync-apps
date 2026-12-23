// What the health plan is told about a referral: dated statuses by named people, each reported once in the monthly return file.
// Precedent: the referral status history of Unite Us (a dated line per status, who set it, and one button for the next).
import { Alert, App, Button, Form, Input, Modal, Select, Space, Tag, Timeline, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { ROUTES } from '../planforms/api';
import { ProofFields, ProofLink, type ProofFile } from '../planforms/ProofFields';

export interface Suggested { status: string; on: string; closure_reason: string | null; why: string; choose?: string[] }
interface Entry { id: string; status: string; on_date: string; closure_reason: string | null; note: string | null; source: 'agency' | 'plan'; by_name: string; corrects_id: string | null; correction_reason: string | null; reported_file_id: string | null; reported_file: string | null; reported_via: string | null; reported_ref: string | null; reported_doc: string | null; reported_by: string | null; reported_on: string | null; replaced: boolean }
type Loop = { tracked: false } | { tracked: true; entries: Entry[]; tell: { by_hand: boolean; route: string | null }; decision: { needed: boolean; on: string | null; denied: boolean; number: string | null }; suggestion: Suggested | null; closed: boolean; may_edit: boolean };
export const useLoopLabels = () => { const { option } = useMeta(); return { status: (v: string) => option('referral_loop_status', v)?.label ?? v, color: (v: string) => option('referral_loop_status', v)?.color ?? 'default', reason: (v: string) => (option('referral_loop_closure', v)?.label ?? v).replace(/^\d\s/, '') }; };

/** Records a status, or corrects the latest one. */
export function StatusDialog({ referralId, preset, correct, onClose, onSaved }: { referralId: string; preset?: Suggested | null; correct?: Entry | null; onClose: () => void; onSaved: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm<{ status: string; on: string; closure_reason?: string; note?: string; reason?: string }>(); const status = Form.useWatch('status', form); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const why = status === 'loop_closed' || status === 'declined'; const reasons = (picklist('referral_loop_closure')?.options ?? []).filter((o) => o.value !== '7' && (!preset?.choose || preset.choose.includes(o.value)));
  const save = async () => {
    const v = await form.validateFields(); setBusy(true); setError(null); const closure_reason = why ? v.closure_reason ?? null : null;
    try {
      const r = await act<{ warnings: string[] }>(correct ? 'correct_referral_status' : 'record_referral_status', correct ? { entry_id: correct.id, status: v.status, on: v.on, closure_reason, reason: v.reason } : { referral_id: referralId, status: v.status, on: v.on, closure_reason, note: v.note || null });
      if (r.warnings.length) message.warning(r.warnings[0]!); else message.success(correct ? 'Status corrected' : 'Status recorded'); onSaved(); onClose();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'The status was not saved.'); } finally { setBusy(false); }
  };
  return (
    <Modal title={correct ? 'Correct status' : 'Record status'} open onCancel={onClose} okText={correct ? 'Save correction' : 'Record status'} confirmLoading={busy} onOk={() => void save()} destroyOnHidden>
      {error && <Alert className="ss-gap-bottom" type="error" showIcon title={error} />}
      <Form form={form} layout="vertical" initialValues={correct ? { status: correct.status, on: correct.on_date, closure_reason: correct.closure_reason ?? undefined } : { status: preset?.status, on: preset?.on ?? agencyToday(), closure_reason: preset?.closure_reason ?? undefined }}>
        <Form.Item name="status" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><Select placeholder="Select" options={(picklist('referral_loop_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="on" label="Date of status" rules={[{ required: true, message: 'Date of status is required.' }]}><DateInput /></Form.Item>
        {why && <Form.Item name="closure_reason" label="Closure reason" rules={[{ required: status === 'loop_closed', message: 'Closure reason is required.' }]}><Select placeholder="Select" allowClear options={reasons.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
        {correct ? <Form.Item name="reason" label="Reason for correction" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason for correction is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
          : <Form.Item name="note" label="Note for staff"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** How staff told the plan, for a plan that takes no return file. */
function ToldDialog({ referralId, entries, route, onClose, onSaved }: { referralId: string; entries: Entry[]; route: string | null; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp(); const label = useLoopLabels(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const save = async (v: { entry_ids: string[]; via: string; on: string; reference?: string; proof?: ProofFile }) => { setBusy(true); setError(null); try { await act('record_referral_status_told', { entry_ids: v.entry_ids, via: v.via, on: v.on, reference: v.reference ?? null, document_id: v.proof?.id ?? null }); message.success('Saved'); onSaved(); onClose(); } catch (e) { setError(e instanceof ApiError ? e.message : 'This was not saved.'); } finally { setBusy(false); } };
  return (
    <Modal title="Record how the plan was told" open onCancel={onClose} okText="Record as sent" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      {error && <Alert className="ss-gap-bottom" type="error" showIcon title={error} />}
      <Form form={form} layout="vertical" initialValues={{ entry_ids: entries.map((e) => e.id), via: route ?? undefined, on: agencyToday() }} onFinish={(v) => void save(v)}>
        <Form.Item name="entry_ids" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><Select mode="multiple" options={entries.map((e) => ({ value: e.id, label: `${label.status(e.status)}, ${formatDate(e.on_date)}` }))} /></Form.Item>
        <Form.Item name="via" label="Sent by" rules={[{ required: true, message: 'Sent by is required.' }]}><Select options={ROUTES} /></Form.Item>
        <ProofFields object="referral" record={referralId} />
        <Form.Item name="on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}

export function StatusHistory({ referralId, memberId }: { referralId: string; memberId: string | null }) {
  const client = useQueryClient(); const label = useLoopLabels(); const [telling, setTelling] = useState(false); const [dialog, setDialog] = useState<null | { preset?: Suggested | null; correct?: Entry }>(null);
  const q = useQuery({ queryKey: ['intake', 'loop', referralId], queryFn: () => act<Loop>('get_referral_loop', { referral_id: referralId }) }); const d = q.data;
  if (!d || !d.tracked) return null; const s = d.suggestion; const last = d.entries.filter((e) => !e.replaced).at(-1); const waiting = d.decision.needed && !d.decision.on;
  const untold = d.tell.by_hand ? d.entries.filter((e) => !e.replaced && e.source === 'agency' && !e.reported_via && !e.reported_file_id) : [];
  const refresh = () => { void client.invalidateQueries({ queryKey: ['intake'] }); };
  return (
    <section className="ri-card" aria-label="Referral status">
      <Typography.Title level={5}>Referral status</Typography.Title>
      {waiting && <Typography.Paragraph type="secondary">The plan has not decided the authorization. A status can be recorded from the day it decides.{memberId && <> <Link to={`/o/member/${memberId}?tab=case#authorization`}>Record the decision</Link></>}</Typography.Paragraph>}
      {s && d.may_edit && (
        <div className="ri-suggest">
          <div><strong>{label.status(s.status)}</strong>, {formatDate(s.on)}{s.closure_reason ? ` · ${label.reason(s.closure_reason)}` : ''}</div>
          <Typography.Text type="secondary" className="ri-small">{s.why}</Typography.Text>
          <Button type="primary" size="small" onClick={() => setDialog({ preset: s })}>{s.choose ? 'Choose a reason' : 'Record this status'}</Button>
        </div>
      )}
      {d.entries.length > 0 ? (
        <Timeline className="ri-timeline" items={[...d.entries].reverse().map((e) => ({
          color: 'gray', content: (
            <div className={e.replaced ? 'ri-replaced' : undefined}>
              <div><strong>{label.status(e.status)}</strong>, {formatDate(e.on_date)}{e.closure_reason ? ` · ${label.reason(e.closure_reason)}` : ''}</div>
              <div className="ri-small ri-muted">{e.source === 'plan' ? 'Set by the plan' : e.by_name}{e.correction_reason ? ` · Correction: ${e.correction_reason}` : ''}</div>
              <Space size={6} wrap>
                {e.replaced && <Tag>Corrected</Tag>}
                {e.reported_via && <span className="ri-small">Plan told {formatDate(e.reported_on!)} · {[ROUTES.find((r) => r.value === e.reported_via)?.label, e.reported_ref, e.reported_by].filter(Boolean).join(' · ')}{e.reported_doc && <> · <ProofLink id={e.reported_doc} /></>}</span>}
                {d.tell.by_hand && e.source === 'agency' && !e.replaced && !e.reported_via && !e.reported_file && <Tag color="orange">Plan not told</Tag>}
                {e.reported_file && <Link className="ri-small" to={`/exchange?tab=send&file=${e.reported_file_id}`}>Reported in {e.reported_file}</Link>}
                {e.id === last?.id && e.source === 'agency' && !e.reported_file_id && !e.reported_via && d.may_edit && <Button type="link" size="small" className="ri-link" onClick={() => setDialog({ correct: e })}>Correct</Button>}
              </Space>
            </div>
          ),
        }))} />
      ) : !s && !waiting && <Typography.Text type="secondary">No status recorded</Typography.Text>}
      {d.may_edit && !d.closed && !waiting && <Button size="small" onClick={() => setDialog({})}>{s ? 'Record another status' : 'Record status'}</Button>}
      {untold.length > 0 && d.may_edit && <Button size="small" onClick={() => setTelling(true)}>Record how the plan was told</Button>}
      {telling && <ToldDialog referralId={referralId} entries={untold} route={d.tell.route} onClose={() => setTelling(false)} onSaved={refresh} />}
      {dialog && <StatusDialog referralId={referralId} preset={dialog.preset} correct={dialog.correct} onClose={() => setDialog(null)} onSaved={refresh} />}
    </section>
  );
}
