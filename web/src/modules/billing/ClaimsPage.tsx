// Claims: every claim by where it is in its life, with search, filters, bulk check, approve and batch, and export.
import { CheckOutlined, CheckSquareOutlined, DownloadOutlined, PrinterOutlined, ReloadOutlined, SafetyCertificateOutlined, SearchOutlined, SendOutlined, TagsOutlined, RedoOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Checkbox, Dropdown, Input, InputNumber, Select, Space, Switch, Tabs, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, agencyToday, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { ApproveModal, ClaimTagList, ClaimTags, ScrubTag } from './claimShared';
import { billingPost, listAll, useAll, useBillingRefresh, useQueue, useSettings } from './data';
import { AgeTag, BillingPage, count, DeadlineTag, errorText, label, LoadError, Money, NoAccess, FilterFold, NothingHere, paths, saveCsv, usePhone, usePickLabel } from './shared';
import type { Batch, Claim } from './types';
import { RebillModal } from './Rebill';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';
import { DATE_FORMATS } from '../../lib/dates-input';

type Show = 'draft' | 'approved' | 'submitted' | 'rejected' | 'no_response' | 'adjudicated' | 'balance' | 'closed' | 'all';
const SHOWS: Show[] = ['draft', 'approved', 'submitted', 'rejected', 'no_response', 'adjudicated', 'balance', 'closed', 'all'];
const EMPTY: Record<Show, string> = {
  draft: 'No draft claims',
  approved: 'No approved claims',
  submitted: 'No submitted claims',
  rejected: 'No rejected claims',
  no_response: 'No claims without a response',
  adjudicated: 'No adjudicated claims',
  balance: 'No claims with an open balance',
  closed: 'No closed claims',
  all: 'No claims',
};

function presetFilters(show: Show, noResponseDays: number): Filter[] {
  switch (show) {
    case 'draft': case 'approved': case 'rejected': case 'adjudicated': return [{ field: 'status', op: 'eq', value: show }];
    case 'submitted': return [{ field: 'status', op: 'in', value: ['submitted', 'accepted'] }];
    case 'no_response': return [{ field: 'status', op: 'in', value: ['submitted', 'accepted'] }, { field: 'submitted_at', op: 'lte', value: dayjs().subtract(noResponseDays, 'day').endOf('day').toISOString() }];
    case 'balance': return [{ field: 'status', op: 'in', value: ['adjudicated'] }, { field: 'balance', op: 'gt', value: 0 }];
    case 'closed': return [{ field: 'status', op: 'in', value: ['closed', 'voided', 'superseded'] }];
    default: return [];
  }
}

export function ClaimsPage() {
  const opens: RowOpens<Claim> = { to: (r) => paths.claim(r.id) };
  const rowOpens = useRowOpens<Claim>();
  const card = (r: Claim, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const { can, meta, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const phone = usePhone();
  const pick = usePickLabel();
  const refresh = useBillingRefresh();
  const settings = useSettings();
  const noResponseDays = settings.data?.settings.noResponseDays ?? 30;
  const warnDays = settings.data?.settings.filingWarnDays ?? 30;
  const [params, setParams] = useSearchParams();
  const asked = params.get('show') ?? params.get('status');
  const show: Show = asked === 'adjudicated' || asked === 'closed' ? 'all' : SHOWS.includes(asked as Show) ? (asked as Show) : asked === 'accepted' ? 'submitted' : 'draft';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const memberId = params.get('member') ?? undefined;
  const payerId = params.get('payer') ?? undefined;
  const preparedBy = params.get('prepared') ?? undefined;
  const frequency = params.get('frequency') ?? undefined;
  const billingType = params.get('form') ?? undefined;
  const batch = params.get('batch') ?? undefined;
  const statusFilter = params.get('state') ?? undefined;
  const tagFilter = params.get('tag') ?? undefined;
  const workedFilter = params.get('worked') ?? undefined;
  const from = params.get('from'); const to = params.get('to');
  const [minBalance, setMinBalance] = useState<number | null>(null);
  const [filingRisk, setFilingRisk] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [approving, setApproving] = useState<Claim[] | null>(null);
  const [rebilling, setRebilling] = useState<Claim[] | null>(null);
  const canView = can('claim.view');
  const canSubmit = can('billing.submit');
  const canEdit = can('claim.edit');

  const update = (changes: Record<string, string | null | undefined>) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) { if (value === null || value === undefined || value === '') next.delete(key); else next.set(key, value); }
    return next;
  });
  const filters = useMemo<Filter[]>(() => [
    ...presetFilters(show, noResponseDays),
    ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : []),
    ...(payerId ? [{ field: 'payer_id', op: 'eq' as const, value: payerId }] : []),
    ...(preparedBy ? [{ field: 'prepared_by', op: 'eq' as const, value: preparedBy }] : []),
    ...(frequency ? [{ field: 'frequency', op: 'eq' as const, value: frequency }] : []),
    ...(billingType ? [{ field: 'form', op: 'eq' as const, value: billingType }] : []),
    ...(batch ? [{ field: 'batch_id', op: 'eq' as const, value: batch }] : []),
    ...(tagFilter ? [{ field: 'tags', op: 'contains' as const, value: tagFilter }] : []),
    ...(workedFilter === 'yes' ? [{ field: 'worked', op: 'eq' as const, value: true }] : workedFilter === 'no' ? [{ field: 'worked', op: 'ne' as const, value: true }] : []),
    ...(statusFilter && (show === 'all' || show === 'adjudicated' || show === 'closed') ? [{ field: 'status', op: 'eq' as const, value: statusFilter }] : []),
    ...(from && to ? [{ field: 'service_from', op: 'between' as const, value: [from, to] }] : []),
    ...(minBalance ? [{ field: 'balance', op: 'gte' as const, value: minBalance }] : []),
    ...(filingRisk ? [{ field: 'filing_deadline', op: 'lte' as const, value: agencyDay().add(warnDays, 'day').format('YYYY-MM-DD') }, { field: 'status', op: 'in' as const, value: ['draft', 'approved', 'rejected'] }] : []),
  ], [tagFilter, workedFilter, show, noResponseDays, memberId, payerId, preparedBy, frequency, billingType, batch, statusFilter, from, to, minBalance, filingRisk, warnDays]);
  const sortField = show === 'draft' || show === 'approved' ? 'created_at' : show === 'adjudicated' || show === 'balance' ? 'adjudicated_at' : 'submitted_at';
  const listParams = { q: search || undefined, filters, sort: [{ field: sortField, dir: (show === 'no_response' ? 'asc' : 'desc') as 'asc' | 'desc' }, { field: 'number', dir: 'desc' as const }] };
  const list = useRecords('claim', { ...listParams, page, pageSize }, canView);
  const queue = useQueue(canView);
  const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, canView);
  const noResponse = useRecords('claim', { filters: presetFilters('no_response', noResponseDays), pageSize: 1 }, canView);
  const withBalance = useRecords('claim', { filters: presetFilters('balance', noResponseDays), pageSize: 1 }, canView);

  if (!canView) return <BillingPage title="Claims"><NoAccess what="see claims" /></BillingPage>;

  const rows = (list.data?.records ?? []) as Claim[];
  const chosen = rows.filter((r) => selected.includes(r.id));
  const drafts = chosen.filter((r) => r.status === 'draft');
  const approved = chosen.filter((r) => r.status === 'approved' && r.form !== 'invoice' && !r.batch_id);
  const filtered = Boolean(tagFilter || workedFilter || statusFilter || search || memberId || payerId || preparedBy || frequency || billingType || batch || (from && to) || minBalance || filingRisk);
  const resetPage = () => { setPage(1); setSelected([]); };
  const countOf = (status: string) => queue.data?.claims.find((c) => c.status === status)?.count;

  const scrubMany = async (claims: Claim[]) => {
    setBusy('scrub');
    try {
      let clean = 0;
      for (const c of claims) { const r = await billingPost<{ result: { passed: boolean } }>(`/claims/${c.id}/scrub`); if (r.result.passed) clean += 1; }
      message.success(`${count(claims.length, 'claim')} scrubbed · ${clean} passed · ${claims.length - clean} ${claims.length - clean === 1 ? 'needs' : 'need'} fixes`);
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const askStatus = async (claims: Claim[] | null) => {
    setBusy('status');
    try {
      let answers: Array<{ tone: string }> = [];
      if (claims) {
        const byPayer = new Map<string, string[]>();
        for (const c of claims) { const l = byPayer.get(c.payer_id) ?? []; l.push(c.id); byPayer.set(c.payer_id, l); }
        for (const ids of byPayer.values()) answers.push(...(await billingPost<{ results: Array<{ tone: string }> }>('/status-inquiry', { claimIds: ids })).results);
      } else answers = (await billingPost<{ results: Array<{ tone: string }> }>('/status-inquiry/no-response')).results;
      const problems = answers.filter((a) => a.tone === 'problem').length;
      message.success(`Claim status requested for ${count(answers.length, 'claim')}${problems ? ` · ${count(problems, 'claim')} not found or returned; each has a follow-up item` : ''}`);
      refresh(); setSelected([]);
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const tagMany = async (claims: Claim[], add: string[], remove: string[]) => {
    setBusy('tags');
    try { await billingPost('/claims/tags', { claimIds: claims.map((c) => c.id), add, remove }); refresh(); message.success(`Tags updated on ${count(claims.length, 'claim')}`); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const markWorked = async (claims: Claim[], worked: boolean) => {
    setBusy('worked');
    try { await billingPost('/claims/worked', { claimIds: claims.map((c) => c.id), worked }); refresh(); message.success(`${count(claims.length, 'claim')} marked ${worked ? 'worked' : 'not worked'}`); setSelected([]); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const makeBatches = async (claims: Claim[]) => {
    setBusy('batch');
    const byPayer = new Map<string, Claim[]>();
    for (const c of claims) { const key = `${c.payer_id}|${c.form === '837i' ? '837i' : '837p'}`; const list2 = byPayer.get(key) ?? []; list2.push(c); byPayer.set(key, list2); }
    const made: Batch[] = [];
    try {
      for (const group of byPayer.values()) made.push((await billingPost<{ batch: Batch }>('/batches', { claimIds: group.map((c) => c.id) })).batch);
      refresh(); setSelected([]);
      message.success(`${count(made.length, 'batch', 'batches')} prepared`);
      navigate(made.length === 1 ? paths.batch(made[0]!.id) : paths.batches);
    } catch (e) { message.error(errorText(e)); refresh(); }
    finally { setBusy(null); }
  };

  const exportCsv = async () => {
    setBusy('export');
    try {
      const all = await listAll<Claim>('claim', listParams, 10000);
      saveCsv(`claims-${agencyToday()}.csv`,
        ['Claim', 'Type', 'Billing type', 'Status', 'Member', 'Payer', 'Payer claim number', 'Service from', 'Service to', 'Lines', 'Total charge', 'Expected', 'Paid', 'Adjusted', 'Member responsibility', 'Written off', 'Balance', 'Batch', 'Submitted', 'Adjudicated', 'Filing deadline', 'Prepared by', 'Approved by'],
        all.map((r) => [r.number, pick('claim_frequency', r.frequency), pick('claim_form', r.form), pick('claim_status', r.status), label(r, 'member_id', ''), label(r, 'payer_id', ''), r.payer_claim_number, r.service_from, r.service_to, r.line_count, r.total_charge, r.total_expected, r.total_paid, r.total_adjusted, r.patient_responsibility, r.written_off, r.balance, r.batch_id, r.submitted_at, r.adjudicated_at, r.filing_deadline, label(r, 'prepared_by', ''), label(r, 'approved_by', '')]));
      message.success(`Exported ${count(all.length, 'claim')}`);
    } catch (e) { message.error(errorText(e, 'Export failed.')); }
    finally { setBusy(null); }
  };

  const columns: ColumnsType<Claim> = [
    { title: 'Claim', key: 'number', fixed: 'left', render: (_, r) => <Link to={paths.claim(r.id)} className="ss-row-link">{r.number}</Link> },
    { title: 'Status', key: 'status', render: (_, r) => <ClaimTags claim={r} /> },
    { title: 'Tags', key: 'tags', render: (_, r) => <ClaimTagList claim={r} /> },
    { title: 'Member', key: 'member', render: (_, r) => <Link to={paths.record('member', r.member_id)}>{label(r, 'member_id')}</Link> },
    { title: 'Payer', key: 'payer', render: (_, r) => label(r, 'payer_id') },
    ...(rows.some((r) => r.form === '837i') ? [{ title: 'Billing type', key: 'form', render: (_: unknown, r: Claim) => (r.form === '837i' ? 'Institutional' : r.form === 'invoice' ? 'Invoice' : 'Professional') }] : []),
    { title: 'Service dates', key: 'dates', render: (_, r) => <span className="bl-nowrap">{formatDate(r.service_from)}{r.service_to && r.service_to !== r.service_from ? ` – ${formatDate(r.service_to)}` : ''}</span> },
    { title: 'Lines', key: 'lines', align: 'right', render: (_, r) => r.line_count ?? 0 },
    { title: 'Total charge', key: 'charge', align: 'right', render: (_, r) => <Money value={r.total_charge} /> },
    ...(['adjudicated', 'balance', 'closed', 'all'].includes(show) ? [
      { title: 'Paid', key: 'paid', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> },
      { title: 'Balance', key: 'balance', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} strong /> },
    ] : []),
    ...(show === 'draft' || show === 'approved' || show === 'rejected' ? [
      { title: 'Scrub', key: 'scrub', render: (_: unknown, r: Claim) => <ScrubTag claim={r} /> },
      { title: 'Filing deadline', key: 'deadline', render: (_: unknown, r: Claim) => <DeadlineTag date={r.filing_deadline} warnDays={warnDays} /> },
    ] : []),
    ...(['submitted', 'no_response', 'rejected', 'adjudicated', 'balance', 'all'].includes(show) ? [
      { title: 'Payer claim number', key: 'pcn', render: (_: unknown, r: Claim) => (r.payer_claim_number ? <span className="bl-code">{r.payer_claim_number}</span> : <span className="ss-empty">—</span>) },
      { title: 'Submitted', key: 'sent', render: (_: unknown, r: Claim) => (r.submitted_at ? <span className="bl-nowrap">{formatDateTime(r.submitted_at)}</span> : <span className="ss-empty">—</span>) },
      { title: 'Last claim status', key: 'last', render: (_: unknown, r: Claim) => ((r as Claim & { last_status?: string | null }).last_status ? <span className="bl-wrap">{(r as Claim & { last_status?: string | null }).last_status}</span> : <span className="ss-empty">None</span>) },
      { title: 'Age', key: 'age', render: (_: unknown, r: Claim) => (['submitted', 'accepted'].includes(r.status) ? <AgeTag since={r.submitted_at} /> : <span className="ss-empty">—</span>) },
    ] : []),
    ...(show === 'approved' ? [{ title: 'Batch', key: 'batch', render: (_: unknown, r: Claim) => r.batch_id ?? <span className="ss-empty">No batch</span> }] : []),
    ...(show === 'draft' ? [{ title: 'Prepared by', key: 'prepared', render: (_: unknown, r: Claim) => label(r, 'prepared_by') }] : []),
  ];

  const tab = (key: Show, text: string, n?: number, tone = 'var(--ant-color-text-tertiary)') => ({ key, label: <span>{text} {n ? <Badge count={n} size="small" overflowCount={999} color={tone} /> : null}</span> });

  return (
    <BillingPage
      title="Claims" wide
      actions={(
        <>
          {show === 'no_response' && canSubmit && <Button icon={<SearchOutlined />} loading={busy === 'status'} disabled={!noResponse.data?.total} onClick={() => void askStatus(null)}>Check claim status (all)</Button>}
          <Button icon={<DownloadOutlined />} loading={busy === 'export'} onClick={() => void exportCsv()}>Export</Button>
        </>
      )}
    >
      <Tabs
        activeKey={show} onChange={(key) => { update({ show: key, status: null }); resetPage(); }}
        items={[
          tab('draft', 'Drafts', countOf('draft')),
          tab('approved', 'Approved', countOf('approved')),
          tab('submitted', 'Submitted', (countOf('submitted') ?? 0) + (countOf('accepted') ?? 0) || undefined),
          tab('rejected', 'Rejected', countOf('rejected'), 'var(--ant-color-error)'),
          tab('no_response', `No response (${count(noResponseDays, 'day')})`, noResponse.data?.total, 'var(--ant-color-warning)'),
          tab('balance', 'Open balance', withBalance.data?.total),
          tab('all', 'All'),
        ]}
      />
      <div className="bl-toolbar">
        <Input allowClear className="bl-search" prefix={<SearchOutlined />} placeholder="Claim, payer claim number, or member" aria-label="Search claims" value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} />
        <Select allowClear className="bl-filter" placeholder="Payer" aria-label="Payer" value={payerId} onChange={(v) => { update({ payer: v }); resetPage(); }} showSearch={{ optionFilterProp: 'label' }} loading={payers.isLoading} options={(payers.data ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name) }))} />
        <FilterFold active={[statusFilter, payerId, frequency, billingType, preparedBy, from, minBalance, filingRisk].filter(Boolean).length}>
        {show === 'all' && <Select allowClear className="bl-filter" placeholder="Status" aria-label="Status" value={statusFilter} onChange={(v) => { update({ state: v }); resetPage(); }} options={(picklist('claim_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />}
        <Select allowClear className="bl-filter" placeholder="Tag" aria-label="Tag" value={tagFilter} onChange={(v) => { update({ tag: v }); resetPage(); }} options={(picklist('claim_tag')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
        <Select allowClear className="bl-filter" placeholder="Worked" aria-label="Worked" value={workedFilter} onChange={(v) => { update({ worked: v }); resetPage(); }} options={[{ value: 'no', label: 'Not worked' }, { value: 'yes', label: 'Worked' }]} />
        <Select allowClear className="bl-filter" placeholder="Claim type" aria-label="Claim type" value={frequency} onChange={(v) => { update({ frequency: v }); resetPage(); }} options={[{ value: '1', label: 'Original (1)' }, { value: '7', label: 'Replacement (7)' }, { value: '8', label: 'Void (8)' }]} />
        <Select allowClear className="bl-filter" placeholder="Billing type" aria-label="Billing type" value={billingType} onChange={(v) => { update({ form: v }); resetPage(); }} options={(picklist('claim_form')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select allowClear className="bl-filter" placeholder="Prepared by" aria-label="Prepared by" value={preparedBy} onChange={(v) => { update({ prepared: v }); resetPage(); }} showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />
        <DatePicker.RangePicker
          aria-label="Service dates" format={DATE_FORMATS} placeholder={['Service from', 'Service to']} value={from && to ? [dayjs(from), dayjs(to)] : null}
          onChange={(dates) => { update({ from: dates?.[0]?.format('YYYY-MM-DD') ?? null, to: dates?.[1]?.format('YYYY-MM-DD') ?? null }); resetPage(); }}
        />
        <InputNumber className="bl-filter" min={0} prefix="$" placeholder="Minimum balance" aria-label="Minimum balance" value={minBalance} onChange={(v) => { setMinBalance(v); resetPage(); }} />
        <Space><Switch size="small" checked={filingRisk} onChange={(v) => { setFilingRisk(v); resetPage(); }} aria-label="Near timely filing limit" /><span>Near timely filing limit</span></Space>
        </FilterFold>
        <Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => { void list.refetch(); void queue.refetch(); }} />
        {filtered && <Button type="link" onClick={() => { setSearch(''); setMinBalance(null); setFilingRisk(false); update({ tag: null, worked: null, state: null, member: null, payer: null, prepared: null, frequency: null, form: null, batch: null, from: null, to: null, q: null }); resetPage(); }}>Clear filters</Button>}
      </div>
      {(memberId || batch) && <Alert type="info" showIcon className="ss-gap-bottom" title={<>Filtered by {memberId ? 'member' : `batch ${batch}`} <Button type="link" size="small" onClick={() => update({ member: null, batch: null })}>Clear filter</Button></>} />}

      {selected.length > 0 && (
        <div className="bl-bulkbar" role="toolbar" aria-label="Claim actions">
          <Typography.Text strong>{count(selected.length, 'claim')} selected · <Money value={chosen.reduce((s, r) => s + Number(r.total_charge ?? 0), 0)} /></Typography.Text>
          <Space wrap>
            <Button icon={<SafetyCertificateOutlined />} disabled={!drafts.length} loading={busy === 'scrub'} onClick={() => void scrubMany(drafts)}>Scrub{drafts.length !== selected.length ? ` ${drafts.length} drafts` : ''}</Button>
            {canSubmit && <Button icon={<CheckOutlined />} disabled={!drafts.length} onClick={() => setApproving(drafts)}>Approve{drafts.length !== selected.length ? ` ${drafts.length} drafts` : ''}</Button>}
            <Button icon={<SearchOutlined />} disabled={!chosen.some((c) => ['submitted', 'accepted', 'adjudicated', 'rejected'].includes(c.status))} loading={busy === 'status'} onClick={() => void askStatus(chosen.filter((c) => ['submitted', 'accepted', 'adjudicated', 'rejected'].includes(c.status)))}>Check claim status</Button>
            {canSubmit && <Button type="primary" icon={<SendOutlined />} disabled={!approved.length} loading={busy === 'batch'} onClick={() => void makeBatches(approved)}>Create {approved.length > 1 && new Set(approved.map((c) => `${c.payer_id}|${c.form === '837i'}`)).size > 1 ? 'batches (one per payer and billing type)' : 'batch'}</Button>}
            {canSubmit && <Button icon={<RedoOutlined />} disabled={!chosen.some((c) => !['draft', 'voided', 'superseded'].includes(c.status))} onClick={() => setRebilling(chosen.filter((c) => !['draft', 'voided', 'superseded'].includes(c.status)))}>Rebill</Button>}
            {canEdit && (
              <Dropdown trigger={['click']} menu={{ items: [
                ...(picklist('claim_tag')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: `add:${o.value}`, label: `Add tag: ${o.label}`, onClick: () => void tagMany(chosen, [o.value], []) })),
                { type: 'divider' as const },
                ...(picklist('claim_tag')?.options ?? []).filter((o) => chosen.some((c) => (c.tags ?? []).includes(o.value))).map((o) => ({ key: `rm:${o.value}`, label: `Remove tag: ${o.label}`, onClick: () => void tagMany(chosen, [], [o.value]) })),
              ] }}><Button icon={<TagsOutlined />} loading={busy === 'tags'}>Tags</Button></Dropdown>
            )}
            {canEdit && <Button icon={<CheckSquareOutlined />} loading={busy === 'worked'} onClick={() => void markWorked(chosen, !chosen.every((c) => c.worked))}>{chosen.every((c) => c.worked) ? 'Mark not worked' : 'Mark worked'}</Button>}
            <Button icon={<PrinterOutlined />} onClick={() => navigate(`${paths.claims}/print?ids=${chosen.map((c) => c.id).join(',')}`)}>Print claim forms</Button>
            <Button type="link" onClick={() => setSelected([])}>Clear selection</Button>
          </Space>
        </div>
      )}

      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load claims" /> : phone ? (
        <div className="bl-card-list">
          {!list.isLoading && !rows.length && <NothingHere text={filtered ? 'No matching claims' : EMPTY[show]} />}
          {rows.map((r) => (
            <div key={r.id} {...card(r, `bl-card-item${selected.includes(r.id) ? ' bl-card-chosen' : ''}`)}>
              <div className="bl-card-item-head">
                <Checkbox checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} aria-label={`Select claim ${r.number}`} />
                <Link to={paths.claim(r.id)} className="ss-row-link bl-grow">{r.number}</Link>
                <Money value={r.total_charge} strong />
              </div>
              <span>{label(r, 'member_id')} · {label(r, 'payer_id')}</span>
              <span className="bl-hint">{formatDate(r.service_from)}{r.service_to && r.service_to !== r.service_from ? ` – ${formatDate(r.service_to)}` : ''} · {count(Number(r.line_count ?? 0), 'line')}</span>
              <ClaimTagList claim={r} />
              <span className="bl-row"><ClaimTags claim={r} />{['draft', 'approved', 'rejected'].includes(r.status) ? <ScrubTag claim={r} /> : null}{Number(r.balance ?? 0) > 0 && ['adjudicated'].includes(r.status) ? <span className="bl-hint">Balance <Money value={r.balance} /></span> : null}</span>
            </div>
          ))}
          {(list.data?.total ?? 0) > pageSize && <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={page * pageSize >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button></Space>}
        </div>
      ) : (
        <DataTable opens={opens}
          className="bl-table" size="middle" rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
          rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
          locale={{ emptyText: <NothingHere text={filtered ? 'No matching claims' : EMPTY[show]}>{show === 'draft' && !filtered && <Link to={`${paths.charges}?show=ready`}><Button type="primary">View ready charges</Button></Link>}</NothingHere> }}
          pagination={{ current: page, pageSize, total: list.data?.total ?? 0, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], onChange: (p, size) => { setPage(p); setPageSize(size); }, showTotal: (total) => count(total, 'claim') }}
        />
      )}
      <ApproveModal claims={approving} onClose={() => setApproving(null)} onDone={() => setSelected([])} />
      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setSelected([])} />
    </BillingPage>
  );
}
