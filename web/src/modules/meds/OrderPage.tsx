// One order as a document: what was ordered, for whom, why and by whom, where it stands, its results with flag and range, and
// then the review and signature. The next step, linked records and printed forms stand beside it. Precedents: Epic order and
// result review, the athenahealth clinical inbox.
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { belongsTo } from '../../lib/belongs';
import { useWayBack, type WayBack } from '../../lib/way-back';
import { Band, Path, Rows, type RowItem } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Notice, Page, Panel, Status } from '../../ui/Page';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { OpenStep } from '../compliance/types';
import { count } from '../eligibility/shared';
import { LabTrend } from './LabTrend';
import { OrderDrawer } from './OrderDrawer';
import { About, MedStatus, stepsOf, Trail, Unread, useFile } from './parts';
import { ResultDrawer, ReviewDrawer } from './ResultForms';
import { ResultFlag, resultWords as inWords } from './results';
import { labelOf, type Item, type OrderDetail } from './types';
import { line, Quiet, useHealthChanged } from '../clinical/chart/kit';
import { OrRestricted } from '../../modules/security/RestrictedRecords';

/** An order nobody can read yet: the list of all orders. A read one goes back to its member's place Orders and results. */
const BACK = { to: '/orders', label: 'Orders and results' };
const DONE = ['final', 'corrected', 'completed'];
const HAS_RESULT = ['lab', 'imaging', 'point_of_care'];
const ICON: Record<string, IconName> = { lab: 'flask', point_of_care: 'flask', imaging: 'camera' }; const MARK: Record<string, IconName> = { sign: 'signature', review: 'view', result: 'edit', collect: 'flask', send: 'send', complete: 'check' };

export function OrderPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['orders', 'one', id], queryFn: () => api<OrderDetail>(`/api/orders/${id}`) });
  const { can } = useMeta(); const back = useWayBack(belongsTo(q.data?.record, can, 'clinical_order') ?? BACK);
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <OrRestricted object="clinical_order" id={id} status={q.error}><Unread what="Order" back={back} error={q.error} retry={() => void q.refetch()} /></OrRestricted>;
  return <OrderDocument d={q.data} back={back} />;
}

function OrderDocument({ d, back }: { d: OrderDetail; back: WayBack }) {
  const r = d.record; const { can, option, personName } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const file = useFile(); /* The page shows the new state at once, not the one before the step. */ const changed = useHealthChanged();
  const [open, setOpen] = useState<'result' | 'review' | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null); const [trend, setTrend] = useState<string | null>(null); const [old, setOld] = useState(false); const [again, setAgain] = useState(false);
  const items = (r.items as Item[] | null) ?? []; const answers = (r.answers as Array<{ question: string; answer: string }> | null) ?? []; const diagnoses = (r.diagnoses as Array<{ id: string; code: string | null; description: string }> | null) ?? [];
  const results = d.results.filter((x) => old || !x.replaced_by_id); const current = d.results.filter((x) => !x.replaced_by_id); const report = current.find((x) => x.document_id)?.document_id ?? null; const status = String(r.status); const type = String(r.type);
  const overdue = Boolean(r.due_on) && String(r.due_on).slice(0, 10) < agencyToday() && !['completed', 'cancelled', 'final', 'corrected'].includes(status);
  const critical = current.filter((x) => x.flag === 'critical' && x.review === 'needed');
  const start = (s: OpenStep) => setDialog({ ...s, run: async (values) => { const done = await api<{ go?: string | null }>(`/api/orders/${r.id}/steps/${s.key}`, { json: values }); void message.success('Saved'); changed(); if (done.go) navigate(done.go); } });

  // The one next step: sign, then review what came back, then whatever moves the order on, then entering its result.
  const step = (key: string) => d.steps.find((s) => s.key === key); const sign = step('sign'); const forward = d.steps.find((s) => s.primary && !s.danger && s.key !== 'sign'); const awaits = d.can_result && !DONE.includes(status);
  const reviewWords = d.signs ? 'Review result' : 'Record provider review'; const resultWords = DONE.includes(status) ? 'Enter corrected result' : 'Enter result';
  const main: { key: string; label: string; run: () => void } | null = sign ? { key: 'sign', label: sign.label, run: () => start(sign) } : d.can_review ? { key: 'review', label: reviewWords, run: () => setOpen('review') }
    : type === 'point_of_care' && awaits ? { key: 'result', label: resultWords, run: () => setOpen('result') } : forward ? { key: forward.key, label: forward.label, run: () => start(forward) } : awaits ? { key: 'result', label: resultWords, run: () => setOpen('result') } : null;
  const sensitive = useSensitiveTags('clinical_order', { id: String(r.id), memberId: r.member_id, tags: r.sensitive_tags });
  const menu = [
    ...(d.can_result && main?.key !== 'result' ? [{ key: 'result', label: resultWords, onClick: () => setOpen('result') }] : []), ...sensitive.items,
    ...d.steps.filter((s) => s.key !== main?.key && !s.danger).map((s) => ({ key: s.key, label: s.label, onClick: () => start(s) })),
    ...d.steps.filter((s) => s.key !== main?.key && s.danger).flatMap((s) => [{ type: 'divider' as const }, { key: s.key, label: s.label, danger: true, onClick: () => start(s) }]),
  ];

  // Where it stands, one line. A step that was passed over is left out, so that nothing still to do ever looks ticked.
  const resulted = current.length > 0 && DONE.includes(status); const reviewed = current.length > 0 && current.every((x) => x.review === 'reviewed') && status === 'completed';
  const reviewedOn = current.find((x) => x.reviewed_at)?.reviewed_at;
  const path = [
    { key: 'ordered', label: 'Ordered', done: true, note: formatDate(r.ordered_on) },
    r.ordered_by ? { key: 'signed', label: 'Signed', done: Boolean(r.signed_at), note: r.signed_at ? formatDate(r.signed_at) : undefined } : null,
    r.collect_here ? { key: 'collected', label: 'Collected', done: Boolean(r.collected_at), note: r.collected_at ? formatDate(r.collected_at) : undefined } : null,
    type !== 'point_of_care' ? { key: 'sent', label: 'Sent', done: Boolean(r.sent_on), note: r.sent_on ? formatDate(r.sent_on) : undefined } : null,
    HAS_RESULT.includes(type) ? { key: 'result', label: status === 'partial' ? 'Partial result' : 'Result', done: resulted, note: status === 'partial' || resulted ? formatDate(current[0]?.resulted_on) : undefined }
      : { key: 'completed', label: 'Completed', done: status === 'completed', note: r.completed_on ? formatDate(r.completed_on) : undefined },
    HAS_RESULT.includes(type) ? { key: 'reviewed', label: reviewed ? 'Reviewed' : 'Review', done: reviewed, note: reviewed && reviewedOn ? formatDate(reviewedOn) : undefined } : null,
  ].filter((x) => x !== null);
  const lastDone = path.reduce((n, s, i) => (s.done ? i : n), 0); const stages = path.filter((s, i) => s.done || i > lastDone); const at = stages.findIndex((s) => !s.done);

  const nextWords: ReactNode = status === 'cancelled' ? null : main?.key === 'sign' ? 'Read the order and sign it.' : status === 'unsigned' ? `Waiting for ${String(r.ordering_name)} to sign.`
    : main?.key === 'review' ? (d.signs ? 'Read the results and record your review.' : 'Record what the ordering provider said about the results.') : DONE.includes(status) && !reviewed && HAS_RESULT.includes(type) ? 'Waiting for a provider to review the results.'
      : main?.key === 'collect' ? 'Collect the specimen.' : main?.key === 'send' ? 'Print the requisition, send it, and record how you sent it.' : main?.key === 'complete' ? 'Mark it when it is delivered or done.' : main?.key === 'result' ? 'Enter it here when it arrives.' : status === 'completed' ? null : HAS_RESULT.includes(type) ? 'The result is entered here when it arrives.' : 'It is marked here when it is delivered or done.';
  const paper = !['unsigned', 'cancelled'].includes(status);
  const reviews = current.filter((x) => x.review === 'reviewed'); const one = reviews[0]; const shared = current.filter((x) => x.released_at);
  const repeat = r.repeat_every ? `Every ${count(Number(r.repeat_every), r.repeat_unit === 'week' ? 'week' : 'month')}${r.repeat_until ? ` until ${formatDate(r.repeat_until)}` : ''}` : null;
  const collection = [
    Boolean(r.collect_here) && ['Collected at the agency', 'Yes'], Boolean(r.collected_at) && ['Collected', [formatDateTime(r.collected_at), personName(r.collected_by)].filter(Boolean).join(' · ')], Boolean(r.specimen) && ['Specimen', String(r.specimen)],
    Boolean(r.sent_on) && ['Sent on', formatDate(r.sent_on)], Boolean(r.sent_how) && ['How it was sent', String(r.sent_how)], Boolean(r.tracking) && ['Lab or tracking number', String(r.tracking)],
  ].filter(Boolean) as Array<[string, ReactNode]>;

  // What came back is why the page is opened: it stands above what was ordered, and what is outside the range above the rest.
  const rank = (flag: string) => ['critical', 'abnormal', 'high', 'low'].indexOf(flag) + 1 || 9;
  const outcome = HAS_RESULT.includes(type) && (status !== 'cancelled' || results.length > 0) && (<>
    <Panel title="Results" extra={d.results.some((x) => x.replaced_by_id) ? <Quiet onClick={() => setOld(!old)}>{old ? 'Hide earlier results' : 'Show earlier results'}</Quiet> : undefined}>
      {results.length === 0 ? <p className="mhl-none">No results yet</p> : <Rows label="Results" items={[...results].sort((a, b) => Number(Boolean(a.replaced_by_id)) - Number(Boolean(b.replaced_by_id)) || rank(a.flag) - rank(b.flag)).map((x): RowItem => ({
        key: x.id, icon: x.flag === 'critical' && !x.replaced_by_id ? 'error' : ICON[type] ?? 'flask', tone: x.replaced_by_id ? 'none' : x.flag === 'critical' || x.flag === 'high' || x.flag === 'low' || x.flag === 'abnormal' ? 'warn' : 'good', past: Boolean(x.replaced_by_id),
        title: <span className="mhl-name">{x.test_name}{x.replaced_by_id ? <Status tone="none">Replaced</Status> : <ResultFlag flag={x.flag} />}{x.result_status !== 'final' && !x.replaced_by_id && <MedStatus list="result_status" value={x.result_status} />}</span>,
        note: line(formatDate(x.collected_on ?? x.resulted_on), x.reference_range && `normal ${x.reference_range}`, x.lab_name, x.lot_number && `test kit lot ${x.lot_number}`), end: type === 'imaging' ? undefined : <b className="mhl-value">{x.value}{x.unit && <small> {x.unit}</small>}</b>, onClick: () => setTrend(x.test_name),
      }))} />}
      {type === 'imaging' && results.map((x) => <p key={x.id} className="mhl-text">{x.value}</p>)}
    </Panel>
    {current.length > 0 && <Panel title="Review and sharing"><Facts items={[
        one && [d.outside && one.review_comment?.startsWith('Reviewed by') ? 'Recorded by' : 'Reviewed by', `${one.reviewer} · ${formatDateTime(one.reviewed_at)}`], one?.review_comment && ['Comment for staff', one.review_comment],
        shared.length > 0 ? ['Shared with the member', formatDateTime(shared[0]!.released_at)] : ['Shared with the member', one?.withheld_reason ? `No: ${one.withheld_reason}` : current.some((x) => x.sensitive) ? 'No. A restricted result is shared only after a provider decides.' : 'Not yet'], shared[0]?.member_comment && ['Message to the member', shared[0].member_comment],
      ]} /></Panel>}
  </>);
  const memberName = labelOf(r, 'member_id'); const waitingFor = inWords(current.filter((x) => x.review === 'needed'));
  const place = memberAddress(String(r.member_id), 'orders');
  const urgent = critical.length > 0; const TITLE: Record<string, string> = { sign: 'This order needs your signature', review: urgent ? 'A critical result to read now' : 'A result to read', result: type === 'point_of_care' ? 'Enter the result of the test' : 'Waiting for the result', collect: 'Take the sample', send: 'Send the order', complete: 'Is it delivered or done?' };
  const outside = current.filter((x) => x.flag && !['normal', 'unknown'].includes(String(x.flag))); const isLab = HAS_RESULT.includes(type) && type !== 'imaging';
  // Whoever has nothing to do reads one line: what came out, or whom the order waits for.
  const title = main ? TITLE[main.key] ?? main.label : status === 'completed' ? (!isLab || !current.length ? 'This order is done' : outside.length ? (current.length === 1 ? 'The result is outside the normal range' : `${outside.length} of ${current.length} results ${outside.length === 1 ? 'is' : 'are'} outside the normal range`) : current.every((x) => x.flag === 'normal') ? (current.length === 1 ? 'The result is normal' : `All ${current.length} results are normal`) : 'This order is done') : String(nextWords ?? 'Waiting').replace(/\.$/, '');
  const by = one?.reviewer ? `Reviewed by ${one.reviewer}, ${formatDate(one.reviewed_at)}` : null;
  // Many tests are named by the first one and how many come with it; all of them stand under What was ordered.
  const heading = items.length > 2 ? `${items[0]!.name} and ${items.length - 1} more` : String(r.summary ?? r.number);
  // Something was read or done: the next likely steps, instead of a page without one.
  const after: RowItem[] = status === 'completed' ? [
    ...(shared.length === 0 && can('outreach_attempt.create') ? [{ key: 'call', icon: 'phone' as const, title: 'Tell the member', note: 'Log the call about the result', to: `${memberAddress(String(r.member_id), 'calls')}&add=contact` }] : []),
    ...(current[0] && HAS_RESULT.includes(type) && type !== 'imaging' ? [{ key: 'trend', icon: 'reports' as const, title: `${current[0].test_name} over time`, onClick: () => setTrend(current[0]!.test_name) }] : []),
    ...(can('clinical_order.create') ? [{ key: 'again', icon: 'repeat' as const, title: 'Order it again', note: 'A new order with the same tests', onClick: () => setAgain(true) }] : []),
  ] : [];
  return (
    <Page cards parts>
      <Head title={heading} tab={`Order ${String(r.number)}`} status={<MedStatus list="order_status" value={r.status} />} back={back}
        about={<About id={String(r.member_id)} name={labelOf(r, 'member_id')} tab="orders"><span>{option('order_type', r.type)?.label} order {String(r.number)}</span></About>}
        actions={<MoreActions items={menu} />} />
      <Notice of={[
        critical.length > 0 && main?.key !== 'review' && { tone: 'bad', title: critical.length === 1 ? 'A critical result has not been reviewed.' : `${critical.length} critical results have not been reviewed.`, why: critical.map((x) => [x.test_name, x.value, x.unit].filter(Boolean).join(' ')).join(', ') },
        status === 'cancelled' && { tone: 'info', title: 'Canceled', why: String(r.cancel_reason ?? '') },
        d.results.some((x) => x.result_status === 'corrected' && !x.replaced_by_id) && status !== 'completed' && { tone: 'warn', title: 'The lab corrected a result.', why: 'Earlier values are under Results.' },
      ]} />
      {status !== 'cancelled' && (nextWords || main || status === 'completed') && <Band calm={!main || (main.key === 'result' && type !== 'point_of_care' && !overdue)} mark={<Icon name={main ? MARK[main.key] ?? 'next' : status === 'completed' ? 'ok' : 'clock'} size={24} className={status === 'completed' && !outside.length ? 'is-good' : undefined} />} title={title} actions={main ? <>{main.key === 'send' && can('feature.print') && <Button onClick={() => file(`/api/orders/${r.id}/requisition`)}>Print requisition</Button>}<Button type="primary" onClick={main.run}>{main.label}</Button></> : status === 'completed' ? <Link to={place}><Button>All orders and results</Button></Link> : undefined}>{main?.key === 'review' && waitingFor ? <>{waitingFor}. </> : null}{overdue && <span className="is-late">It was due {formatDate(r.due_on)}. </span>}{main ? nextWords : by}</Band>}
      <Columns side={<>
        {status !== 'cancelled' && <Panel title="Where it stands"><Path label="Steps of the order" items={stages.map((s, i) => ({ key: s.key, title: s.label, note: s.note, state: s.done ? 'done' : i === at ? 'now' : 'todo' }))} /></Panel>}
        {after.length > 0 && <Panel title="What comes next"><Rows label="Likely next steps" items={after} /></Panel>}
        {paper && can('feature.print') && <Panel title="Printed forms"><Rows label="Printed forms" items={[{ key: 'req', icon: 'print', tone: 'none', title: 'Print requisition', onClick: () => file(`/api/orders/${r.id}/requisition`) }, ...(r.collected_at ? [{ key: 'labels', icon: 'tag' as const, tone: 'none' as const, title: 'Print specimen labels', onClick: () => file(`/api/orders/${r.id}/labels`) }] : [])]} /></Panel>}
        {(d.received.length > 0 || d.standing || d.next_orders.length > 0) && <Panel title="Linked records"><Rows label="Linked records" items={[
          ...d.received.map((x): RowItem => ({ key: x.id, icon: 'file', tone: 'none', title: `Received file ${x.number}`, note: line(x.sender, formatDateTime(x.received_at)), to: `/clinical/outside-records/${x.id}` })),
          ...(d.standing ? [{ key: 'standing', icon: 'repeat' as const, tone: 'none' as const, title: `Standing order ${d.standing.number}`, to: `/orders/${d.standing.id}` }] : []),
          ...d.next_orders.map((x): RowItem => ({ key: x.id, icon: 'flask', tone: 'none', title: x.number, note: line(formatDate(x.ordered_on), option('order_status', x.status)?.label), to: `/orders/${x.id}` })),
        ]} /></Panel>}
      </>}>
        {results.length > 0 && outcome}
        <Panel title="What was ordered">
          <Facts items={[
            ['Tests or items', <ul key="i" className="l-list">{items.map((i) => <li key={i.name}>{i.name}{i.code ? ` (${i.code})` : ''}</li>)}</ul>],
            Boolean(r.reason) && ['Reason for the order', String(r.reason)], diagnoses.length > 0 && ['Diagnoses', <ul key="d" className="l-list">{diagnoses.map((x) => <li key={x.id}>{[x.code, x.description].filter(Boolean).join(' ')}</li>)}</ul>],
            ...answers.map((a) => [a.question, a.answer || 'Not answered'] as [string, string]),
            r.priority !== 'routine' && ['Priority', <MedStatus key="p" list="order_priority" value={r.priority} />], Boolean(r.fasting) && ['Fasting', 'Yes'], Boolean(r.instructions) && ['Instructions', String(r.instructions)],
            ['Ordering provider', String(r.ordering_name ?? '')], ['Order date', formatDate(r.ordered_on)], Boolean(r.signed_at) && ['Signed', [personName(r.signed_by), formatDateTime(r.signed_at)].filter(Boolean).join(' · ')],
            ['Responsible staff', personName(r.responsible_id)], Boolean(r.due_on) && [HAS_RESULT.includes(type) ? 'Result due' : 'Due', formatDate(r.due_on)],
            Boolean(r.performer_name) && ['Lab or supplier', String(r.performer_name)],
            d.lab && ['Electronic ordering', <span key="e">Not connected{d.lab.agreement && <small className="l-quiet l-block l-small l-plain">Interface agreement signed {formatDate(d.lab.agreement.signed_on)} by {d.lab.agreement.signed_by}</small>}</span>],
            Boolean(labelOf(r, 'episode_id')) && ['Episode', labelOf(r, 'episode_id')], Boolean(labelOf(r, 'monitoring_id')) && ['Monitoring rule', labelOf(r, 'monitoring_id')],
            Boolean(labelOf(r, 'document_id')) && ['Order on file', <Button key="f" type="link" className="md-link" onClick={() => file(`/api/documents/${String(r.document_id)}/content`)}>{labelOf(r, 'document_id')}</Button>],
            Boolean(report) && [type === 'imaging' ? 'Report' : 'Lab report', <Button key="lr" type="link" className="md-link" onClick={() => file(`/api/documents/${report!}/content`)}>Open report</Button>],
            repeat && ['Standing order', repeat], Boolean(r.next_on) && ['Next order date', formatDate(r.next_on)], Boolean(r.completed_on) && ['Completed', formatDate(r.completed_on)],
            Boolean(r.sensitive) && ['Restricted', 'Yes'], Boolean(r.notes) && ['Notes', String(r.notes)],
          ]} />
        </Panel>
        {collection.length > 0 && <Panel title={r.collected_at || r.collect_here ? 'Collection and sending' : 'Sending'}><Facts items={collection} /></Panel>}
        {!results.length && outcome}
        <Trail object="clinical_order" id={r.id} label={String(r.number)} steps={stepsOf(r.steps)} />
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      {again && <OrderDrawer member={{ id: String(r.member_id), name: memberName }} start={{ type, names: items.map((i) => i.name), reason: r.reason ? String(r.reason) : undefined }} onClose={() => setAgain(false)} onSaved={(n) => { setAgain(false); navigate(`/orders/${n.id}`); }} />}
      {open === 'result' && <ResultDrawer detail={d} onClose={() => { setOpen(null); changed(); }} />}
      {open === 'review' && <ReviewDrawer detail={d} onClose={() => { setOpen(null); changed(); }} />}
      {trend && <LabTrend memberId={String(r.member_id)} test={trend} onClose={() => setTrend(null)} />}{sensitive.dialog}
    </Page>
  );
}
