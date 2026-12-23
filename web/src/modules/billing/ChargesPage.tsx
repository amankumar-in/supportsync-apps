// Charges: the charge review queue. Ready, held, reported-only and the rest, with filters, bulk actions and claim building.
import { DownloadOutlined, FileAddOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Checkbox, Input, Modal, Select, Space, Tabs, Tooltip, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate, agencyToday, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { ChargeBatches } from './ChargeBatches';
import { UnbilledEligibilityButton } from './UnbilledEligibility';
import { ChargeDrawer, ChargeFindings, NewChargeDrawer, nonBillableRequest, openFindings, VerdictTag } from './chargeShared';
import { billingPost, listAll, useAll, useBillingRefresh, useQueue, useSettings } from './data';
import { BillingPage, codeText, count, DeadlineTag, errorText, label, LoadError, Money, NoAccess, FilterFold, NothingHere, paths, PickTag, ReasonModal, saveCsv, usePhone, usePickLabel, type ReasonRequest } from './shared';
import type { RecordRow } from '../../lib/types';
import type { Charge } from './types';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';
import { DATE_FORMATS } from '../../lib/dates-input';

type Show = 'ready' | 'held' | 'encounter_only' | 'deadline' | 'on_claim' | 'non_billable' | 'billed' | 'all' | 'batches';
const SHOWS: Show[] = ['ready', 'held', 'encounter_only', 'deadline', 'on_claim', 'non_billable', 'billed', 'all', 'batches'];
const EMPTY: Record<Show, string> = {
  ready: 'No ready charges',
  held: 'No charges on hold',
  encounter_only: 'No reported-only charges',
  deadline: 'No charges near the timely filing limit',
  on_claim: 'No charges on claims',
  non_billable: 'No non-billable charges',
  billed: 'No paid, denied, or written-off charges',
  all: 'No charges',
  batches: '',
};

function presetFilters(show: Show, warnDays: number): Filter[] {
  switch (show) {
    case 'ready': return [{ field: 'status', op: 'eq', value: 'ready' }, { field: 'claim_id', op: 'is_empty' }];
    case 'held': return [{ field: 'status', op: 'eq', value: 'held' }];
    case 'encounter_only': return [{ field: 'status', op: 'eq', value: 'encounter_only' }, { field: 'claim_id', op: 'is_empty' }];
    case 'deadline': return [{ field: 'status', op: 'in', value: ['ready', 'held', 'encounter_only'] }, { field: 'claim_id', op: 'is_empty' }, { field: 'filing_deadline', op: 'lte', value: agencyDay().add(warnDays, 'day').format('YYYY-MM-DD') }];
    case 'on_claim': return [{ field: 'status', op: 'eq', value: 'on_claim' }];
    case 'non_billable': return [{ field: 'status', op: 'eq', value: 'non_billable' }];
    case 'billed': return [{ field: 'status', op: 'in', value: ['paid', 'denied', 'written_off'] }];
    default: return [];
  }
}

interface BuildResult { claims: Array<RecordRow & { number: string; status: string; scrub_passed: boolean | null; scrub_results?: { warnings: unknown[] } | null; total_charge: number | null }>; skipped: Array<{ line: string; reason: string }> }

/** Everything a held charge still needs, not only the first thing: two lines in the row, the rest one hover away. */
function HoldNeeds({ messages, fallback }: { messages: string[]; fallback: string }) {
  if (!messages.length) return <span className="bl-hold-cell">{fallback}</span>;
  const shown = messages.slice(0, 2);
  const more = messages.slice(2);
  return (
    <span className="bl-hold-cell">
      {messages.length > 1 && <Typography.Text strong>{messages.length} items: </Typography.Text>}
      {shown.join(' ')}
      {more.length > 0 && <Tooltip title={<ul className="bl-hold-more">{more.map((m) => <li key={m}>{m}</li>)}</ul>}> <Typography.Link>+{more.length} more</Typography.Link></Tooltip>}
    </span>
  );
}

export function ChargesPage() {
  const opens: RowOpens<Charge> = { run: (r) => openCharge(r.id), to: (r) => `${paths.charges}?charge=${r.id}` };
  const rowOpens = useRowOpens<Charge>();
  const card = (r: Charge, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const { can, picklist, meta } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const phone = usePhone();
  const pick = usePickLabel();
  const refresh = useBillingRefresh();
  const [params, setParams] = useSearchParams();
  const settings = useSettings();
  const warnDays = settings.data?.settings.filingWarnDays ?? 30;
  const status = params.get('status');
  // Older links say ?status=held; ?show= is the tab name.
  const asked = params.get('show') ?? status;
  const show: Show = SHOWS.includes(asked as Show) ? (asked as Show) : 'ready';
  const [search, setSearch] = useState('');
  const memberId = params.get('member') ?? undefined;
  const payerId = params.get('payer') ?? undefined;
  const programId = params.get('program') ?? undefined;
  const staffId = params.get('staff') ?? undefined;
  const hold = params.get('hold') ?? undefined;
  const authorizationId = params.get('authorization') ?? undefined;
  const batchId = params.get('batch') ?? undefined;
  const from = params.get('from'); const to = params.get('to');
  const chargeId = params.get('charge');
  const statusFilter = show === 'all' || show === 'billed' ? params.get('state') ?? undefined : undefined;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [adding, setAdding] = useState(params.get('add') === '1');
  const [built, setBuilt] = useState<BuildResult | null>(null);
  const canView = can('service_line.view');
  const canEdit = can('service_line.edit');
  const canBuild = can('claim.create');

  const update = (changes: Record<string, string | null | undefined>) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) { if (value === null || value === undefined || value === '') next.delete(key); else next.set(key, value); }
    return next;
  });
  const filters = useMemo<Filter[]>(() => [
    ...presetFilters(show, warnDays),
    ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : []),
    ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : []),
    ...(programId ? [{ field: 'program_id', op: 'eq' as const, value: programId }] : []),
    ...(staffId ? [{ field: 'rendering_user_id', op: 'eq' as const, value: staffId }] : []),
    ...(authorizationId ? [{ field: 'authorization_id', op: 'eq' as const, value: authorizationId }] : []),
    ...(batchId ? [{ field: 'charge_batch_id', op: 'eq' as const, value: batchId }] : []),
    ...(hold ? [{ field: 'hold_reasons', op: 'contains' as const, value: hold }] : []),
    ...(from && to ? [{ field: 'service_date', op: 'between' as const, value: [from, to] }] : []),
    ...(statusFilter ? [{ field: 'status', op: 'eq' as const, value: statusFilter }] : []),
  ], [batchId, statusFilter, show, warnDays, memberId, payerId, programId, staffId, authorizationId, hold, from, to]);
  const listParams = { q: search || undefined, filters, sort: [{ field: 'service_date', dir: (show === 'deadline' ? 'asc' : 'desc') as 'asc' | 'desc' }, { field: 'number', dir: 'desc' as const }] };
  const list = useRecords('service_line', { ...listParams, page, pageSize }, canView);
  const queue = useQueue(canView);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, canView);
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] }, canView);
  const nonBillableCount = useRecords('service_line', { filters: presetFilters('non_billable', warnDays), pageSize: 1 }, canView);

  if (!canView) return <BillingPage title="Charges"><NoAccess what="see charges" /></BillingPage>;

  const rows = (list.data?.records ?? []) as Charge[];
  const selectedRows = rows.filter((r) => selected.includes(r.id));
  const filtered = Boolean(statusFilter || search || memberId || payerId || programId || staffId || hold || authorizationId || (from && to));
  const resetPage = () => { setPage(1); setSelected([]); };
  const c = queue.data?.charges;

  const buildClaims = async (ids: string[]) => {
    setBusy('build');
    try {
      const result = await billingPost<BuildResult>('/claims/build', { lineIds: ids });
      refresh(); setSelected([]);
      if (!result.claims.length) { message.warning(result.skipped[0]?.reason ?? 'No claims created.'); return; }
      setBuilt(result);
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const buildAllReady = () => modal.confirm({
    title: 'Create claims from all ready charges?', okText: 'Create claims',
    content: `Groups every ready charge${payerId ? ' for the selected payer' : ''}${programId ? ' and program' : ''} into draft claims by the contract grouping rule. Nothing is submitted until a person approves each claim.`,
    onOk: async () => {
      try {
        const result = await billingPost<BuildResult>('/claims/build', { ...(payerId ? { payerId } : {}), ...(programId ? { programId } : {}), ...(memberId ? { memberId } : {}) });
        refresh();
        if (!result.claims.length) message.info(result.skipped[0]?.reason ?? 'No ready charges.'); else setBuilt(result);
      } catch (e) { message.error(errorText(e)); }
    },
  });
  const recheck = async (ids: string[]) => {
    setBusy('recheck');
    try {
      let ok = 0; let held = 0;
      for (const id of ids) { const { charge } = await billingPost<{ charge: Charge }>(`/charges/${id}/recheck`); ok += 1; if (charge.status === 'held') held += 1; }
      message.success(`${count(ok, 'charge')} rechecked · ${held ? `${held} on hold` : 'None on hold'}`);
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const recheckAllHeld = async () => {
    setBusy('recheck-all');
    try {
      const r = await billingPost<{ checked: number; ready: number; held: number }>('/charges/recheck', { status: 'held', ...(payerId ? { payerId } : {}), ...(memberId ? { memberId } : {}) });
      message.success(`${count(r.checked, 'held charge')} rechecked · ${r.ready} ready · ${r.held} on hold`);
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };

  const exportCsv = async () => {
    setBusy('export');
    try {
      const all = await listAll<Charge>('service_line', listParams, 10000);
      saveCsv(`charges-${agencyToday()}.csv`,
        ['Charge', 'Date of service', 'Member', 'Procedure code', 'Modifiers', 'Units', 'Minutes', 'Diagnoses', 'Place of service', 'Rendering provider', 'Payer', 'Program', 'Authorization', 'Charge amount', 'Expected', 'Paid', 'Balance', 'Status', 'Hold reason', 'Scrub result', 'Filing deadline', 'Claim'],
        all.map((r) => [r.number, r.service_date, label(r, 'member_id', ''), r.service_code ?? r.revenue_code, [r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4].filter(Boolean).join(' '), r.units, r.minutes, [r.diagnosis_1, r.diagnosis_2, r.diagnosis_3, r.diagnosis_4].filter(Boolean).join(' '), r.place_of_service, label(r, 'rendering_user_id', ''), label(r, 'payer_id', ''), label(r, 'program_id', ''), label(r, 'authorization_id', ''), r.charge, r.expected, r.paid, r.balance, pick('line_status', r.status), pick('hold_reason', r.hold_reason), r.check_status, r.filing_deadline, label(r, 'claim_id', '')]));
      message.success(`Exported ${count(all.length, 'charge')}`);
    } catch (e) { message.error(errorText(e, 'Export failed.')); }
    finally { setBusy(null); }
  };

  const openCharge = (id: string | null) => update({ charge: id });
  const buildable = selectedRows.filter((r) => ['ready', 'encounter_only'].includes(r.status) && !r.claim_id);
  const open = selectedRows.filter((r) => ['ready', 'held', 'encounter_only'].includes(r.status) && !r.claim_id);

  const columns: ColumnsType<Charge> = [
    { title: 'Charge', key: 'number', fixed: 'left', render: (_, r) => <a className="ss-row-link" onClick={() => openCharge(r.id)}>{r.number}</a> },
    { title: 'Date of service', key: 'date', render: (_, r) => <span className="bl-nowrap">{formatDate(r.service_date)}</span> },
    { title: 'Member', key: 'member', render: (_, r) => <Link to={paths.record('member', r.member_id)}>{label(r, 'member_id')}</Link> },
    { title: 'Code', key: 'code', render: (_, r) => <span className="bl-code bl-nowrap">{codeText(r) || '—'}</span> },
    { title: 'Units', key: 'units', align: 'right', render: (_, r) => r.units },
    { title: 'Rendering provider', key: 'staff', render: (_, r) => label(r, 'rendering_user_id') },
    { title: 'Payer', key: 'payer', render: (_, r) => label(r, 'payer_id', 'No payer') },
    { title: 'Charge amount', key: 'charge', align: 'right', render: (_, r) => <Money value={r.charge} /> },
    ...(['on_claim', 'billed', 'all'].includes(show) ? [{ title: 'Balance', key: 'balance', align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r.balance} strong /> }] : []),
    { title: 'Status', key: 'status', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
    { title: show === 'held' ? 'Required fixes' : 'Scrub', key: 'checks', render: (_, r) => (r.status === 'held'
      ? <HoldNeeds messages={openFindings(r).filter((f) => f.level === 'hold' || f.level === 'refuse').map((f) => f.message)} fallback={pick('hold_reason', r.hold_reason) ?? r.hold_detail ?? ''} />
      : <VerdictTag verdict={r.check_status} />) },
    ...(['on_claim', 'billed', 'non_billable'].includes(show) ? [] : [{ title: 'Filing deadline', key: 'deadline', render: (_: unknown, r: Charge) => (r.claim_id || !['ready', 'held', 'encounter_only'].includes(r.status) ? <span className="ss-empty">—</span> : <DeadlineTag date={r.filing_deadline} warnDays={warnDays} />) }]),
    ...(['on_claim', 'billed', 'all'].includes(show) ? [{ title: 'Claim', key: 'claim', render: (_: unknown, r: Charge) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Open')}</Link> : <span className="ss-empty">—</span>) }] : []),
  ];

  // On the hold list, what each charge needs comes right after its code, so it is visible without scrolling.
  if (show === 'held') { const i = columns.findIndex((c) => c.key === 'checks'); const [needs] = columns.splice(i, 1); columns.splice(4, 0, needs!); }

  const tab = (key: Show, text: string, n?: number, tone = 'var(--ant-color-text-tertiary)', amount?: number) => ({ key, label: <span>{text} {n ? <Badge count={n} size="small" overflowCount={999} color={tone} /> : null}{n && amount ? <span className="bl-tab-money"> <Money value={amount} /></span> : null}</span> });
  const people = meta.people.filter((p) => p.status === 'active');

  return (
    <BillingPage
      title="Charges" wide
      actions={(
        <>
          <Button icon={<DownloadOutlined />} loading={busy === 'export'} onClick={() => void exportCsv()}>Export</Button>
          <UnbilledEligibilityButton />
          {can('service_line.create') && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add charge</Button>}
          {canBuild && <Button type="primary" icon={<FileAddOutlined />} onClick={buildAllReady} disabled={!c?.ready && !c?.encounter_only}>Create claims</Button>}
        </>
      )}
    >
      <Tabs
        activeKey={show} onChange={(key) => { update({ show: key, status: null }); resetPage(); }}
        items={[
          tab('ready', 'Ready to bill', c?.ready, undefined, c?.ready_amount),
          tab('held', 'On hold', c?.held, 'var(--ant-color-warning)', c?.held_amount),
          tab('encounter_only', 'Reported only', c?.encounter_only),
          tab('deadline', 'Timely filing risk', c?.deadline_risk, 'var(--ant-color-error)'),
          tab('on_claim', 'On claim'),
          tab('non_billable', 'Not billable', nonBillableCount.data?.total),
          tab('all', 'All'),
          tab('batches', 'Charge batches'),
        ]}
      />
      {show === 'batches' ? <ChargeBatches /> : (
        <>
      {show === 'held' && queue.data?.holds?.length ? (
        <div className="bl-hold-reasons" role="group" aria-label="Filter by hold reason">
          <Typography.Text type="secondary">Hold reasons:</Typography.Text>
          {queue.data.holds.map((h) => (
            <Button key={h.reason} size="small" type={hold === h.reason ? 'primary' : 'default'} onClick={() => { update({ hold: hold === h.reason ? null : h.reason }); resetPage(); }}>
              {pick('hold_reason', h.reason) || h.reason} · {h.charges}
            </Button>
          ))}
          <Button size="small" icon={<ReloadOutlined />} loading={busy === 'recheck-all'} onClick={() => void recheckAllHeld()} disabled={!canEdit}>Recheck all held charges</Button>
        </div>
      ) : null}
      <div className="bl-toolbar">
        <Input allowClear className="bl-search" prefix={<SearchOutlined />} placeholder="Search charge, code, or member" aria-label="Search charges" value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} />
        <FilterFold active={[statusFilter, payerId, programId, staffId, hold, from].filter(Boolean).length}>
        <Select allowClear className="bl-filter" placeholder="Payer" aria-label="Payer" value={payerId} onChange={(v) => { update({ payer: v }); resetPage(); }} showSearch={{ optionFilterProp: 'label' }} loading={payers.isLoading} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
        <Select allowClear className="bl-filter" placeholder="Program" aria-label="Program" value={programId} onChange={(v) => { update({ program: v }); resetPage(); }} showSearch={{ optionFilterProp: 'label' }} loading={programs.isLoading} options={(programs.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
        <Select allowClear className="bl-filter" placeholder="Rendering provider" aria-label="Rendering provider" value={staffId} onChange={(v) => { update({ staff: v }); resetPage(); }} showSearch={{ optionFilterProp: 'label' }} options={people.map((p) => ({ value: p.id, label: p.name }))} />
        {show === 'all' && <Select allowClear className="bl-filter" placeholder="Status" aria-label="Status" value={statusFilter} onChange={(v) => { update({ state: v }); resetPage(); }} options={(picklist('line_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />}
        {show !== 'held' && <Select allowClear className="bl-filter" placeholder="Hold reason" aria-label="Hold reason" value={hold} onChange={(v) => { update({ hold: v }); resetPage(); }} options={(picklist('hold_reason')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />}
        <DatePicker.RangePicker
          aria-label="Date of service" format={DATE_FORMATS} placeholder={['Service from', 'Service to']} value={from && to ? [dayjs(from), dayjs(to)] : null}
          onChange={(dates) => { update({ from: dates?.[0]?.format('YYYY-MM-DD') ?? null, to: dates?.[1]?.format('YYYY-MM-DD') ?? null }); resetPage(); }}
        />
        </FilterFold>
        <Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => { void list.refetch(); void queue.refetch(); }} />
        {filtered && <Button type="link" onClick={() => { setSearch(''); update({ state: null, member: null, payer: null, program: null, staff: null, hold: null, authorization: null, from: null, to: null }); resetPage(); }}>Clear filters</Button>}
      </div>
      {(memberId || authorizationId || batchId) && (
        <Alert type="info" showIcon className="ss-gap-bottom"
          title={<>Filtered by {memberId ? 'member' : authorizationId ? 'authorization' : 'charge batch'} <Button type="link" size="small" onClick={() => update({ member: null, authorization: null, batch: null })}>Clear filter</Button></>} />
      )}

      {selected.length > 0 && (
        <div className="bl-bulkbar" role="toolbar" aria-label="Charge actions">
          <Typography.Text strong>{count(selected.length, 'charge')} selected · <Money value={selectedRows.reduce((s, r) => s + Number(r.charge ?? 0), 0)} /></Typography.Text>
          <Space wrap>
            {canBuild && <Button type="primary" icon={<FileAddOutlined />} disabled={!buildable.length} loading={busy === 'build'} onClick={() => void buildClaims(buildable.map((r) => r.id))}>Create {buildable.length === 1 ? 'claim' : 'claims'}{buildable.length !== selected.length ? ` (${buildable.length} ready)` : ''}</Button>}
            {canEdit && <Button icon={<ReloadOutlined />} disabled={!open.length} loading={busy === 'recheck'} onClick={() => void recheck(open.map((r) => r.id))}>Recheck</Button>}
            {canEdit && <Button icon={<StopOutlined />} disabled={!open.length} onClick={() => setReason(nonBillableRequest(open.map((r) => r.id), () => { refresh(); setSelected([]); }))}>Not billable</Button>}
            <Button type="link" onClick={() => setSelected([])}>Clear selection</Button>
          </Space>
        </div>
      )}

      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load charges" /> : phone ? (
        <div className="bl-card-list">
          {!list.isLoading && !rows.length && <NothingHere text={filtered ? 'No matching charges' : EMPTY[show]} />}
          {rows.map((r) => (
            <div key={r.id} {...card(r, `bl-card-item${selected.includes(r.id) ? ' bl-card-chosen' : ''}`)}>
              <div className="bl-card-item-head">
                <Checkbox checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} aria-label={`Select charge ${r.number}`} />
                <a className="ss-row-link bl-grow" onClick={() => openCharge(r.id)}>{r.number} · <span className="bl-code">{codeText(r)}</span></a>
                <Money value={r.charge} strong />
              </div>
              <span>{label(r, 'member_id')} · {formatDate(r.service_date)}</span>
              <span className="bl-hint">{label(r, 'payer_id', 'No payer')} · {count(Number(r.units ?? 0), 'unit')}</span>
              <span className="bl-row"><PickTag list="line_status" value={r.status} />{r.status !== 'held' && <VerdictTag verdict={r.check_status} />}{!r.claim_id && ['ready', 'held', 'encounter_only'].includes(r.status) && <DeadlineTag date={r.filing_deadline} warnDays={warnDays} showDate={false} />}</span>
              {r.status === 'held' && <ChargeFindings charge={{ ...r, check_results: { ...r.check_results, findings: openFindings(r).filter((f) => f.level !== 'warning') } }} compact />}
            </div>
          ))}
          {(list.data?.total ?? 0) > pageSize && (
            <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={page * pageSize >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button></Space>
          )}
        </div>
      ) : (
        <DataTable opens={opens}
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
          rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), preserveSelectedRowKeys: false }}
          expandable={show === 'held' || show === 'all' ? { rowExpandable: (r) => r.status === 'held' || r.check_status === 'warn', expandedRowRender: (r) => <ChargeFindings charge={r} /> } : undefined}
          locale={{ emptyText: <NothingHere text={filtered ? 'No matching charges' : EMPTY[show]} /> }}
          pagination={{ current: page, pageSize, total: list.data?.total ?? 0, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], onChange: (p, size) => { setPage(p); setPageSize(size); }, showTotal: (total) => count(total, 'charge') }}
        />
      )}

        </>
      )}
      <ChargeDrawer chargeId={chargeId} onClose={() => openCharge(null)} onBuild={canBuild ? (ids) => void buildClaims(ids) : undefined} />
      <NewChargeDrawer open={adding} onClose={() => { setAdding(false); update({ add: null }); }} memberId={memberId} onCreated={(charge) => update({ show: charge.status === 'held' ? 'held' : 'ready' })} />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <Modal
        open={Boolean(built)} title={built ? `${count(built.claims.length, 'draft claim')} created` : ''} onCancel={() => setBuilt(null)}
        footer={<Space><Button onClick={() => setBuilt(null)}>Close</Button><Button type="primary" onClick={() => { setBuilt(null); navigate(`${paths.claims}?show=draft`); }}>Review drafts</Button></Space>}
      >
        {built && (
          <div className="bl-stack">
            <ul className="bl-plain-list">
              {built.claims.map((claim) => (
                <li key={String(claim.id)} className="bl-row-spread">
                  <Link to={paths.claim(String(claim.id))} onClick={() => setBuilt(null)}>{claim.number}</Link>
                  <span className="bl-row"><Money value={claim.total_charge} />{claim.scrub_passed && claim.scrub_results?.warnings.length ? <Typography.Text type="warning">{count(claim.scrub_results.warnings.length, 'warning')}</Typography.Text> : claim.scrub_passed ? <Typography.Text type="success">Passed scrub</Typography.Text> : <Typography.Text type="warning">Review needed</Typography.Text>}</span>
                </li>
              ))}
            </ul>
            {built.skipped.length > 0 && <Alert type="warning" showIcon title={`${count(built.skipped.length, 'charge')} excluded`} description={<ul className="bl-plain-list">{built.skipped.slice(0, 10).map((s) => <li key={s.line}>{s.line}: {s.reason}</li>)}</ul>} />}
          </div>
        )}
      </Modal>
    </BillingPage>
  );
}
