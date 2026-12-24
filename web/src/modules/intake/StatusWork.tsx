// Open referrals the health plan tracks, with the status the work on file suggests, so that all are up to date before the monthly
// return file. Precedent: the suggested matches of a bank reconciliation screen (QuickBooks): tick the right ones, record together.
import { App, Button, Select, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Status } from '../../ui/Page';
import { act } from '../cards/data';
import { StatusDialog, useLoopLabels, type Suggested } from './StatusHistory';

interface Row { id: string; number: string; person: string; owner_id: string | null; status: string | null; on: string | null; waiting: boolean; tell: number; suggestion: Suggested | null; this_month: boolean }
type Show = 'record' | 'tell' | 'waiting' | 'all';
export function StatusWork() {
  const { message } = App.useApp(); const { personName } = useMeta(); const label = useLoopLabels(); const client = useQueryClient(); const [show, setShow] = useState<Show>('record'); const [picked, setPicked] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [one, setOne] = useState<Row | null>(null);
  const q = useQuery({ queryKey: ['intake', 'loop-work'], queryFn: () => act<{ rows: Row[]; may_edit: boolean }>('list_referral_loop_work', {}) });
  const rows = useMemo(() => (q.data?.rows ?? []).filter((r) => (show === 'record' ? Boolean(r.suggestion) || (!r.status && !r.waiting) : show === 'waiting' ? r.waiting : show === 'tell' ? r.tell > 0 : true)), [q.data, show]); const refresh = () => { setPicked([]); void client.invalidateQueries({ queryKey: ['intake'] }); };
  const record = async () => {
    setBusy(true); try { const r = await act<{ recorded: number; skipped: Array<{ why: string }> }>('accept_suggested_referral_statuses', { referral_ids: picked }); if (r.skipped.length) message.warning(`${r.recorded} recorded, ${r.skipped.length} not: ${r.skipped[0]!.why}`); else message.success(`${r.recorded} recorded`); refresh(); } catch (e) { message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="ri-toolbar">
        <Select value={show} onChange={(v) => { setShow(v); setPicked([]); }} className="ri-program" aria-label="Show" options={[{ value: 'record', label: 'Status to record' }, { value: 'tell', label: 'Plan not notified' }, { value: 'waiting', label: 'Waiting for the plan' }, { value: 'all', label: 'All open referrals' }]} />
        {picked.length > 0 && <Button type="primary" loading={busy} onClick={() => void record()}>Record {picked.length} suggested {picked.length === 1 ? 'status' : 'statuses'}</Button>}
      </div>
      <DataTable<Row> opens={{ to: (r) => `/referrals/${r.id}` }} rowKey="id" size="middle" loading={q.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 980 }} locale={{ emptyText: show === 'record' ? 'No statuses to record' : 'No referrals' }}
        rowSelection={q.data?.may_edit && show !== 'waiting' ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (r) => ({ disabled: !r.suggestion || Boolean(r.suggestion.choose || r.suggestion.statuses) }) } : undefined}
        columns={[
          { title: 'Name', key: 'name', width: 230, render: (_: unknown, r) => <div><Link className="ss-row-link" to={`/referrals/${r.id}`}>{r.person || r.number}</Link><div className="ri-small ri-muted">{r.number}</div></div> },
          { title: 'Last status', key: 'last', width: 200, render: (_: unknown, r) => (r.status ? <><b>{label.status(r.status)}</b><div className="ri-small ri-muted">{formatDate(r.on!)}</div>{r.tell > 0 && <Status tone="warn">Plan not notified</Status>}</> : <Typography.Text type="secondary">None</Typography.Text>) },
          { title: 'Suggested', key: 'next', width: 300, render: (_: unknown, r) => (r.suggestion ? <><strong>{r.suggestion.statuses ? r.suggestion.statuses.map(label.status).join(' or ') : label.status(r.suggestion.status)}</strong>, {formatDate(r.suggestion.on)}<div className="ri-small ri-muted">{r.suggestion.closure_reason ? `${label.reason(r.suggestion.closure_reason)}. ` : ''}{r.suggestion.why}</div></> : r.waiting ? <Typography.Text type="secondary">After the plan decides the authorization</Typography.Text> : null) },
          { title: 'Owner', dataIndex: 'owner_id', width: 160, render: (v: string | null) => (v ? personName(v) : '') },
          { title: <span className="ss-sr-only">Actions</span>, key: 'act', width: 150, align: 'right', render: (_: unknown, r) => (q.data?.may_edit && !r.waiting && r.status !== 'loop_closed' ? <Button size="small" onClick={() => setOne(r)}>{r.suggestion?.choose ? 'Choose reason' : r.suggestion?.statuses ? 'Choose status' : 'Record status'}</Button> : null) },
        ]} />
      {one && <StatusDialog referralId={one.id} preset={one.suggestion} onClose={() => setOne(null)} onSaved={refresh} />}
    </>
  );
}
