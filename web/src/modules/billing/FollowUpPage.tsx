// Denials and follow-up: what payers turned back, denied, underpaid or did not answer, split by kind. Follows the denial worklists of the leading
// claim products: rejections stand grouped by reason, so that claims with the same fault are put right together.
import { withQuery, type ViewDef } from '../../platform/Views';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Form, Input, InputNumber, Select, type MenuProps, type TableProps } from 'antd';
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useAggregate, useRecords } from '../../lib/records';
import type { RecordRow, SavedView, Sort } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page } from '../../ui/Page';
import { billingPost, useAll, useBillingRefresh } from './data';
import { AGE_BANDS, DEADLINES, inTab, isOpen, KEYS, logAction, patchItem, TAB_FILTERS, TABS, toFilters, type FilterKey, type FollowUpFilters, type FollowUpTab } from './followUpData';
import { NoteDialog } from './FollowUpWork';
import { BillFrame, States } from './PaymentsFrame';
import { Playbook } from './PlaybookPage';
import { RebillModal } from './Rebill';
import { RejectionList, useRejections } from './RejectionList';
import { AgeTag, count, DeadlineTag, errorText, FormDialog, label, LoadError, Money, MoreFilters, NoAccess, paths, PickTag, required, usePhone, usePickLabel, useListExport, Who } from './shared';
import type { Claim, WorkItem } from './types';
import { WriteOffMany } from './WriteOff';
import { PayerFilter, usePayers } from './payerFilter';

const EMPTY: Record<FollowUpTab, string> = { open: 'Nothing to follow up', rejection: 'No rejected claims', denial: 'No denials', underpayment: 'No underpayments', no_response: 'No claims without an answer', appealed: 'Nothing under appeal', closed: 'No closed items' };
/** Older links: the queues that now have a page of their own. */
const MOVED: Record<string, string> = { balances: paths.balances, 'write-offs': withQuery(paths.balances, 'tab=approve'), overpayments: paths.overpayments };
interface ViewState { tab: FollowUpTab; filters: FollowUpFilters; sort: string }

export function FollowUpPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const item = params.get('item'); const moved = MOVED[params.get('view') ?? ''];
  if (item) return <Navigate replace to={paths.followUpItem(item)} />;
  if (moved) return <Navigate replace to={moved} />;
  if (params.get('tab') === 'playbook') return <Navigate replace to="/billing/follow-up?view=playbook" />;
  // Who may read the playbook and not the worklist sees the playbook alone, as on its old page.
  return can('work_item.view') ? <Worklist /> : can('denial_playbook.view') ? <BillFrame title="Playbook"><Playbook /></BillFrame> : <Page><NoAccess what="see denials and follow-up" /></Page>;
}

/** The work, and what the agency does about each reason. */
const FOLLOW_VIEWS: Array<ViewDef<'worklist' | 'playbook'>> = [{ key: 'worklist', label: 'Denials and follow-up', may: 'work_item.view' }, { key: 'playbook', label: 'Playbook', may: 'denial_playbook.view' }];
function Worklist() {
  const { can, meta, picklist } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const refresh = useBillingRefresh(); const phone = usePhone(); const pick = usePickLabel(); const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? params.get('type') ?? ''; const book = params.get('view') === 'playbook' && can('denial_playbook.view'); const tab: FollowUpTab = asked === 'resolved' ? 'closed' : TABS.includes(asked as FollowUpTab) ? (asked as FollowUpTab) : 'open'; const p = Object.fromEntries(KEYS.map((k) => [k, params.get(k)])) as FollowUpFilters;
  const [text, setText] = useState(params.get('q') ?? ''); const [q, setQ] = useState(text); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(50); const [chosen, setChosen] = useState<WorkItem[]>([]); const [ask, setAsk] = useState<'assign' | 'note' | 'write-off' | 'save' | null>(null); const [rebilling, setRebilling] = useState<Claim[] | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const update = (changes: Record<string, string | null | undefined>) => { setParams((now) => { const next = new URLSearchParams(now); next.delete('type'); for (const [k, v] of Object.entries({ tab, ...changes })) { if (v) next.set(k, v); else next.delete(k); } return next; }); setPage(1); setChosen([]); };
  const sortKey = params.get('sort') ?? (tab === 'closed' ? '-resolved_at' : 'deadline'); const down = sortKey.startsWith('-'); const sortField = sortKey.replace(/^-/, ''); const sort: Sort[] = [{ field: sortField, dir: down ? 'desc' : 'asc' }, { field: 'number', dir: 'asc' }];
  const payers = usePayers(); const canEdit = can('work_item.edit'); const grouped = tab === 'rejection' && can('claim.view'); const filters = [...TAB_FILTERS[tab], ...payers.filter(p.payer), ...toFilters(p)]; const files = useListExport(); const listParams = { q: q || undefined, filters, sort };
  const list = useRecords('work_item', { ...listParams, page, pageSize }, !grouped); const totals = useAggregate('work_item', { groupBy: ['type', 'status'], ...(can('rate.view') ? { sums: ['amount'] } : {}) }); const rejections = useRejections(p.payer ?? null, q, can('claim.view')); const everyRejection = useRejections(null, '', can('claim.view'));
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] }, can('program.view'));
  const views = useQuery({ queryKey: ['views', 'work_item'], queryFn: () => api<{ views: SavedView[] }>('/api/o/work_item/views') }); const saved = (views.data?.views ?? []).filter((v) => ((v.config as { followUp?: ViewState }).followUp?.tab as string | undefined) && TABS.includes((v.config as { followUp: ViewState }).followUp.tab)); const viewing = saved.find((v) => v.id === params.get('view_id'));
  const rows = (list.data?.records ?? []) as WorkItem[]; const total = list.data?.total ?? 0; const n = (t: FollowUpTab) => (totals.data?.rows ?? []).filter((r) => inTab(t, String(r.groups[0]), String(r.groups[1]))).reduce((s, r) => s + r.value, 0);
  const cleared = { ...Object.fromEntries(KEYS.map((k) => [k, null])), q: null, view_id: null };

  const work = async (run: () => Promise<unknown>) => { setBusy(true); try { await run(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  /** One step on every chosen item. What could not be done is said with its reason and stays chosen. */
  const each = async (step: (item: WorkItem) => Promise<unknown>, done: string) => {
    const left: WorkItem[] = []; let why = ''; for (const item of chosen) { try { await step(item); } catch (e) { left.push(item); why ||= errorText(e); } }
    refresh(); setChosen(left); if (left.length < chosen.length) message.success(`${done} on ${count(chosen.length - left.length, 'item')}`); if (left.length) throw new Error(`${count(left.length, 'item')} not changed. ${why}`);
  };
  const rebill = () => work(async () => { const ids = [...new Set(chosen.map((c) => c.claim_id).filter(Boolean))].slice(0, 100); setRebilling(await Promise.all(ids.map((id) => api<Claim>(`/api/o/claim/${id}`)))); });
  const show = (v: SavedView) => { const s = (v.config as { followUp: ViewState }).followUp; setText(''); update({ ...cleared, ...s.filters, tab: s.tab, sort: s.sort, view_id: v.id }); };
  const removeView = (v: SavedView) => modal.confirm({ title: `Delete the view ${v.name}?`, content: 'Everybody it is shared with loses it. The records stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => work(async () => { await api(`/api/views/${v.id}`, { method: 'DELETE' }); await client.invalidateQueries({ queryKey: ['views', 'work_item'] }); update({ view_id: null }); }) });

  const named = (o: { data?: RecordRow[] }) => (o.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const people = meta.people.filter((x) => x.status === 'active').map((x) => ({ value: x.id, label: x.name })); const causes = (picklist('denial_root_cause')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const one = (key: FilterKey, name: string, options: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} onChange={(v?: string) => update({ [key]: v ?? null })} showSearch={searchBox(options.length)} options={options} />;
  const main = [<PayerFilter key="payer" value={p.payer} onChange={(v) => update({ payer: v })} />, ...(grouped ? [] : [one('owner', 'Assigned to', [{ value: 'me', label: 'Me' }, { value: 'none', label: 'Unassigned' }, ...people.filter((x) => x.value !== meta.user.id)])])];
  const rest = grouped ? [] : [one('deadline', 'Deadline', DEADLINES), one('age', 'Age', AGE_BANDS.map((b) => ({ value: b.value, label: b.label }))), one('cause', 'Root cause', causes), one('program', 'Program', named(programs)), one('staff', 'Rendering provider', people),
    <Input key="reason" allowClear placeholder="Reason code, such as 197" aria-label="Reason code" defaultValue={p.reason ?? ''} onPressEnter={(e) => update({ reason: e.currentTarget.value.trim() || null })} onBlur={(e) => { if (e.target.value.trim() !== (p.reason ?? '')) update({ reason: e.target.value.trim() || null }); }} />,
    <InputNumber key="amount" className="ss-full" min={0} precision={2} prefix="$" placeholder="Amount at least" aria-label="Amount at least" value={p.amount ? Number(p.amount) : null} onChange={(v) => update({ amount: v ? String(v) : null })} />];
  const mainOn = [p.payer, !grouped && p.owner].filter(Boolean).length; const restOn = grouped ? 0 : [p.deadline, p.age, p.cause, p.program, p.staff, p.reason].filter(Boolean).length; const filtered = Boolean(q || mainOn || restOn || p.claim);

  const sorted = (field: string) => ({ sorter: true as const, sortOrder: sortField === field ? (down ? 'descend' as const : 'ascend' as const) : null, showSorterTooltip: false });
  const columns: NonNullable<TableProps<WorkItem>['columns']> = [
    { title: 'Member', key: 'member', render: (_, r) => <Who name={label(r, 'member_id', 'No member')} under={[tab === 'open' || tab === 'closed' || tab === 'appealed' ? pick('work_item_type', r.type) : null, (rows.some((o) => o !== r && o.claim_id && o.claim_id === r.claim_id) && label(r, 'service_line_id', '').split(' ')[0]) || label(r, 'claim_id', '') || r.number].filter(Boolean).join(' · ')} /> }, { title: 'Payer', key: 'payer', render: (_, r) => <span className="bl-payer">{label(r, 'payer_id', '')}</span> },
    { title: 'Payer’s reason', key: 'reason', className: 'ls-wide', render: (_, r) => <span className="bl-needs">{r.payer_reason_text ?? r.payer_reason_codes ?? 'None given'}</span> },
    ...(tab === 'closed' ? [{ title: 'Outcome', key: 'outcome', render: (_: unknown, r: WorkItem) => String(r.outcome ?? '').replace(' · ', ', ') }, { title: 'Closed', key: 'resolved_at', ...sorted('resolved_at'), render: (_: unknown, r: WorkItem) => formatDate(r.resolved_at) }]
      : [{ title: tab === 'appealed' ? 'Next follow-up' : 'Deadline', key: tab === 'appealed' ? 'follow_up_on' : 'deadline', ...sorted(tab === 'appealed' ? 'follow_up_on' : 'deadline'), render: (_: unknown, r: WorkItem) => <DeadlineTag date={tab === 'appealed' || r.status === 'appealed' ? r.follow_up_on : r.deadline} warnDays={14} /> }, { title: 'Age', key: 'received_on', ...sorted('received_on'), render: (_: unknown, r: WorkItem) => <AgeTag since={r.received_on} /> }, ...(tab === 'appealed' || rows.every((r) => r.status === 'open') ? [] : [{ title: 'Status', key: 'status', render: (_: unknown, r: WorkItem) => <PickTag list="work_item_status" value={r.status} /> }])]),
    { title: 'Assigned to', key: 'owner', render: (_, r) => label(r, 'assignee_id', 'Unassigned') }, { title: 'Amount', key: 'amount', align: 'right', ...sorted('amount'), render: (_, r) => <Money value={r.amount} strong /> },
  ];
  const seesMoney = can('rate.view'); const worth = (t: FollowUpTab) => (!seesMoney ? null : t === 'rejection' && can('claim.view') ? Number(everyRejection.data?.amount ?? 0) : (totals.data?.rows ?? []).filter((r) => inTab(t, String(r.groups[0]), String(r.groups[1]))).reduce((s, r) => s + Number(r.sums?.amount ?? 0), 0));
  const stateOf = (t: FollowUpTab, words: string, late?: boolean) => ({ value: t, label: words, late, sum: worth(t), count: t === 'rejection' && can('claim.view') ? everyRejection.data?.claims ?? 0 : n(t) });
  const menu = [
    ...files('work_item', listParams, ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'payer_reason_text', 'root_cause', 'amount', 'received_on', 'deadline', 'assignee_id', 'follow_up_on', 'outcome', 'recovered'],
      ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'root_cause', 'amount', 'received_on', 'deadline', 'assignee_id']), { type: 'divider' as const },
    ...saved.map((v) => ({ key: v.id, label: `${v.name}${v.shared ? ' (shared)' : ''}`, onClick: () => show(v) })), ...(filtered && !viewing ? [{ key: 'save', label: 'Save this view', onClick: () => setAsk('save') }] : []), ...(viewing && (!viewing.shared || can('setup.customize')) ? [{ key: 'drop', danger: true, label: `Delete the view ${viewing.name}`, onClick: () => removeView(viewing) }] : []),
  ].filter((x, i, all) => !('type' in x) || i < all.length - 1) as NonNullable<MenuProps['items']>;
  const sum = chosen.reduce((s, r) => s + Number(r.amount ?? 0), 0);
  return (
    <BillFrame title="Denials and follow-up" views={FOLLOW_VIEWS} about={book ? undefined : viewing?.name} actions={!book && <MoreActions items={menu} />}>
      {book ? null : <States<FollowUpTab> value={tab} go={(t) => update({ tab: t, sort: null, view_id: null })} options={[stateOf('open', 'All open'), stateOf('rejection', 'Rejections', true), stateOf('denial', 'Denials', true), stateOf('underpayment', 'Underpayments'), stateOf('no_response', 'No answer'), stateOf('appealed', 'Appealed'), { value: 'closed', label: 'Closed' }]} />}
      {book ? <Playbook /> : <>
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder={grouped ? 'Search claims' : 'Search follow-up'} aria-label={grouped ? 'Search claims' : 'Search follow-up'} value={text} onChange={(e) => setText(e.target.value)} />
        {phone ? <MoreFilters active={mainOn + restOn}>{[...main, ...rest]}</MoreFilters> : <>{main}{rest.length > 0 && <MoreFilters active={restOn}>{rest}</MoreFilters>}</>}
        <span className="ls-sort-slot" />
        {p.claim && <Button icon={<Icon name="close" />} iconPlacement="end" className="ls-on" onClick={() => update({ claim: null })}>Claim {rows[0] ? label(rows[0], 'claim_id', '') : ''}</Button>}
        {filtered && <Button type="text" onClick={() => { setText(''); update(cleared); }}>Clear</Button>}
      </div>
      {chosen.length > 0 && (
        <div className="ss-bulk-bar" role="region" aria-label="Actions for selected items">
          <b>{chosen.length} selected, {formatMoney(sum)}</b>
          {canEdit && <Button size="small" onClick={() => setAsk('assign')}>Assign</Button>}{canEdit && <Button size="small" onClick={() => setAsk('note')}>Add note</Button>}
          {tab !== 'closed' && (can('billing.correct') || can('billing.request_write_off')) && <Dropdown trigger={['click']} menu={{ items: [...(can('billing.correct') ? [{ key: 'rebill', label: 'Rebill', onClick: () => void rebill() }] : []), ...(can('billing.request_write_off') ? [{ key: 'off', label: 'Request write-off', onClick: () => setAsk('write-off') }] : [])] }}><Button size="small" loading={busy}>More steps<Icon name="down" size={12} /></Button></Dropdown>}
          <span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setChosen([])}>Clear</Button>
        </div>
      )}
      {grouped ? <RejectionList query={rejections} filtered={filtered} /> : list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load follow-up" /> : (
        <DataTable<WorkItem> rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }} opens={{ to: (r) => paths.followUpItem(r.id) }} cards={['Payer’s reason', tab === 'closed' ? 'Outcome' : tab === 'appealed' ? 'Next follow-up' : 'Deadline', 'Amount']}
          onChange={(_, __, s, extra) => { if (extra.action !== 'sort' || Array.isArray(s)) return; update({ sort: s.order ? `${s.order === 'descend' ? '-' : ''}${String(s.columnKey)}` : null }); }}
          rowSelection={canEdit || can('billing.correct') || can('billing.request_write_off') ? { selectedRowKeys: chosen.map((r) => r.id), preserveSelectedRowKeys: true, onChange: (_, picked) => setChosen(picked.filter(Boolean)), getCheckboxProps: (r) => ({ 'aria-label': `Select ${r.number}` }) as unknown as Record<string, unknown> } : undefined}
          locale={{ emptyText: <Nothing sign={filtered ? 'search' : 'check'} title={filtered ? 'Nothing found' : EMPTY[tab]} /> }}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], hideOnSinglePage: total <= 25, onChange: (at, size) => { setPage(size === pageSize ? at : 1); setPageSize(size); }, showTotal: (k) => count(k, 'item') }} />
      )}
      </>}
      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setChosen([])} />
      {ask === 'assign' && <FormDialog<{ user: string }> title={`Assign ${count(chosen.length, 'item')}`} ok="Assign" onClose={() => setAsk(null)} onSave={(v) => each((x) => patchItem(x.id, { assignee_id: v.user }), 'Assigned')}><Form.Item name="user" label="Assign to" rules={[required('Assign to')]}><UserInput /></Form.Item></FormDialog>}
      {ask === 'note' && <NoteDialog n={chosen.length} onClose={() => setAsk(null)} onRun={(action, words) => each((x) => logAction(x, meta.user.name, action, words), 'Note added')} />}
      {ask === 'write-off' && <WriteOffMany n={chosen.length} total={sum} onClose={() => setAsk(null)} onRun={(reason, notes) => each(async (x) => { if (!isOpen(x)) throw new Error('A closed item has nothing to write off.'); await billingPost('/write-offs', { ...(x.service_line_id ? { serviceLineId: x.service_line_id } : { claimId: x.claim_id }), reason, notes }); if (canEdit) await logAction(x, meta.user.name, 'note', `Requested a write-off (${pick('write_off_reason', reason)}): ${notes}`); }, 'Write-off requested')} />}
      {ask === 'save' && <FormDialog<{ name: string; shared?: boolean }> title="Save this view" ok="Save view" onClose={() => setAsk(null)} onSave={async (v) => { const state: ViewState = { tab, filters: Object.fromEntries(KEYS.filter((k) => p[k]).map((k) => [k, p[k]])), sort: sortKey }; await api('/api/o/work_item/views', { json: { name: v.name.trim(), shared: Boolean(v.shared), config: { followUp: state, filters, sort } } }); await client.invalidateQueries({ queryKey: ['views', 'work_item'] }); message.success('View saved'); }}>
        <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} /></Form.Item>{can('setup.customize') && <Form.Item name="shared" valuePropName="checked"><Checkbox>Everyone at the agency sees it</Checkbox></Form.Item>}
      </FormDialog>}
    </BillFrame>
  );
}
