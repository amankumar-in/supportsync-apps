// Authorization for ECM services on the member's case (flow phase 5). Before a request: what it needs, read from the
// records, and the date it is due. After it is sent: how and when it went and when the plan's decision is due. Then
// the plan's request for more (and the reply), or its decision, recorded from the plan's own notice.
// Precedent: prior-authorization worklists in practice management systems (status, clock, next action in one row).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Typography } from 'antd';
import { DatePicker, TimePicker } from '../../platform/pickers';
import { ProofFields, type ProofFile } from '../planforms/ProofFields';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { formatDate, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PacketDialog } from './AuthorizationPacket';
import { RenewalSteps, type Renewal } from './AuthorizationRenewal';
import { DATE_FORMATS } from '../../lib/dates-input';
import { Icon } from '../../ui/Icon';
import { Facts, Fold, Notice, Nothing, Section, Status, type Tone, Folds } from '../../ui/Page';
import '../../styles/members.css';

interface Item { key: string; label: string; done: boolean; optional?: boolean; detail?: string; fix?: { label: string; path: string }; state?: 'ready' | 'missing' | 'out_of_date' | 'to_confirm'; tickable?: boolean }
interface Auth {
  id: string; number: string; type: string; status: string; plan_reference: string | null; requested_on: string | null; expedited: boolean; decision_due: string | null; decision_on: string | null; start_date: string | null; end_date: string | null;
  units_authorized: number | null; units_used: number | null; submitted_via: string | null; request_reference: string | null; denial_reason: string | null; info_requested: string | null; info_requested_on: string | null; info_due: string | null;
  info_replied_on: string | null; renewal_due: string | null; decision_late: boolean; info_late: boolean;
}
interface Panel {
  sent_form?: { id: string; number: string; title: string; via: string | null; on: string | null; reference: string | null } | null;
  episode: { id: string; number: string; stage: string } | null; payer: { id: string; name: string; portal: string | null; route?: string | null; portal_people?: string[] } | null; required: boolean | null; kind?: 'initial' | 'reauthorization';
  streamlined?: { id: string; number: string; end_date: string | null } | null;
  current: Auth | null; history: Auth[]; checklist: { items: Item[]; ready: boolean } | null;
  presumptive: { engaged_on: string; ends_on: string; request_by: string; plan_by?: string | null; task_by?: string | null; requested?: boolean; late: boolean; source: string } | null; rules?: { routine: string; urgent: string; renewal: string; expected: string; public_guide: string }; canEdit: boolean; today?: string; renewal?: Renewal | null;
}
type Dialog = null | 'send' | 'info' | 'reply' | 'decision' | 'packet';
const ROUTES = [{ value: 'portal', label: 'Plan portal' }, { value: 'x12_278', label: 'Electronic (278)' }, { value: 'fax', label: 'Fax' }, { value: 'secure_email', label: 'Secure email' }, { value: 'phone', label: 'Phone' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' }];
const iso = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null);
const toneOf = (status: string): Tone => (['approved', 'partial'].includes(status) ? 'good' : status === 'denied' ? 'bad' : status === 'pended' ? 'warn' : status === 'submitted' ? 'info' : 'none');
/** Dates inside a sentence from the server, shown the way the rest of the screen shows dates. */
const plainDates = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function AuthorizationCard({ memberId, onChanged }: { memberId: string; onChanged?: () => void }) {
  const { message } = App.useApp();
  const { option, picklist, meta } = useMeta(); const me = meta.user.name;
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

  if (q.isLoading) return <section className="l-grid l-g12 l-one"><Skeleton active paragraph={{ rows: 3 }} title={false} /></section>;
  if (q.error || !q.data) return <Nothing title="The authorization could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const d = q.data;
  if (!d.episode) return null; const people = d.payer?.portal_people ?? [];
  const a = d.current;
  const said = (status: string) => <Status tone={toneOf(status)}>{option('auth_status', status)?.label ?? status}</Status>;
  const waiting = a && ['submitted', 'pended'].includes(a.status);
  const approved = a && ['approved', 'partial'].includes(a.status);
  const notReady = (d.checklist?.items ?? []).filter((i) => !i.done && !i.optional);
  const renewing = d.kind === 'reauthorization' && Boolean(d.renewal) && !waiting;
  // A renewal goes to the plan only after a supervisor approved the packet.
  const reviewBlocks = renewing && Boolean(d.checklist) && d.renewal?.review?.status !== 'approved';
  const lapse = d.renewal?.lapse; const p = d.presumptive; const earlier = d.history.filter((h) => h.id !== a?.id); const items = d.checklist?.items ?? []; const ready = items.filter((i) => i.done); const unready = items.filter((i) => !i.done);
  const refresh = () => { void client.invalidateQueries({ queryKey: ['member-authorization', memberId] }); onChanged?.(); };
  const startRenewal = () => run(() => api(`/api/members/${memberId}/authorization/renewal`, { json: {} }), 'Renewal started');

  return (
    <div id="authorization">
      <Section className="l-grid l-g12 l-one" title={<>ECM authorization{a && <> {said(a.status)}</>}</>} extra={a && <Link to={`/o/authorization/${a.id}`}>{a.number}</Link>}>
        <Notice of={[
          problem && !dialog && { tone: 'bad', title: problem },
          lapse && { tone: 'warn', title: `Authorization ended ${formatDate(lapse.since)}. ${lapse.with_plan ? 'The renewal is with the plan.' : 'No renewal is approved.'}`, why: `${lapse.notes_after} ${lapse.notes_after === 1 ? 'service' : 'services'} recorded since. ${lapse.charges_held} ${lapse.charges_held === 1 ? 'charge waits' : 'charges wait'} until the plan approves a new period.` },
          p && { tone: p.late ? 'bad' : 'info', title: p.requested ? `The request is with the plan. Services are covered without an authorization until ${formatDate(p.ends_on)}` : `Request ${p.late ? 'was' : 'is'} due ${formatDate(p.request_by)}`, why: <>Member agreed {formatDate(p.engaged_on)}. {d.streamlined ? <>The streamlined period <Link to={`/o/authorization/${d.streamlined.id}`}>{d.streamlined.number}</Link> runs until {formatDate(d.streamlined.end_date)}.</> : <>The plan’s guide lets services run until {formatDate(p.ends_on)} without an authorization, for providers with an arrangement.</>}{p.plan_by && !p.requested && <> By the plan’s guide the request can go until {formatDate(p.plan_by)}.</>}{p.task_by && !p.requested && <> Its task is due {formatDate(p.task_by)}, after the plan’s day.</>}</>, action: d.canEdit && !d.streamlined ? <Button size="small" loading={busy} onClick={() => void run(() => api(`/api/members/${memberId}/authorization/streamlined`, { json: {} }), 'Streamlined period started')}>Start streamlined period</Button> : undefined, details: p.source },
          d.required === false && { tone: 'info', title: `${d.payer?.name ?? 'This payer'} does not require authorization for ECM services` },
        ]} />

        {approved && <Facts items={[
          d.payer && ['Plan', d.payer.name], ['Plan reference', a!.plan_reference ?? 'Not recorded'], ['Approved period', `${formatDate(a!.start_date)} to ${formatDate(a!.end_date)}`],
          a!.units_authorized !== null && ['Units used', `${a!.units_used ?? 0} of ${a!.units_authorized}`], a!.decision_on && ['Decision date', formatDate(a!.decision_on)],
          a!.renewal_due && ['Renewal due', <span key="r" className={d.today && a!.renewal_due < d.today ? 'cs-late' : ''}>{formatDate(a!.renewal_due)}<div className="ss-quiet">From the lead time set for the payer (10 days if none is set)</div></span>], a!.status === 'partial' && a!.denial_reason && ['Not approved', a!.denial_reason],
        ]} />}

        {waiting && (
          <>
            <Facts items={[
              d.payer && ['Plan', d.payer.name], ['Submitted', [formatDate(a!.requested_on), ROUTES.find((r) => r.value === a!.submitted_via)?.label ?? a!.submitted_via ?? 'No submission method', a!.request_reference, a!.expedited && 'Expedited'].filter(Boolean).join(' · ')],
              a!.status === 'submitted' && ['Decision due', <span key="d" className={a!.decision_late ? 'cs-late' : ''}>{formatDate(a!.decision_due)}{a!.decision_late ? ': late' : ''}<div className="ss-quiet">The plan’s duty under state law</div></span>],
              a!.status === 'pended' && ['Information requested', `${a!.info_requested ?? ''} (${formatDate(a!.info_requested_on)})`], a!.status === 'pended' && ['Reply due', <span key="i" className={a!.info_late ? 'cs-late' : ''}>{formatDate(a!.info_due)}{a!.info_late ? ': late' : ''}<div className="ss-quiet">The date the plan’s request gave</div></span>],
            ]} />
            {d.canEdit && (
              <div className="l-mid l-flex l-wrap l-g8">
                {a!.status === 'pended' && <Button data-saves onClick={() => open('reply')}>Record reply</Button>}
                <Button data-saves onClick={() => open('decision')}>Record decision</Button>
                {a!.status === 'submitted' && <Button data-saves onClick={() => open('info')}>Record information request</Button>}
              </div>
            )}
          </>
        )}

        {d.checklist && (
          <>
            <Typography.Text strong>{d.kind === 'reauthorization' ? 'Renewal checklist' : 'Request checklist'}: {ready.length} of {items.length} ready</Typography.Text>
            {unready.length > 0 && <ul className="cs-auth-list">
              {unready.map((i) => (
                <li key={i.key}>
                  <Icon name={i.optional ? 'info' : 'warning'} className={i.optional ? 'cs-maybe' : 'cs-no'} />
                  <span><strong>{i.label}</strong> {i.state === 'out_of_date' && <Status tone="warn">Out of date</Status>}{i.state === 'to_confirm' ? <Status tone="warn">Confirm with plan</Status> : i.optional && <Status tone="none">Optional</Status>}{i.detail && <Typography.Text type="secondary" className="cs-auth-detail">{plainDates(i.detail)}</Typography.Text>}</span>
                  {i.fix && <Link to={i.fix.path}>{i.fix.label}</Link>}
                  {i.tickable && d.canEdit && d.renewal?.draft_id && <Button size="small" loading={busy} onClick={() => void run(() => act('mark_renewal_item', { member_id: memberId, key: i.key, ready: true }), 'Marked ready')}>Mark ready</Button>}
                </li>
              ))}
            </ul>}
            {ready.length > 0 && <Fold title="Ready" summary={ready.map((i) => i.label).join(', ')}><ul className="cs-auth-list">{ready.map((i) => <li key={i.key}><Icon name="check" className="cs-yes" /><span><strong>{i.label}</strong>{i.detail && <Typography.Text type="secondary" className="cs-auth-detail">{plainDates(i.detail)}</Typography.Text>}</span></li>)}</ul></Fold>}
            {renewing && d.renewal && (d.renewal.draft_id
              ? <RenewalSteps memberId={memberId} episodeId={d.episode.id} renewal={d.renewal} canEdit={d.canEdit} checklistReady={d.checklist.ready} onChanged={refresh} />
              : d.canEdit && <div className="l-mid l-flex l-wrap l-g8"><Button loading={busy} onClick={() => void startRenewal()}>Start renewal</Button></div>)}
            {d.canEdit && (!renewing || d.renewal?.draft_id) && <div className="l-mid l-flex l-wrap l-g8"><Button data-saves disabled={reviewBlocks} onClick={() => open('send')}>Record submission</Button>{reviewBlocks && <Typography.Text type="secondary">A supervisor approves the packet first.</Typography.Text>}{d.payer?.portal && <a href={d.payer.portal} target="_blank" rel="noreferrer">Plan portal</a>}</div>}
            {d.rules && <Folds><Fold title="Plan’s timing" summary={d.rules.routine}><Typography.Text type="secondary" className="cs-auth-detail">{d.rules.routine} {d.rules.urgent}{d.kind === 'reauthorization' ? ` ${d.rules.renewal}` : ''} {d.rules.expected} {d.rules.public_guide}</Typography.Text></Fold></Folds>}
          </>
        )}

        {a && d.canEdit && <div className="l-mid l-flex l-wrap l-g8"><Button onClick={() => open('packet')}>Request packet</Button></div>}

        {earlier.length > 0 && (
          <Fold title="Earlier requests" summary={earlier.map((h) => `${h.number} ${option('auth_status', h.status)?.label ?? h.status}`).join(', ')}>
            <ul className="cs-auth-list is-plain">{earlier.map((h) => <li key={h.id}><span><Link to={`/o/authorization/${h.id}`}>{h.number}</Link> {said(h.status)}<Typography.Text type="secondary" className="cs-auth-detail">{[h.requested_on && `Submitted ${formatDate(h.requested_on)}`, h.decision_on && `Decision ${formatDate(h.decision_on)}`, h.denial_reason].filter(Boolean).join(' · ')}</Typography.Text></span></li>)}</ul>
          </Fold>
        )}
      </Section>

      {dialog === 'packet' && a && <PacketDialog authorizationId={a.id} memberId={memberId} onClose={() => setDialog(null)} />}
      <Modal open={dialog === 'send'} title="Record submission" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void sendForm.validateFields().then((v: { route: string; requestedOn: Dayjs; requestedTime?: Dayjs | null; portalUser?: string; expedited?: boolean; unitsRequested?: number; reference?: string; proof?: ProofFile; overrideReason?: string }) => run(() => api(`/api/members/${memberId}/authorization/request`, { json: { planFormId: d.sent_form?.id ?? null, route: v.route, portalUser: v.route === 'portal' ? v.portalUser?.trim() || null : null, requestedOn: iso(v.requestedOn), requestedTime: v.requestedTime?.format('HH:mm') ?? null, expedited: v.expedited === true, unitsRequested: v.unitsRequested ?? null, reference: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null, overrideReason: v.overrideReason?.trim() || null } }), 'Submission recorded.'))}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {d.sent_form && <p>From <Link to={`/plan-forms/${d.sent_form.id}`}>{d.sent_form.title} {d.sent_form.number}</Link></p>}
        <Form form={sendForm} layout="vertical" initialValues={{ portalUser: people.length && !people.includes(me) ? undefined : me, route: d.sent_form?.via ?? d.payer?.route ?? 'portal', requestedOn: d.sent_form?.on ? dayjs(d.sent_form.on) : agencyDay(), reference: d.sent_form?.reference ?? undefined, expedited: false }}>
          <Form.Item name="route" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><Select options={ROUTES.filter((r) => r.value !== 'x12_278')} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a: { route?: string }, b: { route?: string }) => a.route !== b.route}>{({ getFieldValue }) => getFieldValue('route') === 'portal' && (
            <Form.Item name="portalUser" label="Submitted by" rules={[{ required: true, whitespace: true, message: 'Submitted by is required.' }]}>{people.length ? <Select options={people.map((n) => ({ value: n, label: n }))} /> : <Input maxLength={120} />}</Form.Item>
          )}</Form.Item>
          <Form.Item name="requestedOn" label="Date submitted" rules={[{ required: true, message: 'Date submitted is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="ss-full" /></Form.Item>
          <Form.Item name="requestedTime" label="Time submitted"><TimePicker format="h:mm A" use12Hours minuteStep={1} needConfirm={false} className="ss-full" /></Form.Item>
          <Form.Item name="expedited" valuePropName="checked" extra="Expedited requests are decided in 72 hours; routine in up to 5 business days."><Checkbox>Expedited</Checkbox></Form.Item>
          <Form.Item name="unitsRequested" label="Units requested"><InputNumber min={0} max={100000} className="ss-full" /></Form.Item>
          {d.sent_form ? <Form.Item name="reference" label="Confirmation number"><Input maxLength={200} /></Form.Item> : <ProofFields object="member" record={memberId} />}
          {notReady.length > 0 && <Form.Item name="overrideReason" label="Override reason" extra={`Missing: ${notReady.map((i) => i.label).join('; ')}`} rules={[{ required: true, whitespace: true, message: 'Override reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
        </Form>
      </Modal>

      <Modal open={dialog === 'info'} title="Record information request" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void infoForm.validateFields().then((v: { what: string; askedOn: Dayjs; dueOn: Dayjs }) => run(() => api(`/api/authorizations/${a!.id}/info-request`, { json: { what: v.what, askedOn: iso(v.askedOn), dueOn: iso(v.dueOn) } }), 'Information request recorded.'))}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={infoForm} layout="vertical" initialValues={{ askedOn: agencyDay() }}>
          <Form.Item name="what" label="Information requested" rules={[{ required: true, whitespace: true, message: 'Information requested is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
          <Form.Item name="askedOn" label="Date requested" rules={[{ required: true, message: 'Date requested is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="ss-full" /></Form.Item>
          <Form.Item name="dueOn" label="Reply due" rules={[{ required: true, message: 'Reply due is required.' }]}><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'reply'} title="Record reply" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void replyForm.validateFields().then((v: { repliedOn: Dayjs; reference?: string; proof?: ProofFile }) => run(() => api(`/api/authorizations/${a!.id}/info-reply`, { json: { repliedOn: iso(v.repliedOn), reference: v.reference?.trim() || null, proofDocumentId: v.proof?.id ?? null } }), 'Reply recorded.'))}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={replyForm} layout="vertical" initialValues={{ repliedOn: agencyDay() }}>
          <Form.Item name="repliedOn" label="Date replied" rules={[{ required: true, message: 'Date replied is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="ss-full" /></Form.Item>
          <ProofFields object="member" record={memberId} />
        </Form>
      </Modal>

      <Modal open={dialog === 'decision'} title="Record decision" okText="Record" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void decisionForm.validateFields().then((v: { decision: 'approved' | 'partial' | 'denied'; decisionOn: Dayjs; planReference?: string; period?: [Dayjs, Dayjs]; unitsAuthorized?: number; reason?: string; evidenceSource?: string }) => run(() => api(`/api/authorizations/${a!.id}/decision`, { json: { decision: v.decision, decisionOn: iso(v.decisionOn), planReference: v.planReference?.trim() || null, startDate: iso(v.period?.[0]), endDate: iso(v.period?.[1]), unitsAuthorized: v.unitsAuthorized ?? null, evidenceSource: v.evidenceSource ?? null, reason: v.reason?.trim() || null } }), v.decision === 'denied' ? 'Denial recorded. A follow-up task was created.' : 'Approval recorded. Assessment and care plan due dates run from the decision date.'))}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={decisionForm} layout="vertical" initialValues={{ decisionOn: agencyDay() }}>
          <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group options={[{ value: 'approved', label: 'Approved' }, { value: 'partial', label: 'Partially approved' }, { value: 'denied', label: 'Denied' }]} /></Form.Item>
          <Form.Item name="decisionOn" label="Decision date" rules={[{ required: true, message: 'Decision date is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="ss-full" /></Form.Item>
          {decisionKind && decisionKind !== 'denied' && (
            <>
              <Form.Item name="planReference" label="Plan reference" rules={[{ required: true, whitespace: true, message: 'Plan reference is required.' }]}><Input maxLength={60} /></Form.Item>
              <Form.Item name="period" label="Approved period" rules={[{ required: true, message: 'Approved period is required.' }]}><DatePicker.RangePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
              <Form.Item name="unitsAuthorized" label="Units approved" extra="Leave empty when the plan states none."><InputNumber min={0} max={100000} className="ss-full" /></Form.Item>
              <Form.Item name="evidenceSource" label="Evidence source" rules={[{ required: true, message: 'Evidence source is required.' }]}><Select options={(picklist('auth_evidence')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            </>
          )}
          {decisionKind !== 'approved' && <Form.Item name="reason" label={decisionKind === 'denied' ? 'Denial reason' : 'Not approved'} rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>}
        </Form>
      </Modal>
    </div>
  );
}
