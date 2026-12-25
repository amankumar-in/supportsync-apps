// Claims: every claim, one list split by where it stands. Follows the claim worklists of the leading clearinghouses and practice systems: the
// finding or the payer's answer stands in the row, filters reach every fact on the claim, and steps work on one claim or many.
// Older links with ?show= or ?status= still open the right tab.
import { useMore } from '../../platform/more';
import { App, Button, Form, InputNumber, Modal, Select, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, agencyToday, dueWords, formatDate, formatMoney, formatNumber, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useAggregate, useRecords } from '../../lib/records';
import type { Filter, RecordRow, Sort } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Cut, FavoriteLine, ListHead, ListSearch, Named, StateTabs, ViewSwitch, NewButton } from '../../ui/ListBar';
import { FilterChips } from '../../ui/FilterChips';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { electronic, useMakeBatches } from './makeBatches';
import { ApproveModal, ClaimTagList, kindOf, ScrubTag } from './claimShared';
import { billingPost, useAll, useBillingRefresh, useQueue, useSettings } from './data';
import { RebillModal, rebillable } from './Rebill';
import { count, errorText, FormDialog, label, LoadError, Money, MoreFilters, NoAccess, paths, PickTag, usePhone, useListExport, phoneDue, phoneLine } from './shared';
import { BarSteps } from './BarSteps';
import { findingTodo } from './todo';
import type { Claim } from './types';
import { PayerFilter, usePayers } from './payerFilter';

const TABS = ['draft', 'approved', 'submitted', 'rejected', 'no_response', 'balance', 'all'] as const;
type Tab = (typeof TABS)[number];
const EMPTY: Record<Tab, string> = { draft: 'No draft claims', approved: 'No approved claims', submitted: 'No claims with a payer', rejected: 'No rejected claims', no_response: 'No claims without an answer', balance: 'No claims with an open balance', all: 'No claims' };
/** Names in the address that earlier links use, and the tab they mean now. */
const OLD: Record<string, { tab: Tab; state?: string }> = { accepted: { tab: 'submitted' }, adjudicated: { tab: 'all', state: 'adjudicated' }, closed: { tab: 'all', state: 'closed' }, voided: { tab: 'all', state: 'voided' }, superseded: { tab: 'all', state: 'superseded' } };
const KEYS = ['member', 'payer', 'staff', 'program', 'site', 'hold', 'tag', 'worked', 'frequency', 'form', 'prepared', 'batch', 'state', 'from', 'to', 'age', 'min', 'max', 'open', 'filing', 'sent_from', 'sent_to', 'decided_from', 'decided_to', 'owed', 'rebilled'] as const;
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

export function ClaimsPage() {
  const { can } = useMeta();
  return can('claim.view') ? <ClaimList /> : <Page><NoAccess what="see claims" /></Page>;
}

function ClaimList() {
  const { can, meta, picklist } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const phone = usePhone(); const refresh = useBillingRefresh(); const settings = useSettings();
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
    return [...stateFilters(tab, silentDays), ...eq('member_id', p.member), ...payers.filter(p.payer), ...eq('prepared_by', p.prepared), ...eq('frequency', p.frequency), ...eq('form', p.form), ...eq('batch_id', p.batch), ...(tab === 'all' ? eq('status', p.state) : []),
      ...has('tags', p.tag), ...has('staff_ids', p.staff), ...has('site_ids', p.site), ...(p.program ? [{ field: 'claim_program', op: 'in' as const, value: [p.program] }] : []), ...has('hold_reasons', p.hold), ...(p.worked ? [{ field: 'worked', op: p.worked === 'yes' ? 'eq' as const : 'ne' as const, value: true }] : []),
      ...(p.from && p.to ? [{ field: 'service_from', op: 'between' as const, value: [p.from, p.to] }] : []), ...(p.age ? [{ field: 'submitted_at', op: 'lte' as const, value: silentSince(Number(p.age)) }, { field: 'status', op: 'in' as const, value: WITH_PAYER }] : []),
      ...span('submitted_at', p.sent_from, p.sent_to), ...span('adjudicated_at', p.decided_from, p.decided_to), ...(p.rebilled ? [{ field: 'rebilled', op: p.rebilled === 'yes' ? 'eq' as const : 'ne' as const, value: true }] : []), ...(p.owed ? [{ field: 'patient_responsibility', op: p.owed === 'member' ? 'gt' as const : 'lte' as const, value: 0 }, { field: 'balance', op: 'gt' as const, value: 0 }] : []),
      ...(p.min ? [{ field: 'total_charge', op: 'gte' as const, value: Number(p.min) }] : []), ...(p.max ? [{ field: 'total_charge', op: 'lte' as const, value: Number(p.max) }] : []), ...(p.open ? [{ field: 'balance', op: 'gte' as const, value: Number(p.open) }] : []),
      ...(p.filing ? [{ field: 'filing_deadline', op: p.filing === 'past' ? 'lt' as const : 'between' as const, value: p.filing === 'past' ? agencyToday() : [agencyToday(), p.filing === 'near' ? agencyDay().add(warnDays, 'day').format('YYYY-MM-DD') : '2999-12-31'] }] : [])];
  };
  const filters = filterList(); const [order, setOrder] = useState<Sort | null>(null);
  const sorted = (field: string) => ({ sorter: true as const, sortOrder: order?.field === field ? (order.dir === 'desc' ? 'descend' as const : 'ascend' as const) : null, showSorterTooltip: false, key: field });
  const by = tab === 'draft' || tab === 'approved' || tab === 'all' ? 'created_at' : tab === 'balance' ? 'adjudicated_at' : 'submitted_at'; const sort: Sort[] = order ? [order, { field: 'number', dir: 'desc' }] : [{ field: by, dir: tab === 'no_response' ? 'asc' : 'desc' }, { field: 'number', dir: 'desc' }];
  const files = useListExport(); const listParams = { q: q || undefined, filters, sort }; const more = useMore('claims', page, pageSize, listParams); const list = useRecords('claim', { ...listParams, page: more.page, pageSize: more.size }); const came = more.hold(list.data, list.error); const queue = useQueue(); const silent = useRecords('claim', { filters: stateFilters('no_response', silentDays), pageSize: 1 }); const owing = useRecords('claim', { filters: stateFilters('balance', silentDays), pageSize: 1 });
  const summed = tab === 'balance' ? 'balance' : 'total_charge'; const totals = useAggregate('claim', { q: q || undefined, filters, groupBy: [], sums: [summed] });
  const sum = totals.data?.rows.reduce((n, r) => n + (r.sums?.[summed] ?? 0), 0);
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] });
  const sites = useAll('site', { sort: [{ field: 'name', dir: 'asc' }] });
  const rows = came.records as Claim[]; const filtered = Boolean(q || KEYS.some((k) => p[k])); const total = came.total; const countOf = (...states: string[]) => states.reduce((s, x) => s + Number(queue.data?.claims.find((c) => c.status === x)?.count ?? 0), 0);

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
  // The member is the name of a claim; what its checks or the payer said takes the wide column.
  const first = (r: Claim) => r.scrub_results?.errors?.[0] ?? r.scrub_results?.warnings?.[0]; const finding = (r: Claim) => findingTodo(first(r));
  const checksFirst = tab === 'draft' || tab === 'approved';
  // In the list of all claims: what somebody has to do with this one now. Nothing where nothing is left to do.
  const nextStep = (r: Claim) => (r.status === 'draft' ? finding(r) || 'Review and approve' : r.status === 'approved' ? 'Send to the payer' : r.status === 'rejected' ? r.last_status ?? 'Correct and send again' : r.status === 'submitted' || r.status === 'accepted' ? 'Waiting for the payer' : r.status === 'adjudicated' && Number(r.balance) > 0 ? 'Follow up with the payer' : '');
  /** When it has to be done, in words: red only when late. */
  // Days are counted out only when the day is close (the agency's filing warning) or past: the same far day on every row says nothing.
  const due = (r: Claim): { words: string; late: boolean } | null => {
    const today = dayjs(agencyToday()); const off = (date: string) => dayjs(date.slice(0, 10)).diff(today, 'day');
    if (['draft', 'approved', 'rejected'].includes(r.status)) { if (!r.filing_deadline) return null; const n = off(r.filing_deadline); return n < 0 ? { words: dueWords(r.filing_deadline, agencyToday()).words, late: true } : n > warnDays ? null : { words: n === 0 ? 'File today' : `File in ${count(n, 'day')}`, late: false }; }
    if (WITH_PAYER.includes(r.status) && r.submitted_at) { const n = -off(zoned(r.submitted_at).format('YYYY-MM-DD')); return n > silentDays ? { words: `Answer ${count(n - silentDays, 'day')} late`, late: true } : null; }
    return null;
  };
  const when = (r: Claim) => { const d = due(r); return d ? <span className={d.late ? 'ss-due is-late' : undefined}>{d.words}</span> : null; };
  // The tag is left out where every row of a view would carry the same one; a warning or an error always shows.
  const oneState = tab !== 'all' && new Set(rows.map((r) => r.status)).size === 1;
  const state = (r: Claim) => (checksFirst && first(r) ? <ScrubTag claim={r} /> : oneState ? null : <PickTag list="claim_status" value={r.status} />);
  const todo = (r: Claim) => (checksFirst || tab === 'all' ? nextStep(r) : r.last_status ?? (r.status === 'submitted' ? 'No answer yet' : ''));
  const shownAmount = (r: Claim) => (tab === 'balance' ? r.balance : r.total_charge);
  // Since when the payer has had it: only for a claim that is with the payer and not yet answered.
  const waited = (r: Claim) => (r.submitted_at && (WITH_PAYER as readonly string[]).includes(r.status) ? count(Math.max(0, dayjs(agencyToday()).diff(zoned(r.submitted_at).format('YYYY-MM-DD'), 'day')), 'day') : null);
  // On a phone (Airwallex's bill list): the member at the left, the amount at the right with its state under it, and under the name
  // the day it is due, a step only where it says more than the tab does, and the claim's number.
  const tag = (r: Claim) => (checksFirst && first(r) ? <ScrubTag claim={r} /> : <PickTag list="claim_status" value={r.status} />);
  const manyPayers = new Set(rows.map((r) => r.payer_id)).size > 1;
  const phoneColumns: NonNullable<TableProps<Claim>['columns']> = [
    { title: 'Member', key: 'member', render: (_, r) => <Named name={label(r, 'member_id')} /> },
    { title: 'Due date', ...sorted(sent && tab !== 'rejected' ? 'submitted_at' : 'filing_deadline'), render: (_, r) => {
      const d = due(r); const unsent = ['draft', 'approved', 'rejected'].includes(r.status);
      const day = unsent ? r.filing_deadline && phoneDue(r.filing_deadline) : d && <span className="ss-due is-late">{d.words}</span>;
      return phoneLine(day, TAB_STEPS[tab]?.includes(todo(r)) ? null : todo(r), r.number, manyPayers && label(r, 'payer_id', ''));
    } },
    { title: 'Amount', ...sorted(tab === 'balance' ? 'balance' : 'total_charge'), render: (_, r) => <span className="bl-stated"><Money value={shownAmount(r)} strong /><small>{tag(r)}</small></span> },
  ];
  const others: NonNullable<TableProps<Claim>['columns']> = [
    { title: 'Charged', key: 'charge', align: 'right', render: (_, r) => <Money value={r.total_charge} /> },
    ...((tab === 'balance' || tab === 'all') && rows.some((r) => Number(r.total_paid)) ? [{ title: 'Paid', key: 'paid', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} blank /> }, { title: 'Balance', key: 'balance', align: 'right' as const, render: (_: unknown, r: Claim) => (Number(r.total_paid) ? <Money value={r.balance} blank /> : null) }] : []),
    { title: 'Payer', key: 'payer', render: (_, r) => label(r, 'payer_id', '') },
    { title: 'Service dates', key: 'dates', render: (_, r) => <>{formatDate(r.service_from)}{r.service_to && r.service_to !== r.service_from ? ` to ${formatDate(r.service_to)}` : ''}</> },
    ...(sent ? [{ title: 'Sent', key: 'sent', render: (_: unknown, r: Claim) => r.submitted_at && formatDate(r.submitted_at) }] : []),
    ...(tab === 'approved' ? [{ title: 'Batch', key: 'batch', render: (_: unknown, r: Claim) => r.batch_id ?? '' }] : []),
    ...(rows.some((r) => r.tags?.length || r.worked) ? [{ title: 'Tags', key: 'tags', render: (_: unknown, r: Claim) => <ClaimTagList claim={r} /> }] : []),
  ];

  // On a wider screen (Stripe's invoice list): the amount first and bold, how the claim stands beside it, then whose it is and what to do.
  const taken = ['payer', tab === 'balance' ? 'balance' : 'charge'];
  const columns: NonNullable<TableProps<Claim>['columns']> = [
    { title: tab === 'balance' ? 'Balance' : 'Charged', key: tab === 'balance' ? 'balance' : 'charge', align: 'right', render: (_, r) => <Money value={shownAmount(r)} strong /> },
    ...(!oneState ? [{ title: 'Status', key: 'status', className: 'ls-keep', render: (_: unknown, r: Claim) => state(r) }] : []),
    { title: 'Member', key: 'member', className: 'ls-keep', render: (_, r) => <Named name={label(r, 'member_id')} number={[r.number, kindOf(r)].filter(Boolean).join(', ')} /> },
    // What a payer wrote can be long and takes the free width; our own next steps are short and take what they need.
    ...(checksFirst || tab === 'all' || rows.some((r) => r.last_status) ? [{ title: checksFirst || tab === 'all' ? 'Next step' : 'Last answer', key: 'next', className: checksFirst || tab === 'all' ? undefined : 'ls-wide', render: (_: unknown, r: Claim) => <Cut more={r.status === 'draft' ? first(r)?.message : undefined}>{oneState && checksFirst && first(r) ? <><ScrubTag claim={r} /> </> : null}{checksFirst || tab === 'all' ? todo(r) : r.last_status}</Cut> }] : []),
    ...(before ? [{ title: 'File by', key: 'deadline', className: 'ls-keep', render: (_: unknown, r: Claim) => when(r) ?? formatDate(r.filing_deadline) }] : rows.some((r) => due(r)) && tab !== 'balance' && tab !== 'all' ? [{ title: 'Late', key: 'due', render: (_: unknown, r: Claim) => due(r) && <span className="ss-due is-late">{due(r)!.words.replace('Answer ', '')}</span> }] : []),
    { title: 'Payer', key: 'payer', className: 'ls-keep', render: (_, r) => label(r, 'payer_id', '') },
    // How long the payer has had it, oldest first when sorted.
    ...(rows.some((r) => waited(r)) ? [{ title: 'Waiting', className: 'ls-keep', ...sorted('submitted_at'), render: (_: unknown, r: Claim) => waited(r) }] : []),
    ...others.filter((c) => !taken.includes(String(c.key))),
  ];

  const nameOf = (o: { data?: RecordRow[] }) => (o.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const people = meta.people.filter((x) => x.status === 'active').map((x) => ({ value: x.id, label: x.name })); const listed = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const one = (key: Key, name: string, options: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} onChange={(v?: string) => narrow({ [key]: v })} showSearch={searchBox(options.length)} options={options} />;
  const amount = (key: Key, name: string) => <InputNumber key={key} className="ss-full" min={0} prefix="$" placeholder={name} aria-label={name} defaultValue={p[key] ? Number(p[key]) : undefined} onBlur={(e) => narrow({ [key]: e.target.value.replace(/[^\d.]/g, '') || null })} onPressEnter={(e) => narrow({ [key]: e.currentTarget.value.replace(/[^\d.]/g, '') || null })} />;
  const range = (from: Key, to: Key, name: string, first: string) => <DatePicker.RangePicker key={from} aria-label={name} format={DATE_FORMATS} placeholder={[first, 'to']} value={p[from] && p[to] ? [dayjs(p[from]), dayjs(p[to])] : null} onChange={(d) => narrow({ [from]: d?.[0]?.format('YYYY-MM-DD'), [to]: d?.[1]?.format('YYYY-MM-DD') })} />;
  const main = [<PayerFilter key="payer" value={p.payer} onChange={(v) => narrow({ payer: v })} />, tab === 'all' ? one('state', 'Status', listed('claim_status')) : one('staff', 'Rendering provider', people)]; const mainKeys: Key[] = ['payer', tab === 'all' ? 'state' : 'staff'];
  const rest = [...(tab === 'all' ? [one('staff', 'Rendering provider', people)] : []), one('program', 'Program', nameOf(programs)), one('site', 'Site', nameOf(sites)), <DatePicker.RangePicker key="dates" aria-label="Service dates" format={DATE_FORMATS} placeholder={['Service from', 'to']} value={p.from && p.to ? [dayjs(p.from), dayjs(p.to)] : null} onChange={(d) => narrow({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />,
    ...(tab === 'draft' || tab === 'approved' ? [] : [range('sent_from', 'sent_to', 'Date sent', 'Sent from'), range('decided_from', 'decided_to', 'Date decided', 'Decided from')]), one('rebilled', 'Rebilled', [{ value: 'yes', label: 'Rebilled' }, { value: 'no', label: 'Not rebilled' }]), ...(before ? [] : [one('owed', 'Balance owed by', [{ value: 'payer', label: 'Payer' }, { value: 'member', label: 'Member' }])]),
    amount('min', 'Charged at least'), amount('max', 'Charged at most'), ...(before ? [] : [amount('open', 'Balance at least'), one('age', 'Waiting for the payer', [15, 30, 60, 90, 120].map((d) => ({ value: String(d), label: `Over ${d} days` })))]), one('filing', 'Filing limit', [{ value: 'inside', label: 'Inside the limit' }, { value: 'near', label: `Ends within ${warnDays} days` }, { value: 'past', label: 'Past the limit' }]),
    one('hold', 'Hold reason', listed('hold_reason')), one('tag', 'Tag', listed('claim_tag')), one('worked', 'Worked', [{ value: 'no', label: 'Not worked' }, { value: 'yes', label: 'Worked' }]), one('frequency', 'Claim type', listed('claim_frequency')), one('form', 'Billing type', listed('claim_form')), one('prepared', 'Prepared by', people)];
  const restOn = KEYS.filter((k) => p[k] && !mainKeys.includes(k) && !['member', 'batch', 'to', 'sent_to', 'decided_to'].includes(k)).length; const mainOn = mainKeys.filter((k) => p[k]).length;
  const about = p.member ? `Member ${rows[0] ? label(rows[0], 'member_id', '') : ''}` : p.batch ? `Batch ${p.batch}` : null;

  const narrowedBy = <>{about && <Button icon={<Icon name="close" />} iconPlacement="end" className="ls-on" onClick={() => narrow({ member: null, batch: null })}>{about}</Button>}
    {filtered && <Button type="text" onClick={() => { setText(''); narrow({ q: null, ...Object.fromEntries(KEYS.map((k) => [k, null])) }); }}>Clear</Button>}</>;
  const drafts = chosen.filter((r) => r.status === 'draft'); const unsent = chosen.filter((r) => ['draft', 'approved'].includes(r.status)); const toBatch = chosen.filter((r) => r.status === 'approved' && electronic(r)); const answered = chosen.filter((r) => ['submitted', 'accepted', 'adjudicated', 'rejected'].includes(r.status)); const again = chosen.filter(rebillable); const part = (n: number) => (n < chosen.length ? ` ${n}` : '');
  const steps = [
    ...(can('billing.correct') && again.length ? [{ key: 'rebill', label: `Rebill${part(again.length)}`, onClick: () => setRebilling(again) }] : []),
    ...(canEdit ? [{ key: 'tags', label: 'Change tags', onClick: () => setTagging(true) }, { key: 'worked', label: chosen.every((c) => c.worked) ? 'Mark not worked' : 'Mark worked', onClick: () => void markWorked(chosen, !chosen.every((c) => c.worked)) }] : []),
    ...(can('feature.print') ? [{ key: 'print', label: 'Print claim forms', onClick: () => navigate(`${paths.claims}/print?ids=${chosen.filter((c) => c.form !== 'invoice').map((c) => c.id).join(',')}`), disabled: chosen.every((c) => c.form === 'invoice') }] : []),
  ];
  const every = useRecords('claim', { pageSize: 1 }).data?.total;
  const view = (t: Tab, name: string, n?: number, late?: boolean) => ({ key: t, name, count: n, late });
  // The view in front says how many it lists and what they add up to, narrowed or not.
  const summedUp = total && sum !== undefined ? formatMoney(sum) : null;
  const views = [view('draft', 'Drafts', countOf('draft')), view('approved', 'Approved', countOf('approved')), view('submitted', 'With the payer', countOf(...WITH_PAYER)), view('rejected', 'Rejected', countOf('rejected'), true), view('no_response', 'No answer', silent.data?.total, true), view('balance', 'Open balance', owing.data?.total), view('all', 'All claims', every)];
  const said = (options: Array<{ value: string; label: string }>, key: Key) => (p[key] ? options.find((o) => o.value === p[key])?.label ?? '…' : null);
  const chip = (key: Key, name: string, options: Array<{ value: string; label: string }>) => ({ key, name, said: said(options, key), control: one(key, name, options), clear: () => narrow({ [key]: null }) });
  const chips = [
    { key: 'payer', name: 'Payer', said: said([...payers.categories, ...payers.payers], 'payer'), control: main[0], clear: () => narrow({ payer: null }) },
    tab === 'all' ? chip('state', 'Status', listed('claim_status')) : chip('staff', 'Rendering provider', people),
    { key: 'dates', name: 'Service dates', said: p.from && p.to ? `${formatDate(p.from)} to ${formatDate(p.to)}` : null, control: rest.find((x) => x.key === 'dates'), clear: () => narrow({ from: null, to: null }) },
  ];
  const create = can('claim.create') ? <NewButton words="Create claims" onClick={() => navigate(`${paths.charges}?tab=ready`)} /> : null;
  const choices = <StateTabs value={tab} onChange={go} items={views.map((v) => { const n = v.key === tab && list.data ? total : v.count; return { key: v.key, label: <>{v.name}{n !== undefined && <small className={v.late && n ? 'is-late' : undefined}>{formatNumber(n)}</small>}{v.key === tab && summedUp && !phone && <small> · {summedUp}</small>}</> }; })} />;
  const lead = tab === 'approved' && canSubmit ? <Button type="primary" className="ls-compact" loading={busy === 'batch'} disabled={!countOf('approved')} onClick={() => void batchAll()}>Create batches</Button> : tab === 'no_response' && canSubmit ? <Button className="ls-compact" loading={busy === 'status'} disabled={!silent.data?.total} onClick={() => void askStatus(null)}>Check all statuses</Button> : create;
  return (
    <Page className="ss-list ls-led">
      {phone && choices}
      <ListHead title="Claims" about={phone ? summedUp && `${count(total, 'claim')}${NEXT[tab] ? ` ${NEXT[tab]}` : ''} · ${summedUp}` : undefined} view={phone ? <ViewSwitch value="claims" views={[{ key: 'claims', name: 'Claims' }]} /> : null} actions={<><MoreActions folded={<FavoriteLine title="Claims" />} items={[...files('claim', listParams, ['number', 'frequency', 'form', 'status', 'member_id', 'payer_id', 'payer_claim_number', 'service_from', 'service_to', 'line_count', 'staff_ids', 'site_ids', 'total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'patient_responsibility', 'written_off', 'balance', 'hold_reasons', 'tags', 'batch_id', 'submitted_at', 'last_status', 'adjudicated_at', 'filing_deadline', 'prepared_by', 'approved_by'],
        ['number', 'member_id', 'payer_id', 'status', 'service_from', 'service_to', 'total_charge', 'total_paid', 'balance', 'submitted_at', 'filing_deadline', 'payer_claim_number']), ...(before && canEdit ? [{ key: 'check', label: 'Recheck', disabled: !rows.length || tab === 'rejected', onClick: () => void recheck(rows) }] : [])]} />{lead}</>}>
        {phone && <><ListSearch what="claims" value={text} onChange={setText} /><MoreFilters active={mainOn + restOn}>{[...main, ...rest]}</MoreFilters>{narrowedBy}</>}
      </ListHead>
      {!phone && choices}
      {!phone && (
        <div className="ls-filters">
          <ListSearch what="claims" value={text} onChange={setText} />
          <FilterChips chips={chips} />
          <MoreFilters active={restOn - (p.from ? 1 : 0)}>{rest.filter((x) => x.key !== 'dates')}</MoreFilters>
          {narrowedBy}
        </div>
      )}
      {chosen.length > 0 && (
        <div className="ss-bulk-bar" role="region" aria-label="Actions for selected claims">
          <b>{chosen.length} selected, {formatMoney(chosen.reduce((s, r) => s + Number(r.total_charge ?? 0), 0))}</b>
          <BarSteps phone={phone} more={steps} busy={busy === 'worked'} steps={[
            canSubmit && drafts.length > 0 && { key: 'approve', saves: true, label: `Approve${part(drafts.length)}`, run: () => setApproving(drafts) },
            canSubmit && toBatch.length > 0 && { key: 'batch', label: `Create ${new Set(toBatch.map(groupOf)).size > 1 ? 'batches' : 'batch'}${toBatch.length < chosen.length ? ` from ${toBatch.length}` : ''}`, loading: busy === 'batch', run: () => void makeBatches(toBatch) },
            canEdit && unsent.length > 0 && { key: 'check', label: `Recheck${part(unsent.length)}`, loading: busy === 'check', run: () => void recheck(unsent) },
            canSubmit && answered.length > 0 && { key: 'status', label: `Check status${part(answered.length)}`, loading: busy === 'status', run: () => void askStatus(answered) },
          ]} />
          <span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setChosen([])}>Clear</Button>
        </div>
      )}
      {list.error && !came.failed ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load claims" /> : (
        <DataTable<Claim> what="claims" className="bl-claims" rowKey="id" loading={list.isLoading} dataSource={rows} columns={phone ? phoneColumns : columns} scroll={{ x: 'max-content' }} onChange={(_, __, by, extra) => { if (extra.action !== 'sort' || Array.isArray(by)) return; setOrder(by.order ? { field: String(by.columnKey), dir: by.order === 'descend' ? 'desc' : 'asc' } : null); setPage(1); }} opens={{ to: (r) => paths.claim(r.id) }}
          cards={['Due date', 'Amount']}
          rowSelection={{ selectedRowKeys: chosen.map((r) => r.id), preserveSelectedRowKeys: true, onChange: (_, picked) => setChosen(picked.filter(Boolean)), getCheckboxProps: (r) => ({ 'aria-label': `Select claim ${r.number}` }) as unknown as Record<string, unknown> }}
          locale={{ emptyText: <Nothing title={filtered ? 'No claims found' : EMPTY[tab]}>{tab === 'draft' && !filtered && can('claim.create') && <Link className="ant-btn ant-btn-default" to={`${paths.charges}?tab=ready`}>Charges ready to bill</Link>}</Nothing> }}
          pagination={{ more: more.pager(came.failed, () => void list.refetch()), current: more.page, pageSize: more.size, total, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], hideOnSinglePage: total <= 25, onChange: (n, size) => { setPage(size === pageSize ? n : 1); setPageSize(size); }, }} />
      )}
      <ApproveModal claims={approving} onClose={() => setApproving(null)} onDone={() => setChosen([])} />
      <RebillModal claims={rebilling} onClose={() => setRebilling(null)} onDone={() => setChosen([])} />
      {tagging && <TagDialog claims={chosen} options={listed('claim_tag')} onClose={() => setTagging(false)} onDone={() => { refresh(); setChosen([]); }} />}
      {checked && <Modal open width={640} title={`${count(checked.length, 'claim')} checked`} onCancel={() => setChecked(null)} footer={<Button onClick={() => setChecked(null)}>Close</Button>}>
        <DataTable<Checked> scroll={{ x: 'max-content' }} size="small" rowKey="id" dataSource={[...checked].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))} pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={{ to: (x) => paths.claim(x.id) }} cards={['Result', 'First finding']}
          columns={[{ title: 'Claim', render: (_, x) => <b className="ss-keep">{x.number}</b> }, { title: 'Result', render: (_, x) => (x.state === 'errors' ? <Status tone="bad">{count(x.errors, 'error')}</Status> : x.state === 'warnings' ? <Status tone="warn">{count(x.warnings, 'warning')}</Status> : x.state === 'sent' ? 'Already sent' : 'Passed') }, { title: 'First finding', render: (_, x) => <span className="bl-needs">{x.first}</span> }]} />
      </Modal>}
    </Page>
  );
}
/** The step that a tab already says by its name: a row does not repeat it. */
const TAB_STEPS: Partial<Record<Tab, string[]>> = { draft: ['Review and approve'], approved: ['Send to the payer'], submitted: ['Waiting for the payer', 'No answer yet'], no_response: ['Waiting for the payer', 'No answer yet'], rejected: ['Correct and send again'], balance: ['Follow up with the payer'] };
/** On a phone the rows do not repeat what is next for all of them: it stands once, beside the count. */
const NEXT: Partial<Record<Tab, string>> = { draft: 'to review', approved: 'to send', submitted: 'waiting for the payer', no_response: 'without an answer', rejected: 'to correct', balance: 'to follow up' };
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
