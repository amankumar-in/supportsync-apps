// Orders and results of a member, one place of their page: a new result first, in words, with the way to read and sign it off; then what is still out and who has to do what; then the results
// that were read, each with its course over time; then the orders that are done. Precedents: Epic's results review and athenaOne's clinical inbox (abnormal ones first, the value in the row).
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { agencyToday, dueWords, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { AskAdmin } from '../../platform/denied';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Band, type RowItem } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { errorText, useChart } from '../clinical/api';
import { line, Newest, Quiet, useHealthChanged } from '../clinical/chart/kit';
import { LabTrend } from './LabTrend';
import { OrderDrawer } from './OrderDrawer';
import { MedStatus, problem } from './parts';
import { EmptyResults, ResultFlag, resultWords } from './results';

type Row = RecordRow & { flag: string | null; tab: 'sign' | 'open' | 'review' | 'overdue' | 'closed' };
const TABS = ['review', 'sign', 'overdue', 'open', 'closed'];
const ICON: Record<string, IconName> = { lab: 'flask', point_of_care: 'flask', imaging: 'camera', equipment: 'shop', service: 'briefcase' };
const day = (v: unknown) => String(v ?? '').slice(0, 10);

export function MemberOrders({ member }: { member: RecordRow }) {
  const { can, meta, personName, option } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const rule = params.get('order'); const id = String(member.id); const changed = useHealthChanged(); const today = agencyToday();
  const [adding, closeAdd, openAdd] = useAsked('order'); const [outside, closeOutside, openOutside] = useAsked('result'); const [edit, setEdit] = useState<RecordRow | null>(null); const [trend, setTrend] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['orders', 'member', id], queryFn: async () => (await Promise.all(TABS.map((tab) => api<{ rows: Row[] }>(`/api/orders?tab=${tab}&member_id=${id}`)))).flatMap((r) => r.rows) });
  const seesResults = can('lab_result.view'); const chart = useChart(seesResults ? id : undefined); const results = chart.data?.labs ?? [];
  // A task about monitoring a medicine names the rule (?order=): the order opens with what the rule asks for.
  const asked = useQuery({ queryKey: ['record', 'med_monitoring', rule], queryFn: () => api<{ record: RecordRow }>(`/api/o/med_monitoring/${rule}`), enabled: Boolean(rule) }); const m = asked.data?.record;
  const close = () => (rule ? setParams((was) => { const next = new URLSearchParams(was); next.delete('order'); next.delete('add'); return next; }, { replace: true }) : closeAdd());
  if (!can('clinical_order.view')) return <Nothing title="Your role can’t open orders and results"><AskAdmin /></Nothing>;
  if (q.error && !q.data) return <Nothing title="Orders could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing>;
  if (!q.data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const rows = q.data; const of = (tab: Row['tab']) => rows.filter((r) => r.tab === tab); const news = of('review'); const mine = of('sign').filter((r) => r.ordered_by === meta.user.id); const out = [...of('overdue'), ...of('sign'), ...of('open')]; const done = of('closed');
  const valuesOf = (r: Row) => results.filter((x) => x.order_id === r.id && x.review !== 'reviewed'); const first = news[0]; const toSign = !first && mine[0]; const creates = can('clinical_order.create');

  /** What an order waits for, and for whom. */
  const waits = (r: Row): string => {
    const who = r.responsible_id ? (r.responsible_id === meta.user.id ? 'You' : personName(r.responsible_id)) : null; const lab = r.performer_name ? String(r.performer_name) : null; const you = who === 'You';
    if (r.status === 'unsigned') return r.ordered_by === meta.user.id ? 'You sign it' : `${String(r.ordering_name ?? 'The provider')} signs it`;
    if (r.type === 'equipment' || r.type === 'service') return r.sent_on ? `${lab ?? 'The supplier'} delivers it` : who ? `${who} ${you ? 'send' : 'sends'} it` : 'To send';
    if (r.collect_here && !r.collected_at) return who ? `${who} ${you ? 'take' : 'takes'} the sample` : 'Sample to take';
    if (!r.sent_on && r.type !== 'point_of_care') return who ? `${who} ${you ? 'send' : 'sends'} it` : 'To send';
    return r.type === 'point_of_care' ? (who ? `${who} ${you ? 'enter' : 'enters'} the result` : 'Result to enter') : `Waiting for ${lab ?? 'the result'}`;
  };
  const order = (r: Row): RowItem => { const w = r.due_on ? dueWords(day(r.due_on), today, true) : null; const late = r.tab === 'overdue';
    return { key: r.id, icon: ICON[String(r.type)] ?? 'flask', tone: r.tab === 'closed' ? 'none' : late ? 'warn' : 'coral', to: `/orders/${r.id}`, next: r.tab === 'sign' && r.ordered_by === meta.user.id && r !== toSign,
      title: <span className="mhl-name">{String(r.summary ?? r.number ?? 'Order')}{r.priority !== 'routine' && r.tab !== 'closed' && <MedStatus list="order_priority" value={r.priority} />}</span>,
      note: r.tab === 'closed' ? line(`Ordered ${formatDate(r.ordered_on)}`, r.ordering_name) : line(waits(r), `ordered ${formatDate(r.ordered_on)}`, option('order_type', r.type)?.label), end: r.tab === 'closed' ? <MedStatus list="order_status" value={r.status} /> : w ? (late ? w.words : `Due ${w.words === 'Today' ? 'today' : w.words}`) : <MedStatus list="order_status" value={r.status} />, late }; };
  const fresh = (r: Row): RowItem => ({ key: r.id, icon: r.flag === 'critical' ? 'error' : 'flask', next: true, to: `/orders/${r.id}`, title: String(r.summary ?? ''), note: resultWords(valuesOf(r)) || `Ordered ${formatDate(r.ordered_on)}`, end: <ResultFlag flag={r.flag} /> });
  const result = (r: RecordRow): RowItem => ({
    key: r.id, icon: 'flask', tone: 'none', title: <span className="mhl-name">{String(r.test_name ?? '')}<ResultFlag flag={r.flag} />{r.review === 'needed' && <Status tone="info">New</Status>}{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</span>,
    note: line(formatDate(r.collected_on ?? r.resulted_on), r.lab_name, r.reference_range && `normal ${String(r.reference_range)}`), end: <b className="mhl-value">{String(r.value ?? '')}{Boolean(r.unit) && <small> {String(r.unit)}</small>}</b>,
    ...(r.order_id ? { to: `/orders/${String(r.order_id)}` } : { onClick: () => setEdit(r) }), actions: <MoreActions label={`Actions for ${String(r.test_name ?? 'this result')}`} items={[{ key: 'trend', label: 'Show over time', onClick: () => setTrend(String(r.test_name)) }]} />,
  });
  const read = results.filter((r) => !news.some((n) => n.id === r.order_id)).sort((a, b) => day(b.collected_on ?? b.resulted_on).localeCompare(day(a.collected_on ?? a.resulted_on))); const nothing = !rows.length && !results.length && (!seesResults || Boolean(chart.data));
  return (
    <div className="mhl plc-stack">
      <PlaceActions>
        <MoreActions label="More for orders and results" items={[...(can('lab_result.create') ? [{ key: 'out', label: 'Add outside result', onClick: openOutside }] : []), { key: 'all', label: <Link to="/orders">Orders of all members</Link> }]} />
        {creates && !nothing && <Button type={first || toSign ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={openAdd}>New order</Button>}
      </PlaceActions>
      {first ? <Band mark={<Icon name={first.flag === 'critical' ? 'error' : 'flask'} size={24} />} title={`${first.flag === 'critical' ? 'Critical result' : 'New result'}: ${String(first.summary ?? '')}`} actions={<Link to={`/orders/${first.id}`}><Button type="primary">Read the result</Button></Link>}>{resultWords(valuesOf(first)) || 'It came back and nobody has read it yet.'}</Band>
        : toSign && <Band mark={<Icon name="signature" size={24} />} title={`Sign the order for ${String(toSign.summary ?? 'this test')}`} actions={<Link to={`/orders/${toSign.id}`}><Button type="primary">Read and sign</Button></Link>}>Nothing is sent before you sign it.</Band>}
      {news.length > 1 && <Panel title="Other new results" count={news.length - 1}><Newest label="Other new results" first={8} items={news.slice(1).map(fresh)} /></Panel>}
      {nothing && <Panel><Nothing sign="flask" title="No orders or results yet" action={creates && <Button type="primary" icon={<Icon name="plus" />} onClick={openAdd}>New order</Button>}>Lab tests, scans, equipment and services, and what comes back, show here.</Nothing></Panel>}
      {out.length > 0 && <Panel title="Waiting" count={out.length}><Newest label="Orders that wait" first={8} items={out.map(order)} /></Panel>}
      {chart.error && !chart.data ? <Panel title="Results"><Nothing title="The results could not be loaded" action={<Button onClick={() => void chart.refetch()}>Try again</Button>}>{errorText(chart.error)}</Nothing></Panel>
        : read.length > 0 ? <Panel title="Results" extra={can('lab_result.create') && <Quiet onClick={openOutside}>Add outside result</Quiet>}><Newest label="Results" items={read.map(result)} /></Panel> : !nothing && seesResults && chart.data && !news.length && <EmptyResults onAdd={can('lab_result.create') ? openOutside : undefined} />}
      {done.length > 0 && <Panel title="Done" count={done.length}><Newest label="Orders that are done" first={3} items={done.map(order)} /></Panel>}

      {trend && <LabTrend memberId={id} test={trend} onClose={() => setTrend(null)} />}
      {(adding || rule) && creates && !(rule && asked.isLoading) && <OrderDrawer member={{ id, name: String(member._name ?? '') }} start={m ? { type: 'lab', names: [String(m.what)], reason: `Monitoring: ${String(m.name)}`, monitoring_id: m.id } : undefined} onClose={close} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
      {outside && can('lab_result.create') && <RecordForm object="lab_result" open title="Add outside result" defaults={{ member_id: id, collected_on: today }} onClose={closeOutside} onSaved={() => { closeOutside(); changed(); }} />}
      {edit && <RecordForm object="lab_result" open record={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed(); }} />}
    </div>
  );
}
