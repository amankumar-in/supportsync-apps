// Approved public facts: the statements a post may quote, each with its source and review date.
// Follows a brand fact sheet in Sprout Social's asset library and Hootsuite's approved content: an approver signs each item, and an expired item stops being usable.
import { MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Select, Tag } from 'antd';
import type { TableProps } from 'antd';
import { useState } from 'react';
import dayjs from 'dayjs';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow } from '../../../lib/types';
import { setItemStatus, useMarketingAccess, useMarketingRefresh } from './data';
import { count, dateState, errorText, ExpiryTag, FieldsModal, FilterFold, Loaded, MarketingFrame, NoAccess, NothingHere, PickTag, usePhone } from './shared';
import { DataTable } from '../../../platform/DataTable';

const FACT_FIELDS = ['statement', 'source', 'source_url', 'expires_on', 'names_plan_or_county', 'permission_on_file', 'permission_document', 'notes'];
const PAGE_SIZE = 25;

export function FactsPage() {
  const access = useMarketingAccess();
  const { message, modal } = App.useApp();
  const { personName, picklist } = useMeta();
  const phone = usePhone();
  const refresh = useMarketingRefresh();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [expiry, setExpiry] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'expires_on', dir: 'asc' });
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const today = agencyToday();
  const soon = dayjs(today).add(30, 'day').format('YYYY-MM-DD');
  const filters: Filter[] = [
    ...(status ? [{ field: 'status', op: 'eq' as const, value: status }] : []),
    ...(expiry === 'expired' ? [{ field: 'expires_on', op: 'lt' as const, value: today }] : []),
    ...(expiry === 'soon' ? [{ field: 'expires_on', op: 'between' as const, value: [today, soon] }] : []),
  ];
  const query = useRecords('marketing_fact', { q: q || undefined, filters, sort: [sort], page, pageSize: PAGE_SIZE }, access.facts);
  if (!access.facts) return <NoAccess what="view approved public facts" />;
  const act = async (record: RecordRow, next: 'approved' | 'retired' | 'draft', done: string) => {
    try { await setItemStatus('facts', record.id, next); refresh(); void message.success(done); }
    catch (e) { modal.error({ title: 'Could not change this fact', content: errorText(e) }); }
  };
  const order = (key: string) => (sort.field === key ? (sort.dir === 'asc' ? 'ascend' as const : 'descend' as const) : null);
  const actions = (r: RecordRow) => {
    const items = [
      ...(access.editFact ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(r) }] : []),
      ...(access.approve && r.status !== 'approved' ? [{ key: 'approve', label: 'Approve', onClick: () => void act(r, 'approved', 'Fact approved') }] : []),
      ...(access.manage && r.status === 'approved' ? [{ key: 'draft', label: 'Return to draft', onClick: () => void act(r, 'draft', 'Fact returned to draft') }] : []),
      ...(access.manage && r.status !== 'retired' ? [{ key: 'retire', label: 'Retire', danger: true, onClick: () => void act(r, 'retired', 'Fact retired') }] : []),
    ];
    return items.length ? <Dropdown menu={{ items }} trigger={['click']}><Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${String(r.statement ?? '').slice(0, 40)}`} /></Dropdown> : null;
  };
  const statement = (r: RecordRow) => (access.editFact ? <Button type="link" className="wf-mkt-link-button wf-mkt-wrap" onClick={() => setEditing(r)}>{String(r.statement ?? '')}</Button> : <span>{String(r.statement ?? '')}</span>);
  const columns: TableProps<RecordRow>['columns'] = phone
    ? [{
      title: 'Fact', key: 'fact',
      render: (_: unknown, r: RecordRow) => (
        <div className="wf-mkt-cell-stack">
          <div className="wf-mkt-cell-row">{statement(r)}{actions(r)}</div>
          <span className="wf-mkt-cell-meta"><PickTag list="marketing_item_status" value={r.status} /><ExpiryTag date={r.expires_on} /></span>
          <span className="wf-mkt-cell-meta">Source: {String(r.source ?? '—')} · Expires {formatDate(r.expires_on) || '—'}</span>
        </div>
      ),
    }]
    : [
      { title: 'Statement', dataIndex: 'statement', key: 'statement', sorter: true, sortOrder: order('statement'), render: (_: unknown, r: RecordRow) => statement(r) },
      { title: 'Source', dataIndex: 'source', key: 'source', width: 220, sorter: true, sortOrder: order('source'), render: (_: unknown, r: RecordRow) => (r.source_url ? <a href={String(r.source_url)} target="_blank" rel="noreferrer noopener">{String(r.source ?? '')}</a> : String(r.source ?? '')) },
      { title: 'Status', dataIndex: 'status', key: 'status', width: 120, sorter: true, sortOrder: order('status'), render: (v: unknown) => <PickTag list="marketing_item_status" value={v} /> },
      { title: 'Expiration date', dataIndex: 'expires_on', key: 'expires_on', width: 190, sorter: true, sortOrder: order('expires_on'), render: (v: unknown) => <span className="wf-mkt-tags"><span>{formatDate(v) || '—'}</span>{dateState(v).tone !== 'ok' ? <ExpiryTag date={v} /> : null}</span> },
      { title: 'Approved by', dataIndex: 'approved_by', key: 'approved_by', width: 150, render: (v: unknown, r: RecordRow) => (v ? <span>{personName(v)}<br /><span className="wf-mkt-cell-meta">{formatDate(r.approved_on)}</span></span> : <span className="ss-empty">—</span>) },
      { title: 'Names plan or county', dataIndex: 'names_plan_or_county', key: 'names_plan_or_county', width: 190, render: (v: unknown, r: RecordRow) => (v === true ? <Tag color={r.permission_on_file === true ? 'green' : 'orange'} variant="filled">{r.permission_on_file === true ? 'Permission on file' : 'No permission on file'}</Tag> : <span className="ss-empty">No</span>) },
      { title: '', key: 'actions', width: 56, fixed: 'right' as const, render: (_: unknown, r: RecordRow) => actions(r) },
    ];
  const statuses = picklist('marketing_item_status')?.options ?? [];
  const reset = () => setPage(1);
  return (
    <MarketingFrame title="Approved facts" actions={access.createFact && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add fact</Button>}>
      <div className="wf-mkt-filter-row">
        <FilterFold active={[q, status, expiry].filter(Boolean).length}>
          <Input.Search className="wf-mkt-search" allowClear placeholder="Search facts" aria-label="Search facts" onSearch={(v) => { setQ(v.trim()); reset(); }} />
          <Select allowClear className="wf-mkt-select" placeholder="Status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); reset(); }} options={statuses.map((o) => ({ value: o.value, label: o.label }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Expiration" aria-label="Expiration" value={expiry} onChange={(v) => { setExpiry(v); reset(); }} options={[{ value: 'expired', label: 'Expired' }, { value: 'soon', label: 'Expires within 30 days' }]} />
        </FilterFold>
      </div>
      <Loaded query={query} rows={6}>
        {(data) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => access.editFact }} className="wf-mkt-table" size="middle" rowKey="id" dataSource={data.records} columns={columns} showHeader={!phone} scroll={phone ? undefined : { x: 900 }}
            onChange={(p, _f, s) => { const one = Array.isArray(s) ? s[0] : s; if (one?.order && one.field) setSort({ field: String(one.field), dir: one.order === 'ascend' ? 'asc' : 'desc' }); else setSort({ field: 'expires_on', dir: 'asc' }); setPage(p.current ?? 1); }}
            pagination={{ current: page, pageSize: PAGE_SIZE, total: data.total, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => count(t, 'fact') }}
            locale={{ emptyText: <NothingHere text={q || status || expiry ? 'No facts' : 'No facts'} /> }} />
        )}
      </Loaded>
      <FieldsModal object="marketing_fact" fields={FACT_FIELDS} open={adding || Boolean(editing)} onClose={() => { setAdding(false); setEditing(null); }} record={editing} title={editing ? 'Edit fact' : 'Add fact'}
        wide={['statement', 'notes']} onSaved={refresh} />
    </MarketingFrame>
  );
}
