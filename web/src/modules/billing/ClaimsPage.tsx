// Claims: every claim, one list split by where it stands. Follows the claim worklists of the leading clearinghouses and practice systems: the
// finding or the payer's answer stands in the row, filters reach every fact on the claim, and steps work on one claim or many.
// Older links with ?show= or ?status= still open the right tab.
import { BatchList } from './BatchesPage';
import { PayerFiles } from './PayerFilesPage';
import { CLAIM_VIEWS, ClaimsFrame, States, type ClaimsView } from './PaymentsFrame';
import { useViews } from '../../platform/Views';
import { App, Button, Dropdown, Form, Input, InputNumber, Modal, Select, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, agencyToday, formatDate, formatMoney, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useAggregate, useRecords } from '../../lib/records';
import type { Filter, RecordRow, Sort } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { electronic, useMakeBatches } from './makeBatches';
import { ApproveModal, ClaimTagList, kindOf, ScrubTag } from './claimShared';
import { billingPost, useAll, useBillingRefresh, useQueue, useSettings } from './data';
import { RebillModal, rebillable } from './Rebill';
import { AgeTag, count, DeadlineTag, errorText, FormDialog, label, LoadError, Money, MoreFilters, NoAccess, paths, ClaimStatus, usePhone, usePickLabel, useListExport, Who } from './shared';
import type { Claim } from './types';
import { PayerFilter, usePayers } from './payerFilter';

const TABS = ['draft', 'approved', 'submitted', 'rejected', 'no_response', 'balance', 'all'] as const;
type Tab = (typeof TABS)[number];
const EMPTY: Record<Tab, string> = { draft: 'No draft claims', approved: 'No approved claims', submitted: 'No claims with a payer', rejected: 'No rejected claims', no_response: 'No claims without an answer', balance: 'No claims with an open balance', all: 'No claims' };
/** Names in the address that earlier links use, and the tab they mean now. */
const OLD: Record<string, { tab: Tab; state?: string }> = { accepted: { tab: 'submitted' }, adjudicated: { tab: 'all', state: 'adjudicated' }, closed: { tab: 'all', state: 'closed' }, voided: { tab: 'all', state: 'voided' }, superseded: { tab: 'all', state: 'superseded' } };
const KEYS = ['member', 'checks', 'payer', 'staff', 'program', 'site', 'hold', 'tag', 'worked', 'frequency', 'form', 'prepared', 'batch', 'state', 'from', 'to', 'age', 'min', 'max', 'open', 'filing', 'sent_from', 'sent_to', 'decided_from', 'decided_to', 'owed', 'rebilled'] as const;
type Key = (typeof KEYS)[number];
const WITH_PAYER = ['submitted', 'accepted'];
/** That calendar day in the agency's time zone. */
const dayOf = (date: string) => zoned(`${date}T12:00:00Z`);
const silentSince = (days: number) => agencyDay().subtract(days, 'day').endOf('day').toISOString();

function stateFilters(tab: Tab, silentDays: number): Filter[] {
  switch (tab) {
    case 'draft': case 'approved': case 'rejected': return [{ field: 'status', op: 'eq', value: tab }];
    case 'submitted': return [{ field: 'status', op: 'in', value: WITH_PAYER }];
    case 'no_response': return [{ field: 'status', op: 'in', value: WITH_PAYER }, { field: 'no_answer', op: 'in', value: [String(silentDays)] }];
    case 'balance': return [{ field: 'status', op: 'in', value: ['adjudicated'] }, { field: 'balance', op: 'gt', value: 0 }];
    default: return [];
  }
}
interface Checked { id: string; number: string; state: 'errors' | 'warnings' | 'clean' | 'sent'; errors: number; warnings: number; first?: string | null }
interface Asked { claimId?: string; tone: string }

const SHOW: Record<ClaimsView, () => React.ReactNode> = { claims: () => <ClaimList />, batches: () => <BatchList />, files: () => <PayerFiles /> };
/** Claims, with the batches they are sent in and the files that went to and came from payers as views of the same page. */
export function ClaimsPage() {
  const { view, closed } = useViews(CLAIM_VIEWS);
  return view ? SHOW[view]() : <Page><NoAccess what={`see ${closed ?? 'claims'}`} /></Page>;
}

function ClaimList() {
  const { can, meta, picklist } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const phone = usePhone(); const pick = usePickLabel(); const refresh = useBillingRefresh(); const settings = useSettings();
  const silentDays = settings.data?.settings.noResponseDays ?? 30; const warnDays = settings.data?.settings.filingWarnDays ?? 30; const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? params.get('show') ?? params.get('status') ?? ''; const old = OLD[asked]; const p = Object.fromEntries(KEYS.map((k) => [k, params.get(k)])) as Record<Key, string | null>; if (old?.state && !p.state) p.state = old.state;
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : old?.tab ?? (p.member || p.batch ? 'all' : 'draft');
  const [text, setText] = useState(params.get('q') ?? ''); const [q, setQ] = useState(text); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(50); const [chosen, setChosen] = useState<Claim[]>([]); const [busy, setBusy] = useState<string | null>(null);
  const [approving, setApproving] = useState<Claim[] | null>(null); const [rebilling, setRebilling] = useState<Claim[] | null>(null); const [checked, setChecked] = useState<Checked[] | null>(null); const [tagging, setTagging] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const payers = usePayers(); const canSubmit = can('billing.submit'); const canEdit = can('claim.edit');

  const update = (changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; });
  const narrow = (changes: Record<string, string | null | undefined>) => { update(old ? { tab, show: null, status: null, state: p.state, ...changes } : changes); setPage(1); setChosen([]); };
  const go = (next: string) => narrow({ tab: next, show: null, status: null, state: null });
  const filterList = (): Filter[] => {
    const eq = (field: string, value: string | null) => (value ? [{ field, op: 'eq' as const, value }] : []); const has = (field: string, value: string | null) => (value ? [{ field, op: 'contains' as const, value }] : []);
    const span = (field: string, from: string | null, to: string | null): Filter[] => (from && to ? [{ field, op: 'gte', value: dayOf(from).startOf('day').toISOString() }, { field, op: 'lte', value: dayOf(to).endOf('day').toISOString() }] : []);
    // “Passed” is what can be approved; “yours” leaves out what this person prepared where a second person has to approve.
    const checks: Filter[] = !p.checks ? [] : [{ field: 'scrub_passed', op: p.checks === 'errors' ? 'ne' as const : 'eq' as const, value: true }, ...(p.checks === 'yours' && settings.data?.settings.separationOfDuty ? [{ field: 'prepared_by', op: 'ne' as const, value: meta.user.id }] : [])];
    return [...stateFilters(tab, silentDays), ...checks, ...eq('member_id', p.member), ...payers.filter(p.payer), ...eq('prepared_by', p.prepared), ...eq('frequency', p.frequency), ...eq('form', p.form), ...eq('batch_id', p.batch), ...(tab === 'all' ? eq('status', p.state) : []),
      ...has('tags', p.tag), ...has('staff_ids', p.staff), ...has('site_ids', p.site), ...(p.program ? [{ field: 'claim_program', op: 'in' as const, value: [p.program] }] : []), ...has('hold_reasons', p.hold), ...(p.worked ? [{ field: 'worked', op: p.worked === 'yes' ? 'eq' as const : 'ne' as const, value: true }] : []),
      ...(p.from && p.to ? [{ field: 'service_from', op: 'between' as const, value: [p.from, p.to] }] : []), ...(p.age ? [{ field: 'submitted_at', op: 'lte' as const, value: silentSince(Number(p.age)) }, { field: 'status', op: 'in' as const, value: WITH_PAYER }] : []),
      ...span('submitted_at', p.sent_from, p.sent_to), ...span('adjudicated_at', p.decided_from, p.decided_to), ...(p.rebilled ? [{ field: 'rebilled', op: p.rebilled === 'yes' ? 'eq' as const : 'ne' as const, value: true }] : []), ...(p.owed ? [{ field: 'patient_responsibility', op: p.owed === 'member' ? 'gt' as const : 'lte' as const, value: 0 }, { field: 'balance', op: 'gt' as const, value: 0 }] : []),
      ...(p.min ? [{ field: 'total_charge', op: 'gte' as const, value: Number(p.min) }] : []), ...(p.max ? [{ field: 'total_charge', op: 'lte' as const, value: Number(p.max) }] : []), ...(p.open ? [{ field: 'balance', op: 'gte' as const, value: Number(p.open) }] : []),
      ...(p.filing ? [{ field: 'filing_deadline', op: p.filing === 'past' ? 'lt' as const : 'between' as const, value: p.filing === 'past' ? agencyToday() : [agencyToday(), p.filing === 'near' ? agencyDay().add(warnDays, 'day').format('YYYY-MM-DD') : '2999-12-31'] }] : [])];
  };
  const filters = filterList();
  const by = tab === 'draft' || tab === 'approved' || tab === 'all' ? 'created_at' : tab === 'balance' ? 'adjudicated_at' : 'submitted_at'; const sort: Sort[] = [{ field: by, dir: tab === 'no_response' ? 'asc' : 'desc' }, { field: 'number', dir: 'desc' }];
  const files = useListExport(); const listParams = { q: q || undefined, filters, sort }; const list = useRecords('claim', { ...listParams, page, pageSize }); const queue = useQueue(); const silent = useRecords('claim', { filters: stateFilters('no_response', silentDays), pageSize: 1 }); const owing = useRecords('claim', { filters: stateFilters('balance', silentDays), pageSize: 1 });
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] });
  const sites = useAll('site', { sort: [{ field: 'name', dir: 'asc' }] });
  const rows = (list.data?.records ?? []) as Claim[]; const filtered = Boolean(q || KEYS.some((k) => p[k])); const total = list.data?.total ?? 0; const countOf = (...states: string[]) => states.reduce((s, x) => s + Number(queue.data?.claims.find((c) => c.status === x)?.count ?? 0), 0);

  // The money of each state. A count without an amount is shown alone, for people who may not see amounts.
  const seesMoney = can('rate.view'); const quiet = useAggregate('claim', { filters: stateFilters('no_response', silentDays), sums: ['total_charge'] }, seesMoney); const open = useAggregate('claim', { filters: stateFilters('balance', silentDays), sums: ['balance'] }, seesMoney);
  const sumOf = (...states: string[]) => (seesMoney ? states.reduce((s, x) => s + Number(queue.data?.claims.find((c) => c.status === x)?.amount ?? 0), 0) : null); const added = (q: typeof quiet, field: string) => (seesMoney ? Number(q.data?.rows[0]?.sums?.[field] ?? 0) : null);

  const work = async (key: string, run: () => Promise<unknown>) => { setBusy(key); try { await run(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); refresh(); } };
  const recheck = (claims: Claim[]) => work('check', async () => { const all: Checked[] = []; for (let i = 0; i < claims.length; i += 200) all.push(...(await act<{ results: Checked[] }>('recheck_claims', { claim_ids: claims.slice(i, i + 200).map((c) => c.id) })).results); setChecked(all); });
  const askStatus = (claims: Claim[] | null) => work('status', async () => {
    let answers: Asked[] = [];
    if (claims) { for (const payer of new Set(claims.map((c) => c.payer_id))) answers.push(...(await billingPost<{ results: Asked[] }>('/status-inquiry', { claimIds: claims.filter((c) => c.payer_id === payer).map((c) => c.id) })).results); }
    else answers = (await billingPost<{ results: Asked[] }>('/status-inquiry/no-response')).results;
    const bad = answers.filter((a) => a.tone === 'problem').length; message.success(`Status asked for ${count(answers.length, 'claim')}${bad ? `. ${count(bad, 'claim')} not found or rejected, now under Denials and follow-up` : ''}`); setChosen([]);
  });
  const markWorked = (claims: Claim[], worked: boolean) => work('worked', async () => { await billingPost('/claims/worked', { claimIds: claims.map((c) => c.id), worked }); message.success(`${count(claims.length, 'claim')} marked ${worked ? 'worked' : 'not worked'}`); setChosen([]); });
  const { groupOf, makeBatches, batchAll } = useMakeBatches(work, () => setChosen([]));

  const before = ['draft', 'approved', 'rejected'].includes(tab); const sent = ['submitted', 'no_response', 'rejected'].includes(tab);
  const columns: NonNullable<TableProps<Claim>['columns']> = [
    { title: 'Member', key: 'member', render: (_, r) => <Who name={label(r, 'member_id')} under={[r.number, kindOf(r)].filter(Boolean).join(' · ')} /> },
    { title: 'Payer', key: 'payer', render: (_, r) => label(r, 'payer_id') },
    { title: 'Service dates', key: 'dates', render: (_, r) => <>{formatDate(r.service_from)}{r.service_to && r.service_to !== r.service_from ? ` to ${formatDate(r.service_to)}` : ''}</> },
    ...(tab === 'all' ? [{ title: 'Status', key: 'status', render: (_: unknown, r: Claim) => <ClaimStatus claim={r} /> }] : []),
    ...(before && tab !== 'rejected' ? [{ title: 'Checks', key: 'checks', render: (_: unknown, r: Claim) => <ScrubTag claim={r} /> }] : []),
    ...(sent ? [{ title: 'Last answer', key: 'answer', render: (_: unknown, r: Claim) => <span className="bl-needs">{r.last_status ?? (r.status === 'accepted' ? pick('claim_status', r.status) : 'No answer yet')}</span> }, { title: 'Sent', key: 'sent', render: (_: unknown, r: Claim) => r.submitted_at && formatDate(r.submitted_at) }] : []),
    ...(tab === 'submitted' || tab === 'no_response' ? [{ title: 'Waiting', key: 'age', render: (_: unknown, r: Claim) => <AgeTag since={r.submitted_at} /> }] : []),
    ...(before ? [{ title: 'Filing deadline', key: 'deadline', render: (_: unknown, r: Claim) => <DeadlineTag date={r.filing_deadline} warnDays={warnDays} /> }] : []),
    ...(tab === 'approved' ? [{ title: 'Batch', key: 'batch', render: (_: unknown, r: Claim) => r.batch_id ?? 'None' }] : []),
    ...(rows.some((r) => r.tags?.length || r.worked) ? [{ title: 'Tags', key: 'tags', render: (_: unknown, r: Claim) => <ClaimTagList claim={r} /> }] : []),
    { title: 'Charged', key: 'charge', align: 'right', render: (_, r) => <Money value={r.total_charge} /> },
    ...(tab === 'balance' || tab === 'all' ? [{ title: 'Paid', key: 'paid', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> }, { title: 'Balance', key: 'balance', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} /> }] : []),
  ];

  const nameOf = (o: { data?: RecordRow[] }) => (o.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const people = meta.people.filter((x) => x.status === 'active').map((x) => ({ value: x.id, label: x.name })); const listed = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const one = (key: Key, name: string, options: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} onChange={(v?: string) => narrow({ [key]: v })} showSearch={searchBox(options.length)} options={options} />;
  const amount = (key: Key, name: string) => <InputNumber key={key} className="ss-full" min={0} prefix="$" placeholder={name} aria-label={name} defaultValue={p[key] ? Number(p[key]) : undefined} onBlur={(e) => narrow({ [key]: e.target.value.replace(/[^\d.]/g, '') || null })} onPressEnter={(e) => narrow({ [key]: e.currentTarget.value.replace(/[^\d.]/g, '') || null })} />;
  const range = (from: Key, to: Key, name: string, first: string) => <DatePicker.RangePicker key={from} aria-label={name} format={DATE_FORMATS} placeholder={[first, 'to']} value={p[from] && p[to] ? [dayjs(p[from]), dayjs(p[to])] : null} onChange={(d) => narrow({ [from]: d?.[0]?.format('YYYY-MM-DD'), [to]: d?.[1]?.format('YYYY-MM-DD') })} />;
  const main = [<PayerFilter key="payer" value={p.payer} onChange={(v) => narrow({ payer: v })} />, tab === 'all' ? one('state', 'Status', listed('claim_status')) : one('staff', 'Rendering provider', people)]; const mainKeys: Key[] = ['payer', tab === 'all' ? 'state' : 'staff'];
  const rest = [...(tab === 'all' ? [one('staff', 'Rendering provider', people)] : []), one('program', 'Program', nameOf(programs)), one('site', 'Site', nameOf(sites)), <DatePicker.RangePicker key="dates" aria-label="Service dates" format={DATE_FORMATS} placeholder={['Service from', 'to']} value={p.from && p.to ? [dayjs(p.from), dayjs(p.to)] : null} onChange={(d) => narrow({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />,
    ...(tab === 'draft' || tab === 'approved' ? [] : [range('sent_from', 'sent_to', 'Date sent', 'Sent from'), range('decided_from', 'decided_to', 'Date decided', 'Decided from')]), one('rebilled', 'Rebilled', [{ value: 'yes', label: 'Rebilled' }, { value: 'no', label: 'Not rebilled' }]), ...(before ? [] : [one('owed', 'Balance owed by', [{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }])]),
    amount('min', 'Charged at least'), amount('max', 'Charged at most'), ...(before ? [] : [amount('open', 'Balance at least'), one('age', 'Waiting for the payer', [15, 30, 60, 90, 120].map((d) => ({ value: String(d), label: `Over ${d} days` })))]), one('filing', 'Filing limit', [{ value: 'inside', label: 'Inside the limit' }, { value: 'near', label: `Ends within ${warnDays} days` }, { value: 'past', label: 'Past the limit' }]),
    one('hold', 'Hold reason', listed('hold_reason')), one('tag', 'Tag', listed('claim_tag')), one('checks', 'Checks', [{ value: 'passed', label: 'Passed' }, { value: 'yours', label: 'Yours to approve' }, { value: 'errors', label: 'With errors' }]), one('worked', 'Worked', [{ value: 'no', label: 'Not worked' }, { value: 'yes', label: 'Worked' }]), one('frequency', 'Claim type', listed('claim_frequency')), one('form', 'Billing type', listed('claim_form')), one('prepared', 'Prepared by', people)];
  const restOn = KEYS.filter((k) => p[k] && !mainKeys.includes(k) && !['member', 'batch', 'to', 'sent_to', 'decided_to'].includes(k)).length; const mainOn = mainKeys.filter((k) => p[k]).length;
  const about = p.member ? `Member ${rows[0] ? label(rows[0], 'member_id', '') : ''}` : p.batch ? `Batch ${p.batch}` : null;

  const drafts = chosen.filter((r) => r.status === 'draft'); const unsent = chosen.filter((r) => ['draft', 'approved'].includes(r.status)); const toBatch = chosen.filter((r) => r.status === 'approved' && electronic(r)); const answered = chosen.filter((r) => ['submitted', 'accepted', 'adjudicated', 'rejected'].includes(r.status)); const again = chosen.filter(rebillable); const part = (n: number) => (n < chosen.length ? ` ${n}` : '');
  const steps = [
    ...(can('billing.correct') && again.length ? [{ key: 'rebill', label: `Rebill${part(again.length)}`, onClick: () => setRebilling(again) }] : []),
    ...(canEdit ? [{ key: 'tags', label: 'Change tags', onClick: () => setTagging(true) }, { key: 'worked', label: chosen.every((c) => c.worked) ? 'Mark not worked' : 'Mark worked', onClick: () => void markWorked(chosen, !chosen.every((c) => c.worked)) }] : []),
    { key: 'print', label: 'Print claim forms', onClick: () => navigate(`${paths.claims}/print?ids=${chosen.filter((c) => c.form !== 'invoice').map((c) => c.id).join(',')}`), disabled: chosen.every((c) => c.form === 'invoice') },
  ];
  const lead = tab === 'approved' && canSubmit ? <Button type="primary" loading={busy === 'batch'} disabled={!countOf('approved')} onClick={() => void batchAll()}>Create batches</Button> : tab === 'no_response' && canSubmit ? <Button loading={busy === 'status'} disabled={!silent.data?.total} onClick={() => void askStatus(null)}>Check all statuses</Button> : null;
  return (
    <ClaimsFrame actions={<><MoreActions items={[...files('claim', listParams, ['number', 'frequency', 'form', 'status', 'member_id', 'payer_id', 'payer_claim_number', 'service_from', 'service_to', 'line_count', 'staff_ids', 'site_ids', 'total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'patient_responsibility', 'written_off', 'balance', 'hold_reasons', 'tags', 'batch_id', 'submitted_at', 'last_status', 'adjudicated_at', 'filing_deadline', 'prepared_by', 'approved_by'],
        ['number', 'member_id', 'payer_id', 'status', 'service_from', 'service_to', 'total_charge', 'total_paid', 'balance', 'submitted_at', 'filing_deadline', 'payer_claim_number']), ...(before && canEdit ? [{ key: 'check', label: 'Recheck', disabled: !rows.length || tab === 'rejected', onClick: () => void recheck(rows) }] : [])]} />{lead}</>}>
      <States value={tab} go={go} options={[{ value: 'draft', label: 'Drafts', count: countOf('draft'), sum: sumOf('draft') }, { value: 'approved', label: 'Approved', count: countOf('approved'), sum: sumOf('approved') }, { value: 'submitted', label: 'With the payer', count: countOf(...WITH_PAYER), sum: sumOf(...WITH_PAYER) }, { value: 'rejected', label: 'Rejected', count: countOf('rejected'), sum: sumOf('rejected'), late: true }, { value: 'no_response', label: 'No answer', count: silent.data?.total, sum: added(quiet, 'total_charge'), late: true }, { value: 'balance', label: 'Open balance', count: owing.data?.total, sum: added(open, 'balance') }, { value: 'all', label: 'All' }]} />
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Search claims" aria-label="Search claims" value={text} onChange={(e) => setText(e.target.value)} />
        {phone ? <MoreFilters active={mainOn + restOn}>{[...main, ...rest]}</MoreFilters> : <>{main}<MoreFilters active={restOn}>{rest}</MoreFilters></>}
        {about && <Button icon={<Icon name="close" />} iconPlacement="end" className="ls-on" onClick={() => narrow({ member: null, batch: null })}>{about}</Button>}
        {filtered && <Button type="text" onClick={() => { setText(''); narrow({ q: null, ...Object.fromEntries(KEYS.map((k) => [k, null])) }); }}>Clear</Button>}
      </div>
      {chosen.length > 0 && (
        <div className="ss-bulk-bar" role="region" aria-label="Actions for selected claims">
          <b>{chosen.length} selected, {formatMoney(chosen.reduce((s, r) => s + Number(r.total_charge ?? 0), 0))}</b>
          {canSubmit && drafts.length > 0 && <Button data-saves size="small" onClick={() => setApproving(drafts)}>Approve{part(drafts.length)}</Button>}
          {canSubmit && toBatch.length > 0 && <Button size="small" loading={busy === 'batch'} onClick={() => void makeBatches(toBatch)}>Create {new Set(toBatch.map(groupOf)).size > 1 ? 'batches' : 'batch'}{toBatch.length < chosen.length ? ` from ${toBatch.length}` : ''}</Button>}
          {unsent.length > 0 && <Button size="small" loading={busy === 'check'} onClick={() => void recheck(unsent)}>Recheck{part(unsent.length)}</Button>}
          {canSubmit && answered.length > 0 && <Button size="small" loading={busy === 'status'} onClick={() => void askStatus(answered)}>Check status{part(answered.length)}</Button>}
          <Dropdown trigger={['click']} menu={{ items: steps }}><Button size="small" loading={busy === 'worked'}>More steps<Icon name="down" size={12} /></Button></Dropdown>
          <span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setChosen([])}>Clear</Button>
        </div>
      )}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load claims" /> : (
        <DataTable<Claim> rowKey="id" loading={list.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }} opens={{ to: (r) => paths.claim(r.id) }}
          cards={before && tab !== 'rejected' ? ['Checks', 'Service dates', 'Charged', 'Payer'] : tab === 'all' ? ['Status', 'Service dates', 'Balance', 'Payer'] : tab === 'balance' ? ['Balance', 'Paid', 'Payer'] : ['Last answer', 'Sent', 'Charged', 'Payer']}
          rowSelection={{ selectedRowKeys: chosen.map((r) => r.id), preserveSelectedRowKeys: true, onChange: (_, picked) => setChosen(picked.filter(Boolean)), getCheckboxProps: (r) => ({ 'aria-label': `Select claim ${r.number}` }) as unknown as Record<string, unknown> }}
          locale={{ emptyText: <Nothing sign={filtered ? 'search' : 'check'} title={filtered ? 'No claims found' : EMPTY[tab]}>{tab === 'draft' && !filtered && can('claim.create') && <Link className="ant-btn ant-btn-default" to={`${paths.charges}?tab=ready`}>Charges ready to bill</Link>}</Nothing> }}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], hideOnSinglePage: total <= 25, onChange: (n, size) => { setPage(size === pageSize ? n : 1); setPageSize(size); }, showTotal: (n) => count(n, 'claim') }} />
      )}
      <ApproveModal claims={approving} onClose={() => setApproving(null)} onDone={() => setChosen([])} />
      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setChosen([])} />
      {tagging && <TagDialog claims={chosen} options={listed('claim_tag')} onClose={() => setTagging(false)} onDone={() => { refresh(); setChosen([]); }} />}
      {checked && <Modal open width={640} title={`${count(checked.length, 'claim')} checked`} onCancel={() => setChecked(null)} footer={<Button onClick={() => setChecked(null)}>Close</Button>}>
        <DataTable<Checked> scroll={{ x: 'max-content' }} size="small" rowKey="id" dataSource={[...checked].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))} pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={{ to: (x) => paths.claim(x.id) }} cards={['Result', 'First finding']}
          columns={[{ title: 'Claim', render: (_, x) => <b className="ss-keep">{x.number}</b> }, { title: 'Result', render: (_, x) => (x.state === 'errors' ? <Status tone="bad">{count(x.errors, 'error')}</Status> : x.state === 'warnings' ? <Status tone="warn">{count(x.warnings, 'warning')}</Status> : x.state === 'sent' ? 'Already sent' : 'Passed') }, { title: 'First finding', render: (_, x) => <span className="bl-needs">{x.first}</span> }]} />
      </Modal>}
    </ClaimsFrame>
  );
}
const ORDER = ['errors', 'warnings', 'clean', 'sent'];

function TagDialog({ claims, options, onClose, onDone }: { claims: Claim[]; options: Array<{ value: string; label: string }>; onClose: () => void; onDone: () => void }) {
  const used = options.filter((o) => claims.some((c) => (c.tags ?? []).includes(o.value))); const { message } = App.useApp();
  return (
    <FormDialog<{ add?: string[]; remove?: string[] }> title={`Change tags on ${count(claims.length, 'claim')}`} ok="Save" onClose={onClose}
      onSave={async (v) => { if (!v.add?.length && !v.remove?.length) throw new Error('Choose a tag to add or remove.'); await billingPost('/claims/tags', { claimIds: claims.map((c) => c.id), add: v.add ?? [], remove: v.remove ?? [] }); message.success('Tags changed'); onDone(); }}>
      <Form.Item name="add" label="Add"><Select mode="multiple" options={options} showSearch={searchBox(options.length)} /></Form.Item>
      {used.length > 0 && <Form.Item name="remove" label="Remove"><Select mode="multiple" options={used} showSearch={searchBox(used.length)} /></Form.Item>}
    </FormDialog>
  );
}
