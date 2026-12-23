// The questions asked while a follow-up item is worked: what was sent, what the payer decided, how it ends, and what the author of a note is asked to amend.
import { App, Form, Input, InputNumber, Select } from 'antd';
import dayjs from 'dayjs';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { ACTIONS, LETTER_KINDS, type LetterKind } from './followUpData';
import { count, FormDialog, money, ReasonField, required } from './shared';
import type { WorkItem } from './types';

export interface Way { key: 'correct' | 'dispute' | 'appeal'; label: string; deadline: string | null; daysLeft: number | null; state: 'no_rule' | 'open' | 'due_soon' | 'past'; basis: string }
export interface Step {
  id: string; kind: LetterKind; level: number; sent_on: string; method: string | null; reference: string | null; note: string | null; letter: string | null; sent_late: boolean;
  ack_due: string | null; acknowledged_on: string | null; decision_due: string | null; decision: 'overturned_full' | 'overturned_part' | 'upheld' | 'withdrawn' | null; decision_on: string | null;
  amount_overturned: number | null; decision_note: string | null; created_by_name: string | null; decided_by_name: string | null;
}
export interface FollowUpWork {
  ways: Way[]; contract: { id: string; name: string; confirmed: boolean } | null; steps: Step[]; open: Step | null; balance: number; paid: number; writtenOff: number; expected: number; noteId: string | null;
  playbook: Array<{ id: string; code: string; payerSpecific: boolean; category: string | null; action: string }>;
  closing: Array<{ outcome: string; ok: boolean; why: string }>;
  /** The record and field the payer's codes point at. */ faulty: { object: string; id: string; field: string; label: string; code: string } | null;
  /** The agency's own letters for these codes, the payer's own first. */ letters: Array<{ code: string; kind: LetterKind; text: string; payerSpecific: boolean }>;
}
export const useFollowUpWork = (id: string | null | undefined) => useBilling<FollowUpWork>(['follow-up-work', id], id ? `/follow-up/${id}/work` : null);

export const KIND: Record<LetterKind, string> = { appeal: 'Appeal', dispute: 'Payment dispute', reconsideration: 'Reconsideration' };
export const DECISION: Record<NonNullable<Step['decision']>, string> = { overturned_full: 'Overturned in full', overturned_part: 'Overturned in part', upheld: 'Upheld', withdrawn: 'Withdrawn' };
const DECIDED: Record<NonNullable<Step['decision']>, string> = { overturned_full: 'The payer pays the whole amount', overturned_part: 'The payer pays part of it', upheld: 'The payer does not change its decision', withdrawn: 'We took it back' };
const OUTCOME: Record<string, string> = { paid: 'Paid', partially_paid: 'Partly paid', upheld_written_off: 'Denial upheld, written off', withdrawn: 'Withdrawn', accepted: 'Corrected and accepted', answered: 'The payer answered', returned: 'Refunded to the payer' };
const future = (d: dayjs.Dayjs) => d.isAfter(dayjs(agencyToday()), 'day');

function useSave() { const { message } = App.useApp(); const refresh = useBillingRefresh(); return async (work: Promise<unknown>, said: string) => { await work; refresh(); message.success(said); }; }

export function SentDialog({ item, work, kind, letter, onClose }: { item: WorkItem; work: FollowUpWork | undefined; kind?: LetterKind | null; /** The letter as it was sent, kept with the record. */ letter?: string | null; onClose: () => void }) {
  const save = useSave(); const ways = ['Provider portal', 'Mail', 'Certified mail', 'Fax', 'Secure email'];
  return (
    <FormDialog<{ kind: LetterKind; sent: string; method?: string; reference?: string; note?: string }> title="Record as sent" ok="Record as sent" about={letter ? 'The letter is kept with this record as it is now.' : undefined} onClose={onClose}
      initial={{ kind: kind ?? (item.type === 'underpayment' ? 'dispute' : 'appeal'), sent: agencyToday() }}
      onSave={(v) => save(billingPost(`/follow-up/${item.id}/steps`, { kind: v.kind, sentOn: v.sent, method: v.method || null, reference: v.reference?.trim() || null, note: v.note?.trim() || null, letter: letter ?? null }), `${KIND[v.kind]} recorded as sent`)}>
      <Form.Item name="kind" label="What was sent" rules={[required('What was sent')]}><Choose options={LETTER_KINDS} label="What was sent" /></Form.Item>
      <Form.Item noStyle dependencies={['kind', 'sent']}>{({ getFieldValue }) => { const w = work?.ways.find((x) => x.key === (getFieldValue('kind') === 'appeal' ? 'appeal' : 'dispute')); const sent = getFieldValue('sent') as string | undefined; return (
        <Form.Item name="sent" label="Date sent" rules={[required('Date sent')]} extra={w?.deadline ? `Last day ${formatDate(w.deadline)}${sent && sent > w.deadline ? ', so this was sent late' : ''}` : 'No last day on the contract'}><DateInput disabledDate={future} /></Form.Item>
      ); }}</Form.Item>
      <Form.Item name="method" label="How it was sent"><Select allowClear placeholder="Select" options={ways.map((m) => ({ value: m, label: m }))} /></Form.Item>
      <Form.Item name="reference" label="Payer reference number"><Input maxLength={80} /></Form.Item>
      <ReasonField name="note" label="Notes" optional />
    </FormDialog>
  );
}

export function AcknowledgedDialog({ step, onClose }: { step: Step; onClose: () => void }) {
  const save = useSave();
  return (
    <FormDialog<{ on: string }> title="Record acknowledgment" ok="Record acknowledgment" initial={{ on: agencyToday() }} onClose={onClose} onSave={(v) => save(billingPost(`/follow-up/steps/${step.id}/acknowledged`, { on: v.on }), 'Acknowledgment recorded')}>
      <Form.Item name="on" label="Date of the payer’s letter" rules={[required('Date of the payer’s letter')]}><DateInput disabledDate={(d) => future(d) || d.isBefore(dayjs(step.sent_on), 'day')} /></Form.Item>
    </FormDialog>
  );
}

export function DecisionDialog({ step, item, onClose }: { step: Step; item: WorkItem; onClose: () => void }) {
  const save = useSave();
  return (
    <FormDialog<{ decision: NonNullable<Step['decision']>; on: string; amount?: number | null; note?: string }> title="Record decision" ok="Record decision" initial={{ on: agencyToday(), amount: item.amount }} onClose={onClose}
      onSave={(v) => save(billingPost(`/follow-up/steps/${step.id}/decision`, { decision: v.decision, on: v.on, amount: v.decision.startsWith('overturned') ? v.amount ?? null : null, note: v.note?.trim() || null }), 'Decision recorded')}>
      <Form.Item name="decision" label="Decision" rules={[required('Decision')]}><Choose label="Decision" options={(Object.keys(DECISION) as Array<NonNullable<Step['decision']>>).map((d) => ({ value: d, label: DECISION[d], note: DECIDED[d] }))} /></Form.Item>
      <Form.Item name="on" label="Decision date" rules={[required('Decision date')]}><DateInput disabledDate={(d) => future(d) || d.isBefore(dayjs(step.sent_on), 'day')} /></Form.Item>
      <Form.Item noStyle dependencies={['decision']}>{({ getFieldValue }) => (String(getFieldValue('decision') ?? '').startsWith('overturned') ? (
        <Form.Item name="amount" label="Overturned amount" rules={[{ required: true, message: 'Overturned amount is required.' }]} extra="The item stays open until the payment is posted."><InputNumber className="ss-full" min={0.01} max={item.amount ?? undefined} precision={2} prefix="$" /></Form.Item>
      ) : null)}</Form.Item>
      <ReasonField name="note" label="What the payer wrote" optional />
    </FormDialog>
  );
}

/** Closing needs an outcome the ledger supports and, for a denial or underpayment, the root cause a person names. */
export function CloseDialog({ item, work, onClose }: { item: WorkItem; work: FollowUpWork; onClose: () => void }) {
  const save = useSave(); const { picklist } = useMeta(); const causes = (picklist('denial_close_cause')?.options ?? []).filter((o) => o.active !== false); const fits = work.closing.filter((o) => o.ok); const not = work.closing.filter((o) => !o.ok && o.why);
  return (
    <FormDialog<{ outcome: string; cause?: string; reason?: string; note?: string }> title="Close item" ok="Close item" about={`Paid ${money(work.paid)}, written off ${money(work.writtenOff)}, balance ${money(work.balance)}.`} initial={{ outcome: fits.find((o) => o.outcome !== 'withdrawn')?.outcome }} onClose={onClose}
      onSave={(v) => save(billingPost(`/follow-up/${item.id}/close`, { outcome: v.outcome, cause: v.cause ?? null, reason: v.reason?.trim() || null, note: v.note?.trim() || null }), 'Item closed')}>
      <Form.Item name="outcome" label="Outcome" rules={[required('Outcome')]} extra={not.length ? <>{not.map((o) => <span key={o.outcome} className="bl-block">{OUTCOME[o.outcome] ?? o.outcome} does not fit yet: {o.why}</span>)}</> : undefined}><Choose label="Outcome" options={fits.map((o) => ({ value: o.outcome, label: OUTCOME[o.outcome] ?? o.outcome }))} /></Form.Item>
      {['denial', 'underpayment', 'dispute', 'appeal'].includes(item.type) && <Form.Item name="cause" label="Root cause" rules={[required('Root cause')]}><Select placeholder="Select" showSearch={searchBox(causes.length)} options={causes.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
      <Form.Item noStyle dependencies={['outcome']}>{({ getFieldValue }) => (getFieldValue('outcome') === 'withdrawn' ? <Form.Item name="reason" label="Why it is withdrawn" rules={[required('Reason'), { min: 5, message: 'Reason is too short.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item> : null)}</Form.Item>
      <ReasonField name="note" label="Notes" optional />
    </FormDialog>
  );
}

/** Billing never changes a signed note. This asks its author, by a task, to add an amendment. */
export function AmendmentDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const save = useSave();
  return (
    <FormDialog<{ what: string }> title="Ask for a note amendment" ok="Create task" about="The signed note is not changed. Its author gets a task to add an amendment." onClose={onClose} onSave={(v) => save(billingPost(`/follow-up/${item.id}/amendment`, { what: v.what.trim() }), 'Task created for the author')}>
      <Form.Item name="what" label="What needs to change" rules={[required('What needs to change'), { min: 10, message: 'Say a little more.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} placeholder="The place of service was the member’s home; the end time is missing" /></Form.Item>
    </FormDialog>
  );
}

export function NoteDialog({ n = 1, onRun, onClose }: { n?: number; onRun: (action: string, text: string) => Promise<unknown>; onClose: () => void }) {
  return (
    <FormDialog<{ action: string; text: string }> title={n > 1 ? `Add a note to ${count(n, 'item')}` : 'Add a note'} ok="Add note" initial={{ action: 'note' }} onClose={onClose} onSave={(v) => onRun(v.action, v.text.trim())}>
      <Form.Item name="action" label="What was done" rules={[required('What was done')]}><Select options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))} showSearch={searchBox(ACTIONS.length)} /></Form.Item>
      <Form.Item name="text" label="Note" rules={[required('Note')]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={1000} placeholder="Who you spoke with, what they said, the reference number" /></Form.Item>
    </FormDialog>
  );
}
