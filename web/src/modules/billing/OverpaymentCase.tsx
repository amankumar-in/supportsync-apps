// One overpayment case, worked in order: confirm the amount, write the notice and tick what it contains, have the
// notice and the return approved by a second person, then record that the money went back with proof.
// The agency writes and sends the notice and the money itself; nothing here sends either.
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Select, Skeleton, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { RecordForm } from '../../platform/RecordForm';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { DeadlineTag, errorText, label, LoadError, Money, money, paths, PickTag } from './shared';
import { DATE_FORMATS } from '../../lib/dates-input';

const OPEN = ['open', 'confirmed', 'notice_sent'];

export function OverpaymentCaseDrawer({ caseId, onClose }: { caseId: string | null; onClose: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const query = useRecord('overpayment_case', caseId ?? undefined);
  const items = useBilling<{ items: Array<{ key: string; label: string }> }>(['overpayment-notice-items'], caseId ? '/overpayments/notice-items' : null, { staleTime: 3_600_000 });
  const c = query.data;
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [reasonForm] = Form.useForm<{ reason: string }>();
  const [returnForm] = Form.useForm<{ method: string; on: dayjs.Dayjs; proof: string }>();
  const canEdit = can('overpayment_case.edit');
  const canApprove = can('billing.write_off') || can('setup.agency');
  const open = c ? OPEN.includes(String(c.status)) : false;
  const checked = Array.isArray(c?.notice_checklist) ? (c!.notice_checklist as string[]) : [];
  const run = async (key: string, work: () => Promise<unknown>, said: string) => {
    setBusy(key);
    try { await work(); message.success(said); refresh(); void query.refetch(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const saveRecord = (values: Record<string, unknown>) => api(`/api/o/overpayment_case/${c!.id}`, { method: 'PATCH', json: values });

  return (
    <Drawer open={Boolean(caseId)} onClose={onClose} size="large" destroyOnHidden title={c ? <span className="bl-row">{String(c.number)} <PickTag list="overpayment_status" value={c.status} /></span> : 'Overpayment'}>
      {query.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
      {!query.isLoading && (query.error || !c) && <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this overpayment" />}
      {c && (
        <div className="bl-stack">
          <div className="bl-fu-summary">
            <div><span className="bl-hint">Amount</span><div className="bl-fu-amount"><Money value={Math.abs(Number(c.amount ?? 0))} strong /></div></div>
            <div><span className="bl-hint">Return by</span><div>{open ? <DeadlineTag date={c.return_by as string | null} warnDays={14} /> : formatDate(c.return_by) || '—'}</div></div>
            <div><span className="bl-hint">Payer</span><div>{label(c, 'payer_id', '—')}</div></div>
            <div><span className="bl-hint">Claim</span><div>{c.claim_id ? <Link to={paths.claim(String(c.claim_id))}>{label(c, 'claim_id')}</Link> : '—'}</div></div>
          </div>
          {!open && <Alert type="success" showIcon title={c.status === 'repaid' ? `Returned · ${formatDate(c.returned_on)}${c.return_method ? ` · ${String(c.return_method)}` : ''}` : c.status === 'recouped' ? 'Recouped by payer' : 'Closed'} description={c.proof ? `Proof: ${String(c.proof)}` : undefined} />}

          <section className="bl-ovp-step" aria-label="Step 1: details">
            <Typography.Title level={5}>1. Details</Typography.Title>
            <dl className="bl-kv">
              <dt>Cause</dt><dd><PickTag list="overpayment_cause" value={c.cause} fallback="None" /></dd>
              <dt>Identified</dt><dd>{formatDate(c.identified_on)}</dd>
              <dt>Assigned to</dt><dd>{c.assignee_id ? label(c, 'assignee_id') : 'Unassigned'}</dd>
              {c.notes ? <><dt>Notes</dt><dd className="ss-longtext">{String(c.notes)}</dd></> : null}
            </dl>
            {canEdit && open && <Button size="small" onClick={() => setEditing(true)}>Edit case</Button>}
          </section>

          <section className="bl-ovp-step" aria-label="Step 2: overpayment notice">
            <Typography.Title level={5}>2. Overpayment notice {c.notice_approved_by ? <Tag color="green" variant="filled">Approved</Tag> : <Tag variant="filled">Not approved</Tag>}</Typography.Title>
            <Form form={reasonForm} layout="vertical" disabled={!canEdit || !open} initialValues={{ reason: c.reason_sent ?? '' }} onFinish={(v) => void run('reason', () => saveRecord({ reason_sent: v.reason.trim() }), 'Reason saved')}>
              <Form.Item name="reason" label="Notice reason" rules={[{ required: true, whitespace: true, message: 'Notice reason is required.' }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
              {canEdit && open && <Button htmlType="submit" size="small" loading={busy === 'reason'}>Save reason</Button>}
            </Form>
            <Checkbox.Group
              className="bl-ovp-checks" disabled={!canEdit || !open} value={checked}
              options={(items.data?.items ?? []).map((i) => ({ value: i.key, label: i.label }))}
              onChange={(v) => void run('checks', () => billingPost(`/overpayments/${c.id}/notice`, { checked: v }), c.notice_approved_by ? 'Saved · Notice needs approval again' : 'Saved')}
            />
            {c.notice_approved_by
              ? <span className="bl-hint">Approved by {label(c, 'notice_approved_by')}{c.notice_approved_at ? ` · ${formatDateTime(String(c.notice_approved_at))}` : ''} · Changing the notice removes approval</span>
              : open && canApprove ? <Button loading={busy === 'notice'} onClick={() => void run('notice', () => billingPost(`/overpayments/${c.id}/notice/approve`), 'Notice approved')}>Approve notice</Button> : open ? <span className="bl-hint">Needs an administrator or write-off approver</span> : null}
          </section>

          <section className="bl-ovp-step" aria-label="Step 3: return approval">
            <Typography.Title level={5}>3. Return approval {c.approved_by ? <Tag color="green" variant="filled">Approved</Tag> : <Tag variant="filled">Not approved</Tag>}</Typography.Title>
            {c.approved_by
              ? <span className="bl-hint">Approved by {label(c, 'approved_by')}.</span>
              : open && canApprove ? <Button loading={busy === 'approve'} onClick={() => void run('approve', () => billingPost(`/overpayments/${c.id}/approve-return`), `Return of ${money(Math.abs(Number(c.amount ?? 0)))} approved`)}>Approve return</Button> : open ? <span className="bl-hint">A second person must approve</span> : null}
          </section>

          {open && (
            <section className="bl-ovp-step" aria-label="Step 4: record return">
              <Typography.Title level={5}>4. Record return</Typography.Title>
              {(!c.notice_approved_by || !c.approved_by) && <Alert className="ss-gap-bottom" type="info" showIcon title="Pending approvals" />}
              <Form form={returnForm} layout="vertical" disabled={!can('billing.post') || !c.notice_approved_by || !c.approved_by} initialValues={{ on: dayjs(agencyToday()) }}
                onFinish={(v) => void run('return', () => billingPost(`/overpayments/${c.id}/return`, { method: v.method, on: v.on.format('YYYY-MM-DD'), proof: v.proof }), 'Return recorded')}>
                <div className="bl-fu-fields">
                  <Form.Item name="method" label="Return method" rules={[{ required: true, message: 'Return method is required.' }]}><Select options={['Check', 'EFT', 'Payer portal', 'Offset against payer'].map((m) => ({ value: m, label: m }))} /></Form.Item>
                  <Form.Item name="on" label="Date returned" rules={[{ required: true, message: 'Date returned is required.' }]}><DatePicker className="ss-full" format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
                </div>
                <Form.Item name="proof" label="Proof of return" rules={[{ required: true, whitespace: true, message: 'Proof of return is required.' }]}><Input maxLength={250} /></Form.Item>
                <Button type="primary" htmlType="submit" loading={busy === 'return'}>Record return</Button>
              </Form>
            </section>
          )}
          <Link to={paths.record('overpayment_case', c.id)}>History and documents</Link>
          <RecordForm object="overpayment_case" open={editing} record={c} onClose={() => setEditing(false)} onSaved={() => { refresh(); void query.refetch(); }} />
        </div>
      )}
    </Drawer>
  );
}
