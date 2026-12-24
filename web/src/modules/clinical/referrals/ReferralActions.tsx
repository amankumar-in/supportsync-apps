// The questions behind the buttons of an outgoing referral: its next status, a follow-up, sending it on.
import { App, Form, Input, Select } from 'antd';
import { useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { PicklistOption, RecordRow } from '../../../lib/types';
import { DateInput, LookupInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { FormDialog, required } from '../../billing/shared';
import { cPost, useClinicalSettings, useRefreshClinical } from '../api';
import type { OwnEntry } from './data';

const future = (d: { format: (f: string) => string }) => d.format('YYYY-MM-DD') > agencyToday();
/** The statuses this referral can take next: the state's five, or the agency's own. */
export function useStatuses() {
  const { picklist } = useMeta();
  return (r: { plan_tracked?: unknown } | RecordRow): PicklistOption[] => (picklist((r as { plan_tracked?: unknown }).plan_tracked === true ? 'referral_loop_status' : 'referral_out_status')?.options ?? []).filter((o) => o.active !== false && o.value !== 'draft');
}

export function StatusDialog({ referral, preset, reason, onClose }: { referral: RecordRow; preset?: string | null; reason?: string | null; onClose: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const tracked = referral.plan_tracked === true; const now = String((tracked ? referral.loop_status : referral.status) ?? ''); const options = useStatuses()(referral); const of = (v: unknown) => options.find((o) => o.value === v);
  const last = ((referral.status_history ?? []) as OwnEntry[]).at(-1); const answers = (list: string, leave: string[] = []) => (picklist(list)?.options ?? []).filter((o) => o.active !== false && !leave.includes(o.value)).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: Record<string, string>) => {
    const out = await cPost<{ warnings: string[] }>(`/referrals-out/${referral.id}/status`, { status: v.status, on: v.on, closureReason: v.closureReason ?? null, reason: v.reason?.trim() || null, outcome: v.outcome ?? null, note: v.note?.trim() || null }); refresh();
    if (out.warnings.length) message.warning(out.warnings.join(' ')); else message.success(of(v.status)?.closed ? 'Referral closed' : 'Status recorded');
  };
  return (
    <FormDialog<Record<string, string>> title="Record status" ok="Record status" initial={{ on: agencyToday(), ...(preset ? { status: preset } : {}), ...(reason ? { closureReason: reason } : {}) }} onClose={onClose} onSave={save}>
      <Form.Item name="status" label="Status" rules={[required('Status')]}><Select placeholder="Select" showSearch={options.length > 7 ? { optionFilterProp: 'label' } : false} options={options.filter((o) => o.value !== now).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      <Form.Item name="on" label="Date of status" rules={[required('Date of status')]} extra={last ? `The last status is of ${formatDate(last.on)}.` : undefined}><DateInput disabledDate={future} /></Form.Item>
      <Form.Item noStyle dependencies={['status']}>{(f) => { const s = of(f.getFieldValue('status')); if (!s) return null; const closing = Boolean(s.closed); return <>
        {tracked && (closing || s.value === 'declined') && <Form.Item name="closureReason" label="Closure reason" rules={closing ? [required('Closure reason')] : undefined}><Select placeholder="Select" allowClear options={answers('referral_loop_closure', ['7'])} /></Form.Item>}
        {!tracked && s.required?.includes('decline_reason') && <Form.Item name="reason" label="Reason declined" rules={[required('Reason declined')]}><Input maxLength={500} /></Form.Item>}
        {!tracked && closing && s.required?.includes('outcome') && <Form.Item name="outcome" label="Reason" rules={[required('Reason')]}><Select placeholder="Select" options={answers('referral_out_outcome', ['connected'])} /></Form.Item>}
        {closing && <p className="bl-dialog-about">A closed referral cannot be opened again. A later need is a new linked referral.</p>}
      </>; }}</Form.Item>
      <Form.Item name="note" label="Comments"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
    </FormDialog>
  );
}

export function FollowUpDialog({ referral, onClose }: { referral: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useRefreshClinical(); const days = useClinicalSettings().data?.settings.referralFollowUpDays;
  return (
    <FormDialog<{ note: string; nextDate?: string }> title="Record follow-up" ok="Save follow-up" onClose={onClose} onSave={async (v) => { await cPost(`/referrals-out/${referral.id}/follow-up`, { note: v.note.trim(), nextDate: v.nextDate ?? null }); refresh(); message.success('Follow-up saved'); }}>
      <Form.Item name="note" label="Comments" rules={[required('Comments')]}><Input.TextArea autoFocus autoSize={{ minRows: 3, maxRows: 10 }} maxLength={4000} /></Form.Item>
      <Form.Item name="nextDate" label="Next follow-up date" extra={days ? `${days} ${days === 1 ? 'day' : 'days'} from today when left empty.` : undefined}><DateInput disabledDate={(d) => d.format('YYYY-MM-DD') < agencyToday()} /></Form.Item>
    </FormDialog>
  );
}

/** A new linked referral: to the same organization after this one closed, or to another one at any time. It starts as a draft. */
export function ReferAgainDialog({ referral, onClose }: { referral: RecordRow; onClose: () => void }) {
  const refresh = useRefreshClinical(); const navigate = useNavigate(); const closed = Boolean(referral.closed_on);
  return (
    <FormDialog<{ where: 'same' | 'other'; organization_id?: string; organization_name?: string }> title="Refer again" ok="Create draft" about="A linked draft with the same service and reason. You choose what is shared before it is sent." initial={{ where: closed ? 'same' : 'other', organization_name: (referral.forwarded as { organization?: string } | null)?.organization }} onClose={onClose}
      onSave={async (v) => { const out = await cPost<{ referral: RecordRow }>(`/referrals-out/${referral.id}/re-refer`, v.where === 'same' ? {} : { to: { organization_id: v.organization_id ?? null, organization_name: v.organization_name?.trim() || null } }); refresh(); navigate(`/referrals-out/${out.referral.id}`); }}>
      {closed && <Form.Item name="where" label="Refer to" rules={[required('Organization')]}><Choose options={[{ value: 'same', label: 'Same organization' }, { value: 'other', label: 'Another organization' }]} /></Form.Item>}
      <Form.Item noStyle dependencies={['where', 'organization_id']}>{(f) => (f.getFieldValue('where') === 'same' ? null : <>
        <Form.Item name="organization_id" label="Organization"><LookupInput object="organization" /></Form.Item>
        {!f.getFieldValue('organization_id') && <Form.Item name="organization_name" label="Organization name" rules={[required('Organization name')]}><Input maxLength={250} /></Form.Item>}
      </>)}</Form.Item>
    </FormDialog>
  );
}
