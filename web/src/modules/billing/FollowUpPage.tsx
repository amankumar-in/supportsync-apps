// Denials and follow-up: what payers turned back, denied, underpaid or did not answer, split by kind. Follows the denial worklists of the leading
// claim products: rejections stand grouped by reason, so that claims with the same fault are put right together.
import { useMore } from '../../platform/more';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Form, Input, InputNumber, Select, type MenuProps, type TableProps } from 'antd';
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useAggregate, useRecords } from '../../lib/records';
import type { RecordRow, SavedView, Sort } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Cut, ListHead, ListSearch, Named, ViewSwitch } from '../../ui/ListBar';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page } from '../../ui/Page';
import { billingPost, useAll, useBillingRefresh } from './data';
import { AGE_BANDS, DEADLINES, inTab, isOpen, KEYS, logAction, patchItem, TAB_FILTERS, TABS, toFilters, type FilterKey, type FollowUpFilters, type FollowUpTab } from './followUpData';
import { NoteDialog } from './FollowUpWork';
import { RebillModal } from './Rebill';
import { RejectionList, useRejections } from './RejectionList';
import { AgeTag, count, deadlineInfo, DeadlineTag, errorText, FormDialog, label, LoadError, Money, MoreFilters, NoAccess, paths, PickTag, required, usePhone, usePickLabel, useListExport } from './shared';
import { followUpTodo } from './todo';
import type { Claim, WorkItem } from './types';
import { WriteOffMany } from './WriteOff';
import { PayerFilter, usePayers } from './payerFilter';

const EMPTY: Record<FollowUpTab, string> = { open: 'Nothing to follow up', rejection: 'No rejected claims', denial: 'No denials', underpayment: 'No underpayments', no_response: 'No claims without an answer', appealed: 'Nothing under appeal', closed: 'No closed items' };
/** Older links: the queues that now have a page of their own. */
const MOVED: Record<string, string> = { balances: paths.balances, 'write-offs': `${paths.balances}?tab=approve`, overpayments: paths.overpayments };
interface ViewState { tab: FollowUpTab; filters: FollowUpFilters; sort: string }

export function FollowUpPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const item = params.get('item'); const moved = MOVED[params.get('view') ?? ''];
  if (item) return <Navigate replace to={paths.followUpItem(item)} />;
  if (moved) return <Navigate replace to={moved} />;
  return can('work_item.view') ? <Worklist /> : <Page><NoAccess what="see denials and follow-up" /></Page>;
}

function Worklist() {
  const { can, meta, picklist } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient(); const refresh = useBillingRefresh(); const phone = usePhone(); const pick = usePickLabel(); const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? params.get('type') ?? ''; const tab: FollowUpTab = asked === 'resolved' ? 'closed' : TABS.includes(asked as FollowUpTab) ? (asked as FollowUpTab) : 'open'; const p = Object.fromEntries(KEYS.map((k) => [k, params.get(k)])) as FollowUpFilters;
  const [text, setText] = useState(params.get('q') ?? ''); const [q, setQ] = useState(text); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(50); const [chosen, setChosen] = useState<WorkItem[]>([]); const [ask, setAsk] = useState<'assign' | 'note' | 'write-off' | 'save' | null>(null); const [rebilling, setRebilling] = useState<Claim[] | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const update = (changes: Record<string, string | null | undefined>) => { setParams((now) => { const next = new URLSearchParams(now); next.delete('type'); for (const [k, v] of Object.entries({ tab, ...changes })) { if (v) next.set(k, v); else next.delete(k); } return next; }); setPage(1); setChosen([]); };
  const sortKey = params.get('sort') ?? (tab === 'closed' ? '-resolved_at' : 'deadline'); const down = sortKey.startsWith('-'); const sortField = sortKey.replace(/^-/, ''); const sort: Sort[] = [{ field: sortField, dir: down ? 'desc' : 'asc' }, { field: 'number', dir: 'asc' }];
  const payers = usePayers(); const canEdit = can('work_item.edit'); const grouped = tab === 'rejection' && can('claim.view'); // Opened from a figure elsewhere: exactly the items that it counts, with the way to all of them.
  const location = useLocation(); const linked = (location.state as { list?: { name: string; ids: string[] } } | null)?.list;
  const filters = [...TAB_FILTERS[tab], ...payers.filter(p.payer), ...toFilters(p), ...(linked ? [{ field: 'id', op: 'in' as const, value: linked.ids }] : [])]; const files = useListExport(); const listParams = { q: q || undefined, filters, sort };
  const more = useMore('follow-up', page, pageSize, listParams); const list = useRecords('work_item', { ...listParams, page: more.page, pageSize: more.size }, !grouped); const came = more.hold(list.data, list.error); const amounts = useAggregate('work_item', { q: q || undefined, filters, groupBy: [], sums: ['amount'] }, !grouped); const totals = useAggregate('work_item', { groupBy: ['type', 'status'] }); const rejections = useRejections(p.payer ?? null, q, can('claim.view')); const everyRejection = useRejections(null, '', can('claim.view'));
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] }, can('program.view'));
  const views = useQuery({ queryKey: ['views', 'work_item'], queryFn: () => api<{ views: SavedView[] }>('/api/o/work_item/views') }); const saved = (views.data?.views ?? []).filter((v) => ((v.config as { followUp?: ViewState }).followUp?.tab as string | undefined) && TABS.includes((v.config as { followUp: ViewState }).followUp.tab)); const viewing = saved.find((v) => v.id === params.get('view_id'));
  const rows = came.records as WorkItem[]; const total = came.total; const n = (t: FollowUpTab) => (totals.data?.rows ?? []).filter((r) => inTab(t, String(r.groups[0]), String(r.groups[1]))).reduce((s, r) => s + r.value, 0);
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

  // The view in front says what its items add up to. What every row would repeat (its state, whose it is) is left out.
  const summed = !grouped && total && amounts.data ? formatMoney(amounts.data.rows.reduce((s, r) => s + (r.sums?.amount ?? 0), 0)) : null;
  const same = (of: (r: WorkItem) => unknown) => rows.length > 1 && new Set(rows.map(of)).size === 1;
  const oneStatus = same((r) => r.status); const oneOwner = same((r) => r.assignee_id);
  const sorted = (field: string) => ({ sorter: true as const, sortOrder: sortField === field ? (down ? 'descend' as const : 'ascend' as const) : null, showSorterTooltip: false });
  const columns: NonNullable<TableProps<WorkItem>['columns']> = [
    { title: 'Member', key: 'member', render: (_, r) => <Named name={label(r, 'member_id', 'No member')} number={r.number} /> },
    { title: tab === 'closed' ? 'Payer’s reason' : 'What to do', key: 'reason', className: 'ls-wide', render: (_, r) => { const said = [r.payer_reason_codes, r.payer_reason_text].filter(Boolean).join(' '); const why = <Cut more={said || undefined}>{tab === 'closed' ? r.payer_reason_text ?? r.payer_reason_codes ?? 'None given' : followUpTodo(r)}</Cut>; return why; } },
    ...(tab === 'closed' ? [{ title: 'Outcome', key: 'outcome', render: (_: unknown, r: WorkItem) => String(r.outcome ?? '').replace(' · ', ', ') }, { title: 'Closed', key: 'resolved_at', ...sorted('resolved_at'), render: (_: unknown, r: WorkItem) => formatDate(r.resolved_at) }]
      : [{ title: tab === 'appealed' ? 'Next follow-up' : 'Deadline', key: tab === 'appealed' ? 'follow_up_on' : 'deadline', ...sorted(tab === 'appealed' ? 'follow_up_on' : 'deadline'), render: (_: unknown, r: WorkItem) => <DeadlineTag date={tab === 'appealed' || r.status === 'appealed' ? r.follow_up_on : r.deadline} warnDays={14} /> }, { title: 'Age', key: 'received_on', ...sorted('received_on'), render: (_: unknown, r: WorkItem) => <AgeTag since={r.received_on} /> }, ...(tab === 'appealed' || phone || oneStatus ? [] : [{ title: 'Status', key: 'status', render: (_: unknown, r: WorkItem) => <PickTag list="work_item_status" value={r.status} /> }])]),
    { title: 'Amount', key: 'amount', align: 'right', ...sorted('amount'), render: (_, r) => (phone ? <span className="bl-stated"><Money value={r.amount} strong /><small><PickTag list="work_item_status" value={r.status} /></small></span> : <Money value={r.amount} strong />) },
    ...(tab === 'open' || tab === 'closed' || tab === 'appealed' ? [{ title: 'Type', key: 'type', render: (_: unknown, r: WorkItem) => pick('work_item_type', r.type) }] : []),
    ...(oneOwner ? [] : [{ title: 'Assigned to', key: 'owner', render: (_: unknown, r: WorkItem) => label(r, 'assignee_id', 'Unassigned') }]), { title: 'Payer', key: 'payer', render: (_, r) => label(r, 'payer_id', '') }, { title: 'Claim', key: 'claim', render: (_, r) => label(r, 'claim_id', '') },
  ];
  const view = (t: FollowUpTab, name: string, late?: boolean) => ({ key: t, name, late, sum: t === tab ? summed : null, count: t === 'rejection' && can('claim.view') ? everyRejection.data?.claims : t === tab && list.data ? total : n(t) });
  const menu = [
    ...files('work_item', listParams, ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'payer_reason_text', 'root_cause', 'amount', 'received_on', 'deadline', 'assignee_id', 'follow_up_on', 'outcome', 'recovered'],
      ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'root_cause', 'amount', 'received_on', 'deadline', 'assignee_id']), ...(can('denial_playbook.view') ? [{ key: 'playbook', label: 'Playbook', onClick: () => navigate(paths.playbook) }] : []), { type: 'divider' as const },
    ...saved.map((v) => ({ key: v.id, label: `${v.name}${v.shared ? ' (shared)' : ''}`, onClick: () => show(v) })), ...(filtered && !viewing ? [{ key: 'save', label: 'Save this view', onClick: () => setAsk('save') }] : []), ...(viewing && (!viewing.shared || can('setup.customize')) ? [{ key: 'drop', danger: true, label: `Delete the view ${viewing.name}`, onClick: () => removeView(viewing) }] : []),
  ].filter((x, i, all) => !('type' in x) || i < all.length - 1) as NonNullable<MenuProps['items']>;
  const sum = chosen.reduce((s, r) => s + Number(r.amount ?? 0), 0);
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Denials and follow-up" about={[linked && 'As counted on Home', viewing?.name, phone && summed ? `${count(total, 'item')} · ${summed}` : null].filter(Boolean).join(' · ') || undefined} view={<ViewSwitch value={tab} onChange={(t) => update({ tab: t, sort: null, view_id: null })} views={[view('open', 'All open'), view('rejection', 'Rejections', true), view('denial', 'Denials', true), view('underpayment', 'Underpayments'), view('no_response', 'No answer'), view('appealed', 'Appealed'), view('closed', 'Closed')]} />} actions={<MoreActions items={menu} />}>
        <ListSearch what={grouped ? 'claims' : 'follow-up'} value={text} onChange={setText} />
        <MoreFilters active={mainOn + restOn}>{[...main, ...rest]}</MoreFilters>
        {p.claim && <Button icon={<Icon name="close" />} iconPlacement="end" className="ls-on" onClick={() => update({ claim: null })}>Claim {rows[0] ? label(rows[0], 'claim_id', '') : ''}</Button>}
        {filtered && <Button type="text" onClick={() => { setText(''); update(cleared); }}>Clear</Button>}
      </ListHead>
      {chosen.length > 0 && (
        <div className="ss-bulk-bar" role="region" aria-label="Actions for selected items">
          <b>{chosen.length} selected, {formatMoney(sum)}</b>
          {canEdit && <Button size="small" onClick={() => setAsk('assign')}>Assign</Button>}{canEdit && <Button size="small" onClick={() => setAsk('note')}>Add note</Button>}
          {tab !== 'closed' && (can('billing.correct') || can('billing.request_write_off')) && <Dropdown trigger={['click']} menu={{ items: [...(can('billing.correct') ? [{ key: 'rebill', label: 'Rebill', onClick: () => void rebill() }] : []), ...(can('billing.request_write_off') ? [{ key: 'off', label: 'Request write-off', onClick: () => setAsk('write-off') }] : [])] }}><Button size="small" loading={busy}>More steps<Icon name="down" size={12} /></Button></Dropdown>}
          <span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setChosen([])}>Clear</Button>
        </div>
      )}
      {grouped ? <RejectionList query={rejections} filtered={filtered} /> : list.error && !came.failed ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load follow-up" /> : (
        <DataTable<WorkItem> className={phone ? 'bl-claims' : undefined} when={(r) => { const due = r.status === 'appealed' ? r.follow_up_on : r.deadline; const tone = due && tab !== 'closed' ? deadlineInfo(due, 14).tone : 'none'; return tone === 'late' || tone === 'warn' ? <DeadlineTag date={due} warnDays={14} /> : label(r, 'claim_id', ''); }} rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }} opens={{ to: (r) => paths.followUpItem(r.id) }} cards={[tab === 'closed' ? 'Payer’s reason' : 'What to do', tab === 'closed' ? 'Outcome' : tab === 'appealed' ? 'Next follow-up' : 'Deadline', 'Amount']}
          onChange={(_, __, s, extra) => { if (extra.action !== 'sort' || Array.isArray(s)) return; update({ sort: s.order ? `${s.order === 'descend' ? '-' : ''}${String(s.columnKey)}` : null }); }}
          rowSelection={canEdit || can('billing.correct') || can('billing.request_write_off') ? { selectedRowKeys: chosen.map((r) => r.id), preserveSelectedRowKeys: true, onChange: (_, picked) => setChosen(picked.filter(Boolean)), getCheckboxProps: (r) => ({ 'aria-label': `Select ${r.number}` }) as unknown as Record<string, unknown> } : undefined}
          locale={{ emptyText: <Nothing title={filtered ? 'Nothing found' : EMPTY[tab]} /> }}
          pagination={{ more: more.pager(came.failed, () => void list.refetch()), current: more.page, pageSize: more.size, total, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], hideOnSinglePage: total <= 25, onChange: (at, size) => { setPage(size === pageSize ? at : 1); setPageSize(size); }, showTotal: (k) => count(k, 'item') }} />
      )}
      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setChosen([])} />
      {ask === 'assign' && <FormDialog<{ user: string }> title={`Assign ${count(chosen.length, 'item')}`} ok="Assign" onClose={() => setAsk(null)} onSave={(v) => each((x) => patchItem(x.id, { assignee_id: v.user }), 'Assigned')}><Form.Item name="user" label="Assign to" rules={[required('Assign to')]}><UserInput /></Form.Item></FormDialog>}
      {ask === 'note' && <NoteDialog n={chosen.length} onClose={() => setAsk(null)} onRun={(action, words) => each((x) => logAction(x, meta.user.name, action, words), 'Note added')} />}
      {ask === 'write-off' && <WriteOffMany n={chosen.length} total={sum} onClose={() => setAsk(null)} onRun={(reason, notes) => each(async (x) => { if (!isOpen(x)) throw new Error('A closed item has nothing to write off.'); await billingPost('/write-offs', { ...(x.service_line_id ? { serviceLineId: x.service_line_id } : { claimId: x.claim_id }), reason, notes }); if (canEdit) await logAction(x, meta.user.name, 'note', `Requested a write-off (${pick('write_off_reason', reason)}): ${notes}`); }, 'Write-off requested')} />}
      {ask === 'save' && <FormDialog<{ name: string; shared?: boolean }> title="Save this view" ok="Save view" onClose={() => setAsk(null)} onSave={async (v) => { const state: ViewState = { tab, filters: Object.fromEntries(KEYS.filter((k) => p[k]).map((k) => [k, p[k]])), sort: sortKey }; await api('/api/o/work_item/views', { json: { name: v.name.trim(), shared: Boolean(v.shared), config: { followUp: state, filters, sort } } }); await client.invalidateQueries({ queryKey: ['views', 'work_item'] }); message.success('View saved'); }}>
        <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} /></Form.Item>{can('setup.customize') && <Form.Item name="shared" valuePropName="checked"><Checkbox>Everyone at the agency sees it</Checkbox></Form.Item>}
      </FormDialog>}
    </Page>
  );
}
