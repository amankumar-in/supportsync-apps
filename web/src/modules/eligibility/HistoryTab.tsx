// Every eligibility check the agency has made: find one by member, payer, result, date or person.
import { ClearOutlined, DownloadOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Empty, Input, Select, Tooltip, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { download } from '../../lib/api';
import { formatDate, formatDateTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { LookupInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { useEligibilityOptions } from './data';
import { errorText, StatusTag } from './shared';
import type { Check } from './types';
import { DataTable } from '../../platform/DataTable';
import { DATE_FORMATS } from '../../lib/dates-input';

export type HistoryPreset = 'changes' | 'unanswered' | 'problems' | null;
const UNANSWERED = ['payer_unavailable', 'error', 'rejected'];
const PROBLEMS = ['inactive', 'not_found'];

export function HistoryTab({ preset, onOpenCheck }: { preset: HistoryPreset; onOpenCheck: (id: string) => void }) {
  const { can, personName, meta } = useMeta();
  const { message } = App.useApp();
  const options = useEligibilityOptions();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [memberId, setMemberId] = useState<string | null>(null);
  const [payerId, setPayerId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<string[]>(preset === 'unanswered' ? UNANSWERED : preset === 'problems' ? PROBLEMS : []);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [runBy, setRunBy] = useState<string | null>(null);
  const [changedOnly, setChangedOnly] = useState(preset === 'changes');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [exporting, setExporting] = useState(false);

  // A tile on the overview can ask for a ready-made filter.
  useEffect(() => {
    if (preset === 'changes') { setChangedOnly(true); setStatuses([]); }
    if (preset === 'unanswered') { setStatuses(UNANSWERED); setChangedOnly(false); }
    if (preset === 'problems') { setStatuses(PROBLEMS); setChangedOnly(false); }
    if (preset) setPage(1);
  }, [preset]);
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const filters: Filter[] = [
    ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : []),
    ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : []),
    ...(statuses.length ? [{ field: 'status', op: 'in' as const, value: statuses }] : []),
    ...(range ? [{ field: 'run_at', op: 'between' as const, value: range }] : []),
    ...(runBy ? [{ field: 'run_by', op: 'in' as const, value: [runBy] }] : []),
    ...(changedOnly ? [{ field: 'has_changes', op: 'eq' as const, value: true }] : []),
  ];
  const params = { q: q || undefined, filters, sort: [{ field: 'run_at', dir: 'desc' as const }], page, pageSize };
  const list = useRecords('eligibility_check', params, can('eligibility_check.view'));
  const filtered = Boolean(q || filters.length);
  const reset = () => { setSearch(''); setMemberId(null); setPayerId(null); setStatuses([]); setRange(null); setRunBy(null); setChangedOnly(false); setPage(1); };
  const change = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); setPage(1); };

  const exportList = async () => {
    setExporting(true);
    try {
      await download('/api/o/eligibility_check/export', { q: q || undefined, filters, sort: params.sort, columns: ['number', 'member_id', 'payer_id', 'service_date', 'status', 'headline', 'plan_name', 'managed_care_plan', 'coverage_start', 'coverage_end', 'aid_code', 'share_of_cost', 'other_coverage', 'has_changes', 'change_summary', 'method', 'run_by', 'run_at', 'trace_number', 'reject_reason'] });
    } catch (error) { message.error(errorText(error, 'Download failed.')); } finally { setExporting(false); }
  };

  if (!can('eligibility_check.view')) return <Alert type="info" showIcon title="Your role can’t see eligibility checks" description="Ask an administrator for access." />;

  const rows = (list.data?.records ?? []) as Check[];
  return (
    <div className="ss-list">
      <div className="elig-filters" role="search" aria-label="Eligibility checks">
        <Input className="elig-filter-search" allowClear prefix={<SearchOutlined />} placeholder="Check number" aria-label="Check number" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="elig-filter"><LookupInput key={memberId ?? 'none'} object="member" value={memberId ?? undefined} onChange={change(setMemberId)} placeholder="Member" /></div>
        <Select
          className="elig-filter" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Payer" aria-label="Payer" value={payerId ?? undefined} onChange={(v) => change(setPayerId)(v ?? null)}
          options={(options.data?.payers ?? []).map((p) => ({ value: p.id, label: p.name }))}
        />
        <Select
          className="elig-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder="Result" aria-label="Result" value={statuses} onChange={change(setStatuses)}
          options={(options.data?.statuses ?? []).map((s) => ({ value: s.value, label: s.label }))}
        />
        <DatePicker.RangePicker
          className="elig-filter-range" format={DATE_FORMATS} aria-label="Date checked" allowClear placeholder={['From', 'To']}
          value={range ? [dayjs(range[0]), dayjs(range[1])] : null}
          onChange={(dates) => change(setRange)(dates?.[0] && dates[1] ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')] : null)}
          presets={[
            { label: 'Today', value: [agencyDay(), agencyDay()] }, { label: 'Last 7 days', value: [agencyDay().subtract(6, 'day'), agencyDay()] },
            { label: 'This month', value: [agencyDay().startOf('month'), agencyDay()] }, { label: 'Last month', value: [agencyDay().subtract(1, 'month').startOf('month'), agencyDay().subtract(1, 'month').endOf('month')] },
          ]}
        />
        <Select
          className="elig-filter" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Checked by" aria-label="Checked by" value={runBy ?? undefined} onChange={(v) => change(setRunBy)(v ?? null)}
          options={meta.people.map((p) => ({ value: p.id, label: p.id === meta.user.id ? `${p.name} (me)` : p.name }))}
        />
        <Checkbox checked={changedOnly} onChange={(e) => change(setChangedOnly)(e.target.checked)}>Changes only</Checkbox>
        <span className="ss-toolbar-spacer" />
        {filtered && <Button icon={<ClearOutlined />} onClick={reset}>Clear filters</Button>}
        <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => void list.refetch()} /></Tooltip>
        {can('data.export') && <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportList()}>Export</Button>}
      </div>
      {list.error && <Alert type="error" showIcon className="ss-gap-bottom" title="Could not load checks" description={errorText(list.error, 'Try again.')} action={<Button size="small" onClick={() => void list.refetch()}>Retry</Button>} />}
      <DataTable<Check> opens={{ run: (row) => onOpenCheck(row.id), to: (row) => `/eligibility?tab=history&check=${row.id}` }}
        rowKey="id" size="middle" loading={list.isFetching} dataSource={rows} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'No matching checks' : 'No eligibility checks'}>{filtered && <Button onClick={reset}>Clear filters</Button>}</Empty> }}
        pagination={{ current: page, pageSize, total: list.data?.total ?? 0, showSizeChanger: true, pageSizeOptions: [25, 50, 100], showTotal: (total) => `${total.toLocaleString('en-US')} ${total === 1 ? 'check' : 'checks'}`, onChange: (p, size) => { setPage(size !== pageSize ? 1 : p); setPageSize(size); } }}
        columns={[
          { title: 'Check', dataIndex: 'number', fixed: 'left', render: (value: string, row) => <Link to={`/eligibility?tab=history&check=${row.id}`} className="ss-row-link" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onOpenCheck(row.id); } }}>{value}</Link> },
          { title: 'Member', render: (_, row) => (can('member.view') ? <Link to={recordPath('member', row.member_id)}>{row._labels?.member_id ?? 'Open member'}</Link> : row._labels?.member_id ?? '') },
          { title: 'Payer', render: (_, row) => row._labels?.payer_id ?? '' },
          { title: 'Date of service', dataIndex: 'service_date', render: (v: string) => formatDate(v) },
          { title: 'Result', dataIndex: 'status', render: (v: string) => <StatusTag status={v} /> },
          { title: 'Plan', dataIndex: 'plan_name', render: (v: string | null) => v || <span className="ss-empty">—</span> },
          { title: 'Changes', dataIndex: 'change_summary', render: (v: string | null, row) => (row.has_changes ? <Typography.Text className="elig-changed-cell" ellipsis={{ tooltip: v }}>{v || 'Changed'}</Typography.Text> : <span className="ss-empty">—</span>) },
          { title: 'Checked by', render: (_, row) => (row.run_by ? row._labels?.run_by ?? personName(row.run_by) : 'SupportSync (automatic)') },
          { title: 'Date and time', dataIndex: 'run_at', render: (v: string) => formatDateTime(v) },
        ]}
      />
    </div>
  );
}
