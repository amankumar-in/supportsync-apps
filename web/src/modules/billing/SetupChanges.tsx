// Billing setup changes waiting for a second person: what changes, before and after, from when, the source document,
// and the unbilled charges it would affect. The person who asked cannot approve; they can withdraw.
// Follows Waystar's and athenaOne's staged fee schedule and rule changes with approval (BILL-018, BILL-275, BILL-278).
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { App, Button, Segmented, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, label, LoadError, NothingHere, PickTag, ReasonModal, type ReasonRequest } from './shared';

const dayBefore = (day: string) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SKIP = new Set(['contract_id', 'change_source']);

function Diff({ change }: { change: RecordRow }) {
  const { field } = useMeta();
  const object = String(change.object_key);
  const after = (change.after ?? {}) as Record<string, unknown>;
  const before = (change.before ?? {}) as Record<string, unknown>;
  if (change.action === 'delete') return <span>End this rate from {formatDate(change.effective_date)}</span>;
  const keys = Object.keys(after).filter((k) => !SKIP.has(k) && !(k === 'contract_clause' && after[k] === change.source_reference) && (change.action !== 'update' || JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)));
  // A rate changed from a later date is applied as a new rate from that date; the current one ends the day before.
  const startsLater = object === 'rate' && change.action === 'update' && keys.includes('effective_from') && String(after.effective_from ?? '') > String(before.effective_from ?? '');
  const shown = startsLater ? keys.filter((k) => k !== 'effective_from') : keys;
  const value = (k: string, from: Record<string, unknown>) => { const def = field(object, k); return def ? <FieldValue field={def} record={{ id: String(change.record_id ?? ''), [k]: from[k] } as RecordRow} compact /> : <span>{String(from[k] ?? '—')}</span>; };
  return (
    <ul className="bl-plain-list">
      {shown.map((k) => <li key={k}><span className="bl-muted">{field(object, k)?.label ?? k}:</span> {change.action === 'update' ? <><span className="bl-was">{value(k, before)}</span> → </> : null}<strong>{value(k, after)}</strong></li>)}
      {startsLater && <li>The current rate ends {formatDate(dayBefore(String(after.effective_from)))} and the new one starts {formatDate(after.effective_from)}</li>}
    </ul>
  );
}

export function SetupChanges() {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [state, setState] = useState<'pending' | 'all'>('pending');
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = useRecords('billing_change', { filters: state === 'pending' ? [{ field: 'status', op: 'eq', value: 'pending' }] : [], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 100 });
  const canApprove = can('setup.agency') || can('billing.write_off');
  const approve = async (c: RecordRow) => {
    setBusy(c.id);
    try { await billingPost(`/changes/${c.id}/approve`, {}); message.success('Approved and applied.'); refresh(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const reject = (c: RecordRow) => setReason({ title: c.requested_by === meta.user.id ? 'Withdraw this change' : 'Reject this change', okText: c.requested_by === meta.user.id ? 'Withdraw' : 'Reject', danger: true, onSubmit: async (why) => { await billingPost(`/changes/${c.id}/reject`, { note: why }); refresh(); } });
  const rows = (list.data?.records ?? []) as RecordRow[];
  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <Segmented value={state} onChange={(v) => setState(v as 'pending' | 'all')} options={[{ value: 'pending', label: 'Waiting for approval' }, { value: 'all', label: 'All changes' }]} aria-label="Which changes" />
      </div>
      <Typography.Text type="secondary">Changes to rates, contract terms, the billing provider and a payer’s route take effect only when a second person approves them. Each names its source document. A rate change applies by date of service: charges already submitted keep the price they were sent with.</Typography.Text>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <Table
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} pagination={false} scroll={{ x: 1080 }}
          locale={{ emptyText: <NothingHere text={state === 'pending' ? 'No changes are waiting for approval.' : 'No billing setup changes yet.'} /> }}
          columns={[
            { title: 'Change', key: 'n', width: 280, render: (_, c) => (
              <span className="bl-stack-tight">
                <strong>{String(c.summary ?? '')}</strong>
                <span>For services from {formatDate(c.effective_date)}</span>
                <span className="bl-hint">{String(c.number)} · asked by {label(c, 'requested_by')} {formatDateTime(c.created_at)}</span>
              </span>
            ) },
            { title: 'What changes', key: 'd', width: 360, render: (_, c) => { const i = (c.impact ?? {}) as { open?: number; onClaims?: number; note?: string }; return <span className="bl-stack-tight"><Diff change={c} /><span className="bl-hint">Affects {count(i.open ?? 0, 'charge')} not billed yet{i.onClaims ? ` and ${count(i.onClaims, 'charge')} on draft claims` : ''}.{i.note ? ` ${i.note}` : ''}</span></span>; } },
            { title: 'Source', key: 's', width: 200, render: (_, c) => <span className="bl-set-wrap">{String(c.source_reference ?? '')}{c.source_document_id ? <> · <Link to={recordPath('document', String(c.source_document_id))}>{label(c, 'source_document_id', 'document')}</Link></> : null}</span> },
            { title: 'Status', key: 'st', width: 220, render: (_, c) => (
              <span className="bl-stack-tight">
                <PickTag list="billing_change_status" value={c.status} />
                {c.decided_by ? <span className="bl-hint">{label(c, 'decided_by')} {formatDateTime(c.decided_at)}</span> : null}
                {c.decision_note ? <span className="bl-hint">{String(c.decision_note)}</span> : null}
                {c.status !== 'pending' ? null : c.requested_by === meta.user.id
                  ? <Space size={4} wrap><span className="bl-hint">You asked for this</span><Button size="small" onClick={() => reject(c)}>Withdraw</Button></Space>
                  : canApprove ? <Space size={4} wrap><Button size="small" type="primary" icon={<CheckOutlined />} loading={busy === c.id} onClick={() => void approve(c)}>Approve</Button><Button size="small" danger icon={<CloseOutlined />} onClick={() => reject(c)}>Reject</Button></Space> : <span className="bl-hint">An agency admin or billing manager approves this</span>}
              </span>
            ) },
          ]}
        />
      )}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </div>
  );
}
