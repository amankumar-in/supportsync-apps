// Denials and follow-up: the worklist of rejections, denials, underpayments and unanswered claims,
// the write-offs waiting for a second person, and overpayment cases.
import { DeleteOutlined, DownloadOutlined, DownOutlined, ReloadOutlined, SaveOutlined, SearchOutlined, StopOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Checkbox, Dropdown, Form, Input, Modal, Segmented, Select, Table, Tabs, Tag, Typography } from 'antd';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useAggregate, useRecords } from '../../lib/records';
import type { SavedView, Sort } from '../../lib/types';
import { PicklistInput, UserInput } from '../../platform/FieldInput';
import { billingPost, listAll, useAll, useBilling, useBillingRefresh } from './data';
import { ACTIONS, AGE_BANDS, DEADLINES, hasFilters, isOpen, logAction, patchItem, tabOf, TABS, toFilters, type WorklistFilters } from './followUpData';
import { FollowUpDrawer } from './FollowUpDetail';
import { OverpaymentsQueue, WriteOffsQueue } from './FollowUpQueues';
import { AgeTag, BillingPage, count, DeadlineTag, errorText, label, LoadError, Money, NoAccess, NothingHere, PickTag, saveCsv, usePhone, usePickLabel } from './shared';
import type { Claim, WorkItem } from './types';
import { RebillModal } from './Rebill';

const SORTS: Array<{ value: string; label: string; sort: Sort[] }> = [
  { value: 'deadline', label: 'Soonest deadline first', sort: [{ field: 'deadline', dir: 'asc' }, { field: 'received_on', dir: 'asc' }] },
  { value: 'oldest', label: 'Oldest first', sort: [{ field: 'received_on', dir: 'asc' }] },
  { value: 'amount', label: 'Largest amount first', sort: [{ field: 'amount', dir: 'desc' }] },
  { value: 'newest', label: 'Newest first', sort: [{ field: 'received_on', dir: 'desc' }] },
];
interface ViewState { tab: string; filters: WorklistFilters; sort: string }

function Worklist({ tabKey, onTab, onOpen }: { tabKey: string; onTab: (key: string) => void; onOpen: (id: string) => void }) {
  const { can, meta, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const pickLabel = usePickLabel();
  const tab = tabOf(tabKey);
  const [filters, setFilters] = useState<WorklistFilters>({});
  const [sortKey, setSortKey] = useState('deadline');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<'assign' | 'note' | 'write-off' | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const canEdit = can('work_item.edit');

  const set = (changes: Partial<WorklistFilters>) => { setFilters((f) => ({ ...f, ...changes })); setPage(1); setSelected([]); };
  const sort = SORTS.find((s) => s.value === sortKey)!.sort;
  const params = useMemo(() => ({ q: filters.q?.trim() || undefined, filters: [...tab.filters, ...toFilters(filters)], sort, page, pageSize: 25 }), [tab, filters, sort, page]);
  const query = useRecords('work_item', params);
  const totals = useAggregate('work_item', { groupBy: ['type', 'status'] });
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view'));
  const views = useQuery({ queryKey: ['views', 'work_item'], queryFn: () => api<{ views: SavedView[] }>('/api/o/work_item/views') });
  const savedViews = (views.data?.views ?? []).filter((v) => (v.config as { followUp?: ViewState }).followUp);
  const tabCount = (key: string) => (totals.data?.rows ?? []).filter((r) => tabOf(key).counts(String(r.groups[0]), String(r.groups[1]))).reduce((sum, r) => sum + r.value, 0);
  const rows = (query.data?.records ?? []) as WorkItem[];
  const chosen = rows.filter((r) => selected.includes(r.id));
  const [rebilling, setRebilling] = useState<Claim[] | null>(null);
  const [loadingClaims, setLoadingClaims] = useState(false);
  // The claims behind the chosen items, each once, for the rebill dialog.
  const openRebill = async () => {
    const ids = [...new Set(chosen.map((c) => c.claim_id).filter(Boolean))].slice(0, 100);
    setLoadingClaims(true);
    try { setRebilling(await Promise.all(ids.map((id) => api<Claim>(`/api/o/claim/${id}`)))); }
    catch (e) { message.error(errorText(e)); }
    finally { setLoadingClaims(false); }
  };

  const applyView = (view: SavedView) => {
    const state = (view.config as { followUp?: ViewState }).followUp;
    if (!state) return;
    onTab(state.tab); setFilters(state.filters ?? {}); setSortKey(SORTS.some((s) => s.value === state.sort) ? state.sort : 'deadline'); setPage(1); setSelected([]);
    message.success(`Showing “${view.name}”`);
  };
  const removeView = (view: SavedView) => modal.confirm({
    title: `Delete the saved view “${view.name}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`/api/views/${view.id}`, { method: 'DELETE' }); await client.invalidateQueries({ queryKey: ['views', 'work_item'] }); } catch (e) { message.error(errorText(e)); } },
  });
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = await listAll<WorkItem>('work_item', { q: params.q, filters: params.filters, sort }, 5000);
      saveCsv(`follow-up-${tab.key}.csv`, ['Item', 'Type', 'Status', 'Claim', 'Member', 'Payer', 'Reason codes', 'Payer’s reason', 'Root cause', 'Amount', 'Received', 'Act by', 'Assigned to', 'Check again on', 'Outcome', 'Recovered'],
        all.map((r) => [r.number, pickLabel('work_item_type', r.type), pickLabel('work_item_status', r.status), label(r, 'claim_id', ''), label(r, 'member_id', ''), label(r, 'payer_id', ''), r.payer_reason_codes, r.payer_reason_text, pickLabel('denial_root_cause', r.root_cause), r.amount, r.received_on, r.deadline, label(r, 'assignee_id', ''), r.follow_up_on, r.outcome, r.recovered]));
      message.success(`${count(all.length, 'row')} exported. The file contains member names: handle it as protected health information.`);
    } catch (e) { message.error(errorText(e)); }
    finally { setExporting(false); }
  };
  /** Runs one action on every chosen item and says how many worked. */
  const runBulk = async (work: (item: WorkItem) => Promise<unknown>, done: string) => {
    let ok = 0; let firstError = '';
    for (const item of chosen) {
      try { await work(item); ok += 1; } catch (e) { firstError ||= errorText(e); }
    }
    if (ok) message.success(`${done} on ${count(ok, 'item')}`);
    if (ok < chosen.length) message.error(`${count(chosen.length - ok, 'item')} could not be changed. ${firstError}`);
    setBulk(null); setSelected([]); refresh();
  };

  const reasonCell = (row: WorkItem) => (
    <div className="bl-fu-reason-cell">
      {row.payer_reason_codes && <span className="bl-fu-codes">{row.payer_reason_codes.split('|').map((c) => c.trim()).filter(Boolean).map((c) => <Tag key={c} className="bl-code">{c}</Tag>)}</span>}
      <Typography.Text type="secondary" ellipsis={{ tooltip: row.payer_reason_text }} className="bl-fu-reason-text">{row.payer_reason_text ?? ''}</Typography.Text>
    </div>
  );
  const owner = (row: WorkItem) => (row.assignee_id ? label(row, 'assignee_id') : <Tag variant="filled">Nobody yet</Tag>);

  return (
    <div>
      <Tabs
        className="ss-view-tabs" activeKey={tab.key} onChange={(key) => { onTab(key); setPage(1); setSelected([]); }}
        items={TABS.map((t) => ({ key: t.key, label: <span>{t.label} {t.key !== 'resolved' && tabCount(t.key) > 0 && <Badge count={tabCount(t.key)} size="small" color={t.key === 'open' ? 'var(--ant-color-text-quaternary)' : undefined} />}</span> }))}
      />
      <Typography.Paragraph type="secondary" className="ss-tight">{tab.about}</Typography.Paragraph>
      <div className="bl-toolbar">
        <Input allowClear className="bl-search" prefix={<SearchOutlined />} placeholder="Search item, reason or outcome" aria-label="Search follow-up items" value={filters.q ?? ''} onChange={(e) => set({ q: e.target.value })} />
        {phone && <Button aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>{showFilters ? 'Hide filters' : hasFilters({ ...filters, q: undefined }) ? 'Filters (in use)' : 'Filters'}</Button>}
        {(!phone || showFilters) && (
          <>
            {can('payer.view') && <Select allowClear className="bl-filter" placeholder="Payer" aria-label="Payer" loading={payers.isLoading} value={filters.payer} onChange={(value) => set({ payer: value })} showSearch={{ optionFilterProp: 'label' }} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p.name) }))} />}
            <Input allowClear className="bl-fu-reason-filter" placeholder="Reason code, e.g. CO-197" aria-label="Reason code" value={filters.reason ?? ''} onChange={(e) => set({ reason: e.target.value })} />
            <Select allowClear className="bl-filter" placeholder="Category" aria-label="Root cause" value={filters.rootCause} onChange={(value) => set({ rootCause: value })} options={(picklist('denial_root_cause')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
            <Select
              allowClear className="bl-filter" placeholder="Owner" aria-label="Owner" value={filters.owner} onChange={(value) => set({ owner: value })} showSearch={{ optionFilterProp: 'label' }}
              options={[{ value: 'me', label: 'Assigned to me' }, { value: 'none', label: 'Not assigned' }, ...meta.people.filter((p) => p.status === 'active' && p.id !== meta.user.id).map((p) => ({ value: p.id, label: p.name }))]}
            />
            <Select allowClear className="bl-filter" placeholder="Age" aria-label="Age" value={filters.age} onChange={(value) => set({ age: value })} options={AGE_BANDS.map((b) => ({ value: b.value, label: b.label }))} />
            <Select allowClear className="bl-filter" placeholder="Deadline" aria-label="Deadline" value={filters.deadline} onChange={(value) => set({ deadline: value })} options={DEADLINES} />
            <Select className="bl-fu-sort" aria-label="Sort" value={sortKey} onChange={(value) => { setSortKey(value); setPage(1); }} options={SORTS.map((s) => ({ value: s.value, label: s.label }))} />
            {hasFilters(filters) && <Button type="link" onClick={() => { setFilters({}); setPage(1); }}>Clear filters</Button>}
          </>
        )}
        <span className="ss-toolbar-spacer" />
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              ...savedViews.map((v) => ({ key: v.id, label: <span className="bl-fu-view-item"><span>{v.name}{v.shared ? ' (shared)' : ''}</span>{(!v.shared || can('setup.customize')) && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Delete the view ${v.name}`} onClick={(e) => { e.stopPropagation(); removeView(v); }} />}</span>, onClick: () => applyView(v) })),
              ...(savedViews.length ? [{ type: 'divider' as const }] : [{ key: 'none', disabled: true, label: 'No saved views yet' }]),
              { key: 'save', icon: <SaveOutlined />, label: 'Save what I see as a view', onClick: () => setSaving(true) },
            ],
          }}
        >
          <Button>Saved views <DownOutlined /></Button>
        </Dropdown>
        <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportCsv()}>Export CSV</Button>
        <Button icon={<ReloadOutlined />} aria-label="Reload" onClick={() => { void query.refetch(); void totals.refetch(); }} />
      </div>

      {selected.length > 0 && (
        <div className="ss-bulk-bar" role="region" aria-label="Actions for the chosen items">
          <Typography.Text strong>{count(selected.length, 'item')} chosen</Typography.Text>
          {canEdit && <Button size="small" icon={<UserSwitchOutlined />} onClick={() => setBulk('assign')}>Assign</Button>}
          {canEdit && <Button size="small" onClick={() => setBulk('note')}>Add a note</Button>}
          {can('billing.submit') && <Button size="small" loading={loadingClaims} onClick={() => void openRebill()}>Rebill</Button>}
          {can('billing.post') && <Button size="small" icon={<StopOutlined />} onClick={() => setBulk('write-off')}>Ask to write off</Button>}
          <Button size="small" type="link" onClick={() => setSelected([])}>Clear</Button>
        </div>
      )}

      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the worklist" /> : phone ? (
        <div className="bl-card-list" aria-busy={query.isLoading}>
          {!query.isLoading && !rows.length && <NothingHere text={hasFilters(filters) ? 'Nothing matches these filters' : 'Nothing to work'} />}
          {rows.map((row) => (
            <div key={row.id} className="bl-card-item">
              <div className="bl-card-item-head">
                <span className="bl-row">
                  {(canEdit || can('billing.post')) && <Checkbox aria-label={`Choose ${row.number}`} checked={selected.includes(row.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, row.id] : s.filter((id) => id !== row.id)))} />}
                  <Button type="link" className="bl-fu-link" onClick={() => onOpen(row.id)}>{row.number}</Button>
                  <PickTag list="work_item_type" value={row.type} />
                </span>
                <Money value={row.amount} strong />
              </div>
              <span>{label(row, 'member_id', 'Member not set')} · {label(row, 'claim_id', '')} · {label(row, 'payer_id', '')}</span>
              {reasonCell(row)}
              <span className="bl-row"><PickTag list="work_item_status" value={row.status} />{isOpen(row) && <DeadlineTag date={row.deadline} warnDays={14} />}<AgeTag since={row.received_on} /></span>
              <span className="bl-hint">Owner: {owner(row)}</span>
            </div>
          ))}
          {(query.data?.total ?? 0) > 25 && (
            <div className="bl-row-spread">
              <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="bl-hint">Page {page} of {Math.ceil((query.data?.total ?? 0) / 25)}</span>
              <Button disabled={page * 25 >= (query.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </div>
      ) : (
        <Table<WorkItem>
          className="bl-table" size="middle" rowKey="id" loading={query.isFetching} dataSource={rows} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <NothingHere text={hasFilters(filters) ? 'Nothing matches these filters' : 'Nothing to work'} /> }}
          rowSelection={canEdit || can('billing.post') ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) } : undefined}
          pagination={{ current: page, pageSize: 25, total: query.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (total) => count(total, 'item') }}
          onRow={(row) => ({ onDoubleClick: () => onOpen(row.id) })}
          columns={[
            { title: 'Item', fixed: 'left', render: (_, row) => <Button type="link" className="bl-fu-link" onClick={() => onOpen(row.id)}>{row.number}</Button> },
            { title: 'Type', render: (_, row) => <PickTag list="work_item_type" value={row.type} /> },
            { title: 'Claim and member', render: (_, row) => <div><div>{label(row, 'member_id', 'Member not set')}</div><span className="bl-hint">{label(row, 'claim_id', '')} · {label(row, 'payer_id', '')}</span></div> },
            { title: 'Payer’s reason', width: 260, render: (_, row) => reasonCell(row) },
            { title: 'Category', render: (_, row) => <PickTag list="denial_root_cause" value={row.root_cause} /> },
            { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} strong /> },
            { title: 'Age', render: (_, row) => <AgeTag since={row.received_on} /> },
            { title: 'Act by', render: (_, row) => (isOpen(row) ? <DeadlineTag date={row.deadline} warnDays={14} /> : <span>{row.resolved_at ? `Resolved ${formatDate(row.resolved_at)}` : 'Resolved'}</span>) },
            { title: 'Status', render: (_, row) => <PickTag list="work_item_status" value={row.status} /> },
            { title: 'Owner', render: (_, row) => owner(row) },
          ]}
        />
      )}

      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setSelected([])} />
      <BulkAssign open={bulk === 'assign'} n={chosen.length} onClose={() => setBulk(null)} onRun={(userId) => runBulk((item) => patchItem(item.id, { assignee_id: userId }), userId ? 'Assigned' : 'Assignment removed')} />
      <BulkNote open={bulk === 'note'} n={chosen.length} onClose={() => setBulk(null)} onRun={(action, text) => runBulk((item) => logAction(item, meta.user.name, action, text), 'Note added')} />
      <BulkWriteOff
        open={bulk === 'write-off'} items={chosen} onClose={() => setBulk(null)}
        onRun={(reason, notes) => runBulk(async (item) => {
          await billingPost('/write-offs', { ...(item.service_line_id ? { serviceLineId: item.service_line_id } : { claimId: item.claim_id }), reason, notes });
          if (canEdit) await logAction(item, meta.user.name, 'note', `Asked for a write-off (${pickLabel('write_off_reason', reason)}): ${notes}`);
        }, 'Write-off requested')}
      />
      <SaveView
        open={saving} onClose={() => setSaving(false)} canShare={can('setup.customize')}
        onSave={async (name, shared) => {
          await api('/api/o/work_item/views', { json: { name, shared, config: { followUp: { tab: tab.key, filters, sort: sortKey } satisfies ViewState, filters: params.filters, sort } } });
          await client.invalidateQueries({ queryKey: ['views', 'work_item'] });
          message.success(`View “${name}” saved`);
        }}
      />
    </div>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work(); } finally { setBusy(false); } };
  return { busy, run };
}

function BulkAssign({ open, n, onClose, onRun }: { open: boolean; n: number; onClose: () => void; onRun: (userId: string | null) => Promise<void> }) {
  const [user, setUser] = useState<string | null>(null);
  const { busy, run } = useBusy();
  return (
    <Modal open={open} title={`Assign ${count(n, 'item')}`} okText={user ? 'Assign' : 'Remove the assignment'} okButtonProps={{ loading: busy }} onOk={() => void run(() => onRun(user))} onCancel={onClose} destroyOnHidden>
      <Typography.Paragraph type="secondary">Choose who works these items. Leave it empty to put them back in the unassigned pool.</Typography.Paragraph>
      <UserInput value={user ?? undefined} onChange={(value) => setUser((value as string | null) ?? null)} />
    </Modal>
  );
}

function BulkNote({ open, n, onClose, onRun }: { open: boolean; n: number; onClose: () => void; onRun: (action: string, text: string) => Promise<void> }) {
  const [form] = Form.useForm<{ action: string; text: string }>();
  const { busy, run } = useBusy();
  return (
    <Modal open={open} title={`Add a note to ${count(n, 'item')}`} okText="Add to each log" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden onOk={async () => { const v = await form.validateFields().catch(() => null);
        if (!v) return; await run(() => onRun(v.action, v.text)); }}>
      <Form form={form} layout="vertical" initialValues={{ action: 'note' }} requiredMark={false}>
        <Form.Item name="action" label="What did you do?"><Select options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))} /></Form.Item>
        <Form.Item name="text" label="Details" rules={[{ required: true, whitespace: true, message: 'Write what happened.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}

function BulkWriteOff({ open, items, onClose, onRun }: { open: boolean; items: WorkItem[]; onClose: () => void; onRun: (reason: string, notes: string) => Promise<void> }) {
  const [form] = Form.useForm<{ reason: string; notes: string }>();
  const { busy, run } = useBusy();
  const total = items.reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
  return (
    <Modal open={open} title={`Ask to write off ${count(items.length, 'balance')}`} okText="Send for approval" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden onOk={async () => { const v = await form.validateFields().catch(() => null);
        if (!v) return; await run(() => onRun(v.reason, v.notes.trim())); }}>
      <Alert type="info" showIcon className="ss-gap-bottom" title="A second person decides" description={<>The whole balance of each charge or claim is requested (about <Money value={total} strong /> at stake). Nothing changes until someone with write-off rights approves each request. The person who asks cannot approve.</>} />
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Choose a reason.' }]}><PicklistInput picklist="write_off_reason" /></Form.Item>
        <Form.Item name="notes" label="Note for the approver" rules={[{ required: true, whitespace: true, message: 'Say what was tried before asking.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}

function SaveView({ open, onClose, onSave, canShare }: { open: boolean; onClose: () => void; onSave: (name: string, shared: boolean) => Promise<void>; canShare: boolean }) {
  const [form] = Form.useForm<{ name: string; shared?: boolean }>();
  const { message } = App.useApp();
  const { busy, run } = useBusy();
  return (
    <Modal
      open={open} title="Save this view" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => { const v = await form.validateFields().catch(() => null);
        if (!v) return; await run(async () => { try { await onSave(v.name.trim(), Boolean(v.shared)); onClose(); } catch (e) { message.error(errorText(e)); } }); }}
    >
      <Typography.Paragraph type="secondary">Keeps the tab, filters and sort order you see now, so you can come back to them with one click.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give the view a name.' }]}><Input maxLength={80} placeholder="For example: My denials over 30 days" /></Form.Item>
        {canShare && <Form.Item name="shared" valuePropName="checked"><Checkbox>Share with everyone in the agency</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}

const VIEWS = ['worklist', 'write-offs', 'overpayments'];

export function FollowUpPage() {
  const { can, object } = useMeta();
  const [params, setParams] = useSearchParams();
  const view = VIEWS.includes(params.get('view') ?? '') ? params.get('view')! : 'worklist';
  const tabKey = tabOf(params.get('type')).key;
  const itemId = params.get('item');
  const canWriteOffs = can('billing.write_off') || can('billing.post');
  const canOverpayments = can('overpayment_case.view') && Boolean(object('overpayment_case'));
  const pending = useBilling<{ requests: unknown[] }>(['write-offs-pending'], '/write-offs/pending', { enabled: canWriteOffs });
  const update = useCallback((changes: Record<string, string | null>) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
      return next;
    });
  }, [setParams]);

  if (!can('work_item.view')) return <NoAccess what="see denials and follow-up" />;
  const waiting = pending.data?.requests.length ?? 0;
  return (
    <BillingPage title="Denials and follow-up" about="Every rejected, denied, underpaid or unanswered claim, with its deadline, its owner and what was done." wide>
      {(canWriteOffs || canOverpayments) && (
        <Segmented
          className="bl-fu-views" value={view} onChange={(value) => update({ view: value === 'worklist' ? null : String(value), item: null })}
          options={[
            { value: 'worklist', label: 'Worklist' },
            ...(canWriteOffs ? [{ value: 'write-offs', label: waiting ? `Write-offs and refunds to approve (${waiting})` : 'Write-offs and refunds to approve' }] : []),
            ...(canOverpayments ? [{ value: 'overpayments', label: 'Overpayment cases' }] : []),
          ]}
        />
      )}
      {view === 'worklist' && <Worklist tabKey={tabKey} onTab={(key) => update({ type: key === 'open' ? null : key })} onOpen={(id) => update({ item: id })} />}
      {view === 'write-offs' && <WriteOffsQueue />}
      {view === 'overpayments' && <OverpaymentsQueue />}
      <FollowUpDrawer itemId={itemId} onClose={() => update({ item: null })} />
    </BillingPage>
  );
}
