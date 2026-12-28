// What people record about one request to the plan: that it was sent, that the plan asked for more, the reply, and the plan's answer. Nothing here contacts the plan.
import { App, Checkbox, Form, Input, InputNumber, Modal, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState, type ComponentProps } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DatePicker, TimePicker } from '../../platform/pickers';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { ProofFields, type ProofFile } from '../planforms/ProofFields';
import { ROUTES, type AuthPanel } from './authorization-data';

export type AuthAsk = 'send' | 'info' | 'reply' | 'decision';
const iso = (d?: Dayjs | null) => (d ? d.format('YYYY-MM-DD') : null); const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const words = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const past = (x: Dayjs) => x.isAfter(agencyDay(), 'day'); const Day = ({ any, ...p }: Omit<ComponentProps<typeof DatePicker>, 'format' | 'disabledDate'> & { /** Days ahead too. */ any?: boolean }) => <DatePicker {...p} format={DATE_FORMATS} disabledDate={any ? undefined : past} className="ss-full" />;

/** `onDone` hears what was recorded, so that the page can say what comes next. */
export function AuthorizationDialog({ ask, memberId, d, id, onClose, onDone }: { ask: AuthAsk; memberId: string; d: AuthPanel; /** The request it is about, once there is one. */ id: string | null; onClose: () => void; onDone: (what: AuthAsk, decision?: string) => void }) {
  const { message } = App.useApp(); const { picklist, meta } = useMeta(); const me = meta.user.name; const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const decision = Form.useWatch('decision', form) as string | undefined; const plan = d.payer?.name ?? 'the plan';
  const people = d.payer?.portal_people ?? []; const missing = (d.checklist?.items ?? []).filter((i) => !i.done && !i.optional); const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const save = async (v: Record<string, unknown>) => {
    const day = (k: string) => iso(v[k] as Dayjs | null | undefined); const proof = (v.proof as ProofFile | undefined)?.id ?? null; const period = v.period as [Dayjs, Dayjs] | undefined;
    setBusy(true); setProblem(null);
    try {
      if (ask === 'send') await api(`/api/members/${memberId}/authorization/request`, { json: { planFormId: d.sent_form?.id ?? null, route: v.route, portalUser: v.route === 'portal' ? text(v.portalUser) : null, requestedOn: day('requestedOn'), requestedTime: (v.requestedTime as Dayjs | null | undefined)?.format('HH:mm') ?? null, expedited: v.expedited === true, unitsRequested: v.unitsRequested ?? null, reference: text(v.reference), proofDocumentId: proof, overrideReason: text(v.overrideReason) } });
      else if (ask === 'info') await api(`/api/authorizations/${id}/info-request`, { json: { what: v.what, askedOn: day('askedOn'), dueOn: day('dueOn') } });
      else if (ask === 'reply') await api(`/api/authorizations/${id}/info-reply`, { json: { repliedOn: day('repliedOn'), reference: text(v.reference), proofDocumentId: proof } });
      else await api(`/api/authorizations/${id}/decision`, { json: { decision: v.decision, decisionOn: day('decisionOn'), planReference: text(v.planReference), startDate: iso(period?.[0]), endDate: iso(period?.[1]), unitsAuthorized: v.unitsAuthorized ?? null, evidenceSource: v.evidenceSource ?? null, reason: text(v.reason) } });
      void message.success({ send: 'Request recorded', info: 'Recorded. The reply is on the list.', reply: 'Reply recorded', decision: v.decision === 'denied' ? 'Denial recorded. A follow-up task was created.' : 'Approval recorded' }[ask]); onDone(ask, v.decision as string | undefined);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'This was not saved.'); } finally { setBusy(false); }
  };
  const initial = ask === 'send' ? { portalUser: people.length && !people.includes(me) ? undefined : me, route: d.sent_form?.via ?? d.payer?.route ?? 'portal', requestedOn: d.sent_form?.on ? dayjs(d.sent_form.on) : agencyDay(), reference: d.sent_form?.reference ?? undefined, expedited: false } : { askedOn: agencyDay(), repliedOn: agencyDay(), decisionOn: agencyDay() };
  const title = { send: `Record the request to ${plan}`, info: 'The plan asked for more information', reply: 'Record the reply', decision: `Record the answer of ${plan}` }[ask]; const ok = { send: 'Record request', info: 'Record', reply: 'Record reply', decision: 'Record answer' }[ask];
  return (
    <Modal open title={title} okText={ok} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={initial} onFinish={(v) => void save(v as Record<string, unknown>)}>
        {ask === 'send' && <>
          <p>{d.sent_form ? <>From <Link to={`/plan-forms/${d.sent_form.id}`}>{d.sent_form.title} {d.sent_form.number}</Link>.</> : 'SupportSync does not send the request. Send it to the plan first, then say here how it went.'}</p>
          <Form.Item name="route" label="Submission method" rules={need('Submission method')}><Select options={ROUTES.filter((r) => r.value !== 'x12_278')} /></Form.Item>
          <Form.Item noStyle dependencies={['route']}>{({ getFieldValue }) => getFieldValue('route') === 'portal' && <Form.Item name="portalUser" label="Submitted by" rules={words('Submitted by')}>{people.length ? <Select options={people.map((n) => ({ value: n, label: n }))} /> : <Input maxLength={120} />}</Form.Item>}</Form.Item>
          <div className="elig-two"><Form.Item name="requestedOn" label="Date submitted" rules={need('Date submitted')}><Day /></Form.Item><Form.Item name="requestedTime" label="Time submitted"><TimePicker format="h:mm A" use12Hours minuteStep={1} needConfirm={false} className="ss-full" /></Form.Item></div>
          <Form.Item name="unitsRequested" label="Units requested"><InputNumber min={0} max={100000} className="ss-full" /></Form.Item>
          <Form.Item name="expedited" valuePropName="checked" extra="Expedited requests are decided in 72 hours, routine ones in up to 5 business days."><Checkbox>Expedited</Checkbox></Form.Item>
          {d.sent_form ? <Form.Item name="reference" label="Confirmation number"><Input maxLength={200} /></Form.Item> : <ProofFields object="member" record={memberId} />}
          {missing.length > 0 && <Form.Item name="overrideReason" label="Reason it went without what is missing" extra={`Missing: ${missing.map((i) => i.label).join('; ')}`} rules={words('Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
        </>}
        {ask === 'info' && <><Form.Item name="what" label="Information requested" rules={words('Information requested')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item><div className="elig-two"><Form.Item name="askedOn" label="Date requested" rules={need('Date requested')}><Day /></Form.Item><Form.Item name="dueOn" label="Reply due" rules={need('Reply due')}><Day any /></Form.Item></div></>}
        {ask === 'reply' && <><Form.Item name="repliedOn" label="Date replied" rules={need('Date replied')}><Day /></Form.Item><ProofFields object="member" record={memberId} /></>}
        {ask === 'decision' && <>
          <Form.Item name="decision" label="Decision" rules={need('Decision')}><Choose options={[{ value: 'approved', label: 'Approved' }, { value: 'partial', label: 'Partially approved' }, { value: 'denied', label: 'Denied' }]} /></Form.Item>
          <Form.Item name="decisionOn" label="Decision date" rules={need('Decision date')}><Day /></Form.Item>
          {decision && decision !== 'denied' && <>
            <Form.Item name="planReference" label="Plan reference" rules={words('Plan reference')}><Input maxLength={60} /></Form.Item><Form.Item name="period" label="Approved period" rules={need('Approved period')}><DatePicker.RangePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
            <Form.Item name="unitsAuthorized" label="Units approved" extra="Leave empty when the plan states none."><InputNumber min={0} max={100000} className="ss-full" /></Form.Item>
            <Form.Item name="evidenceSource" label="Where the answer was seen" rules={need('Evidence source')}><Select options={(picklist('auth_evidence')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          </>}
          {decision && decision !== 'approved' && <Form.Item name="reason" label={decision === 'denied' ? 'Denial reason' : 'Not approved'} rules={words('Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>}
        </>}
      </Form>
    </Modal>
  );
}
