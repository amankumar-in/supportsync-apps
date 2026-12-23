// Working a follow-up item to an outcome: each way forward with its own last day, the disputes and appeals sent with
// the payer's due dates, closing with an outcome the ledger supports, and asking a note's author for an amendment.
import { Alert, App, Button, Form, Input, InputNumber, Modal, Radio, Select, Tag, Timeline, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { count, errorText, money, paths } from './shared';
import type { WorkItem } from './types';
import { DATE_FORMATS } from '../../lib/dates-input';

export interface Way { key: 'correct' | 'dispute' | 'appeal'; label: string; deadline: string | null; daysLeft: number | null; state: 'no_rule' | 'open' | 'due_soon' | 'past'; basis: string }
export interface Step {
  id: string; kind: 'dispute' | 'appeal' | 'reconsideration'; level: number; sent_on: string; method: string | null; reference: string | null; note: string | null; sent_late: boolean;
  ack_due: string | null; acknowledged_on: string | null; decision_due: string | null; decision: 'overturned_full' | 'overturned_part' | 'upheld' | 'withdrawn' | null; decision_on: string | null;
  amount_overturned: number | null; decision_note: string | null; created_by_name: string | null; decided_by_name: string | null;
}
export interface FollowUpWork {
  ways: Way[]; contract: { id: string; name: string; confirmed: boolean } | null; steps: Step[]; open: Step | null; balance: number; paid: number; writtenOff: number; noteId: string | null;
  playbook: Array<{ id: string; code: string; payerSpecific: boolean; category: string | null; action: string }>;
  closing: Array<{ outcome: string; ok: boolean; why: string }>;
}

export const useFollowUpWork = (id: string | null | undefined) => useBilling<FollowUpWork>(['follow-up-work', id], id ? `/follow-up/${id}/work` : null);

const KIND: Record<Step['kind'], string> = { dispute: 'Payment dispute', appeal: 'Appeal', reconsideration: 'Reconsideration' };
const DECISION: Record<NonNullable<Step['decision']>, string> = { overturned_full: 'Overturned in full', overturned_part: 'Overturned in part', upheld: 'Upheld', withdrawn: 'Withdrawn' };
const OUTCOME: Record<string, string> = {
  paid: 'Paid', partially_paid: 'Partially paid', upheld_written_off: 'Denial upheld · Written off', withdrawn: 'Withdrawn', accepted: 'Corrected and accepted', answered: 'Payer responded', returned: 'Refunded to payer',
};

function useRun(done: () => void) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try { await work(); message.success(said); refresh(); done(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return { busy, run };
}

/** The three ways forward, each with the last day the contract gives it. */
export function WaysForward({ work, canSetup }: { work: FollowUpWork; canSetup: boolean }) {
  const missing = work.ways.some((w) => w.state === 'no_rule');
  return (
    <div className="bl-stack-tight">
      <ul className="bl-ways">
        {work.ways.map((w) => (
          <li key={w.key}>
            <div>
              <Typography.Text strong>{w.label}</Typography.Text>
              <div className="bl-hint">{w.basis}</div>
            </div>
            <div className="bl-ways-date">
              {w.deadline ? <span>{formatDate(w.deadline)}</span> : null}
              {w.state === 'no_rule' && <Tag variant="filled">No rule</Tag>}
              {w.state === 'open' && <Tag variant="filled">{count(Number(w.daysLeft), 'day')} left</Tag>}
              {w.state === 'due_soon' && <Tag color="orange" variant="filled">{w.daysLeft === 0 ? 'Due today' : `${w.daysLeft} ${w.daysLeft === 1 ? 'day' : 'days'} left`}</Tag>}
              {w.state === 'past' && <Tag color="red" variant="filled">Overdue</Tag>}
            </div>
          </li>
        ))}
      </ul>
      {work.contract && !work.contract.confirmed && <span className="bl-hint">{work.contract.name} terms are not confirmed against the signed contract. Dates are unconfirmed.</span>}
      {missing && (
        <span className="bl-hint">
          No rule on the payer contract. {work.contract && canSetup ? <Link to={paths.record('payer_contract', work.contract.id)}>Open contract</Link> : 'Ask an administrator to enter the rule.'}
        </span>
      )}
    </div>
  );
}

/** The disputes and appeals sent for this item, oldest first, with what the payer owes next. */
export function StepsSent({ work, canEdit, today, onAck, onDecision }: { work: FollowUpWork; canEdit: boolean; today: string; onAck: (step: Step) => void; onDecision: (step: Step) => void }) {
  if (!work.steps.length) return <Typography.Text type="secondary">No appeals or disputes</Typography.Text>;
  return (
    <Timeline
      className="bl-fu-log"
      items={work.steps.map((s) => {
        const waiting = !s.decision;
        const ackLate = waiting && !s.acknowledged_on && s.ack_due && s.ack_due < today;
        const decisionLate = waiting && s.decision_due && s.decision_due < today;
        return {
          key: s.id, color: s.decision === 'upheld' ? 'red' : s.decision ? 'green' : 'blue',
          content: (
            <div className="bl-stack-tight">
              <div><Typography.Text strong>{KIND[s.kind]}, level {s.level}</Typography.Text> <Typography.Text type="secondary">· Sent {formatDate(s.sent_on)}{s.method ? ` · ${s.method}` : ''}{s.created_by_name ? ` · ${s.created_by_name}` : ''}</Typography.Text></div>
              {s.reference && <div>Reference <span className="bl-mono">{s.reference}</span></div>}
              {s.sent_late && <Tag color="red" variant="filled">Sent after deadline</Tag>}
              {s.note && <div className="ss-longtext">{s.note}</div>}
              {waiting && (
                <dl className="bl-kv">
                  <dt>Acknowledgment</dt>
                  <dd>{s.acknowledged_on ? `Received ${formatDate(s.acknowledged_on)}` : s.ack_due ? <>Expected by {formatDate(s.ack_due)} {ackLate && <Tag color="red" variant="filled">Overdue</Tag>}</> : 'No contract rule'}</dd>
                  <dt>Decision</dt>
                  <dd>{s.decision_due ? <>Expected by {formatDate(s.decision_due)} {decisionLate && <Tag color="red" variant="filled">Overdue</Tag>}</> : 'No contract rule'}</dd>
                </dl>
              )}
              {s.decision && (
                <div>
                  <Tag color={s.decision === 'upheld' ? 'red' : s.decision === 'withdrawn' ? 'default' : 'green'} variant="filled">{DECISION[s.decision]}</Tag>
                  {s.decision_on ? ` · ${formatDate(s.decision_on)}` : ''}{s.amount_overturned ? ` · Overturned ${money(s.amount_overturned)}` : ''}{s.decided_by_name ? ` · ${s.decided_by_name}` : ''}
                  {s.decision_note && <div className="ss-longtext">{s.decision_note}</div>}
                </div>
              )}
              {waiting && canEdit && (
                <div className="bl-row">
                  {!s.acknowledged_on && <Button size="small" onClick={() => onAck(s)}>Record acknowledgment</Button>}
                  <Button size="small" type="primary" onClick={() => onDecision(s)}>Record decision</Button>
                </div>
              )}
            </div>
          ),
        };
      })}
    />
  );
}

export function StepModal({ open, item, work, preset, onClose }: { open: boolean; item: WorkItem; work: FollowUpWork | undefined; preset?: Step['kind'] | null; onClose: () => void }) {
  const [form] = Form.useForm<{ kind: Step['kind']; sent: dayjs.Dayjs; method?: string; reference?: string; note?: string }>();
  const { busy, run } = useRun(onClose);
  const kind = Form.useWatch('kind', form);
  const way = work?.ways.find((w) => w.key === (kind === 'appeal' ? 'appeal' : 'dispute'));
  return (
    <Modal
      open={open} title="Record appeal or dispute" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/${item.id}/steps`, { kind: v.kind, sentOn: v.sent.format('YYYY-MM-DD'), method: v.method || null, reference: v.reference || null, note: v.note || null }), 'Appeal or dispute recorded');
      }}
    >
      <Typography.Paragraph type="secondary">SupportSync doesn’t send anything to a payer. Record the item after you send it.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: preset ?? (item.type === 'underpayment' ? 'dispute' : 'appeal'), sent: dayjs(agencyToday()) }}>
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}>
          <Select options={(Object.keys(KIND) as Array<Step['kind']>).map((k) => ({ value: k, label: KIND[k] }))} />
        </Form.Item>
        {way && (
          <Alert
            className="ss-gap-bottom" showIcon type={way.state === 'past' ? 'error' : way.state === 'due_soon' ? 'warning' : 'info'}
            title={way.deadline ? `Deadline: ${formatDate(way.deadline)}` : 'No deadline'} description={way.basis}
          />
        )}
        <Form.Item name="sent" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DatePicker className="ss-full" format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        <Form.Item name="method" label="Submission method"><Select allowClear options={['Provider portal', 'Mail', 'Certified mail', 'Fax', 'Secure email'].map((m) => ({ value: m, label: m }))} /></Form.Item>
        <Form.Item name="reference" label="Payer reference number"><Input maxLength={80} /></Form.Item>
        <Form.Item name="note" label="Notes"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function AckModal({ step, onClose }: { step: Step | null; onClose: () => void }) {
  const [form] = Form.useForm<{ on: dayjs.Dayjs }>();
  const { busy, run } = useRun(onClose);
  return (
    <Modal
      open={Boolean(step)} title="Record acknowledgment" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => { const v = await form.validateFields(); await run(() => billingPost(`/follow-up/steps/${step!.id}/acknowledged`, { on: v.on.format('YYYY-MM-DD') }), 'Acknowledgment recorded'); }}
    >
      <Form form={form} layout="vertical" initialValues={{ on: dayjs(agencyToday()) }}>
        <Form.Item name="on" label="Acknowledgment date" rules={[{ required: true, message: 'Acknowledgment date is required.' }]}><DatePicker className="ss-full" format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day') || Boolean(step && d.isBefore(dayjs(step.sent_on), 'day'))} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function DecisionModal({ step, item, onClose }: { step: Step | null; item: WorkItem; onClose: () => void }) {
  const [form] = Form.useForm<{ decision: NonNullable<Step['decision']>; on: dayjs.Dayjs; amount?: number | null; note?: string }>();
  const { busy, run } = useRun(onClose);
  const decision = Form.useWatch('decision', form);
  const overturned = decision === 'overturned_full' || decision === 'overturned_part';
  return (
    <Modal
      open={Boolean(step)} title="Record decision" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/steps/${step!.id}/decision`, { decision: v.decision, on: v.on.format('YYYY-MM-DD'), amount: v.amount ?? null, note: v.note || null }), 'Decision recorded');
      }}
    >
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ on: dayjs(agencyToday()) }}>
        <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}>
          <Radio.Group className="bl-radio-stack" options={(Object.keys(DECISION) as Array<NonNullable<Step['decision']>>).map((d) => ({ value: d, label: DECISION[d] }))} onChange={(e) => { if (e.target.value === 'overturned_full') form.setFieldValue('amount', item.amount ?? undefined); }} />
        </Form.Item>
        <Form.Item name="on" label="Decision date" rules={[{ required: true, message: 'Decision date is required.' }]}><DatePicker className="ss-full" format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        {overturned && (
          <Form.Item name="amount" label="Overturned amount" rules={[{ required: true, message: 'Overturned amount is required.' }]} extra="The item stays open until payment is posted.">
            <InputNumber className="ss-full" min={0.01} max={item.amount ?? undefined} precision={2} prefix="$" />
          </Form.Item>
        )}
        <Form.Item name="note" label="Notes"><Input.TextArea rows={2} maxLength={1000} placeholder="Summary of payer letter" /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Closing needs an outcome the ledger supports and, for a denial or underpayment, the root cause a person names. */
export function CloseModal({ open, item, work, onClose, onWriteOff }: { open: boolean; item: WorkItem; work: FollowUpWork | undefined; onClose: () => void; onWriteOff: () => void }) {
  const { picklist } = useMeta();
  const [form] = Form.useForm<{ outcome: string; cause?: string; reason?: string; note?: string }>();
  const { busy, run } = useRun(onClose);
  const outcome = Form.useWatch('outcome', form);
  const needsCause = ['denial', 'underpayment', 'dispute', 'appeal'].includes(item.type);
  const options = work?.closing ?? [];
  const firstOk = options.find((o) => o.ok && o.outcome !== 'withdrawn')?.outcome;
  const blockedMoney = options.some((o) => o.outcome === 'upheld_written_off' && !o.ok) && (work?.balance ?? 0) > 0;
  return (
    <Modal
      open={open} title={`Close ${item.number}`} okText="Close item" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/${item.id}/close`, { outcome: v.outcome, cause: v.cause ?? null, reason: v.reason || null, note: v.note || null }), 'Closed');
      }}
    >
      <Typography.Paragraph type="secondary">
        {work ? `Paid ${money(work.paid)} · Written off ${money(work.writtenOff)} · Balance ${money(work.balance)}` : ''}
      </Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ outcome: firstOk }}>
        <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}>
          <Radio.Group className="bl-radio-stack">
            {options.map((o) => (
              <Radio key={o.outcome} value={o.outcome} disabled={!o.ok}>
                {OUTCOME[o.outcome] ?? o.outcome}
                {!o.ok && <div className="bl-hint">{o.why}</div>}
              </Radio>
            ))}
          </Radio.Group>
        </Form.Item>
        {blockedMoney && <Button className="ss-gap-bottom" onClick={() => { onClose(); onWriteOff(); }}>Request write-off</Button>}
        {needsCause && (
          <Form.Item name="cause" label="Root cause" rules={[{ required: true, message: 'Root cause is required.' }]}>
            <Select showSearch optionFilterProp="label" options={(picklist('denial_close_cause')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
          </Form.Item>
        )}
        {outcome === 'withdrawn' && <Form.Item name="reason" label="Withdrawal reason" rules={[{ required: true, min: 5, message: 'Withdrawal reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>}
        <Form.Item name="note" label="Notes"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Billing never changes a signed note. This asks its author, by a task, to add an amendment. */
export function AmendmentModal({ open, item, onClose }: { open: boolean; item: WorkItem; onClose: () => void }) {
  const [form] = Form.useForm<{ what: string }>();
  const { busy, run } = useRun(onClose);
  return (
    <Modal
      open={open} title="Request note amendment" okText="Create task" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => { const v = await form.validateFields(); await run(() => billingPost(`/follow-up/${item.id}/amendment`, { what: v.what }), 'The author has a task and a notice'); }}
    >
      <Typography.Paragraph type="secondary">The signed note isn’t changed. Its author gets a task to add an amendment.</Typography.Paragraph>
      <Form form={form} layout="vertical">
        <Form.Item name="what" label="Requested change" rules={[{ required: true, min: 10, message: 'Requested change is required.' }]}>
          <Input.TextArea rows={3} maxLength={1000} placeholder="Place of service should be the member’s home; end time is missing" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
