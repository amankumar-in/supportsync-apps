// Check many members in one run: start it, watch it, run the ones without an answer again, hand out follow-up tasks, export the results.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Modal, Progress, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { Choose, searchBox } from '../../ui/Choose';
import { Lead, MoreActions, Nothing, Notice, Status, Sums } from '../../ui/Page';
import { act as actOn } from '../cards/data';
import { BatchFiles } from './BatchFiles';
import { useBatch, useEligibilityOptions, useEligibilityRefresh } from './data';
import { useSaveRows } from '../../platform/save-rows';
import { batchKindLabel, BatchStatusTag, count, errorText, StatusTag } from './shared';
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
    <div className="l-grid l-g8 l-min0">
      <div className="l-mid l-flex l-wrap l-g8">
        <Input className="elig-picker-search" allowClear placeholder="Name, Medi-Cal ID, or phone" aria-label="Search members" value={search} onChange={(e) => setSearch(e.target.value)} />
        {statusField?.picklist && <div className="elig-picker-status"><PicklistInput picklist={statusField.picklist} value={status ?? undefined} onChange={(v) => { setStatus((v as string | null) ?? null); setPage(1); }} /></div>}
        <span>{value.length} selected</span>
        {value.length > 0 && <Button size="small" type="link" onClick={() => onChange([])}>Clear</Button>}
      </div>
      {list.error && <Nothing title="Members could not be loaded">{errorText(list.error, '')}</Nothing>}
      <DataTable<RecordRow> opens={null}
        size="small" rowKey="id" loading={list.isFetching} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }}
        rowSelection={{ selectedRowKeys: value, preserveSelectedRowKeys: true, onChange: (keys) => onChange(keys as string[]) }}
        pagination={{ current: page, pageSize: 10, total: list.data?.total ?? 0, showSizeChanger: false, size: 'small', onChange: setPage, showTotal: (total) => count(total, 'member') }}
        locale={{ emptyText: <Nothing title="No members found" /> }}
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
        serviceTypes: (values.serviceTypes as string[] | undefined)?.length ? values.serviceTypes : undefined, way: values.way || undefined,
      };
      const { batch } = await api<{ batch: Batch }>('/api/eligibility/batches', { json: body });
      message.success(`Batch ${batch.number} started`);
      onStarted(batch);
      onClose();
    } catch (error) { setProblem(errorText(error, 'Could not start batch.')); } finally { setBusy(false); }
  };

  return (
    <Drawer title="Check many members" open={open} onClose={onClose} size={kind === 'members' ? 960 : 640} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Start checks</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ kind: initialKind }}>
        <Form.Item required name="kind" label="Members"><Choose options={[{ value: 'unverified', label: 'Not checked recently', note: 'Active coverage with no check in the last days' }, { value: 'members', label: 'Selected members' }, { value: 'appointments', label: 'With an upcoming appointment' }, { value: 'monthly', label: 'All with active coverage', note: options.data?.settings.monthlyRecheck ? 'Also runs automatically once a month' : undefined }]} /></Form.Item>
        {kind === 'unverified' && <Form.Item name="days" label="Not checked within" rules={[{ required: true, message: 'Days are required.' }]}><InputNumber min={1} max={365} precision={0} suffix="days" className="ss-full" /></Form.Item>}
        {kind === 'appointments' && <Form.Item name="days" label="Appointments within" rules={[{ required: true, message: 'Days are required.' }]}><InputNumber min={1} max={60} precision={0} suffix="days" className="ss-full" /></Form.Item>}
        {kind === 'members' && <Form.Item required label="Selected members"><MemberPicker value={memberIds} onChange={setMemberIds} /></Form.Item>}
        {(kind === 'unverified' || kind === 'monthly') && <Form.Item name="payerId" label="Payer"><Select allowClear showSearch={searchBox(options.data?.payers.length ?? 0)} placeholder="All payers" options={(options.data?.payers ?? []).filter((p) => !p.manual).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
        <div className="elig-two"><Form.Item name="serviceDate" label="Date of service"><DateInput /></Form.Item><Form.Item name="title" label="Name"><Input maxLength={120} autoComplete="off" /></Form.Item></div>
        {(options.data?.payers ?? []).some((p) => p.takesFiles) && <Form.Item name="way" label="Where a payer takes batch files" initialValue="file"><Choose options={[{ value: 'file', label: 'Send a file' }, { value: 'live', label: 'Ask one at a time' }]} /></Form.Item>}
        <Form.Item name="serviceTypes" label="Service types"><Select mode="multiple" maxCount={20} maxTagCount="responsive" showSearch={{ optionFilterProp: 'label' }} placeholder="Health benefit plan coverage" options={(options.data?.serviceTypes ?? []).map((t) => ({ value: t.value, label: t.label }))} /></Form.Item>
      </Form>
    </Drawer>
  );
}

const STATE_WORDS: Record<BatchItem['state'], string> = { queued: 'Waiting', waiting: 'With the payer', done: 'Checked', failed: 'No answer', skipped: 'Could not be checked' };

function BatchDrawer({ batchId, onClose, onOpenCheck }: { batchId: string | null; onClose: () => void; onOpenCheck: (id: string) => void }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useEligibilityRefresh();
  const { data, isLoading, error, refetch } = useBatch(batchId);
  const [show, setShow] = useState<string>('all');
  const [busy, setBusy] = useState<'cancel' | 'retry' | 'assign' | null>(null); const [picked, setPicked] = useState<string[]>([]); const [assigning, setAssigning] = useState(false); const [form] = Form.useForm();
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
  const counts = { all: items.length, changed: items.filter((i) => i.changed).length, done: 0, failed: 0, skipped: 0, queued: 0, waiting: 0 };
  for (const item of items) counts[item.state] += 1;
  const shown = items.filter((i) => (show === 'all' ? true : show === 'changed' ? i.changed : show === 'problems' ? i.state === 'failed' || i.state === 'skipped' || (i.state === 'done' && i.result !== 'active') : i.state === show));
  const save = useSaveRows(); const exportRows = () => save?.(
    `${batch?.number ?? 'eligibility-batch'}.csv`,
    ['Member', 'Status', 'Result', 'Message', 'Changed since last check'],
    items.map((i) => [i.member_name, STATE_WORDS[i.state], i.result_label ?? '', i.message ?? '', i.changed ? 'Yes' : 'No']),
  );

  const open = items.filter((i) => i.state === 'failed' || i.state === 'skipped' || (i.state === 'done' && i.result !== 'active')); const waiting = batch ? items.filter((i) => i.state === 'queued').length : 0; const withPayer = batch ? items.filter((i) => i.state === 'waiting').length : 0;
  const assign = async (assignee?: string) => { setBusy('assign'); try { const r = await actOn<{ made: number }>('assign_eligibility_follow_up', { batch_id: batchId, member_ids: picked, assignee_id: assignee ?? null }); message.success(`${count(r.made, 'task')} added`); setPicked([]); setAssigning(false); } catch (e) { message.error(errorText(e, 'The tasks were not added.')); } finally { setBusy(null); } };
  return (
    <><Drawer open={Boolean(batchId) && !assigning} onClose={onClose} size={960} destroyOnHidden title={batch ? `Run ${batch.number}` : 'Run'}>
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !batch ? <Nothing title="This run could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error, '')}</Nothing> : <>
        <Lead icon={!finished ? 'clock' : batch.failed_count ? 'warning' : 'ok'} tone={!finished ? undefined : batch.failed_count ? 'warn' : 'good'} title={batch.status === 'cancelled' ? `Stopped after ${data.progress.done} of ${data.progress.total}` : !finished && !['queued', 'running'].includes(batch.status) ? `${count(withPayer, 'member')} waiting for the payer’s answer` : !finished ? `${data.progress.done} of ${data.progress.total} checked` : batch.failed_count ? `${count(batch.failed_count, 'member')} without an answer` : batch.total === 0 ? 'No members to check' : `${count(batch.total, 'member')} checked`}
          actions={<><MoreActions items={[...(save ? [{ key: 'csv', label: 'Export results', onClick: exportRows }] : []), { key: 'record', label: <Link to={`/o/eligibility_batch/${batch.id}?record=1`}>All fields and files</Link> }, ...(!finished && can('eligibility.run') ? [{ key: 'stop', label: 'Stop this run', danger: true, onClick: () => modal.confirm({ title: 'Stop this run?', content: withPayer ? `${count(waiting, 'member')} not asked about yet will be left out. Answers already asked for are still recorded.` : `${count(waiting, 'member')} not yet checked will be skipped.`, okText: 'Stop run', cancelText: 'Keep running', okButtonProps: { danger: true }, onOk: () => act('cancel') }) }] : [])]} />{finished && (batch.failed_count ?? 0) > 0 && can('eligibility.run') && <Button type="primary" loading={busy === 'retry'} onClick={() => void act('retry')}>Run again</Button>}</>}>
          <span className="pg-who">{[batch.title || batchKindLabel(batch.kind), `Date of service ${formatDate(batch.service_date)}`, `Started ${formatDateTime(batch.started_at ?? batch.created_at)}`].map((x) => <span key={x} className="ss-keep">{x}</span>)}</span>
          {!finished && <Progress percent={data.progress.percent} showInfo={false} aria-label="Progress" />}
        </Lead>
        <Sums of={[['Active', batch.active_count ?? 0], (batch.inactive_count ?? 0) > 0 && ['Inactive', batch.inactive_count, 'bad'], (batch.not_found_count ?? 0) > 0 && ['Not found', batch.not_found_count], (batch.failed_count ?? 0) > 0 && ['No answer', batch.failed_count, 'bad'], (batch.skipped_count ?? 0) > 0 && ['Not checked', batch.skipped_count, 'bad'], (batch.changed_count ?? 0) > 0 && ['Changed since last check', batch.changed_count]]} />
        <div className="ss-list-toolbar"><Choose view label="Show" value={show} onChange={(v) => { setShow(String(v)); setPicked([]); }} options={[{ value: 'all', label: `All ${counts.all}` }, { value: 'problems', label: `To follow up ${open.length}` }, { value: 'changed', label: `Changed ${counts.changed}` }]} />{picked.length > 0 && can('task.create') && <Button size="small" onClick={() => setAssigning(true)}>Add {count(picked.length, 'follow-up task')}</Button>}</div>
        <DataTable<BatchItem> className="pg-rows" opens={{ run: (item) => onOpenCheck(item.check_id!), when: (item) => Boolean(item.check_id) }} cards={['Result', 'Details']} rowKey="member_id" dataSource={shown} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: <Nothing title="No members" /> }}
          rowSelection={can('task.create') ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]) } : undefined}
          columns={[
            { title: 'Member', render: (_, item) => (can('member.view') && !item.check_id ? <Link className="ss-row-link" to={recordPath('member', item.member_id)}>{item.member_name}</Link> : <strong>{item.member_name}</strong>) },
            { title: 'Result', render: (_, item) => (item.result ? <StatusTag status={item.result} /> : <Status tone={item.state === 'failed' ? 'warn' : 'none'}>{STATE_WORDS[item.state]}</Status>) },
            { title: 'Details', render: (_, item) => [item.result === 'not_found' ? '' : more(item.message), item.changed && 'changed since the last check'].filter(Boolean).join(', ').replace(/^c/, 'C') || null },
          ]} />
        <BatchFiles batchId={batch.id} files={data.files} messages={data.messages} mayRun={can('eligibility.run')} onChanged={() => { void refetch(); refresh(); }} />
      </>}
    </Drawer>
      <Modal title="Add follow-up tasks" open={assigning} onCancel={() => setAssigning(false)} okText="Add tasks" confirmLoading={busy === 'assign'} onOk={() => form.submit()} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v: { assignee?: string }) => void assign(v.assignee)}><p>{count(picked.length, 'task')} will be added.</p><Form.Item name="assignee" label="Assigned to" extra="If blank, each task goes to the member’s care manager."><UserInput /></Form.Item></Form></Modal></>
  );
}

/** What the answer adds to its result: “Active” and the payer are not said again. */
const more = (message: string | null | undefined) => { const left = String(message ?? '').replace(/^Coverage is (?:not )?active(?: on this date)?(?: with [^,.(]+)?/, '').replace(/^[\s,.(]+/, '').replace(/\)?\.?$/, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d)); return left ? left[0]!.toUpperCase() + left.slice(1) : ''; };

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

  return (
    <>
      {list.error ? <Nothing title="Runs could not be loaded" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{errorText(list.error, '')}</Nothing> : <DataTable<Batch> className="pg-rows" opens={{ run: (row) => onOpenBatch(row.id), to: (row) => `/eligibility?tab=batches&batch=${row.id}` }} cards={['Status', 'Started']}
        rowKey="id" size="middle" loading={list.isLoading} dataSource={list.data?.records ?? []} pagination={{ current: page, pageSize: 20, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: <Nothing sign="check" title="No runs" /> }}
        columns={[
          { title: 'Run', render: (_, row) => <><strong>{row.title || batchKindLabel(row.kind)}</strong><span className="bl-under">{row.number}</span></> }, { title: 'Status', dataIndex: 'status', render: (v: string, row) => <><BatchStatusTag status={v} />{['queued', 'running'].includes(v) && <span className="bl-under">{row.done ?? 0} of {row.total ?? 0}</span>}</> },
          { title: 'Members', dataIndex: 'total', align: 'right' }, { title: 'Active', dataIndex: 'active_count', align: 'right' }, { title: 'No answer', dataIndex: 'failed_count', align: 'right', render: (v: number) => v || null }, { title: 'Changes', dataIndex: 'changed_count', align: 'right', render: (v: number) => v || null },
          { title: 'Date of service', dataIndex: 'service_date', render: (v: string) => formatDate(v) }, { title: 'Started', render: (_, row) => <>{formatDateTime(row.started_at ?? row.created_at)}<span className="bl-under">{(row.criteria as { automatic?: boolean } | null)?.automatic || !row.requested_by ? 'SupportSync (automatic)' : personName(row.requested_by)}</span></> },
        ]} />}
      <StartBatch open={Boolean(starting)} kind={starting ?? 'unverified'} onClose={() => setStarting(null)} onStarted={(batch) => { refresh(); onOpenBatch(batch.id); }} />
      <BatchDrawer batchId={batchId} onClose={() => onOpenBatch(null)} onOpenCheck={onOpenCheck} />
    </>
  );
}
