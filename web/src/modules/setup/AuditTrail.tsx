// The audit log. Precedents: Salesforce Setup Audit Trail (one list, filters, download) and the access report of Epic, which asks why it is opened.
import { FilterFold } from '../../platform/Views';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Tag } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { fromAgencyWall } from '../../lib/agencyTime';
import { api, ApiError, download } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDateTime, formatIp, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Changes, type ChangeLine } from '../../platform/Changes';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { Head, MoreActions, Notice, Page } from '../../ui/Page';
import { RecordSelect } from '../calendar/shared';
import { act } from '../cards/data';

interface Entry { id: number; at: string; user_name: string | null; role_name: string | null; action: string; object: string | null; record_id: string | null; record_label: string | null; summary: string | null; reason: string | null; ip: string | null; outcome: string | null; grant_id: string | null; lines: ChangeLine[] }
interface Answer { entries: Entry[]; total: number; check: { at: string; intact: boolean } | null }
const ACTIONS: Record<string, string> = { view: 'Viewed', search: 'Searched', create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', export: 'Exported', import: 'Imported', print: 'Printed', setup: 'Setup change', activity: 'Timeline entry', sign: 'Signed', submit: 'Submitted', eligibility: 'Eligibility check', step: 'Other step', identity_check: 'Identity check', refused: 'Refused' };
/** An action without a name of its own is shown in plain words, never as the stored value. */
export const actionName = (action: string): string => ACTIONS[action] ?? (action.charAt(0).toUpperCase() + action.slice(1)).replace(/_/g, ' ');

export const needsReason = (error: unknown): boolean => error instanceof ApiError && error.code === 'reason_required';
/** Asked of everybody but the privacy officer, once an hour. */
export function ReasonToOpen({ onOpened }: { onOpened: () => Promise<unknown> }) {
  const [form] = Form.useForm<{ reason: string }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const open = async ({ reason }: { reason: string }) => { setBusy(true); setProblem(null); try { await act('open_audit_log', { reason }); await onOpened(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not open the audit log.'); } finally { setBusy(false); } };
  return <Form form={form} layout="vertical" onFinish={(v) => void open(v)}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form.Item name="reason" label="Reason for opening the audit log" extra="The reason is kept in the audit log." rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoFocus maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
    <Button type="primary" htmlType="submit" loading={busy}>Open audit log</Button>
  </Form>;
}

export function AuditTrail() {
  const { meta, can, object: getObject } = useMeta(); const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<{ userId?: string; memberId?: string; action?: string; outcome?: string; object?: string; q?: string; range?: [Dayjs, Dayjs] | null }>({}); const [page, setPage] = useState(1);
  const { range, q, ...rest } = filters; const zone = meta.agency.timezone;
  const asked = { ...rest, q: q || undefined, from: range?.[0] ? fromAgencyWall(range[0].startOf('day'), zone) : undefined, to: range?.[1] ? fromAgencyWall(range[1].endOf('day'), zone) : undefined };
  const query = useQuery({ queryKey: ['audit', asked, page], retry: (n, e) => !(e instanceof ApiError) && n < 2, queryFn: () => api<Answer>('/api/audit/query', { json: { ...asked, page, pageSize: 50 } }) }); const d = query.data; const closed = needsReason(query.error);
  const set = (patch: Partial<typeof filters>) => { setFilters({ ...filters, ...patch }); setPage(1); };
  const save = async () => { setBusy(true); try { await download('/api/audit/export', asked); } catch (e) { message.error(e instanceof Error ? e.message : 'The download failed.'); } finally { setBusy(false); } };
  return <Page cards parts>
    <Head title="Audit log" tab="Audit log" actions={!closed && can('data.export') && <MoreActions items={[]}><Button loading={busy} disabled={!d?.total} onClick={() => void save()}>Export</Button></MoreActions>} />
    {closed ? <ReasonToOpen onOpened={() => query.refetch()} /> : <>
      <Notice of={[query.error && { tone: 'bad', title: (query.error as Error).message }, d?.check && !d.check.intact && { tone: 'bad', title: `The check on ${formatDateTime(d.check.at)} found an entry that was changed or removed. Contact support.` }]} />
      <section className="pg-sheet"><div className="ss-list-toolbar">
        <Input.Search allowClear placeholder="Search" aria-label="Search audit log" onSearch={(v) => set({ q: v.trim() })} className="ss-list-search" />
        <FilterFold active={[...Object.values(rest), range].filter(Boolean).length}>
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="User" aria-label="User" className="ss-filter-field" value={filters.userId} onChange={(userId) => set({ userId })} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} />
        {can('member.view') && <div className="ss-filter-field"><RecordSelect object="member" ariaLabel="Member" placeholder="Member" value={filters.memberId ?? null} onChange={(v: string | null) => set({ memberId: v ?? undefined })} /></div>}
        <Select allowClear placeholder="Action" aria-label="Action" className="ss-filter-op" value={filters.action} onChange={(action) => set({ action })} options={Object.entries(ACTIONS).filter(([value]) => value !== 'refused').map(([value, label]) => ({ value, label }))} />
        <Select allowClear placeholder="Outcome" aria-label="Outcome" className="ss-filter-op" value={filters.outcome} onChange={(outcome) => set({ outcome })} options={[{ value: 'allowed', label: 'Allowed' }, { value: 'refused', label: 'Refused' }]} />
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Record type" aria-label="Record type" className="ss-filter-field" value={filters.object} onChange={(object) => set({ object })} options={meta.objects.map((o) => ({ value: o.key, label: o.label }))} />
        <DatePicker.RangePicker format={DATE_FORMATS} value={range ?? null} onChange={(v) => set({ range: v as [Dayjs, Dayjs] | null })} />
        </FilterFold>
      </div>
      <DataTable<Entry> className="pg-rows" opens={null} rowKey="id" size="small" loading={query.isFetching} dataSource={d?.entries ?? []} scroll={{ x: 'max-content' }} cards={['Details', 'User', 'Action']} locale={{ emptyText: 'No entries' }}
        pagination={{ current: page, pageSize: 50, total: d?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (t) => `${formatNumber(t)} ${t === 1 ? 'entry' : 'entries'}` }}
        expandable={{ rowExpandable: (row) => row.lines.length > 0, expandedRowRender: (row) => <Changes lines={row.lines} /> }}
        columns={[
          { title: 'Date and time', dataIndex: 'at', width: 190, render: (v: string) => formatDateTime(v) },
          { title: 'User', dataIndex: 'user_name', render: (v: string | null) => <strong>{v ?? 'System'}</strong> },
          { title: 'Role', dataIndex: 'role_name' },
          { title: 'Action', dataIndex: 'action', render: (v: string, row) => <>{row.outcome === 'refused' ? <Tag color="red">Refused</Tag> : <Tag>{actionName(v)}</Tag>}{row.grant_id && <Tag color="gold">Emergency access</Tag>}</> },
          { title: 'Record type', dataIndex: 'object', render: (v: string | null) => (v ? getObject(v)?.label ?? '' : '') },
          { title: 'Record', render: (_, row) => (row.object && row.record_id && row.outcome !== 'refused' && getObject(row.object) ? <Link to={`/o/${row.object}/${row.record_id}`}>{row.record_label || 'Open'}</Link> : row.record_label) },
          { title: 'Details', dataIndex: 'summary', render: (v: string | null, row) => v ?? (row.lines.length ? row.lines.slice(0, 3).map((l) => l.label).join(', ') + (row.lines.length > 3 ? ` and ${row.lines.length - 3} more` : '') : '') },
          { title: 'Reason', dataIndex: 'reason' },
          { title: 'IP address', dataIndex: 'ip', render: (ip: string | null) => formatIp(ip) },
        ]} /></section>
    </>}
  </Page>;
}
