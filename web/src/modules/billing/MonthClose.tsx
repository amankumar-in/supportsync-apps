// Month close: what is still open for a month, worked in its list or accepted with a note, then Close. The figures, the unbilled services and every packet of the
// month stand beside it. Precedent: the close checklist of the leading practice systems and the "close the books" step of accounting packages.
import { HomeFrame, States } from './PaymentsFrame';
import { AiText } from '../ai/AiText';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { useSize } from '../../ui/size';
import { MoreActions, Notice, Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { useAlone, useBillingRefresh } from './data';
import { useSecondPerson } from './SecondPerson';
import { count, errorText, FormDialog, LoadError, Money, ReasonModal, required, useExportMenu, usePhone } from './shared';

interface Month { period: string; /** The fiscal year it belongs to, and its period in it. */ year: string; number: number; status: 'open' | 'closed' | 'current'; closed_by: string | null; closed_at: string | null; reopen_reason: string | null }
interface Months { months: Month[]; financial_year_start: number; late_entries: 'refuse' | 'move'; next_to_close: string | null; last_closed: string | null }
interface Item { key: string; group: string; label: string; count: number; earlier: number; parts?: Array<{ key: string; label: string; count: number }>; state: 'clear' | 'accepted' | 'carried' | 'open'; note: { period: string; note: string; count: number; by: string; at: string } | null; done: boolean }
interface Version { version: number; closed_by_name: string; closed_at: string; reopened_by_name: string | null; reopened_at: string | null; reopen_reason: string | null }
interface Checklist { period: string; from: string; to: string; status: string; closedAt: string | null; closedBy: string | null; acceptedExceptions: string | null; closed_with: string | null; ready: boolean; items: Item[]; versions: Version[] }
interface Total { payer: string; contract: string; program: string; source: string; delivered: number; delivered_amount: number; opening: number; billed: number; billed_prior: number; paid: number; contractual: number; other: number; written_off: number; outstanding: number }
interface Unbilled { id: string | null; number: string | null; date: string; code: string | null; payer: string; program: string; amount: number; why: string }
interface Flag { id: string | null; number: string; raised_on: string; grant: string; service: string | null; amount: number | null; outcome: string; note: string | null; by: string | null }
interface Figures {
  to: string; totals: Total[]; aging: { steps: string[]; rows: Array<{ payer: string; amounts: number[]; total: number }> }; sources: Array<{ source: string; services: number; amount: number; billed: number; paid: number }>;
  loose: Array<{ type: string; label: string; payer: string; amount: number }>; unbilled: { count: number; amount: number; rows: Unbilled[] }; flags: Flag[]; lists_hidden: boolean;
}
const monthName = (p: string) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${p}-15T00:00:00Z`));
/** Where each open item is worked. */
const WHERE: Record<string, string> = {
  unsigned_notes: '/notes?tab=all', notes_without_charge: '/billing/charges?tab=missing', charges_to_approve: '/billing/charges?tab=approve', held_charges: '/billing/charges?tab=held', ready_charges: '/billing/charges?tab=ready', open_funding_flags: '/funding?tab=flags',
  draft_claims: '/billing/claims?tab=draft', approved_not_sent: '/billing/claims?tab=approved', no_acknowledgment: '/billing/claims?tab=submitted', rejected_claims: '/billing/claims?tab=rejected', no_response: '/billing/claims?tab=no_response', return_files: '/exchange?tab=files&direction=outbound',
  unposted_remittance_lines: '/billing/remittances?tab=post', unreconciled_remittances: '/billing/remittances?tab=deposit', open_payment_batches: '/billing/payment-batches', unapplied_credits: '/billing/unapplied', pending_write_offs: '/billing/balances?tab=approve', open_follow_up: '/billing/follow-up', open_overpayments: '/billing/overpayments',
};
const GROUPS = ['Services and charges', 'Claims', 'Payments', 'Follow-up'];
const TABS = ['checklist', 'totals', 'unbilled'] as const; type Tab = (typeof TABS)[number];
type Asking = { kind: 'close' | 'reopen' | 'export' | 'accounts' | 'year' } | { kind: 'accept'; item: Item };

export function MonthClosePage() {
  const { can, meta, personName } = useMeta(); const alone = useAlone(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const files = useExportMenu(); const [params, setParams] = useSearchParams(); const [asking, setAsking] = useState<Asking | null>(null);
  const allowed = can('reports.view'); const amounts = can('rate.view'); const mayClose = can('billing.close_period'); const mayExport = can('data.export&service_line.export') && amounts;
  const months = useQuery({ queryKey: ['billing', 'months'], queryFn: () => act<Months>('list_billing_months', {}), enabled: allowed }); const list = months.data?.months ?? [];
  const next = months.data?.next_to_close ?? [...list].reverse().find((m) => m.status === 'open')?.period; const period = params.get('month') ?? (list.some((m) => m.period === next) ? next : list[0]?.period) ?? null; const picked = list.find((m) => m.period === period);
  const check = useQuery({ queryKey: ['billing', 'month-check', period], queryFn: () => act<Checklist>('check_month_close', { period }), enabled: allowed && Boolean(period) });
  const figures = useQuery({ queryKey: ['billing', 'month-figures', period], queryFn: () => act<Figures>('get_month_figures', { period }), enabled: allowed && amounts && Boolean(period), placeholderData: keepPreviousData });
  const own = check.data?.status === 'closed' && check.data.closedBy === meta.user.id && !alone; const nobody = useSecondPerson('month', mayClose && own && period === months.data?.last_closed);
  const phone = usePhone();
  if (!allowed) return null;
  const c = check.data; const f = figures.data; const tab: Tab = amounts && TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'checklist'; const closed = c?.status === 'closed'; const over = closed || Boolean(c?.closed_with); const left = over ? 0 : c?.items.filter((i) => !i.done).length ?? 0; const older = !months.data?.last_closed && list.some((m) => m.period < (period ?? '')); const name = period ? monthName(period) : '';
  const set = (changes: Record<string, string | null>) => setParams((now) => { const n = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const done = (text: string) => { void message.success(text); setAsking(null); void months.refetch(); void check.refetch(); void figures.refetch(); refresh(); };
  const save = (body: object) => { const off = message.loading('Making the file', 0); void download(`/api/billing/months/${period}/file`, body).catch((e: unknown) => message.error(errorText(e, 'Could not export.'))).finally(off); };
  const outOfOrder = picked?.status === 'open' && months.data?.next_to_close && period !== months.data.next_to_close ? months.data.next_to_close : null; const canClose = mayClose && picked?.status === 'open' && !outOfOrder;
  const more = [
    ...(mayExport ? [{ key: 'packet', label: closed ? 'Month-end packet' : 'Draft of the packet', onClick: () => save({ kind: 'packet' }) }] : []), ...(mayExport && f && !f.lists_hidden ? (files(`/api/billing/months/${period}/file`, () => ({ kind: 'unbilled' })).map((m) => ({ ...m, key: 'unbilled', label: 'Export unbilled services' }))) : []),
    ...(can('setup.agency') ? [{ key: 'accounts', label: 'Accounts and classes', onClick: () => setAsking({ kind: 'accounts' }) }, { key: 'year', label: 'Fiscal year', onClick: () => setAsking({ kind: 'year' }) }] : []), ...(mayClose && closed && period === months.data?.last_closed ? [{ key: 'reopen', label: 'Reopen month', disabled: own, title: own ? 'You closed this month, so someone else reopens it.' : undefined, onClick: () => setAsking({ kind: 'reopen' }) }] : []),
  ];
  const monthBox = period && <Select className={phone ? 'ss-full' : undefined} aria-label="Month" value={period} onChange={(v: string) => set({ month: v })} showSearch={searchBox(list.length)} options={list.map((m) => ({ value: m.period, label: `${monthName(m.period)}${m.status === 'closed' ? ', closed' : ''}` }))} />;
  return (
    <HomeFrame bare={!c || tab !== 'unbilled'} status={over ? <Status tone="good">Closed</Status> : undefined} about={picked?.year ? `Period ${picked.number} of fiscal year ${picked.year}` : undefined} actions={<><MoreActions items={more}>{closed && mayExport && <Button onClick={() => setAsking({ kind: 'export' })}>Export for accounting</Button>}</MoreActions>
        {!phone && monthBox}
        {canClose && <Button type="primary" disabled={!c?.ready} onClick={() => setAsking({ kind: 'close' })}>Close month</Button>}</>}>
      {phone && <div className="bl-month">{monthBox}</div>}
      {months.error || check.error ? <LoadError error={months.error ?? check.error} onRetry={() => { void months.refetch(); void check.refetch(); }} title="Could not load the month" /> : months.isPending || (period && !c) ? <Skeleton active /> : !c ? <Nothing title="No months yet" /> : <>
        <Notice of={[
          nobody,
          outOfOrder && { tone: 'info', title: `Close ${monthName(outOfOrder)} first`, action: <Button type="link" onClick={() => set({ month: outOfOrder })}>Go to {monthName(outOfOrder)}</Button> },
          canClose && left > 0 && { tone: 'warn', title: `Resolve or accept ${count(left, 'item')} before ${name} can close` },
          !over && left === 0 && { tone: 'info', title: `${name} is ready to close`, why: canClose ? 'Every item is done or accepted.' : 'Every item is done or accepted. Someone with the right to close months closes it.' },
          closed && { tone: 'info', title: `Closed by ${personName(c.closedBy) || 'someone'}${c.closedAt ? ` on ${formatDateTime(c.closedAt)}` : ''}`, why: c.acceptedExceptions ?? undefined },
          c.closed_with && { tone: 'info', title: `Closed with ${monthName(c.closed_with)}`, action: <Button type="link" onClick={() => set({ month: c.closed_with })}>Go to {monthName(c.closed_with)}</Button> },
          !over && picked?.reopen_reason && { tone: 'info', title: 'This month was reopened', why: picked.reopen_reason },
        ]} />
        {amounts && <States value={tab} go={(k) => set({ tab: k === 'checklist' ? null : k })} options={[{ value: 'checklist', label: 'Checklist', count: left }, { value: 'totals', label: 'Totals' }, { value: 'unbilled', label: 'Unbilled services', count: f?.unbilled.count }]} />}
        {tab === 'checklist' ? <>
          {GROUPS.map((g) => ({ g, items: c.items.filter((i) => i.group === g) })).filter((x) => x.items.length).map(({ g, items }) => <Section key={g} title={g}><Items items={items} closed={over} period={c.period} may={mayClose && !over} onAccept={(item) => setAsking({ kind: 'accept', item })} onBack={(item) => void act('reopen_month_item', { period, item: item.key }).then(() => done('Note removed')).catch((e: unknown) => message.error(errorText(e)))} /></Section>)}
          {c.versions.length > 0 && <Section title="Closed versions"><DataTable<Version> rowKey="version" pagination={false} dataSource={c.versions} opens={mayExport ? { run: (v) => save({ kind: 'packet', version: v.version }) } : null} scroll={{ x: 'max-content' }} cards={['Closed', 'Closed by', 'Reopened']} columns={[
            { title: 'Packet', key: 'v', render: (_, v) => <b>Version {v.version}</b> }, { title: 'Closed', key: 'c', render: (_, v) => formatDateTime(v.closed_at) }, { title: 'Closed by', key: 'b', dataIndex: 'closed_by_name' },
            { title: 'Reopened', key: 'r', render: (_, v) => (v.reopened_at ? `${formatDateTime(v.reopened_at)} by ${v.reopened_by_name}` : 'No') }, { title: 'Reason', key: 'w', render: (_, v) => v.reopen_reason ?? '' },
          ]} /></Section>}
        </> : figures.error ? <LoadError error={figures.error} onRetry={() => void figures.refetch()} title="Could not load the figures" /> : !f ? <Skeleton active /> : tab === 'totals' ? <Totals f={f} by={params.get('by')} onBy={(v) => set({ by: v === 'payer' ? null : v })} /> : <UnbilledList f={f} loading={figures.isPlaceholderData} />}
      </>}
      {asking?.kind === 'accept' && <ReasonModal onClose={() => setAsking(null)} request={{ title: 'Accept open item', okText: 'Accept', label: 'Note', about: `${asking.item.label}: ${asking.item.count}. If more is added, the item reopens.`, onSubmit: async (note) => { await act('accept_month_item', { period, item: asking.item.key, note }); done('Item accepted'); } }} />}
      {asking?.kind === 'reopen' && <ReasonModal onClose={() => setAsking(null)} request={{ title: `Reopen ${name}`, okText: 'Reopen month', about: 'Entries can then be dated in this month again. The packet it was closed with is kept.', onSubmit: async (reason) => { await act('reopen_billing_month', { period, reason }); done('Month reopened'); } }} />}
      {asking?.kind === 'close' && <FormDialog<{ comment?: string }> title={`Close ${name}`} ok="Close month" about={older ? 'Every month before it closes with it. Nothing can be posted with a date in these months after that.' : 'Nothing can be posted with a date in this month after it is closed.'} onClose={() => setAsking(null)} onSave={async (v) => { await act('close_billing_month', { period, ...(v.comment?.trim() ? { comment: v.comment.trim() } : {}) }); done('Month closed'); }}>
        <AiText place="month" name="comment" label="Comment for the packet" max={2000} canStartEmpty around={() => ({ period: period ?? '' })} /></FormDialog>}
      {asking?.kind === 'year' && <FormDialog<{ first_month: number; late_entries: 'refuse' | 'move' }> title="Fiscal year" ok="Save" initial={{ first_month: months.data?.financial_year_start ?? 1, late_entries: months.data?.late_entries ?? 'refuse' }} onClose={() => setAsking(null)} onSave={async (v) => { await act('save_financial_year', v); done('Fiscal year saved'); }}>
        <Form.Item name="first_month" label="First month" extra="Each month is one period." rules={[required('First month')]}><Select options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: monthName(`2026-${String(i + 1).padStart(2, '0')}`).split(' ')[0] }))} /></Form.Item>
        <Form.Item name="late_entries" label="Entries dated in a closed month"><Choose options={[{ value: 'refuse', label: 'Do not allow' }, { value: 'move', label: 'Post to the open month' }]} /></Form.Item></FormDialog>}
      {asking?.kind === 'export' && period && <ExportDialog period={period} onClose={() => setAsking(null)} onAccounts={() => setAsking({ kind: 'accounts' })} />}
      {asking?.kind === 'accounts' && <AccountsDialog onClose={() => setAsking(null)} onSaved={() => done('Accounts saved')} />}
    </HomeFrame>
  );
}

function Items({ items, closed, period, may, onAccept, onBack }: { items: Item[]; closed: boolean; period: string; may: boolean; onAccept: (i: Item) => void; onBack: (i: Item) => void }) {
  const phone = useSize() === 'phone'; const state = (i: Item) => (i.state === 'clear' ? <Status tone="good">Done</Status> : i.state === 'accepted' ? <Status tone="none">Accepted</Status> : i.state === 'carried' ? <Status tone="none">Previously accepted</Status> : <Status tone="warn">{phone && i.count ? `${i.count} open` : 'Open'}</Status>);
  return <DataTable<Item> rowKey="key" pagination={false} dataSource={items} opens={{ to: (i) => (i.count && !closed ? WHERE[i.key] ?? null : null) }} scroll={{ x: 'max-content' }} cards={['Status', ...(phone ? [] : ['Open']), 'From earlier months', 'Note', '']} columns={[
    { title: 'Item', key: 'l', width: 420, render: (_, i) => <div className="bl-month-item"><b>{i.label}</b>{i.parts && i.parts.length > 0 && (phone ? <span className="bl-parts">{i.parts.map((p) => <span key={p.label}>{p.label}<b>{p.count}</b></span>)}</span> : <span className="ss-quiet">{i.parts.map((p) => `${p.label} ${p.count}`).join(', ')}</span>)}</div> },
    { title: 'Status', key: 's', width: 150, render: (_, i) => (closed && i.state === 'open' ? null : state(i)) }, ...(items.some((i) => i.count) ? [{ title: 'Open', key: 'n', align: 'right' as const, width: 80, render: (_: unknown, i: Item) => i.count || '' }] : []), ...(items.some((i) => i.earlier) ? [{ title: 'From earlier months', key: 'e', align: 'right' as const, width: 160, render: (_: unknown, i: Item) => i.earlier || '' }] : []),
    ...(items.some((i) => i.note && i.state !== 'clear') ? [{ title: 'Note', key: 'w', width: 320, render: (_: unknown, i: Item) => i.note && i.state !== 'clear' && <div className="bl-month-item"><span>{i.note.note}</span><span className="ss-quiet">{i.note.by}, {formatDate(i.note.at)}{i.note.period === period ? '' : `, for ${monthName(i.note.period)}`}</span></div> }] : []),
    ...(may && items.some((i) => i.state === 'open' || i.state === 'accepted') ? [{ title: '', key: 'a', width: 110, align: 'right' as const, render: (_: unknown, i: Item) => (i.state === 'open' ? <Button size="small" onClick={() => onAccept(i)}>Accept</Button> : i.state === 'accepted' ? <Button size="small" type="text" onClick={() => onBack(i)}>Take back</Button> : null) }] : []),
  ]} />;
}

const BY = [{ value: 'payer', label: 'Payer' }, { value: 'contract', label: 'Contract' }, { value: 'program', label: 'Program' }, { value: 'source', label: 'Funding source' }] as const; type By = (typeof BY)[number]['value'];
const NUMBERS = ['delivered', 'delivered_amount', 'opening', 'billed', 'billed_prior', 'paid', 'adjusted', 'written_off', 'outstanding'] as const; type Line = { name: string } & Record<(typeof NUMBERS)[number], number>;
const add = <T,>(list: T[], f: (x: T) => number) => Math.round(list.reduce((s, x) => s + f(x), 0) * 100) / 100;
const line = (name: string, list: Total[]): Line => ({ name, ...(Object.fromEntries(NUMBERS.map((k) => [k, add(list, (r) => (k === 'adjusted' ? r.contractual + r.other : r[k]))])) as Record<(typeof NUMBERS)[number], number>) });
const strong = (on: boolean, v: number) => <Money value={v} strong={on} />;

function Totals({ f, by: asked, onBy }: { f: Figures; by: string | null; onBy: (v: By) => void }) {
  const by = BY.find((b) => b.value === asked) ?? BY[0]; const groups = new Map<string, Total[]>(); for (const r of f.totals) groups.set(r[by.value], [...(groups.get(r[by.value]) ?? []), r]);
  const rows = [...[...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([n, l]) => line(n, l)), ...(f.totals.length ? [line('Total', f.totals)] : [])]; const money = (title: string, key: (typeof NUMBERS)[number]) => ({ title, key, align: 'right' as const, render: (_: unknown, r: Line) => strong(r.name === 'Total' || key === 'outstanding', r[key]) });
  const aging = [...f.aging.rows, ...(f.aging.rows.length ? [{ payer: 'Total', amounts: f.aging.steps.map((_, i) => add(f.aging.rows, (r) => r.amounts[i] ?? 0)), total: add(f.aging.rows, (r) => r.total) }] : [])];
  return <>
    <Section title="Billed, paid and open" extra={<Select aria-label="Totals by" value={by.value} onChange={onBy} options={BY.map((b) => ({ value: b.value, label: `By ${b.label.toLowerCase()}` }))} />}>
      <DataTable<Line> rowKey="name" opens={null} pagination={false} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Opening balance', 'Billed', 'Paid', 'Open balance']} locale={{ emptyText: <Nothing title="No charges or payments" /> }} columns={[
        { title: by.label, key: 'name', width: 220, render: (_, r) => <div className="bl-month-name"><b>{r.name}</b></div> }, { title: 'Services', key: 'd', align: 'right', dataIndex: 'delivered' }, money('Delivered', 'delivered_amount'), money('Opening balance', 'opening'), money('Billed', 'billed'), money('Paid', 'paid'), money('Adjusted', 'adjusted'), money('Written off', 'written_off'), money('Open balance', 'outstanding'), money('Billed for earlier months', 'billed_prior')]} />
    </Section>
    <Section title={`Aging on ${formatDate(f.to)}`}><DataTable rowKey="payer" opens={null} pagination={false} dataSource={aging} scroll={{ x: 'max-content' }} cards={[...f.aging.steps, 'Total']} locale={{ emptyText: <Nothing title="No open balances" /> }} columns={[
      { title: 'Payer', key: 'p', render: (_, r) => <b>{r.payer}</b> }, ...f.aging.steps.map((s, i) => ({ title: s, key: s, align: 'right' as const, render: (_: unknown, r: (typeof aging)[number]) => strong(r.payer === 'Total', r.amounts[i] ?? 0) })), { title: 'Total', key: 't', align: 'right' as const, render: (_: unknown, r: (typeof aging)[number]) => strong(true, r.total) }]} /></Section>
    <Section title="Funding sources"><DataTable rowKey="source" opens={null} pagination={false} dataSource={f.sources} scroll={{ x: 'max-content' }} cards={['Services', 'Delivered', 'Billed', 'Paid']} locale={{ emptyText: <Nothing title="No services" /> }} columns={[
      { title: 'Funding source', key: 's', render: (_, r) => <b>{r.source}</b> }, { title: 'Services', key: 'n', align: 'right', dataIndex: 'services' }, { title: 'Delivered', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }, { title: 'Billed', key: 'b', align: 'right', render: (_, r) => <Money value={r.billed} /> }, { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} /> }]} /></Section>
    {f.loose.length > 0 && <Section title="Unapplied money"><DataTable rowKey={(r) => `${r.type}|${r.payer}`} opens={null} pagination={false} dataSource={f.loose} scroll={{ x: 'max-content' }} cards={['Payer', 'Amount']} columns={[{ title: 'Type', key: 'l', render: (_, r) => <b>{r.label}</b> }, { title: 'Payer', key: 'p', dataIndex: 'payer' }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }]} /></Section>}
    {f.flags.length > 0 && <Section title="Possible duplicate funding" count={f.flags.length}><DataTable<Flag> rowKey="number" opens={{ to: () => '/funding?tab=flags' }} pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={f.flags} scroll={{ x: 'max-content' }} cards={['Grant', 'Service', 'Amount', 'Outcome']} columns={[
      { title: 'Flag', key: 'n', render: (_, r) => <b>{r.number}</b> }, { title: 'Raised', key: 'd', render: (_, r) => formatDate(r.raised_on) }, { title: 'Grant', key: 'g', dataIndex: 'grant' }, { title: 'Service', key: 's', render: (_, r) => r.service ?? 'Restricted' }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => r.amount !== null && <Money value={r.amount} /> }, { title: 'Outcome', key: 'o', dataIndex: 'outcome' }, { title: 'Reason', key: 'w', render: (_, r) => r.note ?? '' }, { title: 'Decided by', key: 'b', render: (_, r) => r.by ?? '' }]} /></Section>}
  </>;
}

function UnbilledList({ f, loading }: { f: Figures; loading: boolean }) {
  const total = f.unbilled; if (f.lists_hidden) return <Notice of={[{ tone: 'info', title: `${count(total.count, 'service')} not billed`, why: 'The list is for people who can open every member. An admin can change your role.' }]} />;
  return <>
    <DataTable<Unbilled> rowKey={(r) => r.id ?? `${r.date}|${r.payer}|${r.amount}|${r.why}`} loading={loading} opens={{ to: (r) => (r.id ? `/billing/charges?tab=all&charge=${r.id}` : null) }} dataSource={total.rows} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'service') }} scroll={{ x: 'max-content' }} cards={['Date of service', 'Reason', 'Payer', 'Amount']} locale={{ emptyText: <Nothing sign="check" title="Every service was billed" /> }} columns={[
      { title: 'Charge', key: 'n', render: (_, r) => <b>{r.number ?? 'Restricted'}</b> }, { title: 'Date of service', key: 'd', render: (_, r) => formatDate(r.date) }, { title: 'Service', key: 'c', render: (_, r) => r.code ?? '' }, { title: 'Reason', key: 'w', dataIndex: 'why' }, { title: 'Payer', key: 'p', dataIndex: 'payer' }, { title: 'Program', key: 'g', dataIndex: 'program' }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }]} />
    {total.count > total.rows.length && <p className="ss-quiet">The first {total.rows.length} of {count(total.count, 'service')} are listed.</p>}
  </>;
}

interface Accounts { accounts: Record<string, string>; journal: string; complete: boolean; programs: Array<{ id: string; name: string; class: string | null }> }
const useAccounts = () => useQuery({ queryKey: ['billing', 'accounting-accounts'], queryFn: () => act<Accounts>('get_accounting_accounts', {}) });
const KINDS = [{ value: 'totals', label: 'Totals', note: 'By payer, contract, program and funding source' }, { value: 'quickbooks', label: 'QuickBooks journal entry', note: 'CSV file' }, { value: 'intacct', label: 'Sage Intacct journal entry', note: 'CSV file' }];

function ExportDialog({ period, onClose, onAccounts }: { period: string; onClose: () => void; onAccounts: () => void }) {
  const { can } = useMeta(); const accounts = useAccounts(); const missing = accounts.data?.complete !== true; const [kind, setKind] = useState('totals');
  return <FormDialog<{ kind: string; format: string }> title={`Export ${monthName(period)} for accounting`} ok="Export" disabled={kind !== 'totals' && missing} initial={{ kind: 'totals', format: 'xlsx' }} onClose={onClose} onSave={async (v) => { await download(`/api/billing/months/${period}/file`, v.kind === 'totals' ? v : { kind: v.kind, format: 'csv' }); onClose(); }}>
    <Form.Item name="kind" label="File" rules={[{ required: true, message: 'File is required.' }]}><Choose options={KINDS} onChange={(k) => setKind(String(k))} /></Form.Item>
    <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => (getFieldValue('kind') === 'totals' ? <Form.Item name="format" label="Format" rules={[{ required: true, message: 'Format is required.' }]}><Choose options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }]} /></Form.Item>
      : accounts.data?.complete === false && <Notice of={[{ tone: 'warn', title: 'Enter the account numbers first', why: can('setup.agency') ? undefined : 'Someone who can change agency settings enters them.', action: can('setup.agency') ? <Button type="link" onClick={onAccounts}>Enter accounts</Button> : undefined }]} />)}</Form.Item>
  </FormDialog>;
}

const ACCOUNTS: Array<[string, string]> = [['receivable', 'Accounts receivable'], ['revenue', 'Service revenue'], ['cash', 'Cash'], ['contractual', 'Contractual adjustments'], ['write_off', 'Write-offs'], ['other_adjustment', 'Other adjustments'], ['unapplied', 'Unapplied credits'], ['interest', 'Interest income']];
function AccountsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const q = useAccounts(); const a = q.data; if (!a) return q.error ? <FormDialog title="Accounts and classes" ok="Save" disabled onClose={onClose} onSave={async () => undefined}><LoadError error={q.error} onRetry={() => void q.refetch()} /></FormDialog> : null;
  return <FormDialog<Record<string, string> & { class?: Record<string, string> }> title="Accounts and classes" ok="Save" wide initial={{ ...a.accounts, journal: a.journal, class: Object.fromEntries(a.programs.map((p) => [p.id, p.class ?? ''])) } as never} onClose={onClose}
    onSave={async ({ class: classes, ...v }) => { await act('save_accounting_accounts', { ...v, classes: a.programs.map((p) => ({ program_id: p.id, class: classes?.[p.id]?.trim() || null })) }); await q.refetch(); onSaved(); }}>
    <div className="bl-extra-form">{ACCOUNTS.map(([k, l]) => <Form.Item key={k} name={k} label={l} rules={[{ required: true, whitespace: true, message: `${l} is required.` }]}><Input maxLength={60} /></Form.Item>)}<Form.Item name="journal" label="Journal in Sage Intacct"><Input maxLength={4} placeholder="GJ" /></Form.Item></div>
    {a.programs.length > 0 && <Section title="Class of each program"><div className="bl-extra-form">{a.programs.map((p) => <Form.Item key={p.id} name={['class', p.id]} label={p.name}><Input maxLength={60} placeholder={p.name} /></Form.Item>)}</div></Section>}
  </FormDialog>;
}
