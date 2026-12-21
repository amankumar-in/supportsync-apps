// Two queues beside the worklist: write-offs waiting for a second person, and overpayment cases with a return-by date.
import { CheckOutlined, CloseOutlined, FlagOutlined } from '@ant-design/icons';
import { Alert, App, Button, Input, Modal, Segmented, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { billingPost, useBilling, useBillingRefresh } from './data';
import { count, DeadlineTag, errorText, label, Loaded, Money, money, NothingHere, paths, PickTag, ReasonModal, usePhone, type ReasonRequest } from './shared';
import type { LedgerEntry } from './types';

function ClaimLink({ id }: { id: string | null }) {
  const { can } = useMeta();
  const claim = useRecord('claim', id && can('claim.view') ? id : undefined);
  if (!id) return <span className="ss-empty">—</span>;
  return <Link to={paths.claim(id)}>{claim.data ? `${String(claim.data.number)} · ${label(claim.data, 'member_id', '')}` : 'Open claim'}</Link>;
}

export function WriteOffsQueue() {
  const { can, personName, meta } = useMeta();
  const { message } = App.useApp();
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

  if (!allowed) return <Alert type="info" showIcon title="Your role cannot see write-off and refund requests" description="Ask your agency administrator if you need access." />;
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
    if (!canApprove) return <Typography.Text type="secondary">{own ? 'You asked for this. Waiting for an approver.' : 'Waiting for an approver'}</Typography.Text>;
    if (own && twoPeople) return <Typography.Text type="secondary">You asked for this, so someone else must decide.</Typography.Text>;
    return (
      <span className="bl-row">
        <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => { setError(null); setApproving(row); }}>Approve</Button>
        <Button size="small" danger icon={<CloseOutlined />} onClick={() => setReject({ title: `Do not approve ${row.number}`, about: 'The balance stays owed and the person who asked sees your reason.', okText: 'Do not approve', danger: true, label: 'Why not? (shown to the person who asked)', onSubmit: async (why) => { await billingPost(`/write-offs/${row.id}/reject`, { note: why }); message.success('Request turned down'); refresh(); } })}>Do not approve</Button>
      </span>
    );
  };

  return (
    <div className="bl-stack">
      <Alert type="info" showIcon title={twoPeople ? 'Write-offs and refunds need two people' : 'The single-person exception is on'} description={twoPeople ? 'A write-off takes a balance out of what the agency expects to collect, and a refund pays money back to a member. One person asks; a different person with write-off rights decides. Nothing changes until it is approved.' : 'Your agency approved letting one person ask for and approve these. Every decision is still recorded with the person and time.'} />
      <Loaded query={query} title="Could not load write-off requests">
        {(data) => {
          if (!data.requests.length) return <NothingHere text="No write-offs or refunds are waiting for approval" />;
          if (phone) {
            return (
              <div className="bl-card-list">
                {data.requests.map((row) => (
                  <div key={row.id} className="bl-card-item">
                    <div className="bl-card-item-head"><Typography.Text strong>{row.number}</Typography.Text><Money value={Math.abs(Number(row.amount ?? 0))} strong /></div>
                    <ClaimLink id={row.claim_id} />
                    <span>{row.type === 'refund' ? <Tag variant="filled">Refund to the member</Tag> : <PickTag list="write_off_reason" value={row.write_off_reason} />} asked by {personName(row.requested_by) || 'someone'} on {formatDate(row.created_at)}</span>
                    {row.notes && <Typography.Text type="secondary" className="ss-longtext">{row.notes}</Typography.Text>}
                    {actions(row, data.canApprove)}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <Table
              className="bl-table" size="middle" rowKey="id" dataSource={data.requests} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Request', dataIndex: 'number' },
                { title: 'Claim', render: (_, row) => <ClaimLink id={row.claim_id} /> },
                { title: 'Amount', align: 'right', render: (_, row) => <Money value={Math.abs(Number(row.amount ?? 0))} strong /> },
                { title: 'What', render: (_, row) => (row.type === 'refund' ? <Tag variant="filled">Refund to the member</Tag> : <><Tag variant="filled">Write-off</Tag><PickTag list="write_off_reason" value={row.write_off_reason} /></>) },
                { title: 'Note', dataIndex: 'notes', render: (value: string | null) => <Typography.Text className="ss-cell-text" ellipsis={{ tooltip: value }}>{value ?? ''}</Typography.Text> },
                { title: 'Asked by', render: (_, row) => `${personName(row.requested_by) || 'Someone'}, ${formatDate(row.created_at)}` },
                { title: 'Decide', render: (_, row) => actions(row, data.canApprove) },
              ]}
            />
          );
        }}
      </Loaded>
      <Modal open={Boolean(approving)} title={`Approve ${approving?.type === 'refund' ? 'refund' : 'write-off'} ${approving?.number ?? ''}`} okText={`Approve ${approving ? money(Math.abs(Number(approving.amount ?? 0))) : ''}`} okButtonProps={{ loading: busy }} onOk={() => void approve()} onCancel={() => { setApproving(null); setNote(''); }} destroyOnHidden>
        <Typography.Paragraph>{approving?.type === 'refund' ? 'I reviewed this request. The member paid more than they owe and the refund follows our policy.' : 'I reviewed this request. The balance cannot be collected and writing it off follows our policy.'}</Typography.Paragraph>
        <Typography.Paragraph type="secondary">Approving posts the entry to the ledger under your name. It can only be undone with a reversing entry.</Typography.Paragraph>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <Input.TextArea aria-label="Note (optional)" rows={2} maxLength={500} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </Modal>
      <ReasonModal request={reject} onClose={() => setReject(null)} />
    </div>
  );
}

const OPEN_CASES = ['open', 'confirmed', 'notice_sent'];
const NOTICE = ['Claim number and the payer’s claim number', 'Date of service', 'Member ID', 'Reason for the refund', 'Backup documents (remittance, corrected claim)'];

export function OverpaymentsQueue() {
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

  if (!allowed) return <Alert type="info" showIcon title="Your role cannot see overpayments" description="Ask your agency administrator if you need access." />;
  const canApproveReturn = can('billing.write_off') || can('setup.agency');
  const approveReturn = async (row: RecordRow) => {
    try { await billingPost(`/overpayments/${row.id}/approve-return`, {}); message.success(`Return of ${money(Math.abs(Number(row.amount ?? 0)))} approved. Someone else can now record that it was sent.`); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  // Money goes back to a payer only after a second person approved it (BILL-275).
  const approval = (row: RecordRow) => (row.approved_by
    ? <span className="bl-hint">Return approved by {label(row, 'approved_by')}</span>
    : canApproveReturn && OPEN_CASES.includes(String(row.status)) ? <Button size="small" onClick={() => void approveReturn(row)}>Approve the return</Button> : <span className="bl-hint">Return not approved yet</span>);
  const open = (row: RecordRow) => (canEdit ? <Button size="small" onClick={() => setEditing(row)}>Record notice or return</Button> : <Link to={paths.record('overpayment_case', row.id)}>Open</Link>);
  return (
    <div className="bl-stack">
      <Alert
        type="warning" showIcon title="Money that is not the agency’s must go back by the return-by date"
        description={<>The return-by date is counted from the day the overpayment was found, using your agency’s return window. A notice to the payer should name: {NOTICE.join('; ')}. The agency sends the notice and the money itself; record the date, method and proof here.</>}
      />
      <div className="bl-row-spread">
        <Segmented value={show} onChange={(value) => { setShow(value as 'open' | 'closed'); setPage(1); }} options={[{ value: 'open', label: 'Open cases' }, { value: 'closed', label: 'Returned or closed' }]} />
        {can('overpayment_case.create') && <Button type="primary" icon={<FlagOutlined />} onClick={() => setAdding(true)}>Flag a possible overpayment</Button>}
      </div>
      <Loaded query={query} title="Could not load overpayments">
        {(data) => {
          if (!data.records.length) return <NothingHere text={show === 'open' ? 'No open overpayment cases' : 'No returned or closed cases yet'} />;
          if (phone) {
            return (
              <div className="bl-card-list">
                {data.records.map((row) => (
                  <div key={row.id} className="bl-card-item">
                    <div className="bl-card-item-head"><Link to={paths.record('overpayment_case', row.id)}>{String(row.number)}</Link><Money value={row.amount} strong /></div>
                    <span className="bl-row"><PickTag list="overpayment_status" value={row.status} /><PickTag list="overpayment_cause" value={row.cause} /></span>
                    <span>{label(row, 'payer_id', 'Payer not set')}{row.claim_id ? <> · <Link to={paths.claim(String(row.claim_id))}>{label(row, 'claim_id')}</Link></> : null}</span>
                    <span>Return by: {show === 'open' ? <DeadlineTag date={row.return_by as string | null} warnDays={14} /> : formatDate(row.return_by) || '—'}</span>
                    {show === 'open' && approval(row)}
                    {open(row)}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <Table
              className="bl-table" size="middle" rowKey="id" dataSource={data.records} scroll={{ x: 'max-content' }}
              pagination={{ current: page, pageSize: 25, total: data.total, onChange: setPage, hideOnSinglePage: true, showTotal: (total) => count(total, 'case') }}
              columns={[
                { title: 'Case', render: (_, row) => <Link to={paths.record('overpayment_case', row.id)}>{String(row.number)}</Link> },
                { title: 'Status', render: (_, row) => <PickTag list="overpayment_status" value={row.status} /> },
                { title: 'Cause', render: (_, row) => <PickTag list="overpayment_cause" value={row.cause} /> },
                { title: 'Amount', align: 'right', render: (_, row) => <Money value={Math.abs(Number(row.amount ?? 0))} strong /> },
                { title: 'Taken back by payer', align: 'right', render: (_, row) => <Money value={row.recouped} muted={!row.recouped} /> },
                { title: 'Claim', render: (_, row) => (row.claim_id ? <Link to={paths.claim(String(row.claim_id))}>{label(row, 'claim_id')}</Link> : <span className="ss-empty">—</span>) },
                { title: 'Payer', render: (_, row) => label(row, 'payer_id') },
                { title: 'Found on', render: (_, row) => formatDate(row.identified_on) },
                { title: 'Return by', render: (_, row) => (show === 'open' ? <DeadlineTag date={row.return_by as string | null} warnDays={14} /> : formatDate(row.return_by)) },
                { title: 'Assigned to', render: (_, row) => (row.assignee_id ? label(row, 'assignee_id') : <Tag variant="filled">Nobody yet</Tag>) },
                ...(show === 'open' ? [{ title: 'Second person', render: (_: unknown, row: RecordRow) => approval(row) }] : []),
                { title: '', render: (_, row) => open(row) },
              ]}
            />
          );
        }}
      </Loaded>
      <RecordForm object="overpayment_case" open={adding} onClose={() => setAdding(false)} defaults={defaults} title="Flag a possible overpayment" onSaved={() => refresh()} />
      <RecordForm object="overpayment_case" open={Boolean(editing)} record={editing} onClose={() => setEditing(null)} onSaved={() => refresh()} />
    </div>
  );
}
