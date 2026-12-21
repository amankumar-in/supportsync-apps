// Working a follow-up item to an outcome: each way forward with its own last day, the disputes and appeals sent with
// the payer's due dates, closing with an outcome the ledger supports, and asking a note's author for an amendment.
import { Alert, App, Button, DatePicker, Form, Input, InputNumber, Modal, Radio, Select, Tag, Timeline, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { errorText, money, paths } from './shared';
import type { WorkItem } from './types';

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

const KIND: Record<Step['kind'], string> = { dispute: 'Payment dispute', appeal: 'Appeal', reconsideration: 'Request to reconsider' };
const DECISION: Record<NonNullable<Step['decision']>, string> = { overturned_full: 'Overturned in full', overturned_part: 'Overturned in part', upheld: 'Upheld: the payer did not change its decision', withdrawn: 'Withdrawn by the agency' };
const OUTCOME: Record<string, string> = {
  paid: 'Paid', partially_paid: 'Partially paid', upheld_written_off: 'Denial upheld, write-off approved', withdrawn: 'Withdrawn', accepted: 'Corrected and accepted by the payer', answered: 'The payer answered', returned: 'Money returned to the payer',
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

/** The three ways forward, each with the last day the contract gives it. A rule that is not entered is said plainly. */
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
              {w.state === 'no_rule' && <Tag variant="filled">No rule entered</Tag>}
              {w.state === 'open' && <Tag variant="filled">{w.daysLeft} days left</Tag>}
              {w.state === 'due_soon' && <Tag color="orange" variant="filled">{w.daysLeft === 0 ? 'Last day is today' : `${w.daysLeft} ${w.daysLeft === 1 ? 'day' : 'days'} left`}</Tag>}
              {w.state === 'past' && <Tag color="red" variant="filled">Passed</Tag>}
            </div>
          </li>
        ))}
      </ul>
      {work.contract && !work.contract.confirmed && <span className="bl-hint">The terms of {work.contract.name} are not marked as confirmed against the signed contract, so treat these dates as unconfirmed.</span>}
      {missing && (
        <span className="bl-hint">
          Dates are counted only from rules entered on the payer contract. {work.contract && canSetup ? <Link to={paths.record('payer_contract', work.contract.id)}>Open the contract</Link> : 'Ask an administrator to enter them on the contract.'}
        </span>
      )}
    </div>
  );
}

/** The disputes and appeals sent for this item, oldest first, with what the payer owes next. */
export function StepsSent({ work, canEdit, today, onAck, onDecision }: { work: FollowUpWork; canEdit: boolean; today: string; onAck: (step: Step) => void; onDecision: (step: Step) => void }) {
  if (!work.steps.length) return <Typography.Text type="secondary">No dispute or appeal has been sent for this item.</Typography.Text>;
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
              <div><Typography.Text strong>{KIND[s.kind]}, level {s.level}</Typography.Text> <Typography.Text type="secondary">· sent {formatDate(s.sent_on)}{s.method ? ` by ${s.method}` : ''}{s.created_by_name ? ` · ${s.created_by_name}` : ''}</Typography.Text></div>
              {s.reference && <div>Reference <span className="bl-mono">{s.reference}</span></div>}
              {s.sent_late && <Tag color="red" variant="filled">Sent after the last day</Tag>}
              {s.note && <div className="ss-longtext">{s.note}</div>}
              {waiting && (
                <dl className="bl-kv">
                  <dt>Acknowledgment</dt>
                  <dd>{s.acknowledged_on ? `Received ${formatDate(s.acknowledged_on)}` : s.ack_due ? <>Expected by {formatDate(s.ack_due)} {ackLate && <Tag color="red" variant="filled">Late: ask the payer</Tag>}</> : 'The contract has no day count for it'}</dd>
                  <dt>Decision</dt>
                  <dd>{s.decision_due ? <>Expected by {formatDate(s.decision_due)} {decisionLate && <Tag color="red" variant="filled">Late: ask the payer</Tag>}</> : 'The contract has no day count for it'}</dd>
                </dl>
              )}
              {s.decision && (
                <div>
                  <Tag color={s.decision === 'upheld' ? 'red' : s.decision === 'withdrawn' ? 'default' : 'green'} variant="filled">{DECISION[s.decision]}</Tag>
                  {s.decision_on ? ` on ${formatDate(s.decision_on)}` : ''}{s.amount_overturned ? `. The payer agreed to pay ${money(s.amount_overturned)}` : ''}{s.decided_by_name ? ` · recorded by ${s.decided_by_name}` : ''}
                  {s.decision_note && <div className="ss-longtext">{s.decision_note}</div>}
                </div>
              )}
              {waiting && canEdit && (
                <div className="bl-row">
                  {!s.acknowledged_on && <Button size="small" onClick={() => onAck(s)}>Record the acknowledgment</Button>}
                  <Button size="small" type="primary" onClick={() => onDecision(s)}>Record the payer’s decision</Button>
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
      open={open} title="Record a dispute or an appeal as sent" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/${item.id}/steps`, { kind: v.kind, sentOn: v.sent.format('YYYY-MM-DD'), method: v.method || null, reference: v.reference || null, note: v.note || null }), 'Recorded. The item now waits for the payer.');
      }}
    >
      <Typography.Paragraph type="secondary">Record this after a person has signed and sent it. SupportSync does not sign or send anything to a payer.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: preset ?? (item.type === 'underpayment' ? 'dispute' : 'appeal'), sent: dayjs(agencyToday()) }}>
        <Form.Item name="kind" label="What was sent" rules={[{ required: true }]}>
          <Select options={(Object.keys(KIND) as Array<Step['kind']>).map((k) => ({ value: k, label: KIND[k] }))} />
        </Form.Item>
        {way && (
          <Alert
            className="ss-gap-bottom" showIcon type={way.state === 'past' ? 'error' : way.state === 'due_soon' ? 'warning' : 'info'}
            title={way.deadline ? `Last day: ${formatDate(way.deadline)}` : 'No last day is known'} description={way.basis}
          />
        )}
        <Form.Item name="sent" label="Date sent" rules={[{ required: true, message: 'Enter the date it was sent.' }]}><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        <Form.Item name="method" label="How it was sent"><Select allowClear options={['Provider portal', 'Mail', 'Certified mail', 'Fax', 'Secure email'].map((m) => ({ value: m, label: m }))} /></Form.Item>
        <Form.Item name="reference" label="The payer’s reference number" extra="The number the payer gave for this dispute or appeal, if it gave one."><Input maxLength={80} /></Form.Item>
        <Form.Item name="note" label="Note"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function AckModal({ step, onClose }: { step: Step | null; onClose: () => void }) {
  const [form] = Form.useForm<{ on: dayjs.Dayjs }>();
  const { busy, run } = useRun(onClose);
  return (
    <Modal
      open={Boolean(step)} title="Record the payer’s acknowledgment" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => { const v = await form.validateFields(); await run(() => billingPost(`/follow-up/steps/${step!.id}/acknowledged`, { on: v.on.format('YYYY-MM-DD') }), 'Acknowledgment recorded'); }}
    >
      <Form form={form} layout="vertical" initialValues={{ on: dayjs(agencyToday()) }}>
        <Form.Item name="on" label="Date the payer acknowledged it" rules={[{ required: true, message: 'Enter the date.' }]}><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day') || Boolean(step && d.isBefore(dayjs(step.sent_on), 'day'))} /></Form.Item>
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
      open={Boolean(step)} title="Record the payer’s decision" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/steps/${step!.id}/decision`, { decision: v.decision, on: v.on.format('YYYY-MM-DD'), amount: v.amount ?? null, note: v.note || null }), 'Decision recorded');
      }}
    >
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ on: dayjs(agencyToday()) }}>
        <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Choose the decision.' }]}>
          <Radio.Group className="bl-radio-stack" options={(Object.keys(DECISION) as Array<NonNullable<Step['decision']>>).map((d) => ({ value: d, label: DECISION[d] }))} onChange={(e) => { if (e.target.value === 'overturned_full') form.setFieldValue('amount', item.amount ?? undefined); }} />
        </Form.Item>
        <Form.Item name="on" label="Date of the decision" rules={[{ required: true, message: 'Enter the date on the payer’s letter or notice.' }]}><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        {overturned && (
          <Form.Item name="amount" label="Amount the payer agreed to pay" rules={[{ required: true, message: 'Enter the amount.' }]} extra="This is the payer’s promise, not a payment. The item stays open until the payment is posted.">
            <InputNumber className="ss-full" min={0.01} max={item.amount ?? undefined} precision={2} prefix="$" />
          </Form.Item>
        )}
        {decision === 'upheld' && <Alert className="ss-gap-bottom" type="info" showIcon title="What happens next" description="The item stays open. Appeal to the next level if the contract allows it, or ask to write off the balance; a second person approves a write-off." />}
        <Form.Item name="note" label="Note"><Input.TextArea rows={2} maxLength={1000} placeholder="What the payer’s letter says, in a sentence" /></Form.Item>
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
      open={open} title={`Close ${item.number} with an outcome`} okText="Close the item" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        await run(() => billingPost(`/follow-up/${item.id}/close`, { outcome: v.outcome, cause: v.cause ?? null, reason: v.reason || null, note: v.note || null }), 'Closed');
      }}
    >
      <Typography.Paragraph type="secondary">
        An item closes only as something the ledger shows. {work ? `Posted so far: ${money(work.paid)} paid, ${money(work.writtenOff)} written off, ${money(work.balance)} still owed.` : ''}
      </Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ outcome: firstOk }}>
        <Form.Item name="outcome" label="How it ended" rules={[{ required: true, message: 'Choose how it ended.' }]}>
          <Radio.Group className="bl-radio-stack">
            {options.map((o) => (
              <Radio key={o.outcome} value={o.outcome} disabled={!o.ok}>
                {OUTCOME[o.outcome] ?? o.outcome}
                {!o.ok && <div className="bl-hint">{o.why}</div>}
              </Radio>
            ))}
          </Radio.Group>
        </Form.Item>
        {blockedMoney && <Button className="ss-gap-bottom" onClick={() => { onClose(); onWriteOff(); }}>Ask to write off the balance</Button>}
        {needsCause && (
          <Form.Item name="cause" label="Root cause" rules={[{ required: true, message: 'Choose the root cause.' }]} extra="Why this money was at risk. Reports total denials by this.">
            <Select showSearch optionFilterProp="label" options={(picklist('denial_close_cause')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
          </Form.Item>
        )}
        {outcome === 'withdrawn' && <Form.Item name="reason" label="Why it is withdrawn" rules={[{ required: true, min: 5, message: 'Say why, in a sentence.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>}
        <Form.Item name="note" label="Note"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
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
      open={open} title="Ask the note’s author for an amendment" okText="Send the task" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => { const v = await form.validateFields(); await run(() => billingPost(`/follow-up/${item.id}/amendment`, { what: v.what }), 'The author has a task and a notice'); }}
    >
      <Typography.Paragraph type="secondary">The signed note stays as it is. Its author gets a task to add an amendment, with the words below. Write what the claim needs, not clinical detail.</Typography.Paragraph>
      <Form form={form} layout="vertical">
        <Form.Item name="what" label="What needs to change" rules={[{ required: true, min: 10, message: 'Say what needs to change, in a sentence the author can act on.' }]}>
          <Input.TextArea rows={3} maxLength={1000} placeholder="For example: the place of service should be the member’s home, and the end time is missing." />
        </Form.Item>
      </Form>
    </Modal>
  );
}
