// Two queues beside the worklist: write-offs waiting for a second person, and overpayment cases with a return-by date.
import { CheckOutlined, CloseOutlined, FlagOutlined } from '@ant-design/icons';
import { Alert, App, Button, Input, Modal, Segmented, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { OverpaymentCaseDrawer } from './OverpaymentCase';
import { count, DeadlineTag, errorText, label, Loaded, Money, money, NothingHere, paths, PickTag, ReasonModal, usePhone, type ReasonRequest } from './shared';
import type { LedgerEntry } from './types';
import { act } from '../cards/data';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';

function ClaimLink({ id }: { id: string | null }) {
  const { can } = useMeta();
  const claim = useRecord('claim', id && can('claim.view') ? id : undefined);
  if (!id) return <span className="ss-empty">—</span>;
  return <Link to={paths.claim(id)}>{claim.data ? `${String(claim.data.number)} · ${label(claim.data, 'member_id', '')}` : 'Open claim'}</Link>;
}

export function WriteOffsQueue() {
  const { can, personName, meta } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const allowed = can('billing.write_off') || can('billing.post');
  const query = useBilling<{ requests: LedgerEntry[]; canApprove: boolean; twoPeople: boolean }>(['write-offs-pending'], '/write-offs/pending', { enabled: allowed });
  const twoPeople = query.data?.twoPeople !== false;
  const [approving, setApproving] = useState<LedgerEntry | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reject, setReject] = useState<ReasonRequest | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const decide = async (yes: boolean, why?: string) => {
    try { const r = await act<{ done: number; failed: Array<{ reason: string }> }>('decide_write_offs', { ids: chosen, approve: yes, ...(why ? { note: why } : {}) }); message.success(`${r.done} ${yes ? 'approved' : 'denied'}${r.failed.length ? ` · ${r.failed.length} not changed: ${r.failed[0]!.reason}` : ''}`, 6); setChosen([]); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };

  if (!allowed) return <Alert type="info" showIcon title="Your role can’t see write-off and refund requests" description="Ask an administrator for access." />;
  const approve = async () => {
    if (!approving) return;
    setBusy(true); setError(null);
    try {
      await billingPost(`/write-offs/${approving.id}/approve`, note.trim() ? { note: note.trim() } : {});
      message.success(`${approving.type === 'refund' ? 'Refund' : 'Write-off'} of ${money(Math.abs(Number(approving.amount ?? 0)))} approved`);
      setApproving(null); setNote(''); refresh();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const actions = (row: LedgerEntry, canApprove: boolean) => {
    const own = row.requested_by === meta.user.id;
    if (!canApprove) return <Typography.Text type="secondary">{own ? 'Requested by you · Pending approver' : 'Pending approver'}</Typography.Text>;
    if (own && twoPeople) return <Typography.Text type="secondary">A second person must decide</Typography.Text>;
    return (
      <span className="bl-row">
        <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => { setError(null); setApproving(row); }}>Approve</Button>
        <Button size="small" danger icon={<CloseOutlined />} onClick={() => setReject({ title: `Deny ${row.number}`, okText: 'Deny', danger: true, label: 'Reason', onSubmit: async (why) => { await billingPost(`/write-offs/${row.id}/reject`, { note: why }); message.success('Request denied'); refresh(); } })}>Deny</Button>
      </span>
    );
  };

  return (
    <div className="bl-stack">
      <Alert type="info" showIcon title={twoPeople ? 'Write-offs and refunds need a second approver' : 'Single-approver exception is on'} description={twoPeople ? undefined : 'Every decision is still recorded with the person and time.'} />
      {chosen.length > 0 && <div className="bl-toolbar"><span>{chosen.length} selected · {money((query.data?.requests ?? []).filter((r) => chosen.includes(r.id)).reduce((s, r) => s + Math.abs(Number(r.amount ?? 0)), 0))}</span><Button type="primary" size="small" icon={<CheckOutlined />} onClick={() => modal.confirm({ title: `Approve ${chosen.length} ${chosen.length === 1 ? 'request' : 'requests'}?`, content: 'Approving posts to the ledger under your name. Only a reversing entry can undo it.', okText: 'Approve', onOk: () => decide(true) })}>Approve</Button><Button size="small" danger icon={<CloseOutlined />} onClick={() => setReject({ title: `Deny ${chosen.length} ${chosen.length === 1 ? 'request' : 'requests'}`, okText: 'Deny', danger: true, label: 'Reason', onSubmit: (why) => decide(false, why) })}>Deny</Button></div>}
      <Loaded query={query} title="Could not load write-off requests">
        {(data) => {
          if (!data.requests.length) return <NothingHere text="No pending write-offs or refunds" />;
          if (phone) {
            return (
              <div className="bl-card-list">
                {data.requests.map((row) => (
                  <div key={row.id} className="bl-card-item">
                    <div className="bl-card-item-head"><Typography.Text strong>{row.number}</Typography.Text><Money value={Math.abs(Number(row.amount ?? 0))} strong /></div>
                    <ClaimLink id={row.claim_id} />
                    <span>{row.type === 'refund' ? <Tag variant="filled">Member refund</Tag> : <PickTag list="write_off_reason" value={row.write_off_reason} />} · Requested by {personName(row.requested_by) || 'Someone'} · {formatDate(row.created_at)}</span>
                    {row.notes && <Typography.Text type="secondary" className="ss-longtext">{row.notes}</Typography.Text>}
                    {actions(row, data.canApprove)}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <DataTable opens={null}
              rowSelection={data.canApprove ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (row: LedgerEntry) => ({ disabled: twoPeople && row.requested_by === meta.user.id }) } : undefined}
              className="bl-table" size="middle" rowKey="id" dataSource={data.requests} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Request', dataIndex: 'number' },
                { title: 'Claim', render: (_, row) => <ClaimLink id={row.claim_id} /> },
                { title: 'Amount', align: 'right', render: (_, row) => <Money value={Math.abs(Number(row.amount ?? 0))} strong /> },
                { title: 'Type', render: (_, row) => (row.type === 'refund' ? <Tag variant="filled">Member refund</Tag> : <><Tag variant="filled">Write-off</Tag><PickTag list="write_off_reason" value={row.write_off_reason} /></>) },
                { title: 'Notes', dataIndex: 'notes', render: (value: string | null) => <Typography.Text className="ss-cell-text" ellipsis={{ tooltip: value }}>{value ?? ''}</Typography.Text> },
                { title: 'Requested by', render: (_, row) => `${personName(row.requested_by) || 'Someone'} · ${formatDate(row.created_at)}` },
                { title: 'Decision', render: (_, row) => actions(row, data.canApprove) },
              ]}
            />
          );
        }}
      </Loaded>
      <Modal open={Boolean(approving)} title={`Approve ${approving?.type === 'refund' ? 'refund' : 'write-off'} ${approving?.number ?? ''}`} okText={`Approve ${approving ? money(Math.abs(Number(approving.amount ?? 0))) : ''}`} okButtonProps={{ loading: busy }} onOk={() => void approve()} onCancel={() => { setApproving(null); setNote(''); }} destroyOnHidden>
        <Typography.Paragraph>{approving?.type === 'refund' ? 'I reviewed this refund request and it follows agency policy.' : 'I reviewed this write-off request and it follows agency policy.'}</Typography.Paragraph>
        <Typography.Paragraph type="secondary">Approving posts to the ledger under your name. Only a reversing entry can undo it.</Typography.Paragraph>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <Input.TextArea aria-label="Note (optional)" rows={2} maxLength={500} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </Modal>
      <ReasonModal request={reject} onClose={() => setReject(null)} />
    </div>
  );
}

const OPEN_CASES = ['open', 'confirmed', 'notice_sent'];

export function OverpaymentsQueue() {
  const opens: RowOpens<RecordRow> = { run: (row) => setEditing(row), to: (row) => paths.record('overpayment_case', row.id) };
  const rowOpens = useRowOpens<RecordRow>();
  const card = (r: RecordRow, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const { can, object } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const allowed = can('overpayment_case.view') && Boolean(object('overpayment_case'));
  const params = useMemo(() => ({ filters: [{ field: 'status', op: show === 'open' ? 'in' as const : 'not_in' as const, value: OPEN_CASES }], sort: [{ field: 'return_by', dir: 'asc' as const }], page, pageSize: 25 }), [show, page]);
  const query = useRecords('overpayment_case', params, allowed);
  const canEdit = can('overpayment_case.edit');
  const defaults = useMemo(() => ({ status: 'open' }), []);

  if (!allowed) return <Alert type="info" showIcon title="Your role can’t see overpayments" description="Ask an administrator for access." />;
  const canApproveReturn = can('billing.write_off') || can('setup.agency');
  const approveReturn = async (row: RecordRow) => {
    try { await billingPost(`/overpayments/${row.id}/approve-return`, {}); message.success(`Return of ${money(Math.abs(Number(row.amount ?? 0)))} approved`); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  // Money goes back to a payer only after a second person approved it (BILL-275).
  const approval = (row: RecordRow) => (row.approved_by
    ? <span className="bl-hint">Return approved by {label(row, 'approved_by')}</span>
    : canApproveReturn && OPEN_CASES.includes(String(row.status)) ? <Button size="small" onClick={() => void approveReturn(row)}>Approve return</Button> : <span className="bl-hint">Return not approved</span>);
  const open = (row: RecordRow) => <Button size="small" onClick={() => setEditing(row)}>{canEdit && OPEN_CASES.includes(String(row.status)) ? 'Open case' : 'Open'}</Button>;
  return (
    <div className="bl-stack">
      <Alert
        type="warning" showIcon title="Overpayments must be returned by the return-by date"
      />
      <div className="bl-row-spread">
        <Segmented value={show} onChange={(value) => { setShow(value as 'open' | 'closed'); setPage(1); }} options={[{ value: 'open', label: 'Open cases' }, { value: 'closed', label: 'Closed' }]} />
        {can('overpayment_case.create') && <Button type="primary" icon={<FlagOutlined />} onClick={() => setAdding(true)}>Flag overpayment</Button>}
      </div>
      <Loaded query={query} title="Could not load overpayments">
        {(data) => {
          if (!data.records.length) return <NothingHere text={show === 'open' ? 'No open overpayment cases' : 'No closed cases'} />;
          if (phone) {
            return (
              <div className="bl-card-list">
                {data.records.map((row) => (
                  <div key={row.id} {...card(row, 'bl-card-item')}>
                    <div className="bl-card-item-head"><Link to={paths.record('overpayment_case', row.id)} className="ss-row-link">{String(row.number)}</Link><Money value={row.amount} strong /></div>
                    <span className="bl-row"><PickTag list="overpayment_status" value={row.status} /><PickTag list="overpayment_cause" value={row.cause} /></span>
                    <span>{label(row, 'payer_id', 'No payer')}{row.claim_id ? <> · <Link to={paths.claim(String(row.claim_id))}>{label(row, 'claim_id')}</Link></> : null}</span>
                    <span>Return by: {show === 'open' ? <DeadlineTag date={row.return_by as string | null} warnDays={14} /> : formatDate(row.return_by) || '—'}</span>
                    {show === 'open' && approval(row)}
                    {open(row)}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <DataTable opens={opens}
              className="bl-table" size="middle" rowKey="id" dataSource={data.records} scroll={{ x: 'max-content' }}
              pagination={{ current: page, pageSize: 25, total: data.total, onChange: setPage, hideOnSinglePage: true, showTotal: (total) => count(total, 'case') }}
              columns={[
                { title: 'Case', render: (_, row) => <Link to={paths.record('overpayment_case', row.id)} className="ss-row-link">{String(row.number)}</Link> },
                { title: 'Status', render: (_, row) => <PickTag list="overpayment_status" value={row.status} /> },
                { title: 'Cause', render: (_, row) => <PickTag list="overpayment_cause" value={row.cause} /> },
                { title: 'Amount', align: 'right', render: (_, row) => <Money value={Math.abs(Number(row.amount ?? 0))} strong /> },
                { title: 'Recouped', align: 'right', render: (_, row) => <Money value={row.recouped} muted={!row.recouped} /> },
                { title: 'Claim', render: (_, row) => (row.claim_id ? <Link to={paths.claim(String(row.claim_id))}>{label(row, 'claim_id')}</Link> : <span className="ss-empty">—</span>) },
                { title: 'Payer', render: (_, row) => label(row, 'payer_id') },
                { title: 'Identified', render: (_, row) => formatDate(row.identified_on) },
                { title: 'Return by', render: (_, row) => (show === 'open' ? <DeadlineTag date={row.return_by as string | null} warnDays={14} /> : formatDate(row.return_by)) },
                { title: 'Assigned to', render: (_, row) => (row.assignee_id ? label(row, 'assignee_id') : <Tag variant="filled">Unassigned</Tag>) },
                ...(show === 'open' ? [{ title: 'Second approver', render: (_: unknown, row: RecordRow) => approval(row) }] : []),
              ]}
            />
          );
        }}
      </Loaded>
      <RecordForm object="overpayment_case" open={adding} onClose={() => setAdding(false)} defaults={defaults} title="Flag overpayment" onSaved={() => refresh()} />
      <OverpaymentCaseDrawer caseId={editing ? editing.id : null} onClose={() => setEditing(null)} />
    </div>
  );
}
