// Check many members in one run: start a batch, watch it work, stop it, try the failures again, save the results.
import { DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Empty, Form, Input, InputNumber, Modal, Progress, Radio, Segmented, Select, Skeleton, Statistic, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { useBatch, useEligibilityOptions, useEligibilityRefresh } from './data';
import { batchKindLabel, BatchStatusTag, count, errorText, saveCsv, StatusTag } from './shared';
import type { Batch, BatchItem } from './types';
import { DataTable } from '../../platform/DataTable';

export type BatchKind = 'members' | 'unverified' | 'monthly' | 'appointments';

/** Pick members from a searchable, filterable list; the choice is kept while paging and searching. */
function MemberPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { field } = useMeta();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | null>('active');
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const filters: Filter[] = status ? [{ field: 'status', op: 'in', value: [status] }] : [];
  const list = useRecords('member', { q: q || undefined, filters, page, pageSize: 10, sort: [{ field: 'last_name', dir: 'asc' }] });
  const statusField = field('member', 'status');
  return (
    <div className="elig-picker">
      <div className="elig-picker-bar">
        <Input className="elig-picker-search" allowClear prefix={<SearchOutlined />} placeholder="Name, Medi-Cal ID, or phone" aria-label="Search members" value={search} onChange={(e) => setSearch(e.target.value)} />
        {statusField?.picklist && <div className="elig-picker-status"><PicklistInput picklist={statusField.picklist} value={status ?? undefined} onChange={(v) => { setStatus((v as string | null) ?? null); setPage(1); }} /></div>}
        <Tag color={value.length ? 'blue' : undefined} variant="filled">{value.length} selected</Tag>
        {value.length > 0 && <Button size="small" type="link" onClick={() => onChange([])}>Clear</Button>}
      </div>
      {list.error && <Alert type="error" showIcon title={errorText(list.error, 'Could not load members')} />}
      <DataTable<RecordRow> opens={null}
        size="small" rowKey="id" loading={list.isFetching} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }}
        rowSelection={{ selectedRowKeys: value, preserveSelectedRowKeys: true, onChange: (keys) => onChange(keys as string[]) }}
        pagination={{ current: page, pageSize: 10, total: list.data?.total ?? 0, showSizeChanger: false, size: 'small', onChange: setPage, showTotal: (total) => count(total, 'member') }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching members" /> }}
        columns={[
          { title: 'Member', render: (_, row) => row._name ?? '' },
          { title: 'Medi-Cal ID', dataIndex: 'cin', render: (v: string | null) => v ?? '' },
          { title: 'Date of birth', dataIndex: 'date_of_birth', render: (v: string | null) => formatDate(v) },
        ]}
      />
    </div>
  );
}

function StartBatch({ open, kind: initialKind, onClose, onStarted }: { open: boolean; kind: BatchKind; onClose: () => void; onStarted: (batch: Batch) => void }) {
  const { message } = App.useApp();
  const options = useEligibilityOptions();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const kind = (Form.useWatch('kind', form) as BatchKind | undefined) ?? initialKind;
  const recheckDays = options.data?.settings.recheckDays ?? 30;

  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ kind: initialKind, days: initialKind === 'appointments' ? 1 : recheckDays, serviceDate: options.data?.today }); setMemberIds([]); setProblem(null); } }, [open, initialKind, form, recheckDays, options.data?.today]);

  const submit = async (values: Record<string, unknown>) => {
    setProblem(null);
    if (values.kind === 'members' && !memberIds.length) { setProblem('Select at least one member.'); return; }
    setBusy(true);
    try {
      const body = {
        kind: values.kind, title: values.title || undefined, serviceDate: values.serviceDate || undefined, payerId: (values.kind === 'unverified' || values.kind === 'monthly') && values.payerId ? values.payerId : undefined,
        days: values.kind === 'unverified' || values.kind === 'appointments' ? values.days ?? undefined : undefined, memberIds: values.kind === 'members' ? memberIds : undefined,
        serviceTypes: (values.serviceTypes as string[] | undefined)?.length ? values.serviceTypes : undefined,
      };
      const { batch } = await api<{ batch: Batch }>('/api/eligibility/batches', { json: body });
      message.success(`Batch ${batch.number} started`);
      onStarted(batch);
      onClose();
    } catch (error) { setProblem(errorText(error, 'Could not start batch.')); } finally { setBusy(false); }
  };

  return (
    <Modal title="Batch eligibility check" open={open} onCancel={onClose} width={760} destroyOnHidden okText="Start batch" okButtonProps={{ loading: busy }} onOk={() => form.submit()}>
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void submit(v)} initialValues={{ kind: initialKind }}>
        <Form.Item name="kind" label="Members">
          <Radio.Group className="elig-kind-group">
            <Radio value="unverified">Unverified coverage</Radio>
            <Radio value="members">Selected members</Radio>
            <Radio value="appointments">Upcoming appointments</Radio>
            <Radio value="monthly">Monthly recheck (all active coverage)</Radio>
          </Radio.Group>
        </Form.Item>
        {kind === 'unverified' && <Form.Item name="days" label="Not checked within (days)" extra={`Agency verification window: ${count(recheckDays, 'day')}`} rules={[{ required: true, message: 'Days is required.' }]}><InputNumber min={1} max={365} precision={0} suffix="days" /></Form.Item>}
        {kind === 'appointments' && <Form.Item name="days" label="Appointments within (days)" rules={[{ required: true, message: 'Days is required.' }]}><InputNumber min={1} max={60} precision={0} suffix="days" /></Form.Item>}
        {kind === 'monthly' && <Alert type="info" showIcon className="ss-gap-bottom" title="Monthly recheck" description={options.data?.settings.monthlyRecheck ? 'Starts automatically in the first days of each month. Start it here only when needed.' : 'The automatic monthly run is off. Start it here each month.'} />}
        {kind === 'members' && <Form.Item label="Members"><MemberPicker value={memberIds} onChange={setMemberIds} /></Form.Item>}
        {(kind === 'unverified' || kind === 'monthly') && (
          <Form.Item name="payerId" label="Payer">
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="All payers" options={(options.data?.payers ?? []).map((p) => ({ value: p.id, label: p.manual ? `${p.name} (manual check, skipped)` : p.name }))} />
          </Form.Item>
        )}
        <div className="elig-form-row">
          <Form.Item name="serviceDate" label="Date of service"><DateInput /></Form.Item>
          <Form.Item name="serviceTypes" label="Service type" className="elig-grow">
            <Select mode="multiple" maxCount={20} maxTagCount="responsive" showSearch={{ optionFilterProp: 'label' }} placeholder="Health benefit plan coverage" options={(options.data?.serviceTypes ?? []).map((t) => ({ value: t.value, label: t.label }))} />
          </Form.Item>
        </div>
        <Form.Item name="title" label="Batch name (optional)"><Input maxLength={120} autoComplete="off" placeholder="Before Monday’s visits" /></Form.Item>
        {options.data?.simulator && <Alert type="warning" showIcon className="ss-gap-bottom" title="Simulated responses (fictional)" />}
        {problem && <Alert type="error" showIcon title={problem} role="alert" />}
      </Form>
    </Modal>
  );
}

const STATE_WORDS: Record<BatchItem['state'], string> = { queued: 'Queued', done: 'Completed', failed: 'Failed', skipped: 'Skipped' };

function BatchDrawer({ batchId, onClose, onOpenCheck }: { batchId: string | null; onClose: () => void; onOpenCheck: (id: string) => void }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useEligibilityRefresh();
  const { data, isLoading, error, refetch } = useBatch(batchId);
  const [show, setShow] = useState<string>('all');
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null);
  const batch = data?.batch;
  const finished = data?.progress.finished ?? false;
  useEffect(() => { if (finished) refresh(); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (what: 'cancel' | 'retry') => {
    if (!batchId) return;
    setBusy(what);
    try {
      await api(`/api/eligibility/batches/${batchId}/${what}`, { json: {} });
      message.success(what === 'cancel' ? 'Batch stopping · Sent checks will finish' : 'Retrying failed checks');
      await refetch();
    } catch (e) { message.error(errorText(e, 'Action failed.')); } finally { setBusy(null); }
  };
  const items = batch?.items ?? [];
  const counts = { all: items.length, changed: items.filter((i) => i.changed).length, done: 0, failed: 0, skipped: 0, queued: 0 };
  for (const item of items) counts[item.state] += 1;
  const shown = items.filter((i) => (show === 'all' ? true : show === 'changed' ? i.changed : show === 'problems' ? i.state === 'failed' || i.state === 'skipped' || (i.state === 'done' && i.result !== 'active') : i.state === show));
  const exportRows = () => saveCsv(
    `${batch?.number ?? 'eligibility-batch'}.csv`,
    ['Member', 'Status', 'Result', 'Message', 'Changed since last check'],
    items.map((i) => [i.member_name, STATE_WORDS[i.state], i.result_label ?? '', i.message ?? '', i.changed ? 'Yes' : 'No']),
  );

  return (
    <Drawer open={Boolean(batchId)} onClose={onClose} size="large" destroyOnHidden title={batch ? `Batch ${batch.number}` : 'Batch'} className="elig-drawer">
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !batch ? (
        <Alert type="error" showIcon title="Could not load this batch" description={errorText(error, 'Try again.')} action={<Button size="small" onClick={() => void refetch()}>Retry</Button>} />
      ) : (
        <div className="elig-stack">
          <div className="elig-batch-head">
            <div>
              <Typography.Title level={4} className="ss-page-title">{batch.title || batchKindLabel(batch.kind)}</Typography.Title>
              <Typography.Text type="secondary">{batchKindLabel(batch.kind)} · Date of service {formatDate(batch.service_date)} · Started {formatDateTime(batch.started_at ?? batch.created_at)}</Typography.Text>
            </div>
            <BatchStatusTag status={batch.status} />
          </div>
          <div aria-live="polite">
            <Progress percent={data.progress.percent} status={batch.status === 'cancelled' ? 'exception' : finished ? (batch.failed_count ? 'normal' : 'success') : 'active'} aria-label="Batch progress" />
            <Typography.Text type="secondary">{data.progress.done} of {data.progress.total} checked{finished && batch.finished_at ? ` · Finished ${formatDateTime(batch.finished_at)}` : ''}</Typography.Text>
          </div>
          <div className="elig-batch-stats">
            <Statistic title="Active" value={batch.active_count ?? 0} />
            <Statistic title="Inactive" value={batch.inactive_count ?? 0} />
            <Statistic title="Not found" value={batch.not_found_count ?? 0} />
            <Statistic title="Failed" value={batch.failed_count ?? 0} />
            <Statistic title="Skipped" value={batch.skipped_count ?? 0} />
            <Statistic title="With changes" value={batch.changed_count ?? 0} />
          </div>
          {batch.total === 0 && <Alert type="info" showIcon title="No matching members" />}
          <div className="elig-batch-actions">
            {!finished && can('eligibility.run') && <Button danger icon={<StopOutlined />} loading={busy === 'cancel'} onClick={() => modal.confirm({ title: 'Stop batch?', content: 'Sent checks will finish. Remaining members won’t be checked.', okText: 'Stop batch', okButtonProps: { danger: true }, cancelText: 'Cancel', onOk: () => act('cancel') })}>Stop</Button>}
            {finished && (batch.failed_count ?? 0) > 0 && can('eligibility.run') && <Button type="primary" icon={<ReloadOutlined />} loading={busy === 'retry'} onClick={() => void act('retry')}>Retry {batch.failed_count} failed</Button>}
            <Button icon={<DownloadOutlined />} disabled={!items.length} onClick={exportRows}>Export results</Button>
          </div>
          <Segmented
            className="elig-batch-filter" value={show} onChange={(v) => setShow(String(v))}
            options={[
              { value: 'all', label: `All (${counts.all})` }, { value: 'problems', label: 'Review' }, { value: 'changed', label: `Changed (${counts.changed})` },
              { value: 'failed', label: `Failed (${counts.failed})` }, { value: 'skipped', label: `Skipped (${counts.skipped})` }, ...(counts.queued ? [{ value: 'queued', label: `Queued (${counts.queued})` }] : []),
            ]}
          />
          <DataTable<BatchItem> opens={{ run: (item) => onOpenCheck(item.check_id!), when: (item) => Boolean(item.check_id) }}
            size="small" rowKey="member_id" dataSource={shown} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No results" /> }}
            columns={[
              { title: 'Member', render: (_, item) => (can('member.view') ? <Link to={recordPath('member', item.member_id)}>{item.member_name}</Link> : item.member_name) },
              { title: 'Result', render: (_, item) => (item.state === 'done' || item.state === 'failed' ? (item.result ? <StatusTag status={item.result} /> : <Tag variant="filled" color="gold">Failed</Tag>) : <Tag variant="filled">{STATE_WORDS[item.state]}</Tag>) },
              { title: 'Payer response', render: (_, item) => <span className="elig-batch-message">{item.message ?? ''}{item.changed && <Tag color="red" variant="filled">Changed</Tag>}</span> },
              { title: '', render: (_, item) => (item.check_id ? <Button type="link" size="small" onClick={() => onOpenCheck(item.check_id!)} aria-label={`Open check for ${item.member_name}`}>Open</Button> : null) },
            ]}
          />
        </div>
      )}
    </Drawer>
  );
}

export function BatchesTab({ startKind, onStartHandled, batchId, onOpenBatch, onOpenCheck }: { startKind: BatchKind | null; onStartHandled: () => void; batchId: string | null; onOpenBatch: (id: string | null) => void; onOpenCheck: (id: string) => void }) {
  const { can, personName } = useMeta();
  const refresh = useEligibilityRefresh();
  const [page, setPage] = useState(1);
  const [starting, setStarting] = useState<BatchKind | null>(null);
  const list = useQuery({
    queryKey: ['eligibility', 'batches', page], enabled: can('eligibility_batch.view'),
    queryFn: () => api<{ records: Batch[]; total: number }>(`/api/eligibility/batches?page=${page}&pageSize=20`),
    refetchInterval: (query) => (query.state.data?.records.some((b) => b.status === 'queued' || b.status === 'running') ? 3000 : false),
  });
  useEffect(() => { if (startKind) { setStarting(startKind); onStartHandled(); } }, [startKind, onStartHandled]);

  if (!can('eligibility_batch.view')) return <Alert type="info" showIcon title="Your role can’t see eligibility batches" description="Ask an administrator for access." />;
  return (
    <div className="ss-list">
      <div className="elig-filters">
        <span className="ss-toolbar-spacer" />
        <Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => void list.refetch()} />
        {can('eligibility.run') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setStarting('unverified')}>Start batch</Button>}
      </div>
      {list.error && <Alert type="error" showIcon className="ss-gap-bottom" title="Could not load batches" description={errorText(list.error, 'Try again.')} action={<Button size="small" onClick={() => void list.refetch()}>Retry</Button>} />}
      <DataTable<Batch> opens={{ run: (row) => onOpenBatch(row.id), to: (row) => `/eligibility?tab=batches&batch=${row.id}` }}
        rowKey="id" size="middle" loading={list.isLoading} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }}
        pagination={{ current: page, pageSize: 20, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No batches">{can('eligibility.run') && <Button type="primary" onClick={() => setStarting('unverified')}>Start batch</Button>}</Empty> }}
        columns={[
          { title: 'Batch', dataIndex: 'number', fixed: 'left', render: (v: string, row) => <Link to={`/eligibility?tab=batches&batch=${row.id}`} className="ss-row-link" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onOpenBatch(row.id); } }}>{v}</Link> },
          { title: 'Name', render: (_, row) => row.title || batchKindLabel(row.kind) },
          { title: 'Status', dataIndex: 'status', render: (v: string) => <BatchStatusTag status={v} /> },
          { title: 'Progress', render: (_, row) => <Progress className="elig-batch-progress" size="small" percent={row.total ? Math.round(((row.done ?? 0) / row.total) * 100) : row.status === 'queued' || row.status === 'running' ? 0 : 100} format={() => `${row.done ?? 0}/${row.total ?? 0}`} /> },
          { title: 'Active', dataIndex: 'active_count', align: 'right' },
          { title: 'Inactive', dataIndex: 'inactive_count', align: 'right' },
          { title: 'Failed', dataIndex: 'failed_count', align: 'right' },
          { title: 'Changed', dataIndex: 'changed_count', align: 'right' },
          { title: 'Date of service', dataIndex: 'service_date', render: (v: string) => formatDate(v) },
          { title: 'Started by', render: (_, row) => (row.requested_by ? personName(row.requested_by) : 'SupportSync (automatic)') },
          { title: 'Started', render: (_, row) => formatDateTime(row.started_at ?? row.created_at) },
        ]}
      />
      <StartBatch open={Boolean(starting)} kind={starting ?? 'unverified'} onClose={() => setStarting(null)} onStarted={(batch) => { refresh(); onOpenBatch(batch.id); }} />
      <BatchDrawer batchId={batchId} onClose={() => onOpenBatch(null)} onOpenCheck={onOpenCheck} />
    </div>
  );
}
