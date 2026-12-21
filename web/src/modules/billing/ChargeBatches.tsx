// Charge batches: the charges each person entered by hand on one day. Before closing a batch the person enters the
// count and total from the day's work (encounter forms, the day's log) and the batch shows any difference.
// Follows AdvancedMD's charge batches: a batch per user and date with control totals reconciled before it is closed.
import { CheckOutlined, ReloadOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Segmented, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, label, LoadError, Money, NothingHere, paths, PickTag, ReasonModal, usePhone, type ReasonRequest } from './shared';

type Who = 'mine' | 'everyone';
type State = 'open' | 'closed' | 'all';

const difference = (b: RecordRow) => (b.control_count === null || b.control_count === undefined ? null : { count: Number(b.charge_count ?? 0) - Number(b.control_count), total: Number(b.charge_total ?? 0) - Number(b.control_total ?? 0) });

export function ChargeBatches() {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const [who, setWho] = useState<Who>('mine');
  const [state, setState] = useState<State>('open');
  const [closing, setClosing] = useState<RecordRow | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [page, setPage] = useState(1);
  const list = useRecords('charge_batch', {
    filters: [...(who === 'mine' ? [{ field: 'user_id', op: 'eq' as const, value: meta.user.id }] : []), ...(state === 'all' ? [] : [{ field: 'status', op: 'eq' as const, value: state }])],
    sort: [{ field: 'batch_date', dir: 'desc' }], page, pageSize: 25,
  });
  const rows = (list.data?.records ?? []) as RecordRow[];
  const canEnter = can('service_line.create');
  const recount = async (b: RecordRow) => { try { await billingPost(`/charge-batches/${b.id}/recount`); refresh(); } catch (e) { message.error(errorText(e)); } };
  const reopen = (b: RecordRow) => setReason({ title: `Reopen charge batch ${String(b.number)}`, okText: 'Reopen', about: 'Charges entered by hand today go into this batch again until it is closed. The earlier close stays on its history.', onSubmit: async (why) => { await billingPost(`/charge-batches/${b.id}/reopen`, { reason: why }); refresh(); } });

  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <Space wrap>
          <Segmented value={who} onChange={(v) => { setWho(v as Who); setPage(1); }} options={[{ value: 'mine', label: 'My batches' }, { value: 'everyone', label: 'Everyone’s' }]} aria-label="Whose batches" />
          <Segmented value={state} onChange={(v) => { setState(v as State); setPage(1); }} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} aria-label="Batch status" />
        </Space>
        <Button icon={<ReloadOutlined />} aria-label="Reload" onClick={() => void list.refetch()} />
      </div>
      <Typography.Text type="secondary">Each charge you enter by hand goes into your batch for the day. At the end of the day, count the services on your encounter forms or log and close the batch with that count and total; any difference is shown before you close it.</Typography.Text>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <Table
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <NothingHere text={state === 'open' ? 'No open charge batches. A batch starts when you enter a charge by hand.' : 'No charge batches here.'} /> }}
          pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (t) => count(t, 'batch', 'batches') }}
          columns={[
            { title: 'Batch', key: 'n', render: (_, b) => <Link to={`${paths.charges}?show=all&batch=${b.id}`} className="ss-row-link">{String(b.number)}</Link> },
            { title: 'Day', key: 'd', render: (_, b) => <span className="bl-nowrap">{formatDate(b.batch_date)}</span> },
            ...(who === 'everyone' && !phone ? [{ title: 'Entered by', key: 'u', render: (_: unknown, b: RecordRow) => label(b, 'user_id') }] : []),
            { title: 'Status', key: 's', render: (_, b) => <PickTag list="charge_batch_status" value={b.status} /> },
            { title: 'Charges', key: 'c', align: 'right', render: (_, b) => Number(b.charge_count ?? 0) },
            { title: 'Total', key: 't', align: 'right', render: (_, b) => <Money value={b.charge_total} /> },
            ...(phone ? [] : [
              { title: 'Day’s work', key: 'ctl', align: 'right' as const, render: (_: unknown, b: RecordRow) => (b.control_count === null || b.control_count === undefined ? <span className="ss-empty">—</span> : <span>{Number(b.control_count)} · <Money value={b.control_total} /></span>) },
              { title: 'Difference', key: 'diff', render: (_: unknown, b: RecordRow) => { const d = difference(b); if (!d) return <span className="ss-empty">—</span>; return d.count === 0 && Math.abs(d.total) < 0.005 ? <Tag color="green" variant="filled">Matches</Tag> : <Tag color="orange" variant="filled">{d.count ? `${d.count > 0 ? '+' : ''}${d.count} charges ` : ''}{Math.abs(d.total) >= 0.005 ? `${d.total > 0 ? '+' : '−'}$${Math.abs(d.total).toFixed(2)}` : ''}</Tag>; } },
              { title: 'Closed', key: 'cl', render: (_: unknown, b: RecordRow) => (b.closed_at ? <span className="bl-hint">{formatDateTime(b.closed_at)} · {label(b, 'closed_by', '')}</span> : <span className="ss-empty">—</span>) },
            ]),
            ...(canEnter ? [{ title: '', key: 'a', render: (_: unknown, b: RecordRow) => (b.status === 'open'
              ? <Space size={4}><Button size="small" onClick={() => void recount(b)}>Recount</Button>{(b.user_id === meta.user.id || can('billing.write_off')) && <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => setClosing(b)}>Close</Button>}</Space>
              : (b.user_id === meta.user.id || can('billing.write_off')) && <Button size="small" icon={<UndoOutlined />} onClick={() => reopen(b)}>Reopen</Button>) }] : []),
          ]}
        />
      )}
      <CloseModal batch={closing} onClose={() => setClosing(null)} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </div>
  );
}

function CloseModal({ batch, onClose }: { batch: RecordRow | null; onClose: () => void }) {
  const [form] = Form.useForm<{ controlCount: number; controlTotal: number; note?: string }>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = Form.useWatch('controlCount', form);
  const t = Form.useWatch('controlTotal', form);
  const entered = { count: Number(batch?.charge_count ?? 0), total: Number(batch?.charge_total ?? 0) };
  const known = c !== undefined && c !== null && t !== undefined && t !== null;
  const matches = known && c === entered.count && Math.abs(Number(t) - entered.total) < 0.005;
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true); setError(null);
    try { const r = await billingPost<{ matches: boolean }>(`/charge-batches/${batch!.id}/close`, { controlCount: v.controlCount, controlTotal: v.controlTotal, note: v.note?.trim() || null }); message.success(r.matches ? 'Closed. It matches the day’s work.' : 'Closed with the difference noted.'); refresh(); close(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(batch)} title={batch ? `Close charge batch ${String(batch.number)} (${formatDate(batch.batch_date)})` : ''} okText="Close the batch" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={close} destroyOnHidden>
      <div className="bl-stack">
        <Typography.Text>Entered in this batch: <strong>{count(entered.count, 'charge')}</strong> for <Money value={entered.total} strong />.</Typography.Text>
        {error && <Alert type="error" showIcon title={error} />}
        <Form form={form} layout="vertical" requiredMark="optional">
          <Space wrap align="start">
            <Form.Item name="controlCount" label="Count from the day’s work" rules={[{ required: true, message: 'Enter the count.' }]}><InputNumber min={0} max={10000} /></Form.Item>
            <Form.Item name="controlTotal" label="Total from the day’s work" rules={[{ required: true, message: 'Enter the total.' }]}><InputNumber min={0} step={0.01} prefix="$" /></Form.Item>
          </Space>
          {known && (matches ? <Alert type="success" showIcon title="Matches what was entered." /> : <Alert type="warning" showIcon title={`Difference: ${entered.count - Number(c)} charges and $${(entered.total - Number(t)).toFixed(2)}.`} description="Look for a missing or extra charge first. To close anyway, say why." />)}
          {known && !matches && <Form.Item name="note" label="Why it differs" rules={[{ required: true, whitespace: true, message: 'Say why.' }]}><Input.TextArea rows={2} maxLength={2000} /></Form.Item>}
        </Form>
      </div>
    </Modal>
  );
}
