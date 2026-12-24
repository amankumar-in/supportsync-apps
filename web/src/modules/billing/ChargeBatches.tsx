// Charge batches: the charges each person entered by hand on one day. Before closing a batch the person enters the count and total of the day's
// work, and the batch shows any difference. Precedent: charge batches with control totals of the leading practice systems.
import { App, Button, Dropdown, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Nothing, Status } from '../../ui/Page';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, FormDialog, label, LoadError, Money, paths, PickTag, ReasonField, required, usePhone } from './shared';

const same = (d: { count: number; total: number }) => d.count === 0 && Math.abs(d.total) < 0.005;
const difference = (b: RecordRow) => (b.control_count === null || b.control_count === undefined ? null : { count: Number(b.charge_count ?? 0) - Number(b.control_count), total: Number(b.charge_total ?? 0) - Number(b.control_total ?? 0) });
const signed = (d: { count: number; total: number }) => [d.count && `${d.count > 0 ? '+' : '−'}${count(Math.abs(d.count), 'charge')}`, Math.abs(d.total) >= 0.005 && `${d.total > 0 ? '+' : '−'}${formatMoney(Math.abs(d.total))}`].filter(Boolean).join(', ');

export function ChargeBatches() {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const phone = usePhone(); const refresh = useBillingRefresh(); const [params, setParams] = useSearchParams(); const who = params.get('who') ?? 'mine'; const state = params.get('state') ?? 'open'; const [page, setPage] = useState(1);
  const [closing, setClosing] = useState<RecordRow | null>(null); const [reopening, setReopening] = useState<RecordRow | null>(null); const set = (k: string, v: string) => { setParams((now) => { const next = new URLSearchParams(now); next.set(k, v); return next; }); setPage(1); };
  const list = useRecords('charge_batch', { filters: [...(who === 'mine' ? [{ field: 'user_id', op: 'eq' as const, value: meta.user.id }] : []), ...(state === 'all' ? [] : [{ field: 'status', op: 'eq' as const, value: state }])], sort: [{ field: 'batch_date', dir: 'desc' }], page, pageSize: 25 });
  const recount = async (b: RecordRow) => { try { await billingPost(`/charge-batches/${b.id}/recount`); message.success('Batch counted'); refresh(); } catch (e) { message.error(errorText(e)); } }; const mine = (b: RecordRow) => can('service_line.create') && (b.user_id === meta.user.id || can('billing.write_off'));
  return (
    <>
      <div className="ss-list-toolbar">
        <Select className="bl-filter" aria-label="Entered by" value={who} onChange={(v) => set('who', v)} options={[{ value: 'mine', label: 'My batches' }, { value: 'everyone', label: 'Everyone’s batches' }]} />
        <Select className="bl-filter" aria-label="Status" value={state} onChange={(v) => set('state', v)} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'Open and closed' }]} />
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load charge batches" /> : (
        <DataTable<RecordRow> rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }} opens={{ to: (b) => `${paths.charges}?tab=all&batch=${b.id}` }} cards={['Status', 'Charges', 'Total', 'Difference']} locale={{ emptyText: <Nothing title={state === 'open' ? 'No open charge batches' : 'No charge batches'} /> }}
          pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (n) => count(n, 'batch', 'batches') }} columns={[
            { title: 'Batch', render: (_, b) => <b>{String(b.number)}</b> }, { title: 'Date', render: (_, b) => formatDate(b.batch_date) }, ...(who === 'everyone' ? [{ title: 'Entered by', render: (_: unknown, b: RecordRow) => label(b, 'user_id') }] : []), { title: 'Status', render: (_, b) => <PickTag list="charge_batch_status" value={b.status} /> },
            { title: 'Charges', align: 'right', render: (_, b) => Number(b.charge_count ?? 0) }, { title: 'Total', align: 'right', render: (_, b) => <Money value={b.charge_total} /> },
            { title: 'Difference', render: (_, b) => { const d = difference(b); return !d ? null : same(d) ? 'None' : <Status tone="warn">{signed(d)}</Status>; } }, { title: 'Closed', render: (_, b) => (b.closed_at ? `${formatDate(b.closed_at)}, ${label(b, 'closed_by', '')}` : null) },
            { title: '', key: 'do', render: (_, b) => mine(b) && <span className="bl-row">{b.status === 'open' ? <>{!phone && <Button size="small" onClick={() => setClosing(b)}>Close batch</Button>}<Dropdown trigger={['click']} menu={{ items: [...(phone ? [{ key: 'close', label: 'Close batch', onClick: () => setClosing(b) }] : []), { key: 'count', label: 'Recount', onClick: () => void recount(b) }] }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`More actions for batch ${String(b.number)}`} /></Dropdown></> : <Button size="small" onClick={() => setReopening(b)}>Reopen</Button>}</span> },
          ]} />
      )}
      {closing && <CloseBatch batch={closing} onClose={() => setClosing(null)} />}
      {reopening && <FormDialog<{ reason: string }> title={`Reopen batch ${String(reopening.number)}`} ok="Reopen" onClose={() => setReopening(null)} onSave={async (v) => { await billingPost(`/charge-batches/${reopening.id}/reopen`, { reason: v.reason.trim() }); message.success('Batch reopened'); refresh(); }}><ReasonField /></FormDialog>}
    </>
  );
}

function CloseBatch({ batch, onClose }: { batch: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const entered = { count: Number(batch.charge_count ?? 0), total: Number(batch.charge_total ?? 0) };
  return (
    <FormDialog<{ controlCount: number; controlTotal: number; note?: string }> title={`Close batch ${String(batch.number)}`} ok="Close batch" about={`${count(entered.count, 'charge')} entered on ${formatDate(batch.batch_date)}, ${formatMoney(entered.total)}. Enter the count and total from the day’s charge list.`} onClose={onClose}
      onSave={async (v) => { const r = await billingPost<{ matches: boolean }>(`/charge-batches/${batch.id}/close`, { controlCount: v.controlCount, controlTotal: v.controlTotal, note: v.note?.trim() || null }); message.success(r.matches ? 'Batch closed' : 'Batch closed with a difference'); refresh(); }}>
      {(form) => (
        <>
          <div className="bl-form-row"><Form.Item name="controlCount" label="Number of charges" rules={[{ required: true, message: 'Number of charges is required.' }]}><InputNumber className="ss-full" min={0} max={10000} autoFocus /></Form.Item><Form.Item name="controlTotal" label="Total" rules={[{ required: true, message: 'Total is required.' }]}><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item></div>
          <Form.Item noStyle dependencies={['controlCount', 'controlTotal']}>{() => { const c = form.getFieldValue('controlCount') as number | null | undefined; const t = form.getFieldValue('controlTotal') as number | null | undefined; if (c === null || c === undefined || t === null || t === undefined) return null; const d = { count: entered.count - c, total: entered.total - t }; return same(d) ? null : <Form.Item name="note" label="Reason for the difference" extra={`Difference from your list: ${signed(d)}`} rules={[required('Reason for the difference')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>; }}</Form.Item>
        </>
      )}
    </FormDialog>
  );
}
