// The place "Orders and results" of a member (design/member-pages, orders): every order that is still under way as one card with its way from ordered to result and the one step that moves it,
// then the newest lab test as a table with each value on its normal range beside the value before it, then everything earlier. Precedents: Epic's results review (the value on its range,
// the earlier value beside it) and athenaOne's clinical inbox (what waits for somebody first).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { AskAdmin } from '../../platform/denied';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Icon, type IconName } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { errorText, useChart } from '../clinical/api';
import { useHealthChanged } from '../clinical/chart/kit';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { OpenStep } from '../compliance/types';
import { LabTrend } from './LabTrend';
import { NewOrder, type OrderStart } from './NewOrder';
import { problem, useFile } from './parts';
import { ResultDrawer, ReviewDrawer } from './ResultForms';
import type { Item, OrderDetail } from './types';
import '../../styles/orders-member.css';

export type OrderRow = RecordRow & { flag: string | null; tab: 'sign' | 'open' | 'review' | 'overdue' | 'closed' };
const TABS = ['review', 'sign', 'overdue', 'open', 'closed'];
const ICON: Record<string, IconName> = { lab: 'flask', point_of_care: 'flask', imaging: 'camera', equipment: 'shop', service: 'briefcase' };
const HAS_RESULT = ['lab', 'imaging', 'point_of_care'];
const day = (v: unknown) => String(v ?? '').slice(0, 10);
/** A day in a row: the year only when it is more than half a year away. */
export const shortDay = (v: unknown) => { const d = dayjs(day(v)); return v ? d.format(Math.abs(d.diff(dayjs(agencyToday()), 'month')) >= 6 ? 'MMM D, YYYY' : 'MMM D') : ''; };

export function MemberOrders({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const rule = params.get('order'); const id = String(member.id); const changed = useHealthChanged(); const today = agencyToday(); const phone = useSize() === 'phone';
  const [adding, closeAdd, openAdd] = useAsked('order'); const [outside, closeOutside, openOutside] = useAsked('result'); const [edit, setEdit] = useState<RecordRow | null>(null); const [trend, setTrend] = useState<string | null>(null); const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ['orders', 'member', id], queryFn: async () => (await Promise.all(TABS.map((tab) => api<{ rows: OrderRow[] }>(`/api/orders?tab=${tab}&member_id=${id}`)))).flatMap((r) => r.rows) });
  const seesResults = can('lab_result.view'); const chart = useChart(seesResults ? id : undefined);
  // A task about monitoring a medicine names the rule (?order=): the order opens with what the rule asks for.
  const asked = useQuery({ queryKey: ['record', 'med_monitoring', rule], queryFn: () => api<{ record: RecordRow }>(`/api/o/med_monitoring/${rule}`), enabled: Boolean(rule) }); const m = asked.data?.record;
  const close = () => (rule ? setParams((was) => { const next = new URLSearchParams(was); next.delete('order'); next.delete('add'); return next; }, { replace: true }) : closeAdd());
  if (!can('clinical_order.view')) return <Nothing title="Your role can’t open orders and results"><AskAdmin /></Nothing>;
  if (q.error && !q.data) return <Nothing title="Orders could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing>;
  if (!q.data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const rows = q.data; const creates = can('clinical_order.create'); const under = rows.filter((r) => r.tab !== 'closed');
  const results = ((chart.data?.labs ?? []) as RecordRow[]).filter((x) => !x.replaced_by_id);
  const groups = groupsOf(results, rows);
  // The newest lab test with a number in it is the table; everything else is a line of "Earlier", with the orders that ended without a result.
  const table = groups.find((g) => g.order?.type !== 'imaging' && g.rows.some((x) => numberOf(x.value) !== null));
  const earlier: Array<{ key: string; on: string; group?: Group; order?: OrderRow }> = [
    ...groups.filter((g) => g !== table).map((g) => ({ key: g.key, on: g.on, group: g })),
    ...rows.filter((r) => r.tab === 'closed' && !results.some((x) => x.order_id === r.id)).map((r) => ({ key: r.id, on: day(r.completed_on ?? r.ordered_on), order: r })),
  ].sort((a, b) => b.on.localeCompare(a.on));
  const nothing = !rows.length && !results.length && (!seesResults || Boolean(chart.data));
  return (
    <div className="or-place plc-stack">
      <PlaceActions>
        {creates && !nothing && <Button type="primary" icon={<Icon name="plus" />} onClick={openAdd}>{phone ? 'Order' : 'New order'}</Button>}
        <MoreActions label="More for orders and results" items={[...(can('lab_result.create') ? [{ key: 'out', label: 'Add outside result', onClick: openOutside }] : []), { key: 'all', label: <Link to="/orders">Orders of all members</Link> }]} />
      </PlaceActions>
      {under.map((r) => <Under key={r.id} row={r} twice={Boolean(r.summary) && under.some((o) => o.id !== r.id && o.summary === r.summary)} />)}
      {nothing && <Panel><Nothing sign="flask" title="No orders or results yet" action={creates && <Button type="primary" icon={<Icon name="plus" />} onClick={openAdd}>New order</Button>}>Lab tests, scans, equipment and services, and what comes back, show here.</Nothing></Panel>}
      {chart.error && !chart.data && <Panel title="Results"><Nothing title="The results could not be loaded" action={<Button onClick={() => void chart.refetch()}>Try again</Button>}>{errorText(chart.error)}</Nothing></Panel>}
      {table && <Latest group={table} all={results} onTrend={setTrend} onEdit={setEdit} />}
      {earlier.length > 0 && (
        <section className="pg-panel or-earlier" aria-label="Earlier">
          <h2>{table || under.length ? 'Earlier' : 'Results'}</h2>
          <ul>{(all ? earlier : earlier.slice(0, 3)).map((e) => (e.group
            ? <Line key={e.key} group={e.group} onTrend={setTrend} onEdit={setEdit} />
            : <Ended key={e.key} row={e.order!} />))}</ul>
          {earlier.length > 3 && <button type="button" className="or-all" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${earlier.length}`}</button>}
        </section>
      )}

      {trend && <LabTrend memberId={id} test={trend} onClose={() => setTrend(null)} />}
      {(adding || rule) && creates && !(rule && asked.isLoading) && <NewOrder memberId={id} start={(m ? { type: 'lab', names: [String(m.what)], reason: `Monitoring: ${String(m.name)}`, monitoring_id: m.id } : {}) as OrderStart} open={under} past={rows} results={results} onClose={close} onSaved={() => { close(); changed(); }} />}
      {outside && can('lab_result.create') && <RecordForm object="lab_result" open title="Add outside result" defaults={{ member_id: id, collected_on: today }} onClose={closeOutside} onSaved={() => { closeOutside(); changed(); }} />}
      {edit && <RecordForm object="lab_result" open record={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed(); }} />}
    </div>
  );
}

// ----- An order that is under way -----

const MAIN_OF = (d: OrderDetail): { key: string; label: string; step?: OpenStep } | null => {
  const sign = d.steps.find((s) => s.key === 'sign'); if (sign) return { key: 'sign', label: sign.label, step: sign };
  if (d.can_review) return { key: 'review', label: d.signs ? 'Review result' : 'Record provider review' };
  const waits = d.can_result && !['final', 'corrected', 'completed'].includes(String(d.record.status));
  if (d.record.type === 'point_of_care' && waits) return { key: 'result', label: 'Enter result' };
  const forward = d.steps.find((s) => s.primary && !s.danger); if (forward) return { key: forward.key, label: forward.label, step: forward };
  return waits ? { key: 'result', label: 'Enter result' } : null;
};

function Under({ row, twice }: { row: OrderRow; twice: boolean }) {
  const { can, personName } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const changed = useHealthChanged(); const file = useFile(); const phone = useSize() === 'phone'; const today = agencyToday();
  const q = useQuery({ queryKey: ['orders', 'one', row.id], queryFn: () => api<OrderDetail>(`/api/orders/${row.id}`) }); const d = q.data;
  const [dialog, setDialog] = useState<Dialog | null>(null); const [open, setOpen] = useState<'result' | 'review' | null>(null);
  const r = d?.record ?? row; const type = String(r.type); const status = String(r.status); const main = d ? MAIN_OF(d) : null;
  const due = day(r.due_on); const late = Boolean(due) && due < today && row.tab === 'overdue'; const who = r.responsible_id ? personName(String(r.responsible_id)) : '';
  const start = (s: OpenStep) => setDialog({ ...s, run: async (values) => { const done = await api<{ go?: string | null }>(`/api/orders/${r.id}/steps/${s.key}`, { json: values }); void message.success('Saved'); changed(); if (done.go) navigate(done.go); } });
  const run = () => { if (!main) return; if (main.step) start(main.step); else setOpen(main.key as 'result' | 'review'); };
  const supplier = r.performer_name ? String(r.performer_name) : type === 'lab' ? 'the lab' : type === 'imaging' ? 'imaging' : 'the supplier';
  const resulted = ['partial', 'final', 'corrected', 'completed'].includes(status); const result = HAS_RESULT.includes(type);
  const way = [
    { key: 'ordered', title: 'Ordered', short: 'Ordered', done: true, note: shortDay(r.ordered_on) },
    r.ordered_by ? { key: 'sign', title: r.signed_at ? 'Signed' : 'Signature', short: r.signed_at ? 'Signed' : 'Sign', done: Boolean(r.signed_at), note: r.signed_at ? shortDay(r.signed_at) : String(r.ordering_name ?? '') } : null,
    r.collect_here ? { key: 'collect', title: r.collected_at ? 'Sample taken' : 'Take the sample', short: 'Sample', done: Boolean(r.collected_at), note: r.collected_at ? shortDay(r.collected_at) : who } : null,
    type !== 'point_of_care' ? { key: 'send', title: r.sent_on ? 'Sent' : `Send to ${supplier}`, short: r.sent_on ? 'Sent' : 'Send', done: Boolean(r.sent_on), note: r.sent_on ? shortDay(r.sent_on) : who } : null,
    result ? { key: 'result', title: status === 'partial' ? 'Partial result' : 'Result', short: 'Result', done: resulted, note: resulted ? shortDay(d?.results[0]?.resulted_on) : due ? `By ${shortDay(due)}` : '' }
      : { key: 'complete', title: type === 'equipment' ? 'Delivery' : 'Done', short: type === 'equipment' ? 'Delivery' : 'Done', done: false, note: due ? `By ${shortDay(due)}` : '' },
    result && resulted ? { key: 'review', title: 'Review', short: 'Review', done: false, note: '' } : null,
  ].filter((x) => x !== null);
  // A step that was passed over is left out, so that nothing before a finished one looks still to do.
  const lastDone = way.reduce((n, s, i) => (s.done ? i : n), 0); const steps = way.filter((s, i) => s.done || i > lastDone); const at = steps.findIndex((s) => !s.done);
  // What the order waits for before it is on its way; a day for the result is promised only once it is signed and sent.
  const waiting = row.tab === 'closed' || resulted ? '' : r.ordered_by && !r.signed_at ? `Waiting for ${String(r.ordering_name ?? 'the provider')} to sign.` : r.collect_here && !r.collected_at ? 'Waiting for the sample to be taken.' : type !== 'point_of_care' && !r.sent_on ? `Waiting to be sent to ${supplier}.` : '';
  const words = [r.ordering_name ? `Ordered by ${String(r.ordering_name)}${r.reason ? `, ${String(r.reason).replace(/\.+$/, '')}` : ''}.` : r.reason ? `${String(r.reason).replace(/\.+$/, '')}.` : '',
    due && !resulted && late ? `It was due ${shortDay(due)}.` : due && !resulted && !waiting ? `${result ? 'Result expected' : 'Expected'} by ${shortDay(due)}.` : '', waiting].filter(Boolean);
  const menu = [
    { key: 'open', label: 'Open order', onClick: () => navigate(`/orders/${r.id}`) },
    ...(d?.can_result && main?.key !== 'result' ? [{ key: 'result', label: 'Enter result', onClick: () => setOpen('result') }] : []),
    ...(can('feature.print') && !['unsigned', 'cancelled'].includes(status) ? [{ key: 'print', label: 'Print requisition', onClick: () => file(`/api/orders/${r.id}/requisition`) }] : []),
    ...(d?.steps ?? []).filter((s) => s.key !== main?.key).map((s) => ({ key: `step-${s.key}`, label: s.label, danger: s.danger, onClick: () => start(s) })),
  ];
  return (
    <section className="pg-panel or-order" aria-label={String(r.summary ?? 'Order')}>
      <header>
        <div>
          <h2><Link to={`/orders/${r.id}`}>{String(r.summary ?? 'Order')}</Link>{r.priority !== 'routine' && <Status tone="warn">{String(r.priority) === 'stat' ? 'STAT' : 'Urgent'}</Status>}{twice && <Status tone="warn">Ordered twice</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</h2>
          {words.length > 0 && <p className={late ? 'is-late' : undefined}>{phone ? (late && waiting ? words.slice(-2).join(' ') : words.at(-1)) : words.join(' ')}</p>}
        </div>
        {!phone && main && <Button onClick={run}>{main.label}</Button>}
        <MoreActions label={`More for ${String(r.summary ?? 'this order')}`} items={menu} />
      </header>
      <ol className="or-way">
        {steps.map((s, i) => (
          <li key={s.key} className={s.done ? 'is-done' : i === at ? (late ? 'is-now is-late' : 'is-now') : undefined} aria-current={i === at ? 'step' : undefined}>
            <i aria-hidden>{s.done && <Icon name="check" size={12} />}</i>
            {phone ? <small>{s.short}</small> : <><b>{s.title}</b><small>{s.note}</small></>}
          </li>
        ))}
      </ol>
      {phone && main && <div className="or-now"><Button onClick={run}>{main.label}</Button></div>}
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      {open === 'result' && d && <ResultDrawer detail={d} onClose={() => { setOpen(null); changed(); }} />}
      {open === 'review' && d && <ReviewDrawer detail={d} onClose={() => { setOpen(null); changed(); }} />}
    </section>
  );
}

// ----- Results -----

interface Group { key: string; on: string; order?: OrderRow; rows: RecordRow[] }
/** The values that came back together: those of one order, or what one laboratory reported for one day. Newest first. */
function groupsOf(results: RecordRow[], orders: OrderRow[]): Group[] {
  const by = new Map<string, Group>();
  for (const x of results) {
    const on = day(x.collected_on ?? x.resulted_on); const key = x.order_id ? String(x.order_id) : `${on}|${String(x.lab_name ?? '')}`; const order = orders.find((o) => o.id === x.order_id);
    const g = by.get(key) ?? { key, on, order, rows: [] }; g.rows.push(x); if (on > g.on) g.on = on; by.set(key, g);
  }
  // Rows stand in the order in which the tests were ordered.
  for (const g of by.values()) { const names = ((g.order?.items as Item[] | null) ?? []).map((i) => i.name); g.rows.sort((a, b) => names.indexOf(String(a.test_name)) - names.indexOf(String(b.test_name))); }
  return [...by.values()].sort((a, b) => b.on.localeCompare(a.on));
}
const titleOf = (g: Group) => (g.rows.length === 1 ? String(g.rows[0]!.test_name) : g.order && g.order.type !== 'lab' ? String(g.order.summary) : 'Lab test');
const numberOf = (v: unknown) => (/^\s*-?\d+(\.\d+)?\s*$/.test(String(v ?? '')) ? Number(v) : null);
const OUT = ['critical', 'abnormal', 'high', 'low'];
const FLAG: Record<string, string> = { critical: 'Critical', high: 'High', low: 'Low', abnormal: 'Not normal', normal: 'Normal' };
interface Range { low: number | null; high: number | null; words: string }
function rangeOf(text: unknown): Range | null {
  const s = String(text ?? '').trim(); if (!s) return null;
  const both = /^(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)$/.exec(s); if (both) return { low: Number(both[1]), high: Number(both[2]), words: `${both[1]} to ${both[2]}` };
  const under = /^(?:<=?|under|below|less than)\s*(\d+(?:\.\d+)?)$/i.exec(s); if (under) return { low: null, high: Number(under[1]), words: `under ${under[1]}` };
  const over = /^(?:>=?|over|above|more than)\s*(\d+(?:\.\d+)?)$/i.exec(s); if (over) return { low: Number(over[1]), high: null, words: `over ${over[1]}` };
  return { low: null, high: null, words: s };
}

/** A value on its normal range, with the value before it as an open ring. */
function Bar({ value, before, range, out, critical }: { value: number; before: number | null; range: Range; out: boolean; critical: boolean }) {
  const { low, high } = range; if (low === null && high === null) return <span />;
  const span = (high ?? low! * 2) - (low ?? 0) || 1; const values = [value, ...(before === null ? [] : [before])];
  const from = Math.max(Math.min(0, ...values), Math.min((low ?? 0) - span * 0.35, ...values.map((v) => v - span * 0.1))); const to = Math.max((high ?? low! + span) + span * 0.6, ...values.map((v) => v + span * 0.1));
  const at = (v: number) => `${Math.min(98, Math.max(2, ((v - from) / (to - from)) * 100))}%`; const left = low === null || low <= from ? '0%' : at(low); const right = high === null ? '100%' : at(high);
  return (
    <svg className="or-bar" aria-hidden focusable="false">
      <line className="or-bar-all" x1="0" x2="100%" y1="50%" y2="50%" />
      <line className="or-bar-normal" x1={left} x2={right} y1="50%" y2="50%" />
      {before !== null && <circle className="or-bar-before" cx={at(before)} cy="50%" r="5" />}
      <circle className={critical ? 'or-bar-now is-critical' : out ? 'or-bar-now is-out' : 'or-bar-now'} cx={at(value)} cy="50%" r="7" />
    </svg>
  );
}

function Latest({ group, all, onTrend, onEdit }: { group: Group; all: RecordRow[]; onTrend: (test: string) => void; onEdit: (r: RecordRow) => void }) {
  const { can, option } = useMeta(); const phone = useSize() === 'phone';
  const rows = group.rows.map((x) => {
    const before = all.filter((y) => y.test_name === x.test_name && (y.unit ?? null) === (x.unit ?? null) && day(y.collected_on ?? y.resulted_on) < group.on && numberOf(y.value) !== null).sort((a, b) => day(b.collected_on ?? b.resulted_on).localeCompare(day(a.collected_on ?? a.resulted_on)))[0];
    const flag = String(x.flag ?? ''); return { x, before, was: before ? numberOf(before.value) : null, wasOn: before ? day(before.collected_on ?? before.resulted_on) : '', value: numberOf(x.value), range: rangeOf(x.reference_range), flag, out: OUT.includes(flag) };
  });
  const out = rows.filter((r) => r.out); const same = [...new Set(rows.map((r) => r.wasOn).filter(Boolean))]; const beforeOn = same.length === 1 ? same[0]! : null;
  // What the values say in one line, only as far as they say it.
  const kind = out.every((r) => r.flag === 'high') ? 'high' : out.every((r) => r.flag === 'low') ? 'low' : 'out of range';
  const moved = out.length > 0 && out.every((r) => r.was !== null && r.value !== null) && beforeOn ? (out.every((r) => r.value! < r.was!) ? 'lower' : out.every((r) => r.value! > r.was!) ? 'higher' : null) : null;
  const count = out.length ? `${out.length} of ${rows.length} ${out.length === 1 ? 'is' : 'are'} ${kind}` : rows.every((r) => r.flag === 'normal') ? (rows.length === 1 ? 'Normal' : `All ${rows.length} are normal`) : '';
  const said = [count && moved ? `${count}, ${out.length === 1 ? '' : out.length === 2 ? 'both ' : 'all '}${moved} than in ${dayjs(beforeOn).format(beforeOn!.slice(0, 4) === group.on.slice(0, 4) ? 'MMMM' : 'MMMM YYYY')}` : count].filter(Boolean);
  const review = ((group.order?.steps as Array<{ step: string; by_name: string; at: string }> | null) ?? []).filter((s) => s.step === 'review').at(-1);
  const unread = group.rows.some((x) => x.review === 'needed');
  if (unread) said.push('Nobody has read it yet'); else if (review && !phone) said.push(`Read by ${review.by_name} on ${shortDay(review.at)}`);
  const title = `${titleOf(group)}, ${shortDay(group.on)}`; const labels = (x: RecordRow) => Boolean(x.sensitive) && <Status tone="none">Restricted</Status>;
  const value = (r: (typeof rows)[number]) => <span className={r.flag === 'critical' ? 'or-value is-critical' : r.out ? 'or-value is-out' : 'or-value'}><b>{String(r.x.value ?? '')}</b>{Boolean(r.x.unit) && <small> {String(r.x.unit)}</small>}</span>;
  const flagged = (r: (typeof rows)[number]) => (r.out ? <span className={r.flag === 'critical' ? 'or-flag is-critical' : 'or-flag'}>{option('lab_flag', r.flag)?.label ?? FLAG[r.flag]}</span> : <span className="or-normal">{FLAG[r.flag] ?? ''}</span>);
  const orderless = group.order ? [] : group.rows;
  return (
    <section className="pg-panel or-latest" aria-label={title}>
      <header>
        <div>
          <h2>{group.order ? <Link to={`/orders/${group.order.id}`}>{title}</Link> : title}</h2>
          {said.length > 0 && <p>{said.join('. ')}{phone ? '' : '.'}</p>}
        </div>
        {orderless.length > 0 && can('lab_result.edit') && <MoreActions label={`More for ${title}`} items={orderless.map((x) => ({ key: x.id, label: `Edit ${String(x.test_name)}`, onClick: () => onEdit(x) }))} />}
      </header>
      {!phone && (
        <div className="or-cols" aria-hidden>
          <span>Test</span><span>{shortDay(group.on)}</span><span /><span /><span><i className="or-key" />Normal</span><span>{same.length > 0 && <><i className="or-ring" />{beforeOn ? shortDay(beforeOn) : 'Before'}</>}</span>
        </div>
      )}
      <ul>
        {rows.map((r) => {
          const bar = r.value !== null && r.range && <Bar value={r.value} before={r.was} range={r.range} out={r.out} critical={r.flag === 'critical'} />;
          const was = r.before ? `${String(r.before.value)}${beforeOn ? '' : `, ${shortDay(r.wasOn)}`}` : '';
          return (
            <li key={r.x.id}>
              <button type="button" onClick={() => onTrend(String(r.x.test_name))} className={phone && r.out ? 'is-wide' : undefined}>
                <span className="or-test"><b>{String(r.x.test_name)}</b>{labels(r.x)}</span>
                {phone ? <>
                  {flagged(r)}{value(r)}
                  {r.out && bar}
                  {r.out && (r.range || r.before) && <span className="or-under"><span>{r.range && <><i className="or-key" />Normal {r.range.words}</>}</span><span>{r.before && <><i className="or-ring" />{String(r.before.value)} on {shortDay(r.wasOn)}</>}</span></span>}
                </> : <>
                  {value(r)}{flagged(r)}{bar || <span />}<span className="or-quiet">{r.range?.words}</span><span className="or-quiet">{was}</span>
                </>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Earlier values that came back together, as one line. */
function Line({ group, onTrend, onEdit }: { group: Group; onTrend: (test: string) => void; onEdit: (r: RecordRow) => void }) {
  const { can } = useMeta(); const navigate = useNavigate(); const phone = useSize() === 'phone';
  const one = group.rows.length === 1 ? group.rows[0]! : null; const out = group.rows.filter((x) => OUT.includes(String(x.flag)));
  const imaging = group.order?.type === 'imaging'; const title = imaging ? String(group.order!.summary) : titleOf(group);
  const words = one ? [[String(one.value ?? ''), one.unit].filter(Boolean).join(' '), OUT.includes(String(one.flag)) ? FLAG[String(one.flag)]!.toLowerCase() : ''].filter(Boolean).join(', ')
    : out.length ? `${out.length} out of range` : group.rows.every((x) => x.flag === 'normal') ? 'All normal' : group.rows.map((x) => String(x.value ?? '')).join(', ');
  const editable = !group.order && can('lab_result.edit');
  const open = group.order ? () => navigate(`/orders/${group.order!.id}`) : one && editable ? () => onEdit(one) : undefined;
  const menu = [
    ...(group.order ? [{ key: 'order', label: 'Open order', onClick: () => navigate(`/orders/${group.order!.id}`) }] : []),
    ...(editable ? group.rows.map((x) => ({ key: `edit-${x.id}`, label: one ? 'Edit result' : `Edit ${String(x.test_name)}`, onClick: () => onEdit(x) })) : []),
    ...group.rows.filter((x) => numberOf(x.value) !== null).map((x) => ({ key: `trend-${x.id}`, label: one ? 'Show over time' : `${String(x.test_name)} over time`, onClick: () => onTrend(String(x.test_name)) })),
  ];
  return <Row icon={ICON[String(group.order?.type ?? 'lab')] ?? 'flask'} title={title} note={words} warn={out.length > 0} restricted={group.rows.some((x) => Boolean(x.sensitive))} on={phone ? shortDay(group.on) : formatDate(group.on)} onOpen={open} menu={menu} />;
}
/** An order that ended without a value: delivered, done or canceled. */
function Ended({ row }: { row: OrderRow }) {
  const { option } = useMeta(); const navigate = useNavigate(); const phone = useSize() === 'phone'; const on = day(row.completed_on ?? row.ordered_on); const open = () => navigate(`/orders/${row.id}`);
  return <Row icon={ICON[String(row.type)] ?? 'flask'} title={String(row.summary ?? 'Order')} note={option('order_status', row.status)?.label ?? ''} restricted={Boolean(row.sensitive)} on={phone ? shortDay(on) : formatDate(on)} onOpen={open} menu={[{ key: 'order', label: 'Open order', onClick: open }]} />;
}
function Row({ icon, title, note, warn, restricted, on, onOpen, menu }: { icon: IconName; title: string; note: string; warn?: boolean; restricted?: boolean; on: string; onOpen?: () => void; menu: Array<{ key: string; label: string; onClick: () => void }> }) {
  const phone = useSize() === 'phone';
  const words = <><span className="or-sign"><Icon name={icon} size={20} /></span><span className="or-words"><b>{title}{restricted && <Status tone="none">Restricted</Status>}</b><small className={warn ? 'is-out' : undefined}>{note}</small></span><time>{on}</time></>;
  return <li>{onOpen ? <button type="button" onClick={onOpen}>{words}</button> : <div>{words}</div>}{!phone && menu.length > 0 && <MoreActions label={`More for ${title} of ${on}`} items={menu} />}</li>;
}
