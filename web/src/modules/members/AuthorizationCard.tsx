// Authorization for ECM services on the member's case (flow phase 5). Before a request: what it needs, read from the
// records, and the date it is due. After it is sent: how and when it went and when the plan's decision is due. Then
// the plan's request for more (and the reply), or its decision, recorded from the plan's own notice.
// Precedent: prior-authorization worklists in practice management systems (status, clock, next action in one row).
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, MinusCircleOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import { ProofFields, type ProofFile } from '../planforms/ProofFields';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RenewalSteps, type Renewal } from './AuthorizationRenewal';
import { dateFormats } from '../../lib/dates-input';
import '../../styles/members.css';

interface Item { key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string }; state?: 'ready' | 'missing' | 'out_of_date' | 'to_confirm' }
interface Auth {
  id: string; number: string; type: string; status: string; plan_reference: string | null; requested_on: string | null; expedited: boolean; decision_due: string | null; decision_on: string | null; start_date: string | null; end_date: string | null;
  units_authorized: number | null; units_used: number | null; submitted_via: string | null; request_reference: string | null; denial_reason: string | null; info_requested: string | null; info_requested_on: string | null; info_due: string | null;
  info_replied_on: string | null; renewal_due: string | null; decision_late: boolean; info_late: boolean;
}
interface Panel {
  sent_form?: { id: string; number: string; title: string; via: string | null; on: string | null; reference: string | null } | null;
  episode: { id: string; number: string; stage: string } | null; payer: { id: string; name: string; portal: string | null; route?: string | null } | null; required: boolean | null; kind?: 'initial' | 'reauthorization';
  streamlined?: { id: string; number: string; end_date: string | null } | null;
  current: Auth | null; history: Auth[]; checklist: { items: Item[]; ready: boolean } | null;
  presumptive: { engaged_on: string; ends_on: string; request_by: string; late: boolean; source: string } | null; rules?: { routine: string; urgent: string; renewal: string }; canEdit: boolean; today?: string; renewal?: Renewal | null;
}
type Dialog = null | 'send' | 'info' | 'reply' | 'decision';
const ROUTES = [{ value: 'portal', label: 'Plan portal' }, { value: 'x12_278', label: 'Electronic (278)' }, { value: 'fax', label: 'Fax' }, { value: 'secure_email', label: 'Secure email' }, { value: 'phone', label: 'Phone' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' }];
const iso = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null);
/** Dates inside a sentence from the server, shown the way the rest of the screen shows dates. */
const plainDates = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function AuthorizationCard({ memberId, onChanged }: { memberId: string; onChanged?: () => void }) {
  const { message } = App.useApp();
  const { option, picklist } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['member-authorization', memberId], queryFn: () => api<Panel>(`/api/members/${memberId}/authorization`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sendForm] = Form.useForm(); const [infoForm] = Form.useForm(); const [replyForm] = Form.useForm(); const [decisionForm] = Form.useForm();
  const decisionKind = Form.useWatch('decision', decisionForm);
  const open = (next: Dialog) => { setProblem(null); for (const f of [sendForm, infoForm, replyForm, decisionForm]) f.resetFields(); setDialog(next); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setProblem(null);
    try { await work(); void message.success(done); setDialog(null); await Promise.all([client.invalidateQueries({ queryKey: ['member-authorization', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] })]); onChanged?.(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };

  if (q.isLoading) return <section className="cs-auth"><Skeleton active paragraph={{ rows: 3 }} title={false} /></section>;
  if (q.error || !q.data) return <section className="cs-auth"><Alert type="error" showIcon title="Authorization could not be loaded." description={(q.error as Error | null)?.message} /></section>;
  const d = q.data;
  if (!d.episode) return null;
  const a = d.current;
  const status = a ? option('auth_status', a.status) : null;
  const waiting = a && ['submitted', 'pended'].includes(a.status);
  const approved = a && ['approved', 'partial'].includes(a.status);
  const notReady = (d.checklist?.items ?? []).filter((i) => !i.done && !i.optional);
  const renewing = d.kind === 'reauthorization' && Boolean(d.renewal) && !waiting;
  // A renewal goes to the plan only after a supervisor approved the packet.
  const reviewBlocks = renewing && Boolean(d.checklist) && d.renewal?.review?.status !== 'approved';
  const refresh = () => { void client.invalidateQueries({ queryKey: ['member-authorization', memberId] }); onChanged?.(); };
  const startRenewal = () => run(() => api(`/api/members/${memberId}/authorization/renewal`, { json: {} }), 'Renewal started');

  return (
    <section className="cs-auth" id="authorization" aria-label="ECM authorization">
      <header className="cs-auth-head">
        <Typography.Title level={5}>ECM authorization{d.payer ? `: ${d.payer.name}` : ''}</Typography.Title>
        {a && <span className="cs-auth-tags"><Tag color={status?.color ?? 'default'} variant="filled">{status?.label ?? a.status}</Tag><Link to={`/o/authorization/${a.id}`}>{a.number}</Link></span>}
      </header>
      {d.required === false && <Alert type="info" showIcon title={`${d.payer?.name ?? 'This payer'} does not require authorization for ECM services.`} />}
      {problem && !dialog && <Alert type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}

      {d.presumptive && (
        <p className={d.presumptive.late ? 'cs-auth-clock is-late' : 'cs-auth-clock'}><ClockCircleOutlined /> Member agreed {formatDate(d.presumptive.engaged_on)}. {d.streamlined ? <>The streamlined period <Link to={`/o/authorization/${d.streamlined.id}`}>{d.streamlined.number}</Link> runs until {formatDate(d.streamlined.end_date)}.</> : <>The plan’s guide lets services run until {formatDate(d.presumptive.ends_on)} without an authorization, for providers with an arrangement.</>} Request {d.presumptive.late ? 'was' : 'is'} due <strong>{formatDate(d.presumptive.request_by)}</strong>. <Typography.Text type="secondary">{d.presumptive.source}</Typography.Text>{d.canEdit && !d.streamlined && <> <Button size="small" loading={busy} onClick={() => void run(() => api(`/api/members/${memberId}/authorization/streamlined`, { json: {} }), 'Streamlined period started')}>Start streamlined period</Button></>}</p>
      )}

      {approved && (
        <dl className="cs-auth-facts">
          <dt>Plan reference</dt><dd>{a!.plan_reference ?? 'Not recorded'}</dd>
          <dt>Approved period</dt><dd>{formatDate(a!.start_date)} to {formatDate(a!.end_date)}{a!.units_authorized !== null ? ` · ${a!.units_authorized} units (${a!.units_used ?? 0} used)` : ''}</dd>
          <dt>Decision date</dt><dd>{formatDate(a!.decision_on)}</dd>
          {a!.renewal_due && <><dt>Renewal due</dt><dd className={d.today && a!.renewal_due < d.today ? 'cs-late' : ''}>{formatDate(a!.renewal_due)}</dd></>}
          {a!.status === 'partial' && a!.denial_reason && <><dt>Not approved</dt><dd>{a!.denial_reason}</dd></>}
        </dl>
      )}

      {waiting && (
        <>
          <dl className="cs-auth-facts">
            <dt>Submitted</dt><dd>{formatDate(a!.requested_on)} · {ROUTES.find((r) => r.value === a!.submitted_via)?.label ?? a!.submitted_via ?? 'No submission method'}{a!.request_reference ? ` · ${a!.request_reference}` : ''}{a!.expedited ? ' · Expedited' : ''}</dd>
            {a!.status === 'submitted' && <><dt>Decision due</dt><dd className={a!.decision_late ? 'cs-late' : ''}>{formatDate(a!.decision_due)}{a!.decision_late ? ': overdue' : ''}</dd></>}
            {a!.status === 'pended' && <><dt>Information requested</dt><dd>{a!.info_requested} <Typography.Text type="secondary">({formatDate(a!.info_requested_on)})</Typography.Text></dd><dt>Reply due</dt><dd className={a!.info_late ? 'cs-late' : ''}>{formatDate(a!.info_due)}{a!.info_late ? ': overdue' : ''}</dd></>}
          </dl>
          {d.canEdit && (
            <div className="cs-auth-actions">
              {a!.status === 'pended' && <Button type="primary" onClick={() => open('reply')}>Record reply</Button>}
              <Button type={a!.status === 'submitted' ? 'primary' : 'default'} onClick={() => open('decision')}>Record decision</Button>
              {a!.status === 'submitted' && <Button onClick={() => open('info')}>Record information request</Button>}
            </div>
          )}
        </>
      )}

      {d.renewal?.lapse && (waiting || !d.renewal.draft_id) && <Alert type="warning" showIcon title={d.renewal.lapse.with_plan ? `Authorization ended ${formatDate(d.renewal.lapse.since)}. Renewal is with the plan.` : `Authorization ended ${formatDate(d.renewal.lapse.since)}. No renewal is approved.`} description="Charges after the end date are held until the plan approves a new period." />}

      {d.checklist && (
        <>
          <Typography.Text strong>{d.kind === 'reauthorization' ? 'Renewal checklist' : 'Request checklist'}</Typography.Text>
          <ul className="cs-auth-list">
            {d.checklist.items.map((i) => (
              <li key={i.key}>
                {i.done ? <CheckCircleFilled className="cs-yes" /> : i.optional ? <MinusCircleOutlined className="cs-maybe" /> : <CloseCircleFilled className="cs-no" />}
                <span><strong>{i.label}</strong>{i.state === 'out_of_date' && <Tag variant="filled" color="orange" className="cs-auth-opt">Out of date</Tag>}{i.state === 'to_confirm' ? <Tag variant="filled" className="cs-auth-opt">Confirm with plan</Tag> : i.optional && <Tag variant="filled" className="cs-auth-opt">Optional</Tag>}{i.detail && <Typography.Text type="secondary" className="cs-auth-detail">{plainDates(i.detail)}</Typography.Text>}</span>
                {!i.done && i.fix && <Link to={i.fix.path}>{i.fix.label}</Link>}
              </li>
            ))}
          </ul>
          {renewing && d.renewal && (d.renewal.draft_id
            ? <RenewalSteps memberId={memberId} episodeId={d.episode.id} renewal={d.renewal} canEdit={d.canEdit} checklistReady={d.checklist.ready} onChanged={refresh} />
            : d.canEdit && <div className="cs-auth-actions"><Button type="primary" loading={busy} onClick={() => void startRenewal()}>Start renewal</Button></div>)}
          {d.canEdit && (!renewing || d.renewal?.draft_id) && <div className="cs-auth-actions"><Button type={d.checklist.ready && !reviewBlocks ? 'primary' : 'default'} disabled={reviewBlocks} title={reviewBlocks ? 'Supervisor approval of the packet is required first.' : undefined} onClick={() => open('send')}>Record submission</Button>{d.payer?.portal && <a href={d.payer.portal} target="_blank" rel="noreferrer">Plan portal</a>}</div>}
          {d.rules && <Typography.Text type="secondary" className="cs-auth-detail">{d.rules.routine} {d.rules.urgent}{d.kind === 'reauthorization' ? ` ${d.rules.renewal}` : ''}</Typography.Text>}
        </>
      )}

      {d.history.filter((h) => h.id !== a?.id).length > 0 && (
        <details className="cs-auth-history"><summary>Request history ({d.history.filter((h) => h.id !== a?.id).length})</summary>
          <ul className="cs-auth-list">{d.history.filter((h) => h.id !== a?.id).map((h) => <li key={h.id}><span><Link to={`/o/authorization/${h.id}`}>{h.number}</Link> <Tag variant="filled" color={option('auth_status', h.status)?.color ?? 'default'}>{option('auth_status', h.status)?.label ?? h.status}</Tag><Typography.Text type="secondary" className="cs-auth-detail">{h.requested_on ? `Submitted ${formatDate(h.requested_on)}` : ''}{h.decision_on ? ` · decision ${formatDate(h.decision_on)}` : ''}{h.denial_reason ? ` · ${h.denial_reason}` : ''}</Typography.Text></span></li>)}</ul>
        </details>
      )}

      <Modal open={dialog === 'send'} title="Record submission" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void sendForm.validateFields().then((v: { route: string; requestedOn: Dayjs; expedited?: boolean; unitsRequested?: number; reference?: string; proof?: ProofFile; overrideReason?: string }) => run(() => api(`/api/members/${memberId}/authorization/request`, { json: { planFormId: d.sent_form?.id ?? null, route: v.route, requestedOn: iso(v.requestedOn), expedited: v.expedited === true, unitsRequested: v.unitsRequested ?? null, reference: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null, overrideReason: v.overrideReason?.trim() || null } }), 'Submission recorded.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        {d.sent_form && <Alert className="cs-auth-alert" type="info" showIcon title={<>From <Link to={`/plan-forms/${d.sent_form.id}`}>{d.sent_form.title} {d.sent_form.number}</Link></>} />}
        <Form form={sendForm} layout="vertical" requiredMark={false} initialValues={{ route: d.sent_form?.via ?? d.payer?.route ?? 'portal', requestedOn: d.sent_form?.on ? dayjs(d.sent_form.on) : agencyDay(), reference: d.sent_form?.reference ?? undefined, expedited: false }}>
          <Form.Item name="route" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><Select options={ROUTES.filter((r) => r.value !== 'x12_278')} /></Form.Item>
          <Form.Item name="requestedOn" label="Date submitted" rules={[{ required: true, message: 'Date submitted is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <Form.Item name="expedited" valuePropName="checked" extra="Expedited requests are decided in 72 hours; routine in up to 5 business days."><Checkbox>Expedited</Checkbox></Form.Item>
          <Form.Item name="unitsRequested" label="Units requested"><InputNumber min={0} max={100000} className="cs-wide" /></Form.Item>
          {d.sent_form ? <Form.Item name="reference" label="Confirmation number"><Input maxLength={200} /></Form.Item> : <ProofFields object="member" record={memberId} />}
          {notReady.length > 0 && <Form.Item name="overrideReason" label="Override reason" extra={`Missing: ${notReady.map((i) => i.label.toLowerCase()).join('; ')}`} rules={[{ required: true, whitespace: true, message: 'Override reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
        </Form>
      </Modal>

      <Modal open={dialog === 'info'} title="Record information request" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void infoForm.validateFields().then((v: { what: string; askedOn: Dayjs; dueOn: Dayjs }) => run(() => api(`/api/authorizations/${a!.id}/info-request`, { json: { what: v.what, askedOn: iso(v.askedOn), dueOn: iso(v.dueOn) } }), 'Information request recorded.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form form={infoForm} layout="vertical" requiredMark={false} initialValues={{ askedOn: agencyDay() }}>
          <Form.Item name="what" label="Information requested" rules={[{ required: true, whitespace: true, message: 'Information requested is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
          <Form.Item name="askedOn" label="Date requested" rules={[{ required: true, message: 'Date requested is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <Form.Item name="dueOn" label="Reply due" rules={[{ required: true, message: 'Reply due is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} className="cs-wide" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'reply'} title="Record reply" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void replyForm.validateFields().then((v: { repliedOn: Dayjs; reference?: string; proof?: ProofFile }) => run(() => api(`/api/authorizations/${a!.id}/info-reply`, { json: { repliedOn: iso(v.repliedOn), reference: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null } }), 'Reply recorded.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form form={replyForm} layout="vertical" requiredMark={false} initialValues={{ repliedOn: agencyDay() }}>
          <Form.Item name="repliedOn" label="Date replied" rules={[{ required: true, message: 'Date replied is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <ProofFields object="member" record={memberId} />
        </Form>
      </Modal>

      <Modal open={dialog === 'decision'} title="Record decision" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void decisionForm.validateFields().then((v: { decision: 'approved' | 'partial' | 'denied'; decisionOn: Dayjs; planReference?: string; period?: [Dayjs, Dayjs]; unitsAuthorized?: number; reason?: string; evidenceSource?: string }) => run(() => api(`/api/authorizations/${a!.id}/decision`, { json: { decision: v.decision, decisionOn: iso(v.decisionOn), planReference: v.planReference?.trim() || null, startDate: iso(v.period?.[0]), endDate: iso(v.period?.[1]), unitsAuthorized: v.unitsAuthorized ?? null, evidenceSource: v.evidenceSource ?? null, reason: v.reason?.trim() || null } }), v.decision === 'denied' ? 'Denial recorded. A follow-up task was created.' : 'Approval recorded. Assessment and care plan due dates run from the decision date.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form form={decisionForm} layout="vertical" requiredMark={false} initialValues={{ decision: 'approved', decisionOn: agencyDay() }}>
          <Form.Item name="decision" label="Decision"><Radio.Group options={[{ value: 'approved', label: 'Approved' }, { value: 'partial', label: 'Partially approved' }, { value: 'denied', label: 'Denied' }]} /></Form.Item>
          <Form.Item name="decisionOn" label="Decision date" rules={[{ required: true, message: 'Decision date is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          {decisionKind !== 'denied' && (
            <>
              <Form.Item name="planReference" label="Plan reference" rules={[{ required: true, whitespace: true, message: 'Plan reference is required.' }]}><Input maxLength={60} /></Form.Item>
              <Form.Item name="period" label="Approved period" rules={[{ required: true, message: 'Approved period is required.' }]}><DatePicker.RangePicker format={dateFormats('MMM D, YYYY')} className="cs-wide" /></Form.Item>
              <Form.Item name="unitsAuthorized" label="Units approved" extra="Leave empty when the plan states none."><InputNumber min={0} max={100000} className="cs-wide" /></Form.Item>
              <Form.Item name="evidenceSource" label="Evidence source" rules={[{ required: true, message: 'Evidence source is required.' }]}><Select options={(picklist('auth_evidence')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            </>
          )}
          {decisionKind !== 'approved' && <Form.Item name="reason" label={decisionKind === 'denied' ? 'Denial reason' : 'Not approved'} rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>}
        </Form>
      </Modal>
    </section>
  );
}
