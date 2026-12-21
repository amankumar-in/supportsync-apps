// Authorization for ECM services on the member's case (flow phase 5). Before a request: what it needs, read from the
// records, and the date it is due. After it is sent: how and when it went and when the plan's decision is due. Then
// the plan's request for more (and the reply), or its decision, recorded from the plan's own notice.
// Precedent: prior-authorization worklists in practice management systems (status, clock, next action in one row).
import { AuditOutlined, CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, MinusCircleOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, DatePicker, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RenewalSteps, type Renewal } from './AuthorizationRenewal';
import '../../styles/members.css';

interface Item { key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string }; state?: 'ready' | 'missing' | 'out_of_date' | 'to_confirm' }
interface Auth {
  id: string; number: string; type: string; status: string; plan_reference: string | null; requested_on: string | null; expedited: boolean; decision_due: string | null; decision_on: string | null; start_date: string | null; end_date: string | null;
  units_authorized: number | null; units_used: number | null; submitted_via: string | null; request_reference: string | null; denial_reason: string | null; info_requested: string | null; info_requested_on: string | null; info_due: string | null;
  info_replied_on: string | null; renewal_due: string | null; decision_late: boolean; info_late: boolean;
}
interface Panel {
  episode: { id: string; number: string; stage: string } | null; payer: { id: string; name: string; portal: string | null } | null; required: boolean | null; kind?: 'initial' | 'reauthorization';
  current: Auth | null; history: Auth[]; checklist: { items: Item[]; ready: boolean } | null;
  presumptive: { engaged_on: string; ends_on: string; request_by: string; late: boolean; source: string } | null; rules?: { routine: string; urgent: string; renewal: string }; canEdit: boolean; today?: string; renewal?: Renewal | null;
}
type Dialog = null | 'send' | 'info' | 'reply' | 'decision';
const ROUTES = [{ value: 'portal', label: 'The plan’s provider portal' }, { value: 'x12_278', label: 'Electronic request (278)' }, { value: 'fax', label: 'Fax' }, { value: 'secure_email', label: 'Secure email' }, { value: 'phone', label: 'Phone' }];
const iso = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null);
/** Dates inside a sentence from the server, shown the way the rest of the screen shows dates. */
const plainDates = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function AuthorizationCard({ memberId, onChanged }: { memberId: string; onChanged?: () => void }) {
  const { message } = App.useApp();
  const { option } = useMeta();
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
    catch (e) { setProblem(e instanceof Error ? e.message : 'That could not be saved.'); }
    finally { setBusy(false); }
  };

  if (q.isLoading) return <section className="cs-auth"><Skeleton active paragraph={{ rows: 3 }} title={false} /></section>;
  if (q.error || !q.data) return <section className="cs-auth"><Alert type="error" showIcon title="The authorization could not be opened." description={(q.error as Error | null)?.message} /></section>;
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
    <section className="cs-auth" id="authorization" aria-label="Authorization for ECM services">
      <header className="cs-auth-head">
        <Typography.Title level={5}><AuditOutlined /> Authorization for ECM services{d.payer ? `: ${d.payer.name}` : ''}</Typography.Title>
        {a && <span className="cs-auth-tags"><Tag color={status?.color ?? 'default'} variant="filled">{status?.label ?? a.status}</Tag><Link to={`/o/authorization/${a.id}`}>{a.number}</Link></span>}
      </header>
      {d.required === false && <Alert type="info" showIcon title={`${d.payer?.name ?? 'This payer'} is set up as not needing an authorization before ECM services.`} />}
      {problem && !dialog && <Alert type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}

      {d.presumptive && (
        <p className={d.presumptive.late ? 'cs-auth-clock is-late' : 'cs-auth-clock'}><ClockCircleOutlined /> The member agreed on {formatDate(d.presumptive.engaged_on)}. Services may run without an authorization until {formatDate(d.presumptive.ends_on)}; the request {d.presumptive.late ? 'was' : 'is'} due by <strong>{formatDate(d.presumptive.request_by)}</strong>. <Typography.Text type="secondary">{d.presumptive.source}</Typography.Text></p>
      )}

      {approved && (
        <dl className="cs-auth-facts">
          <dt>Plan’s number</dt><dd>{a!.plan_reference ?? 'Not recorded'}</dd>
          <dt>Approved for</dt><dd>{formatDate(a!.start_date)} to {formatDate(a!.end_date)}{a!.units_authorized !== null ? ` · ${a!.units_authorized} units (${a!.units_used ?? 0} used)` : ''}</dd>
          <dt>Decided</dt><dd>{formatDate(a!.decision_on)}</dd>
          {a!.renewal_due && <><dt>Ask to renew by</dt><dd className={d.today && a!.renewal_due < d.today ? 'cs-late' : ''}>{formatDate(a!.renewal_due)}</dd></>}
          {a!.status === 'partial' && a!.denial_reason && <><dt>Not approved</dt><dd>{a!.denial_reason}</dd></>}
        </dl>
      )}

      {waiting && (
        <>
          <dl className="cs-auth-facts">
            <dt>Sent</dt><dd>{formatDate(a!.requested_on)} · {ROUTES.find((r) => r.value === a!.submitted_via)?.label ?? a!.submitted_via ?? 'route not recorded'}{a!.request_reference ? ` · ${a!.request_reference}` : ''}{a!.expedited ? ' · urgent' : ''}</dd>
            {a!.status === 'submitted' && <><dt>Decision due</dt><dd className={a!.decision_late ? 'cs-late' : ''}>{formatDate(a!.decision_due)}{a!.decision_late ? ': overdue. Check the portal or call the plan.' : ''}</dd></>}
            {a!.status === 'pended' && <><dt>The plan asked for</dt><dd>{a!.info_requested} <Typography.Text type="secondary">({formatDate(a!.info_requested_on)})</Typography.Text></dd><dt>Reply due</dt><dd className={a!.info_late ? 'cs-late' : ''}>{formatDate(a!.info_due)}{a!.info_late ? ': overdue' : ''}</dd></>}
          </dl>
          {d.canEdit && (
            <div className="cs-auth-actions">
              {a!.status === 'pended' && <Button type="primary" onClick={() => open('reply')}>Record the reply</Button>}
              <Button type={a!.status === 'submitted' ? 'primary' : 'default'} onClick={() => open('decision')}>Record the plan’s decision</Button>
              {a!.status === 'submitted' && <Button onClick={() => open('info')}>The plan asked for more</Button>}
            </div>
          )}
        </>
      )}

      {d.renewal?.lapse && (waiting || !d.renewal.draft_id) && <Alert type="warning" showIcon title={d.renewal.lapse.with_plan ? `The authorization ended on ${formatDate(d.renewal.lapse.since)}. The renewal is with the plan.` : `The authorization ended on ${formatDate(d.renewal.lapse.since)} and no renewal is approved.`} description="Care continues and every service is recorded. Charges for dates after the end wait in billing until the plan approves a new period." />}

      {d.checklist && (
        <>
          <Typography.Text strong>{d.kind === 'reauthorization' ? 'Before asking to renew' : 'Before the request is sent'}</Typography.Text>
          <ul className="cs-auth-list">
            {d.checklist.items.map((i) => (
              <li key={i.key}>
                {i.done ? <CheckCircleFilled className="cs-yes" /> : i.optional ? <MinusCircleOutlined className="cs-maybe" /> : <CloseCircleFilled className="cs-no" />}
                <span><strong>{i.label}</strong>{i.state === 'out_of_date' && <Tag variant="filled" color="orange" className="cs-auth-opt">Out of date</Tag>}{i.state === 'to_confirm' ? <Tag variant="filled" className="cs-auth-opt">To confirm with the plan</Tag> : i.optional && <Tag variant="filled" className="cs-auth-opt">Optional</Tag>}{i.detail && <Typography.Text type="secondary" className="cs-auth-detail">{plainDates(i.detail)}</Typography.Text>}</span>
                {!i.done && i.fix && <Link to={i.fix.path}>{i.fix.label}</Link>}
              </li>
            ))}
          </ul>
          {renewing && d.renewal && (d.renewal.draft_id
            ? <RenewalSteps memberId={memberId} episodeId={d.episode.id} renewal={d.renewal} canEdit={d.canEdit} checklistReady={d.checklist.ready} onChanged={refresh} />
            : d.canEdit && <div className="cs-auth-actions"><Button type="primary" loading={busy} onClick={() => void startRenewal()}>Start the renewal</Button></div>)}
          {d.canEdit && (!renewing || d.renewal?.draft_id) && <div className="cs-auth-actions"><Button type={d.checklist.ready && !reviewBlocks ? 'primary' : 'default'} disabled={reviewBlocks} title={reviewBlocks ? 'A supervisor approves the packet first.' : undefined} onClick={() => open('send')}>Record that the request was sent</Button>{d.payer?.portal && <a href={d.payer.portal} target="_blank" rel="noreferrer">Open the plan’s portal</a>}</div>}
          {d.rules && <Typography.Text type="secondary" className="cs-auth-detail">{d.rules.routine} {d.rules.urgent}{d.kind === 'reauthorization' ? ` ${d.rules.renewal}` : ''}</Typography.Text>}
        </>
      )}

      {d.history.filter((h) => h.id !== a?.id).length > 0 && (
        <details className="cs-auth-history"><summary>Earlier requests ({d.history.filter((h) => h.id !== a?.id).length})</summary>
          <ul className="cs-auth-list">{d.history.filter((h) => h.id !== a?.id).map((h) => <li key={h.id}><span><Link to={`/o/authorization/${h.id}`}>{h.number}</Link> <Tag variant="filled" color={option('auth_status', h.status)?.color ?? 'default'}>{option('auth_status', h.status)?.label ?? h.status}</Tag><Typography.Text type="secondary" className="cs-auth-detail">{h.requested_on ? `Sent ${formatDate(h.requested_on)}` : ''}{h.decision_on ? ` · decided ${formatDate(h.decision_on)}` : ''}{h.denial_reason ? ` · ${h.denial_reason}` : ''}</Typography.Text></span></li>)}</ul>
        </details>
      )}

      <Modal open={dialog === 'send'} title="Record that the request was sent" okText="Record it" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void sendForm.validateFields().then((v: { route: string; requestedOn: Dayjs; expedited?: boolean; unitsRequested?: number; reference?: string; overrideReason?: string }) => run(() => api(`/api/members/${memberId}/authorization/request`, { json: { route: v.route, requestedOn: iso(v.requestedOn), expedited: v.expedited === true, unitsRequested: v.unitsRequested ?? null, reference: v.reference?.trim() || null, overrideReason: v.overrideReason?.trim() || null } }), 'Recorded. The plan’s decision clock has started.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph type="secondary">SupportSync does not send this for you unless the plan’s electronic route is set up. Send it the way the plan asks, then record it here.</Typography.Paragraph>
        <Form form={sendForm} layout="vertical" requiredMark={false} initialValues={{ route: 'portal', requestedOn: agencyDay(), expedited: false }}>
          <Form.Item name="route" label="Sent through" rules={[{ required: true }]}><Select options={ROUTES} /></Form.Item>
          <Form.Item name="requestedOn" label="Date sent" rules={[{ required: true, message: 'Enter the date sent.' }]}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <Form.Item name="expedited" valuePropName="checked" extra="An urgent request is decided in 72 hours; a routine one in up to 5 business days."><Checkbox>This is an urgent request</Checkbox></Form.Item>
          <Form.Item name="unitsRequested" label="Units asked for (optional)"><InputNumber min={0} max={100000} className="cs-wide" /></Form.Item>
          <Form.Item name="reference" label="Confirmation shown when sending (optional)"><Input maxLength={200} /></Form.Item>
          {notReady.length > 0 && <Form.Item name="overrideReason" label={`Why it is going without: ${notReady.map((i) => i.label.toLowerCase()).join('; ')}`} rules={[{ required: true, whitespace: true, message: 'Say why, or complete those first.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
        </Form>
      </Modal>

      <Modal open={dialog === 'info'} title="The plan asked for more information" okText="Record it" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void infoForm.validateFields().then((v: { what: string; askedOn: Dayjs; dueOn: Dayjs }) => run(() => api(`/api/authorizations/${a!.id}/info-request`, { json: { what: v.what, askedOn: iso(v.askedOn), dueOn: iso(v.dueOn) } }), 'Recorded. The decision clock waits for the reply.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form form={infoForm} layout="vertical" requiredMark={false} initialValues={{ askedOn: agencyDay() }}>
          <Form.Item name="what" label="What the plan asked for" rules={[{ required: true, whitespace: true, message: 'Say what the plan asked for.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
          <Form.Item name="askedOn" label="The plan asked on" rules={[{ required: true }]}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <Form.Item name="dueOn" label="Reply due, as the plan stated" rules={[{ required: true, message: 'Enter the date the plan gave.' }]}><DatePicker format="MMM D, YYYY" className="cs-wide" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'reply'} title="Record the reply to the plan" okText="Record it" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void replyForm.validateFields().then((v: { repliedOn: Dayjs; reference?: string }) => run(() => api(`/api/authorizations/${a!.id}/info-reply`, { json: { repliedOn: iso(v.repliedOn), reference: v.reference?.trim() || null } }), 'Recorded. The decision clock has started again.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form form={replyForm} layout="vertical" requiredMark={false} initialValues={{ repliedOn: agencyDay() }}>
          <Form.Item name="repliedOn" label="Date the reply was sent" rules={[{ required: true }]}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          <Form.Item name="reference" label="Confirmation shown when sending (optional)"><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'decision'} title="Record the plan’s decision" okText="Record the decision" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void decisionForm.validateFields().then((v: { decision: 'approved' | 'partial' | 'denied'; decisionOn: Dayjs; planReference?: string; period?: [Dayjs, Dayjs]; unitsAuthorized?: number; reason?: string }) => run(() => api(`/api/authorizations/${a!.id}/decision`, { json: { decision: v.decision, decisionOn: iso(v.decisionOn), planReference: v.planReference?.trim() || null, startDate: iso(v.period?.[0]), endDate: iso(v.period?.[1]), unitsAuthorized: v.unitsAuthorized ?? null, reason: v.reason?.trim() || null } }), v.decision === 'denied' ? 'Denial recorded. A task was made to decide the next step.' : 'Approval recorded. The assessment and care plan clocks run from the decision date.'))}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph type="secondary">Enter it from the plan’s own notice or portal, not from memory.</Typography.Paragraph>
        <Form form={decisionForm} layout="vertical" requiredMark={false} initialValues={{ decision: 'approved', decisionOn: agencyDay() }}>
          <Form.Item name="decision" label="The plan"><Radio.Group options={[{ value: 'approved', label: 'Approved it' }, { value: 'partial', label: 'Approved part of it' }, { value: 'denied', label: 'Denied it' }]} /></Form.Item>
          <Form.Item name="decisionOn" label="Decision date on the notice" rules={[{ required: true }]}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
          {decisionKind !== 'denied' && (
            <>
              <Form.Item name="planReference" label="The plan’s authorization number" rules={[{ required: true, whitespace: true, message: 'Enter the number from the notice.' }]}><Input maxLength={60} /></Form.Item>
              <Form.Item name="period" label="Approved from and until" rules={[{ required: true, message: 'Enter the approved period.' }]}><DatePicker.RangePicker format="MMM D, YYYY" className="cs-wide" /></Form.Item>
              <Form.Item name="unitsAuthorized" label="Units approved (if the notice gives them)"><InputNumber min={0} max={100000} className="cs-wide" /></Form.Item>
            </>
          )}
          {decisionKind !== 'approved' && <Form.Item name="reason" label={decisionKind === 'denied' ? 'The reason the plan gave' : 'What the plan did not approve'} rules={[{ required: true, whitespace: true, message: 'Record what the notice says.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>}
        </Form>
      </Modal>
    </section>
  );
}
