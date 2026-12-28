// The short questions about one coverage: what the member said, stop using it, which check proves it, who pays before Medicare, its files, and a check for a chosen day.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDateTime } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { RecordFiles } from '../documents/files/RecordFiles';
import { coverageName, errorText, rankLabel } from './shared';
import type { Check, CoverageRow } from './types';

export type CoverageAsk = 'said' | 'stop' | 'confirm' | 'msp' | 'files'; const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const ANSWERS = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Not known' }];

export function CoverageDialog({ kind, coverage, checks, onClose, onSaved }: { kind: CoverageAsk; coverage: CoverageRow; checks: Check[]; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const msp = useQuery({ queryKey: ['eligibility', 'msp'], enabled: kind === 'msp', queryFn: () => act<{ questions: Array<{ key: string; label: string }> }>('list_medicare_secondary_questions', {}) });
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); setProblem(null); try { await act(name, { coverage_id: coverage.id, ...input }); void message.success(done); onSaved(); onClose(); } catch (e) { setProblem(errorText(e, 'This was not saved.')); } finally { setBusy(false); } };
  const error = <Notice of={[problem && { tone: 'bad', title: problem }]} />; const proofs = checks.filter((k) => k.payer_id === coverage.payer_id && k.status === 'active' && !k.replaced_by_id);
  if (kind === 'files') return <Drawer open title={`Files of ${coverageName(coverage)}`} size={960} onClose={onClose} destroyOnHidden><RecordFiles object="coverage" id={coverage.id} label={coverageName(coverage)} /></Drawer>;
  if (kind === 'msp') return (
    <Drawer open title="Who pays before Medicare" size={640} onClose={onClose} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save answers</Button></div>}>
      {error}<p>Medicare’s questions (Medicare Secondary Payer). Another plan sometimes has to pay first.</p>
      {msp.isLoading ? <Skeleton active /> : msp.error ? <Notice of={[{ tone: 'bad', title: 'The questions could not be loaded', action: <Button size="small" onClick={() => void msp.refetch()}>Try again</Button> }]} /> : <Form form={form} layout="vertical" initialValues={{ answered_on: agencyToday(), ...(coverage.msp_answers ? { answers: coverage.msp_answers.answers, details: coverage.msp_answers.details } : {}) }} onFinish={(v) => void run('save_medicare_secondary_questions', v as Record<string, unknown>, 'Answers saved')}>
        {(msp.data?.questions ?? []).map((q) => <Form.Item key={q.key} name={['answers', q.key]} label={q.label} rules={[{ required: true, message: 'Choose an answer.' }]}><Choose options={ANSWERS} /></Form.Item>)}
        <Form.Item name="details" label="Other payers, with policy numbers"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item><div className="elig-two"><Form.Item name="answered_by" label="Answered by" rules={need('Answered by')}><Input maxLength={160} /></Form.Item><Form.Item name="answered_on" label="Date answered" rules={need('Date answered')}><DateInput /></Form.Item></div>
      </Form>}
    </Drawer>
  );
  const [title, ok] = kind === 'said' ? ['Record what the member said', 'Record'] : kind === 'stop' ? [`Stop using ${coverageName(coverage)}`, 'Stop using'] : ['Mark coverage verified', 'Mark verified'];
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ loading: busy, danger: kind === 'stop', disabled: kind === 'confirm' && !proofs.length }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      {error}
      <Form form={form} layout="vertical" initialValues={{ check_id: proofs.length === 1 ? proofs[0]!.id : undefined }} onFinish={(v: Record<string, unknown>) => void (kind === 'said' ? run('report_coverage_change', v, 'Recorded. A task asks for an eligibility check.') : kind === 'stop' ? run('deactivate_coverage', v, 'No longer used') : run('mark_coverage_verified', v, 'Coverage verified'))}>
        {kind === 'said' && <><Form.Item name="said" label="What the member said" rules={need('What the member said')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item><Form.Item name="new_plan" label="Plan reported"><Input maxLength={200} /></Form.Item></>}
        {kind === 'stop' && <><p>New checks and charges no longer use it. It stays on file and can be used again. If the plan ended, set an end date instead.</p><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input maxLength={500} /></Form.Item></>}
        {kind === 'confirm' && (proofs.length ? <Form.Item name="check_id" label="Supporting eligibility check" rules={need('Check')}><Select showSearch={searchBox(proofs.length)} options={proofs.map((k) => ({ value: k.id, label: `${k.number}, ${formatDateTime(k.run_at)}` }))} /></Form.Item> : <p>No check of this payer says that the coverage is active. Check eligibility first.</p>)}
      </Form>
    </Modal>
  );
}

/** Which coverage, and for which day. The coverage that pays first and today are filled in, so that one press asks the payer. */
export function AskDay({ memberId, list, today, onAsk, onByHand, onClose }: { memberId: string; list: CoverageRow[]; today: string; onAsk: (c: CoverageRow, on: string) => void; onByHand?: (c: CoverageRow, on: string) => void; onClose: () => void }) {
  const [form] = Form.useForm<{ coverage: string; on: string }>(); const chosen = (v: { coverage: string }) => list.find((c) => c.id === v.coverage) ?? list[0]!;
  const byHand = async () => { const v = await form.validateFields().catch(() => null); if (v) { onClose(); onByHand!(chosen(v), v.on); } };
  return (
    <Modal open title="Check coverage" onCancel={onClose} destroyOnHidden okText="Check now" onOk={() => form.submit()}>
      <Form form={form} layout="vertical" initialValues={{ coverage: list[0]?.id, on: today }} onFinish={(v) => { onClose(); onAsk(chosen(v), v.on); }}>
        {list.length > 1 ? <Form.Item name="coverage" label="Coverage" rules={need('Coverage')}><Select showSearch={searchBox(list.length)} options={list.map((c) => ({ value: c.id, label: `${coverageName(c)}, ${rankLabel(c.rank).toLowerCase()}` }))} /></Form.Item> : <p>{coverageName(list[0]!)}{list[0]!.member_number_text ? `, member ID ${list[0]!.member_number_text}` : ''}</p>}
        <Form.Item name="on" label="Covered on" rules={need('Covered on')}><DateInput what="Covered on" /></Form.Item>
      </Form>
      <p className="mm-ways">{onByHand && <Button type="link" onClick={() => void byHand()}>Record a check made by hand</Button>}<Link to={`/eligibility?member=${memberId}`}>Ask about a range of dates or one kind of service</Link></p>
    </Modal>
  );
}
