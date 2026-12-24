// Asking for a write-off, for one balance or several. Nothing changes until a second person with write-off rights approves it.
import { AiText } from '../ai/AiText';
import { App, Form, InputNumber, Select } from 'antd';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import { billingPost, useBillingRefresh } from './data';
import { SecondPerson } from './SecondPerson';
import { count, FormDialog, money, required } from './shared';

export interface WriteOffTarget { claimId?: string; serviceLineId?: string; openingId?: string; label: string; balance: number | null }
interface Values { reason: string; amount?: number | null; notes: string }

function Fields({ balance, one }: { balance: number | null; one: boolean }) {
  const { picklist } = useMeta(); const reasons = (picklist('write_off_reason')?.options ?? []).filter((o) => o.active !== false);
  return (
    <>
      <SecondPerson step="write_off" />
      <Form.Item name="reason" label="Reason" rules={[required('Reason')]}><Select placeholder="Select" showSearch={searchBox(reasons.length)} options={reasons.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      {one && <Form.Item name="amount" label="Amount" extra="Leave blank to write off the whole balance."><InputNumber className="ss-full" min={0.01} max={balance ?? undefined} precision={2} prefix="$" placeholder={balance ? balance.toFixed(2) : undefined} /></Form.Item>}
      <AiText place="billing" field="write_off_note" name="notes" label="Note to approver" rules={[required('Note to approver'), { min: 5, message: 'Add more detail.' }]} placeholder="Steps taken and reason for writing off" />
    </>
  );
}

export function WriteOffModal({ target, onClose }: { target: WriteOffTarget | null; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); if (!target) return null;
  return (
    <FormDialog<Values> title="Request write-off" ok="Send for approval" about={`Another person approves it. Until then ${target.label}${target.balance ? ` keeps its balance of ${money(target.balance)}` : ' keeps its balance'}.`} onClose={onClose}
      onSave={async (v) => { const r = await billingPost<{ message: string }>('/write-offs', { ...(target.openingId ? { openingId: target.openingId } : target.serviceLineId ? { serviceLineId: target.serviceLineId } : { claimId: target.claimId }), ...(v.amount ? { amount: v.amount } : {}), reason: v.reason, notes: v.notes.trim() }); refresh(); message.success(r.message); }}>
      <Fields balance={target.balance} one />
    </FormDialog>
  );
}
export function WriteOffMany({ n, total, onRun, onClose }: { n: number; total: number; onRun: (reason: string, notes: string) => Promise<unknown>; onClose: () => void }) {
  return <FormDialog<Values> title="Request write-off" ok="Send for approval" about={`${count(n, 'balance')}, ${money(total)} in all. Another person approves each one; until then nothing changes.`} onClose={onClose} onSave={(v) => onRun(v.reason, v.notes.trim())}><Fields balance={null} one={false} /></FormDialog>;
}
