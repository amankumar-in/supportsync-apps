// Charges: every service on its way to a claim, one list split by state. Follows the charge review queues of the leading practice systems: what holds a
// charge stands in its row, the oldest hold first, and steps work on one charge or many. Older links with ?show= or ?status= still open the right tab.
import { useMore } from '../../platform/more';
import { BarSteps } from './BarSteps';
import { App, Button, Modal, Select, Tabs, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatNumber, agencyDay, agencyToday, formatDate, formatMoney } from '../../lib/format';
import { landing } from '../../lib/landing';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow, Sort } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Cut, ListHead, ListSearch, Named, NewButton, ViewSwitch } from '../../ui/ListBar';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { Service, useServiceName } from './Service';
import { StartImport } from '../imports/StartImport';
import { ChargeBatches } from './ChargeBatches';
import { NewChargeDrawer } from './ChargeForm';
import { ChargeGrid } from './ChargeGrid';
import { ChargeDrawer } from './ChargePanel';
import { blocking, ChargeStepDialog, isOpen, useChargeStep, warningsOf, type ChargeStep } from './chargeShared';
import { ChargeRules } from './BillingRules';
import { GroupHolds, MissingCharges, NotBillable, StaffReview } from './ChargeWork';
import { billingPost, useAll, useBillingRefresh, useQueue, useSettings } from './data';
import { AgeTag, codeText, count, DeadlineTag, errorText, label, LoadError, Money, MoreFilters, NoAccess, paths, PickTag, usePhone, usePickLabel, useListExport } from './shared';
import { act } from '../cards/data';
import { holdTodo } from './todo';
import { askedPayerBody, PayerFilter, usePayers } from './payerFilter';
import { STANDS } from './Period';
import type { Charge } from './types';
import { UnbilledEligibilityDialog } from './UnbilledEligibility';

const TABS = ['approve', 'ready', 'held', 'missing', 'deadline', 'encounter_only', 'on_claim', 'non_billable', 'billed', 'all'] as const;
type Tab = (typeof TABS)[number];
/** Pages of their own behind the More menu, with the way back in the top bar. */
const BESIDE: Record<string, { /** None when the page writes its own title and button. */ title?: string; show: () => React.ReactNode }> = { entry: { title: 'Enter charges', show: () => <ChargeGrid /> }, batches: { title: 'Charge batches', show: () => <ChargeBatches /> }, holds: { show: () => <GroupHolds /> }, review: { title: 'Staff service review', show: () => <StaffReview /> }, rules: { show: () => <ChargeRules /> } };
const EMPTY: Record<Tab, string> = { approve: 'No charges to approve', ready: 'No charges ready to bill', held: 'No charges on hold', missing: '', deadline: 'No charges near their filing deadline', encounter_only: 'No reported-only charges', on_claim: 'No charges on claims', non_billable: '', billed: 'No paid, denied or written-off charges', all: 'No charges' };
const unclaimed: Filter = { field: 'claim_id', op: 'is_empty' };

function stateFilters(tab: Tab, warnDays: number, approval: boolean): Filter[] {
  switch (tab) {
    case 'approve': return [{ field: 'status', op: 'in', value: ['ready', 'encounter_only'] }, unclaimed, { field: 'approved_at', op: 'is_empty' }];
    case 'ready': return [{ field: 'status', op: 'eq', value: 'ready' }, unclaimed, ...(approval ? [{ field: 'approved_at', op: 'is_not_empty' as const }] : [])];
    case 'held': return [{ field: 'status', op: 'eq', value: 'held' }];
    case 'encounter_only': return [{ field: 'status', op: 'eq', value: 'encounter_only' }, unclaimed];
    case 'deadline': return [{ field: 'status', op: 'in', value: ['ready', 'held', 'encounter_only'] }, unclaimed, { field: 'filing_near', op: 'in', value: [String(warnDays)] }];
    case 'on_claim': return [{ field: 'status', op: 'eq', value: 'on_claim' }];
    case 'billed': return [{ field: 'status', op: 'in', value: ['paid', 'denied', 'written_off'] }];
    default: return [];
  }
}

interface BuildResult { claims: Array<RecordRow & { number: string; scrub_passed: boolean | null; scrub_results?: { warnings: unknown[] } | null; total_charge: number | null }>; skipped: Array<{ line: string; reason: string }> }

export function ChargesPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const beside = BESIDE[params.get('tab') ?? params.get('show') ?? ''];
  if (!can('service_line.view')) return <Page><NoAccess what="see charges" /></Page>;
  if (beside) return <Page>{beside.title && <Head title={beside.title} back={{ to: paths.charges, label: 'Charges' }} />}{beside.show()}</Page>;
  return <ChargeList />;
}

function ChargeList() {
  const { can, picklist, meta } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const phone = usePhone(); const pick = usePickLabel(); const refresh = useBillingRefresh(); const step = useChargeStep(); const serviceName = useServiceName();
  const [params, setParams] = useSearchParams(); const settings = useSettings(); const warnDays = settings.data?.settings.filingWarnDays ?? 30; const approval = Boolean(settings.data?.settings.chargeApproval);
  const asked = params.get('tab') ?? params.get('show') ?? params.get('status'); const queue = useQueue(); const c = queue.data?.charges; const [first, setFirst] = useState<typeof c>(); useEffect(() => { if (c && !first) setFirst(c); }, [c, first]);
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : params.get('charge') || params.get('batch') || params.get('member') || params.get('authorization') ? 'all' : landing<Tab>(null, 'ready', ['approve', 'held', 'deadline'], first && { ready: first.ready, approve: approval ? first.to_approve : 0, held: first.held, deadline: first.deadline_risk });
  const p = { member: params.get('member'), payer: params.get('payer'), program: params.get('program'), staff: params.get('staff'), hold: params.get('hold'), authorization: params.get('authorization'), batch: params.get('batch'), from: params.get('from'), to: params.get('to'), state: params.get('state'), position: params.get('position') };
  const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(50); const [chosen, setChosen] = useState<Charge[]>([]); const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<ChargeStep | null>(null); const [adding, setAdding] = useState(params.get('add') === '1'); const [built, setBuilt] = useState<BuildResult | null>(null); const [eligibility, setEligibility] = useState(false); const [importing, setImporting] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const canEdit = can('service_line.edit'); const canBuild = can('claim.create'); const mayDecide = can('billing.submit');

  const update = (changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; });
  const narrow = (changes: Record<string, string | null | undefined>) => { update(changes); setPage(1); setChosen([]); };
  const go = (next: string) => narrow({ tab: next, show: null, status: null, hold: null, state: null, position: null, sort: null });
  const payers = usePayers();
  // The agency's own target for putting a charge on a claim: the contract's, or the one in Claim settings (the same rule as Missing charges).
  const contracts = useAll('payer_contract', { filters: [{ field: 'filing_target_days', op: 'gt', value: 0 }] }, can('payer_contract.view')).data;
  const late = (r: Charge) => { const target = Number(contracts?.find((x) => x.id === r.contract_id)?.filing_target_days ?? settings.data?.settings.claimTargetDays ?? 0); return target > 0 && ['ready', 'encounter_only'].includes(r.status) && !r.claim_id ? agencyDay().diff(String(r.service_date).slice(0, 10), 'day') - target : 0; };
  const filters = useMemo<Filter[]>(() => {
    const eq = (field: string, value: string | null) => (value ? [{ field, op: 'eq' as const, value }] : []);
    return [...stateFilters(tab, warnDays, approval), ...eq('member_id', p.member), ...payers.filter(p.payer), ...eq('program_id', p.program), ...eq('rendering_user_id', p.staff), ...eq('authorization_id', p.authorization), ...eq('charge_batch_id', p.batch), ...(tab === 'all' ? [...eq('status', p.state), ...eq('position', p.position)] : []), ...(p.hold ? [{ field: 'hold_reasons', op: 'contains' as const, value: p.hold }] : []), ...(p.from && p.to ? [{ field: 'service_date', op: 'between' as const, value: [p.from, p.to] }] : [])];
  }, [tab, warnDays, approval, p.member, payers, p.payer, p.program, p.staff, p.authorization, p.batch, p.state, p.position, p.hold, p.from, p.to]);
  const sort: Sort[] = tab === 'held' ? [{ field: 'held_at', dir: 'asc' }] : [{ field: tab === 'deadline' ? 'filing_deadline' : 'service_date', dir: tab === 'deadline' ? 'asc' : 'desc' }, { field: 'number', dir: 'desc' }];
  const files = useListExport(); const listParams = { q: q || undefined, filters, sort }; const own = tab !== 'missing' && tab !== 'non_billable'; const more = useMore('charges', page, pageSize, listParams); const list = useRecords('service_line', { ...listParams, page: more.page, pageSize: more.size }, own); const came = more.hold(list.data, list.error);
  const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] });
  const rows = came.records as Charge[]; const named = rows[0]; const filtered = Boolean(q || Object.values(p).some(Boolean));

  const work = async (key: string, run: () => Promise<unknown>) => { setBusy(key); try { await run(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };
  const build = (body: Record<string, unknown>) => work('build', async () => { const r = await billingPost<BuildResult>('/claims/build', body); refresh(); setChosen([]); if (r.claims.length) setBuilt(r); else message.warning(r.skipped[0]?.reason ?? 'No claims created.'); });
  const buildAll = () => modal.confirm({ title: 'Create claims from ready charges?', okText: 'Create claims', content: `${count((c?.ready ?? 0) + (approval ? 0 : c?.encounter_only ?? 0), 'charge')}${p.payer || p.program || p.member ? ', limited by your filters,' : ''} become draft claims, grouped as each contract says. Nothing is sent.`, onOk: () => build({ ...askedPayerBody(p.payer), ...(p.program ? { programId: p.program } : {}), ...(p.member ? { memberId: p.member } : {}) }) });
  const recheck = (ids: string[] | null) => work('recheck', async () => {
    if (!ids) { const r = await billingPost<{ checked: number; ready: number }>('/charges/recheck', { status: 'held', ...askedPayerBody(p.payer), ...(p.member ? { memberId: p.member } : {}) }); message.success(`${count(r.checked, 'charge')} checked, ${r.ready} now ready`); }
    else { let ready = 0; for (const id of ids) { const r = await billingPost<{ charge: Charge }>(`/charges/${id}/recheck`); if (r.charge.status !== 'held') ready += 1; } message.success(`${count(ids.length, 'charge')} checked, ${ready} ready`); setChosen([]); }
    refresh();
  });
  // The charges an approved authorization is waiting to be linked to, all at once: each to the one of its member that covers it.
  const toLink = (list: Charge[]) => list.filter((r) => r.status === 'held' && (r.hold_reason === 'authorization_to_link' || blocking(r).some((x) => x.code === 'authorization_to_link')));
  const link = (charges: Charge[]) => modal.confirm({ title: `Link ${count(charges.length, 'charge')} to the authorization that covers it?`, content: 'Each is linked to an approved authorization of its member with the same date and code, and checked again.', okText: 'Link', onOk: () => work('link', async () => {
    const r = await act<{ linked: number; left: number; why: string | null }>('link_charge_authorizations', { charge_ids: charges.map((x) => x.id) });
    void message.open({ type: r.left ? 'warning' : 'success', content: r.left ? `${r.linked} linked, ${r.left} not. ${r.why ?? ''}` : `${count(r.linked, 'charge')} linked` }); setChosen([]); refresh();
  }) });
  const many = (name: string, charges: Charge[], word: string) => work(name, async () => { await step(name, { charge_ids: charges.map((x) => x.id) }, word); setChosen([]); });

  // The member is the name of a charge; what holds it, or else what was done, takes the wide column.
  // As the claims list does it (Stripe): the amount first and bold, how the charge stands beside it, then whose it is.
  const state = (r: Charge) => <PickTag list="line_status" value={r.status} />;
  const columns: NonNullable<TableProps<Charge>['columns']> = [
    { title: 'Charge amount', key: 'charge', align: 'right', render: (_, r) => <Money value={r.charge} strong /> },
    { title: 'Status', key: 'status', className: 'ls-keep', render: (_, r) => state(r) },
    { title: 'Member', key: 'member', className: 'ls-keep', render: (_, r) => <Named name={label(r, 'member_id')} number={r.number} /> },
    ...(tab === 'held' ? [{ title: 'What is missing', key: 'needs', className: 'ls-wide', render: (_: unknown, r: Charge) => { const all = blocking(r); const first = holdTodo(all[0]?.code, r.hold_reason, pick('hold_reason', r.hold_reason) ?? all[0]?.message ?? r.hold_detail ?? ''); const words = `${first}${all.length > 1 ? ` and ${all.length - 1} more` : ''}`; return <Cut more={all.map((x) => x.message).join('. ') || words}>{words}</Cut>; } }, { title: 'On hold', key: 'age', render: (_: unknown, r: Charge) => <AgeTag since={r.held_at} /> }] : []),
    { title: 'Date of service', key: 'date', render: (_, r) => formatDate(r.service_date) },
    { title: tab === 'held' ? 'Code' : 'Service', key: 'code', className: tab === 'held' ? undefined : 'ls-wide ls-wraps', render: (_, r) => (tab === 'held' ? <span className="ss-keep">{codeText(r) || 'No code'}</span> : <Cut title={`${codeText(r)} ${serviceName(r) ?? ''}`.trim()}><Service row={r} short inline none={r.charge_label ?? 'No code'} /></Cut>) },
    ...(tab === 'held' ? [] : [{ title: 'Units', key: 'units', align: 'right' as const, render: (_: unknown, r: Charge) => r.units }]),
    ...(['approve', 'ready', 'encounter_only'].includes(tab) && rows.some((r) => warningsOf(r).length) ? [{ title: 'Checks', key: 'checks', className: 'ls-keep', render: (_: unknown, r: Charge) => { const n = warningsOf(r).length; return n ? <Status tone="warn">{count(n, 'warning')}</Status> : null; } }] : []),
    ...(['on_claim', 'billed', 'all'].includes(tab) ? [] : [{ title: 'Filing deadline', key: 'deadline', className: 'ls-keep', render: (_: unknown, r: Charge) => (isOpen(r) ? <><DeadlineTag date={r.filing_deadline} warnDays={warnDays} />{late(r) > 0 && <span className="bl-under"><Status tone="warn">{`${count(late(r), 'day')} past your target`}</Status></span>}</> : null) }]),
    ...(['on_claim', 'billed', 'all'].includes(tab) ? [{ title: 'Balance', key: 'balance', align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r.balance} blank /> }, { title: 'Claim', key: 'claim', render: (_: unknown, r: Charge) => r.claim_id && <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Open')}</Link> }] : []),
    { title: 'Payer', key: 'payer', className: 'ls-keep', render: (_, r) => label(r, 'payer_id', '') },
    ...(tab === 'held' ? [] : [{ title: 'Rendering provider', key: 'staff', render: (_: unknown, r: Charge) => label(r, 'rendering_user_id', '') }]),
  ];
  // On a phone a row is the claims row: the name and the amount with how it stands under it; the day it is due and the number below the name.
  const second = (r: Charge) => {
    if (tab === 'held') { const all = blocking(r); return <span>{holdTodo(all[0]?.code, r.hold_reason, pick('hold_reason', r.hold_reason) ?? all[0]?.message ?? r.hold_detail ?? '')}</span>; }
    if (!isOpen(r) || !r.filing_deadline) return <span>{formatDate(r.service_date)}</span>;
    const n = dayjs(r.filing_deadline.slice(0, 10)).diff(dayjs(agencyToday()), 'day');
    return <span className={n < 0 ? 'ss-due is-late' : undefined}>{n < 0 ? `${count(-n, 'day')} overdue` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due in ${count(n, 'day')}`}</span>;
  };
  const phoneColumns: NonNullable<TableProps<Charge>['columns']> = [
    { title: 'Member', key: 'member', render: (_, r) => <Named name={label(r, 'member_id')} /> },
    { title: 'Due date', key: 'due', render: (_, r) => <span className="ls-next">{second(r)}<small>{r.number}</small></span> },
    { title: 'Amount', key: 'amount', render: (_, r) => <span className="bl-stated"><Money value={r.charge} strong /><small>{state(r)}</small></span> },
  ];
  const nameOf = (o: { data?: RecordRow[] }) => (o.data ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const people = meta.people.filter((x) => x.status === 'active').map((x) => ({ value: x.id, label: x.name }));
  const pickOne = (key: 'program' | 'staff' | 'state' | 'hold' | 'position', name: string, options: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} onChange={(v?: string) => narrow({ [key]: v })} showSearch={searchBox(options.length)} options={options} />;
  const holdOptions = tab === 'held' ? (queue.data?.holds ?? []).map((h) => ({ value: h.reason, label: `${pick('hold_reason', h.reason) ?? h.reason} (${h.charges})` })) : (picklist('hold_reason')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const main = [tab === 'held' ? pickOne('hold', 'Hold reason', holdOptions) : <PayerFilter key="payer" value={p.payer} onChange={(v) => narrow({ payer: v })} />, pickOne('program', 'Program', nameOf(programs))];
  const rest = [...(tab === 'held' ? [<PayerFilter key="payer" value={p.payer} onChange={(v) => narrow({ payer: v })} />] : tab === 'all' ? [pickOne('state', 'Status', (picklist('line_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))), pickOne('position', 'Status', STANDS)] : []), pickOne('staff', 'Rendering provider', people),
    <DatePicker.RangePicker key="dates" aria-label="Date of service" format={DATE_FORMATS} placeholder={['Service from', 'to']} value={p.from && p.to ? [dayjs(p.from), dayjs(p.to)] : null} onChange={(d) => narrow({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />];
  const restOn = [tab === 'held' ? p.payer : tab === 'all' ? p.state : null, tab === 'all' ? p.position : null, p.staff, p.from].filter(Boolean).length; const mainOn = [tab === 'held' ? p.hold : p.payer, p.program].filter(Boolean).length;
  const about = p.member ? `Member ${named ? label(named, 'member_id', '') : ''}` : p.authorization ? `Authorization ${named ? label(named, 'authorization_id', '') : ''}` : p.batch ? `Batch ${named ? label(named, 'charge_batch_id', '') : ''}` : null;

  const open = chosen.filter(isOpen); const billable = open.filter((r) => r.status !== 'held' && !r.self_pay && (!approval || r.approved_at)); const held = open.filter((r) => r.status === 'held'); const toApprove = approval ? open.filter((r) => r.status !== 'held' && !r.approved_at) : []; const byHand = open.filter((r) => r.manual_hold);
  const steps = [
    canEdit && { key: 'recheck', label: 'Check again', disabled: !open.length, onClick: () => void recheck(open.map((r) => r.id)) }, canEdit && { key: 'change', label: 'Correct', disabled: !open.length, onClick: () => setAsk('change') }, canEdit && { key: 'hold', label: 'Put on hold', disabled: !open.length, onClick: () => setAsk('hold') },
    canEdit && byHand.length > 0 && { key: 'release', label: 'Release from hold', onClick: () => setAsk('release') }, mayDecide && canEdit && held.length > 0 && { key: 'accept', label: 'Accept a check', onClick: () => setAsk('accept') }, canEdit && { key: 'not_billable', label: 'Mark not billable', disabled: !open.length, onClick: () => setAsk('not_billable') },
  ].filter((x) => x !== false);
  const view = (t: Tab, name: string, n?: number, late?: boolean) => ({ key: t, name, count: n, late });
  const inView = tab === 'held' ? [c?.held, c?.held_amount] : tab === 'ready' ? [c?.ready, c?.ready_amount] : [];
  const summed = !filtered && inView[0] && inView[1] !== undefined && inView[1] !== null ? formatMoney(inView[1]) : null;
  // The view in front says beside its count what its charges add up to.
  const summedViews = <V extends { key: string }>(all: Array<V | false | null | undefined>) => all.map((v) => (v && v.key === tab ? { ...v, sum: summed } : v));
  const all = summedViews([(approval || tab === 'approve') && view('approve', 'To approve', c?.to_approve), view('ready', 'Ready to bill', c?.ready), view('held', 'On hold', c?.held), view('missing', 'Missing'), view('deadline', 'Filing deadline', c?.deadline_risk, true), Boolean(c?.encounter_only || tab === 'encounter_only') && view('encounter_only', 'Reported only', c?.encounter_only), view('on_claim', 'On claim', c?.on_claim), view('billed', 'Finished', c?.billed), view('non_billable', 'Not billable'), view('all', 'All charges', c?.total)]).filter((v) => v !== false && v !== null && v !== undefined);
  const views = <ViewSwitch value={tab} onChange={go} views={all} />;
  const choices = <Tabs className="rc-tabs ls-choices" more={{ icon: <Icon name="down" /> }} activeKey={tab} onChange={(k) => go(k as Tab)} items={all.map((v) => ({ key: v.key, label: <>{v.name}{v.count !== undefined && <small className={v.late && v.count ? 'is-late' : undefined}>{formatNumber(v.count)}</small>}{(v as { sum?: string | null }).sum ? <small> · {(v as { sum?: string | null }).sum}</small> : null}</> }))} />;
  const narrows = tab !== 'missing' && tab !== 'non_billable';
  const tools = narrows && <>
    <ListSearch what="charges" value={text} onChange={setText} />
    <MoreFilters active={mainOn + restOn}>{[...main, ...rest]}</MoreFilters>
    {about && <Button icon={<Icon name="close" />} iconPlacement="end" className="ls-on" onClick={() => narrow({ member: null, authorization: null, batch: null })}>{about}</Button>}
    {filtered && <Button type="text" onClick={() => { setText(''); narrow({ state: null, position: null, member: null, payer: null, program: null, staff: null, hold: null, authorization: null, batch: null, from: null, to: null }); }}>Clear</Button>}
  </>;
  const ready = (c?.ready ?? 0) + (approval ? 0 : c?.encounter_only ?? 0);
  // What this view holds, said above the list: how many and how much.
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Charges" titled={!phone} view={phone ? views : null} about={phone && summed && inView[0] ? `${count(Number(inView[0]), 'charge')}${tab === 'ready' ? ' ready to bill' : ' on hold'} · ${summed}` : undefined} actions={<>
        <MoreActions items={[...(can('service_line.create') ? [{ key: 'entry', label: 'Enter several charges', onClick: () => go('entry') }] : []), ...(can('data.import') && can('service_line.create') && can('service_line.import') ? [{ key: 'import', label: 'Import charges', onClick: () => setImporting(true) }] : []), ...(can('reports.view') ? [{ key: 'expected', label: 'Expected charges', onClick: () => navigate(paths.expectedCharges) }] : []), ...(own ? files('service_line', listParams, ['number', 'service_date', 'member_id', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'place_of_service', 'rendering_user_id', 'payer_id', 'program_id', 'authorization_id', 'charge', 'expected', 'paid', 'balance', 'status', 'hold_reason', 'held_at', 'filing_deadline', 'claim_id'],
          ['number', 'service_date', 'member_id', 'service_code', 'modifier_1', 'units', 'payer_id', 'charge', 'paid', 'balance', 'status', 'hold_reason', 'filing_deadline']) : []), ...(can('eligibility.run') ? [{ key: 'eligibility', label: 'Check eligibility', onClick: () => setEligibility(true) }] : []), ...(canEdit ? [{ key: 'recheck', label: 'Recheck held charges', disabled: !c?.held, onClick: () => void recheck(null) }] : []), { type: 'divider' }, { key: 'holds', label: 'Holds on groups', onClick: () => go('holds') }, { key: 'review', label: 'Staff service review', onClick: () => go('review') }, { key: 'rules', label: 'Billing rules', onClick: () => go('rules') }]}>{can('service_line.create') && <Button icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add charge</Button>}</MoreActions>
        {canBuild && <NewButton words="Create claims" loading={busy === 'build'} disabled={!ready} onClick={buildAll} />}
      </>}>
        {phone && tools}
      </ListHead>
      {!phone && choices}
      {!phone && narrows && <div className="ls-filters">{tools}</div>}
      {tab === 'missing' ? <MissingCharges /> : tab === 'non_billable' ? <NotBillable onOpen={(id) => update({ charge: id })} /> : (
        <>
          {chosen.length > 0 && (
            <div className="ss-bulk-bar" role="region" aria-label="Actions for selected charges">
              <b>{chosen.length} selected, {formatMoney(chosen.reduce((s, r) => s + Number(r.charge ?? 0), 0))}</b>
              <BarSteps phone={phone} more={steps} busy={busy === 'recheck'} steps={[
                can('authorization.link') && toLink(chosen).length > 0 && { key: 'link', label: `Link authorization${toLink(chosen).length < chosen.length ? ` to ${toLink(chosen).length}` : ''}`, loading: busy === 'link', run: () => link(toLink(chosen)) },
                toApprove.length > 0 && mayDecide && { key: 'approve', saves: true, label: `Approve${toApprove.length < chosen.length ? ` ${toApprove.length}` : ''}`, loading: busy === 'approve_charges', run: () => void many('approve_charges', toApprove, 'approved') },
                canBuild && billable.length > 0 && { key: 'build', label: `Create ${billable.length === 1 ? 'claim' : 'claims'}${billable.length < chosen.length ? ` from ${billable.length}` : ''}`, loading: busy === 'build', run: () => void build({ lineIds: billable.map((r) => r.id) }) },
              ]} />
              <span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setChosen([])}>Clear</Button>
            </div>
          )}
          {list.error && !came.failed ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load charges" /> : (
            <DataTable<Charge> what="charges" className={phone ? 'bl-claims' : 'bl-charges'} when={(r) => formatDate(r.service_date)} rowKey="id" loading={list.isLoading} dataSource={rows} columns={phone ? phoneColumns : columns} scroll={{ x: 'max-content' }} opens={{ run: (r) => update({ charge: r.id }), to: (r) => `${paths.charges}?tab=${tab}&charge=${r.id}` }} cards={['Due date', 'Amount']}
              rowSelection={canEdit || canBuild ? { selectedRowKeys: chosen.map((r) => r.id), preserveSelectedRowKeys: true, onChange: (_, picked) => setChosen(picked.filter(Boolean)), getCheckboxProps: (r) => ({ 'aria-label': `Select charge ${r.number}` }) as unknown as Record<string, unknown> } : undefined}
              locale={{ emptyText: <Nothing title={filtered ? 'No charges found' : EMPTY[tab]} /> }} pagination={{ more: more.pager(came.failed, () => void list.refetch()), current: more.page, pageSize: more.size, total: came.total, showSizeChanger: true, pageSizeOptions: [25, 50, 100, 200], hideOnSinglePage: (list.data?.total ?? 0) <= 25, onChange: (n, size) => { setPage(size === pageSize ? n : 1); setPageSize(size); }, showTotal: (n) => count(n, 'charge') }} />
          )}
        </>
      )}
      <ChargeDrawer chargeId={params.get('charge')} onClose={() => update({ charge: null })} onBuild={canBuild ? (ids) => void build({ lineIds: ids }) : undefined} />
      <NewChargeDrawer open={adding} onClose={() => { setAdding(false); update({ add: null }); }} memberId={p.member} onCreated={(x) => go(x.status === 'held' ? 'held' : x.status === 'ready' ? (approval ? 'approve' : 'ready') : 'all')} />
      {ask && <ChargeStepDialog step={ask} charges={ask === 'accept' ? held : ask === 'release' ? byHand : open} onClose={() => setAsk(null)} onDone={() => setChosen([])} />}
      {importing && <StartImport object="service_line" types={[{ key: 'service_line', plural: 'Charges' }]} onClose={() => setImporting(false)} />}
      {eligibility && <UnbilledEligibilityDialog onClose={() => setEligibility(false)} />}
      {built && <Modal open width={640} title={`${count(built.claims.length, 'draft claim')} created`} onCancel={() => setBuilt(null)} footer={<div className="bl-dialog-foot"><span /><Button onClick={() => setBuilt(null)}>Close</Button><Button type="primary" onClick={() => navigate(built.claims.length === 1 ? paths.claim(built.claims[0]!.id) : `${paths.claims}?tab=draft`)}>{built.claims.length === 1 ? 'Review claim' : 'Review claims'}</Button></div>}>
        <DataTable<BuildResult['claims'][number]> scroll={{ x: 'max-content' }} size="small" rowKey="id" dataSource={built.claims} pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={{ to: (x) => paths.claim(x.id) }} columns={[{ title: 'Claim', render: (_, x) => <b>{x.number}</b> }, { title: 'Checks', render: (_, x) => (x.scrub_passed ? (x.scrub_results?.warnings.length ? <Status tone="warn">{count(x.scrub_results.warnings.length, 'warning')}</Status> : 'Passed') : <Status tone="bad">Needs a fix</Status>) }, { title: 'Amount', align: 'right', render: (_, x) => <Money value={x.total_charge} /> }]} />
        {built.skipped.length > 0 && <><h3 className="ss-gap-top">{count(built.skipped.length, 'charge')} left out</h3><ul className="bl-plain-list">{built.skipped.slice(0, 10).map((s, i) => <li key={i}>{s.reason}</li>)}</ul></>}
      </Modal>}
    </Page>
  );
}
