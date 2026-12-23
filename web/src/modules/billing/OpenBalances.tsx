// Open balances: small and old amounts left on charges, chosen together for one write-off request.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { phoneCells } from '../../lib/phoneTable';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { Service } from './Service';
import { useAll, useBillingRefresh } from './data';
import { count, errorText, LoadError, Money, money, NothingHere, paths } from './shared';

interface Balance { id: string; number: string; member_id: string; member_name: string; payer_name: string | null; claim_id: string | null; claim_number: string | null; service_date: string; service_code: string | null; charge: number; balance: number; self_pay: boolean; age_days: number }

export function OpenBalances() {
  const { can } = useMeta();
  const [payer, setPayer] = useState<string | undefined>();
  const [upTo, setUpTo] = useState<number | null>(null);
  const [age, setAge] = useState<number | null>(null);
  const [owed, setOwed] = useState<string | undefined>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] });
  const list = useQuery({ queryKey: ['billing', 'open-balances', payer, upTo, age, owed], queryFn: () => act<{ balances: Balance[]; total: number }>('list_open_balances', { ...(payer ? { payer_id: payer } : {}), ...(upTo ? { max_balance: upTo } : {}), ...(age ? { min_age_days: age } : {}), ...(owed ? { self_pay: owed === 'member' } : {}) }) });
  const rows = list.data?.balances ?? [];
  const picked = rows.filter((r) => chosen.includes(r.id));
  const sum = picked.reduce((s, r) => s + r.balance, 0);
  return (
    <div className="bl-stack">
      <div className="bl-toolbar">
        <Select allowClear className="bl-filter" placeholder="Payer" aria-label="Payer" value={payer} onChange={setPayer} showSearch={{ optionFilterProp: 'label' }} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p.name) }))} />
        <Select allowClear className="bl-filter" placeholder="Owed by" aria-label="Owed by" value={owed} onChange={setOwed} options={[{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }]} />
        <InputNumber className="bl-filter" min={0.01} prefix="$" placeholder="Balance up to" aria-label="Balance up to" value={upTo} onChange={setUpTo} />
        <Select allowClear className="bl-filter" placeholder="Any age" aria-label="Age" value={age ?? undefined} onChange={(v) => setAge(v ?? null)} options={[30, 60, 90, 120, 180, 365].map((d) => ({ value: d, label: `${d} days or older` }))} />
        <span className="ss-toolbar-spacer" />
        {can('billing.post') && <Button type="primary" disabled={!picked.length} onClick={() => setAsking(true)}>{picked.length ? `Request write-off (${money(sum)})` : 'Request write-off'}</Button>}
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <DataTable opens={{ to: (r) => paths.record('service_line', r.id) }} className="bl-table" size="middle" rowKey="id" loading={list.isPending} dataSource={rows} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No open balances" /> }}
          rowSelection={can('billing.post') ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), preserveSelectedRowKeys: true } : undefined}
          pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => `${count(n, 'balance')} · ${money(list.data?.total ?? 0)}` }}
          columns={phoneCells<Balance>([
            { title: 'Member', key: 'm', render: (_, r: Balance) => <strong>{r.member_name}</strong>, sorter: (a: Balance, b: Balance) => a.member_name.localeCompare(b.member_name) }, { title: 'Charge', key: 'n', render: (_, r: Balance) => <>{r.number}{r.service_code && <span className="bl-under"><Service row={r} short inline /></span>}</> },
            { title: 'Service date', key: 'd', render: (_, r: Balance) => formatDate(r.service_date), sorter: (a: Balance, b: Balance) => a.service_date.localeCompare(b.service_date) }, { title: 'Age', key: 'a', render: (_, r: Balance) => count(r.age_days, 'day'), sorter: (a: Balance, b: Balance) => a.age_days - b.age_days },
            { title: 'Owed by', key: 'p', render: (_, r: Balance) => (r.self_pay ? 'Member' : r.payer_name ?? '') }, { title: 'Claim', key: 'c', render: (_, r: Balance) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{r.claim_number}</Link> : null) },
            { title: 'Balance', key: 'b', align: 'right' as const, render: (_, r: Balance) => <Money value={r.balance} strong />, sorter: (a: Balance, b: Balance) => a.balance - b.balance },
          ])} />
      )}
      {asking && <AskDialog picked={picked} total={sum} onClose={() => setAsking(false)} onDone={() => { setAsking(false); setChosen([]); void list.refetch(); }} />}
    </div>
  );
}

function AskDialog({ picked, total, onClose, onDone }: { picked: Balance[]; total: number; onClose: () => void; onDone: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<{ reason: string; notes: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true); setError(null);
    try {
      const r = await act<{ requested: number; skipped: Array<{ reason: string }> }>('request_write_offs', { service_line_ids: picked.map((p) => p.id), reason: v.reason, notes: v.notes.trim() });
      void message.success(`${count(r.requested, 'write-off')} sent for approval${r.skipped.length ? ` · ${r.skipped.length} left out: ${r.skipped[0]!.reason}` : ''}`, 6); refresh(); onDone();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Request write-off" okText="Submit for approval" okButtonProps={{ loading: busy }} onOk={() => void send()} onCancel={onClose} width={520} destroyOnHidden>
      <Typography.Paragraph>{count(picked.length, 'balance')} · {money(total)}</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select reason" options={(picklist('write_off_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="notes" label="Note to approver" rules={[{ required: true, whitespace: true, min: 5, message: 'Note to approver is required.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}
