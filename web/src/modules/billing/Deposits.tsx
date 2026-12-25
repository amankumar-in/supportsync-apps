// Bank deposits: credits from the bank statement, matched to the remittances they pay. Import the bank's file (CSV): matches by trace number are made at
// once, then a unique amount within five days. The rest wait here for a person to choose the remittance, or to say that no payer sent it.
import { App, Button, Form, Input, InputNumber, Select, Upload } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Cut, ListHead, NewButton, ViewSwitch, Said } from '../../ui/ListBar';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page } from '../../ui/Page';
import { billingPost, useAll, useBillingRefresh } from './data';
import { count, errorText, FormDialog, label, LoadError, Money, money, NoAccess, paths, PickTag, readFileText, required } from './shared';
import type { Remittance } from './types';

const OPEN: Filter[] = [{ field: 'status', op: 'eq', value: 'unmatched' }]; const OF: Record<string, Filter[]> = { open: OPEN, matched: [{ field: 'status', op: 'in', value: ['matched', 'not_payer'] }], all: [] };
export function DepositsPage() {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [params, setParams] = useSearchParams(); const tab = OF[params.get('tab') ?? ''] ? params.get('tab')! : 'open'; const [page, setPage] = useState(1); const [ask, setAsk] = useState<'import' | 'add' | null>(null); const [matching, setMatching] = useState<RecordRow | null>(null); const allowed = can('bank_deposit.view'); const canPost = can('billing.post');
  const list = useRecords('bank_deposit', { filters: OF[tab], sort: [{ field: 'deposit_date', dir: 'desc' }], page, pageSize: 50 }, allowed); const open = useRecords('bank_deposit', { filters: OPEN, pageSize: 1 }, allowed); const matched = useRecords('bank_deposit', { filters: OF.matched!, pageSize: 1 }, allowed); const every = useRecords('bank_deposit', { pageSize: 1 }, allowed);
  const undo = (d: RecordRow) => modal.confirm({ title: d.status === 'matched' ? 'Undo the match?' : 'Put it back in the list?', okText: 'Undo', content: d.status === 'matched' ? 'The remittance will be unmatched again.' : undefined, onOk: async () => { try { await billingPost(`/deposits/${d.id}/unmatch`); refresh(); message.success('Match undone'); } catch (e) { message.error(errorText(e)); } } });
  if (!allowed) return <Page><NoAccess what="see bank deposits" /></Page>;
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Bank deposits" view={<ViewSwitch value={tab} onChange={(t) => { setParams(t === 'open' ? {} : { tab: t }); setPage(1); }} views={[{ key: 'open', name: 'To match', count: open.data?.total }, { key: 'matched', name: 'Matched', count: matched.data?.total }, { key: 'all', name: 'All deposits', count: every.data?.total }]} />} actions={canPost && <><MoreActions items={[{ key: 'a', label: 'Add one deposit', onClick: () => setAsk('add') }]} /><NewButton words="Import bank file" onClick={() => setAsk('import')} /></>} />
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load deposits" /> : (
        <DataTable<RecordRow> opens={{ to: (r) => (r.remittance_id ? paths.remittance(String(r.remittance_id)) : paths.record('bank_deposit', r.id)) }} rowKey="id" loading={list.isLoading} dataSource={(list.data?.records ?? []) as RecordRow[]} scroll={{ x: 'max-content' }} cards={['Description', 'Remittance']} locale={{ emptyText: <Nothing title={tab === 'open' ? 'Every deposit is matched' : 'No bank deposits'} /> }}
          pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'deposit') }} columns={[
            { title: 'Deposited', key: 'd', render: (_, r) => <b className="ss-keep">{formatDate(r.deposit_date)}</b> }, { title: 'Description', key: 'e', className: 'ls-wide', render: (_, r) => <Cut more={[r.description, r.reference].filter(Boolean).join(', ')}>{[r.description, r.reference].filter(Boolean).join(', ')}</Cut> },
            { title: 'Remittance', key: 'm', render: (_, r) => (r.remittance_id ? r.match_note ? <Said words={String(r.match_note)}>{label(r, 'remittance_id', 'Remittance')}</Said> : label(r, 'remittance_id', 'Remittance') : r.status === 'unmatched' ? '' : <PickTag list="bank_deposit_status" value={r.status} />) }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
            ...(canPost ? [{ title: '', key: 'x', render: (_: unknown, r: RecordRow) => (r.status === 'unmatched' ? <Button size="small" onClick={() => setMatching(r)}>Match</Button> : <MoreActions label="Steps for this deposit" items={[{ key: 'u', label: r.status === 'matched' ? 'Undo match' : 'Return to list', onClick: () => undo(r) }]} />) }] : []),
          ]} />
      )}
      {ask === 'import' && <ImportDialog onClose={() => setAsk(null)} />}
      {ask === 'add' && <FormDialog<{ date: string; amount: number; description?: string; reference?: string }> title="Add deposit" ok="Add deposit" initial={{ date: agencyToday() }} onClose={() => setAsk(null)} onSave={async (v) => { const r = await billingPost<{ matched: number }>('/deposits', v); refresh(); message.success(r.matched ? 'Deposit added and matched' : 'Deposit added'); }}>
        <div className="bl-form-row"><Form.Item name="date" label="Deposit date" rules={[required('Deposit date')]}><DateInput what="Deposit date" max="today" /></Form.Item><Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item></div>
        <Form.Item name="description" label="Description"><Input maxLength={250} /></Form.Item><Form.Item name="reference" label="Reference"><Input maxLength={80} /></Form.Item>
      </FormDialog>}
      {matching && <MatchDeposit deposit={matching} onClose={() => setMatching(null)} />}
    </Page>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [file, setFile] = useState<File | null>(null);
  return (
    <FormDialog title="Import bank file" ok="Import" disabled={!file} onClose={onClose} onSave={async () => { const r = await billingPost<{ read: number; added: number; skipped: number; matched: number }>('/deposits/import', { content: await readFileText(file!), fileName: file!.name }); refresh(); message.success(`${count(r.added, 'deposit')} added, ${r.matched} matched${r.skipped ? `, ${r.skipped} already here` : ''}`, 6); }}>
      <Upload.Dragger accept=".csv,text/csv" multiple={false} showUploadList={false} beforeUpload={(f) => { setFile(f); return false; }}><p><Icon name="upload" size={24} /></p><p><b>{file?.name ?? 'Drop the bank’s CSV here, or select a file'}</b></p><p className="bl-under">With a date and an amount or credit column. Only credits are read.</p></Upload.Dragger>
    </FormDialog>
  );
}

function MatchDeposit({ deposit, onClose }: { deposit: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const amount = Number(deposit.amount ?? 0); const open = useAll<Remittance>('remittance', { filters: [{ field: 'deposit_amount', op: 'is_empty' }], sort: [{ field: 'payment_date', dir: 'desc' }] }); const off = (r?: Remittance) => (r ? Math.round((amount - Number(r.total_paid)) * 100) / 100 : 0);
  // Likely ones first: the same amount, nearest in time. A person who matches a deposit looks for its amount, not through every remittance.
  const near = (r: Remittance) => Math.abs(new Date(String(r.payment_date)).getTime() - new Date(String(deposit.deposit_date)).getTime());
  const one = (r: Remittance) => ({ value: r.id, label: `${r.number}, ${label(r, 'payer_id', 'No payer')}, ${formatDate(r.payment_date)}, ${money(r.total_paid)}` });
  const same = (open.data ?? []).filter((r) => off(r) === 0).sort((a, b) => near(a) - near(b)); const rest = (open.data ?? []).filter((r) => off(r) !== 0).sort((a, b) => Math.abs(off(a)) - Math.abs(off(b)) || near(a) - near(b));
  const options = [...(same.length ? [{ label: 'Same amount', options: same.map(one) }] : []), ...(rest.length ? [{ label: same.length ? 'Other remittances' : 'Remittances of another amount', options: rest.map(one) }] : [])];
  const found = !open.data ? null : same.length ? `${count(same.length, 'remittance')} of ${money(amount)} ${same.length === 1 ? 'waits' : 'wait'} for a deposit.` : rest.length ? `No remittance of ${money(amount)} waits for a deposit. The nearest amounts come first.` : 'No remittance waits for a deposit. Import or enter the remittance first, or mark this deposit as not from a payer.';
  const send = async (body: { remittanceId?: string; notPayer?: boolean }) => { await billingPost(`/deposits/${deposit.id}/match`, body); refresh(); message.success(body.notPayer ? 'Marked as not from a payer' : 'Deposit matched'); };
  return (
    <FormDialog<{ remittanceId: string }> title={`Match ${money(amount)}`} ok="Match" about={`Deposited ${formatDate(deposit.deposit_date)}${deposit.description ? `, ${String(deposit.description)}` : ''}`} onClose={onClose} initial={same.length === 1 ? { remittanceId: same[0]!.id } : undefined} key={same.length === 1 ? same[0]!.id : 'pick'} onSave={(v) => send({ remittanceId: v.remittanceId })} extra={<Button type="text" onClick={() => void send({ notPayer: true }).then(onClose, (e: unknown) => message.error(errorText(e)))}>Not from a payer</Button>}>
      {found && <p className="bl-under">{found}</p>}
      <Form.Item noStyle dependencies={['remittanceId']}>{(f) => { const gap = off(open.data?.find((r) => r.id === f.getFieldValue('remittanceId'))); return <Form.Item name="remittanceId" label="Remittance" rules={[required('Remittance')]} extra={gap ? `The deposit is ${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'}. The remittance shows the difference until it is settled.` : undefined}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" loading={open.isLoading} options={options} notFoundContent="Every remittance has its deposit" /></Form.Item>; }}</Form.Item>
    </FormDialog>
  );
}
