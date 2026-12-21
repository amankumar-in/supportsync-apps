// One overpayment case, worked in order: confirm the amount, write the notice and tick what it contains, have the
// notice and the return approved by a second person, then record that the money went back with proof.
// The agency writes and sends the notice and the money itself; nothing here sends either.
import { Alert, App, Button, Checkbox, DatePicker, Drawer, Form, Input, Select, Skeleton, Tag, Typography } from 'antd';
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
          {!open && <Alert type="success" showIcon title={c.status === 'repaid' ? `Returned on ${formatDate(c.returned_on)}${c.return_method ? ` by ${String(c.return_method)}` : ''}` : c.status === 'recouped' ? 'The payer took the money back itself' : 'Closed, nothing owed'} description={c.proof ? `Proof: ${String(c.proof)}` : undefined} />}

          <section className="bl-ovp-step" aria-label="Step 1: the amount and the cause">
            <Typography.Title level={5}>1. The amount and the cause</Typography.Title>
            <dl className="bl-kv">
              <dt>Cause</dt><dd><PickTag list="overpayment_cause" value={c.cause} fallback="Not set" /></dd>
              <dt>Found on</dt><dd>{formatDate(c.identified_on)}</dd>
              <dt>Assigned to</dt><dd>{c.assignee_id ? label(c, 'assignee_id') : 'Nobody yet'}</dd>
              {c.notes ? <><dt>Notes</dt><dd className="ss-longtext">{String(c.notes)}</dd></> : null}
            </dl>
            {canEdit && open && <Button size="small" onClick={() => setEditing(true)}>Change the case details</Button>}
          </section>

          <section className="bl-ovp-step" aria-label="Step 2: the notice to the payer">
            <Typography.Title level={5}>2. The notice to the payer {c.notice_approved_by ? <Tag color="green" variant="filled">Approved</Tag> : <Tag variant="filled">Not approved yet</Tag>}</Typography.Title>
            <Typography.Paragraph type="secondary">The agency writes and sends the notice. Write the reason it gives, tick what the notice contains, then a second person approves it.</Typography.Paragraph>
            <Form form={reasonForm} layout="vertical" disabled={!canEdit || !open} initialValues={{ reason: c.reason_sent ?? '' }} onFinish={(v) => void run('reason', () => saveRecord({ reason_sent: v.reason.trim() }), 'Reason saved')}>
              <Form.Item name="reason" label="Reason given to the payer, in writing" rules={[{ required: true, whitespace: true, message: 'Write the reason.' }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
              {canEdit && open && <Button htmlType="submit" size="small" loading={busy === 'reason'}>Save the reason</Button>}
            </Form>
            <Checkbox.Group
              className="bl-ovp-checks" disabled={!canEdit || !open} value={checked}
              options={(items.data?.items ?? []).map((i) => ({ value: i.key, label: i.label }))}
              onChange={(v) => void run('checks', () => billingPost(`/overpayments/${c.id}/notice`, { checked: v }), c.notice_approved_by ? 'Saved. The notice needs approving again.' : 'Saved')}
            />
            {c.notice_approved_by
              ? <span className="bl-hint">Approved by {label(c, 'notice_approved_by')}{c.notice_approved_at ? ` on ${formatDateTime(String(c.notice_approved_at))}` : ''}. Changing what the notice contains takes the approval away.</span>
              : open && canApprove ? <Button loading={busy === 'notice'} onClick={() => void run('notice', () => billingPost(`/overpayments/${c.id}/notice/approve`), 'Notice approved')}>Approve the notice</Button> : open ? <span className="bl-hint">An agency administrator or a person with write-off rights approves the notice.</span> : null}
          </section>

          <section className="bl-ovp-step" aria-label="Step 3: a second person approves the return">
            <Typography.Title level={5}>3. A second person approves the return {c.approved_by ? <Tag color="green" variant="filled">Approved</Tag> : <Tag variant="filled">Not approved yet</Tag>}</Typography.Title>
            {c.approved_by
              ? <span className="bl-hint">Approved by {label(c, 'approved_by')}.</span>
              : open && canApprove ? <Button loading={busy === 'approve'} onClick={() => void run('approve', () => billingPost(`/overpayments/${c.id}/approve-return`), `Return of ${money(Math.abs(Number(c.amount ?? 0)))} approved`)}>Approve the return</Button> : open ? <span className="bl-hint">The person working the case cannot approve it.</span> : null}
          </section>

          {open && (
            <section className="bl-ovp-step" aria-label="Step 4: record the return">
              <Typography.Title level={5}>4. Record that the money went back</Typography.Title>
              {(!c.notice_approved_by || !c.approved_by) && <Alert className="ss-gap-bottom" type="info" showIcon title="Waiting for the approvals above" />}
              <Form form={returnForm} layout="vertical" disabled={!can('billing.post') || !c.notice_approved_by || !c.approved_by} initialValues={{ on: dayjs(agencyToday()) }}
                onFinish={(v) => void run('return', () => billingPost(`/overpayments/${c.id}/return`, { method: v.method, on: v.on.format('YYYY-MM-DD'), proof: v.proof }), 'Recorded. The return is posted to the ledger.')}>
                <div className="bl-fu-fields">
                  <Form.Item name="method" label="How it was returned" rules={[{ required: true, message: 'Choose how.' }]}><Select options={['Check', 'Electronic funds transfer', 'Payer portal refund', 'Offset agreed with the payer'].map((m) => ({ value: m, label: m }))} /></Form.Item>
                  <Form.Item name="on" label="Date returned" rules={[{ required: true, message: 'Enter the date.' }]}><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
                </div>
                <Form.Item name="proof" label="Proof of return" extra="A check number, a confirmation number, or the name of the document filed on the case." rules={[{ required: true, whitespace: true, message: 'Say where the proof is.' }]}><Input maxLength={250} /></Form.Item>
                <Button type="primary" htmlType="submit" loading={busy === 'return'}>Record the return</Button>
              </Form>
            </section>
          )}
          <Link to={paths.record('overpayment_case', c.id)}>Change history and files</Link>
          <RecordForm object="overpayment_case" open={editing} record={c} onClose={() => setEditing(false)} onSaved={() => { refresh(); void query.refetch(); }} />
        </div>
      )}
    </Drawer>
  );
}
