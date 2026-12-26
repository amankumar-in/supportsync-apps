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
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import { DataTable } from '../../platform/DataTable';
import { Columns, Facts, Head, MoreActions, Notice, Page, Section, Side, Stages } from '../../ui/Page';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { OpenStep } from '../compliance/types';
import { count } from '../eligibility/shared';
import { LabTrend } from './LabTrend';
import { About, Late, MedStatus, stepsOf, Trail, Unread, useFile, useNext } from './parts';
import { ResultDrawer, ReviewDrawer } from './ResultForms';
import { labelOf, type Item, type OrderDetail, type Result } from './types';
import { OrRestricted } from '../../modules/security/RestrictedRecords';

const BACK = { to: '/orders', label: 'Orders and results' };
const DONE = ['final', 'corrected', 'completed'];
const HAS_RESULT = ['lab', 'imaging', 'point_of_care'];

export function OrderPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['orders', 'one', id], queryFn: () => api<OrderDetail>(`/api/orders/${id}`) });
  const back = useWayBack(BACK);
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <OrRestricted object="clinical_order" id={id} status={q.error}><Unread what="Order" back={back} error={q.error} retry={() => void q.refetch()} /></OrRestricted>;
  return <OrderDocument d={q.data} back={back} />;
}

function OrderDocument({ d, back }: { d: OrderDetail; back: { to: string; label: string } }) {
  const r = d.record; const { can, option, personName } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const file = useFile();
  const [open, setOpen] = useState<'result' | 'review' | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null); const [trend, setTrend] = useState<string | null>(null); const [old, setOld] = useState(false);
  const items = (r.items as Item[] | null) ?? []; const answers = (r.answers as Array<{ question: string; answer: string }> | null) ?? []; const diagnoses = (r.diagnoses as Array<{ id: string; code: string | null; description: string }> | null) ?? [];
  const results = d.results.filter((x) => old || !x.replaced_by_id); const current = d.results.filter((x) => !x.replaced_by_id); const report = current.find((x) => x.document_id)?.document_id ?? null; const status = String(r.status); const type = String(r.type);
  const overdue = Boolean(r.due_on) && String(r.due_on).slice(0, 10) < agencyToday() && !['completed', 'cancelled', 'final', 'corrected'].includes(status);
  const critical = current.filter((x) => x.flag === 'critical' && x.review === 'needed');
  const start = (s: OpenStep) => setDialog({ ...s, run: async (values) => { const done = await api<{ go?: string | null }>(`/api/orders/${r.id}/steps/${s.key}`, { json: values }); void message.success('Saved'); if (done.go) navigate(done.go); } });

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
      : main?.key === 'collect' ? 'Collect the specimen.' : main?.key === 'send' ? 'Print the requisition, send it, and record how you sent it.' : main?.key === 'complete' ? 'Mark it when it is delivered or done.' : main?.key === 'result' ? 'Enter the result when it arrives.' : status === 'completed' ? null : 'Waiting for the result.';
  const todo = useNext(nextWords);
  const paper = !['unsigned', 'cancelled'].includes(status);
  const reviews = current.filter((x) => x.review === 'reviewed'); const one = reviews[0]; const shared = current.filter((x) => x.released_at);
  const repeat = r.repeat_every ? `Every ${count(Number(r.repeat_every), r.repeat_unit === 'week' ? 'week' : 'month')}${r.repeat_until ? ` until ${formatDate(r.repeat_until)}` : ''}` : null;
  const collection = [
    Boolean(r.collect_here) && ['Collected at the agency', 'Yes'], Boolean(r.collected_at) && ['Collected', [formatDateTime(r.collected_at), personName(r.collected_by)].filter(Boolean).join(' · ')], Boolean(r.specimen) && ['Specimen', String(r.specimen)],
    Boolean(r.sent_on) && ['Sent on', formatDate(r.sent_on)], Boolean(r.sent_how) && ['How it was sent', String(r.sent_how)], Boolean(r.tracking) && ['Lab or tracking number', String(r.tracking)],
  ].filter(Boolean) as Array<[string, ReactNode]>;

  // What came back is why the page is opened: it stands above what was ordered.
  const outcome = <>
        {HAS_RESULT.includes(type) && (status !== 'cancelled' || results.length > 0) && <Section title="Results" extra={d.results.some((x) => x.replaced_by_id) ? <Button type="link" onClick={() => setOld(!old)}>{old ? 'Hide earlier results' : 'Show earlier results'}</Button> : undefined}>
          {results.length === 0 ? <p className="md-quiet">No results yet</p> : <DataTable<Result> rowKey="id" dataSource={results} opens={{ run: (x) => setTrend(x.test_name) }} pagination={false} scroll={{ x: 'max-content' }} cards={['Result', 'Flag', 'Reference range']} columns={[
            { title: 'Test', render: (_, x) => <strong className="md-test">{x.test_name}</strong> },
            { title: 'Result', render: (_, x) => <span className={`md-wrap${x.flag === 'critical' && !x.replaced_by_id ? ' md-bad' : ''}`}>{[x.value, x.unit].filter(Boolean).join(' ')}</span> },
            { title: 'Flag', render: (_, x) => (x.flag === 'normal' || x.flag === 'unknown' ? option('lab_flag', x.flag)?.label : <MedStatus list="lab_flag" value={x.flag} />) },
            { title: 'Reference range', dataIndex: 'reference_range' },
            { title: 'Date', render: (_, x) => formatDate(x.collected_on ?? x.resulted_on) },
            { title: 'Status', render: (_, x) => (x.replaced_by_id ? <MedStatus list="" value="Replaced" /> : <MedStatus list="result_status" value={x.result_status} />) },
          ]} />}
          {current[0]?.lab_name && <p className="md-quiet">{type === 'point_of_care' ? 'Performed by' : 'Lab'} {current[0].lab_name}{current[0].lot_number ? ` · Test kit lot ${current[0].lot_number}` : ''}</p>}
        </Section>}
        {current.length > 0 && <Section title="Review and signature">
          {one ? <Facts items={[
            [d.outside && one.review_comment?.startsWith('Reviewed by') ? 'Recorded by' : 'Reviewed by', `${one.reviewer} · ${formatDateTime(one.reviewed_at)}`], Boolean(one.review_comment) && ['Comment for staff', one.review_comment],
          ]} /> : <p className="md-quiet">Not reviewed</p>}
          {shared.length > 0 ? <Facts items={[['Shared with the member', formatDateTime(shared[0]!.released_at)], Boolean(shared[0]!.member_comment) && ['Message to the member', shared[0]!.member_comment]]} />
            : one?.withheld_reason ? <Facts items={[['Not shared with the member', one.withheld_reason]]} /> : <p className="md-quiet">Not shared with the member{current.some((x) => x.sensitive) ? '. A restricted result is shared only after a provider decides.' : ''}</p>}
        </Section>}
      </>;
  return (
    <Page>
      <Head title={String(r.summary ?? r.number)} tab={`Order ${String(r.number)}`} status={<MedStatus list="order_status" value={r.status} />} back={back}
        about={<About id={String(r.member_id)} name={labelOf(r, 'member_id')} tab="orders"><span>{option('order_type', r.type)?.label} order {String(r.number)}</span></About>}
        actions={<><MoreActions items={menu} />{main && <Button type="primary" onClick={main.run}>{main.label}</Button>}</>} />
      <Notice of={[
        critical.length > 0 && { tone: 'bad', title: critical.length === 1 ? 'A critical result has not been reviewed.' : `${critical.length} critical results have not been reviewed.`, why: critical.map((x) => [x.test_name, x.value, x.unit].filter(Boolean).join(' ')).join(', ') },
        overdue && { tone: 'bad', title: HAS_RESULT.includes(type) ? `No result yet. It was due ${formatDate(r.due_on)}.` : `Not completed. It was due ${formatDate(r.due_on)}.` },
        status === 'cancelled' && { tone: 'info', title: 'Canceled', why: String(r.cancel_reason ?? '') },
        d.results.some((x) => x.result_status === 'corrected' && !x.replaced_by_id) && status !== 'completed' && { tone: 'warn', title: 'The lab corrected a result.', why: 'Earlier values are under Results.' },
      ]} />
      {todo.above}
      <Columns side={<>
        {todo.beside}
        {paper && can('feature.print') && <Side title="Printed forms"><div className="l-grid l-g8 l-left"><Button onClick={() => file(`/api/orders/${r.id}/requisition`)}>Print requisition</Button>{Boolean(r.collected_at) && <Button onClick={() => file(`/api/orders/${r.id}/labels`)}>Print specimen labels</Button>}</div></Side>}
        {(d.received.length > 0 || d.standing || d.next_orders.length > 0) && <Side title="Linked records"><ul className="md-links l-list l-grid l-g8">
          {d.received.map((x) => <li key={x.id}><Link to={`/clinical/outside-records/${x.id}`}>Received file {x.number}</Link><span>{[x.sender, formatDateTime(x.received_at)].filter(Boolean).join(' · ')}</span></li>)}
          {d.standing && <li><Link to={`/orders/${d.standing.id}`}>Standing order {d.standing.number}</Link></li>}
          {d.next_orders.map((x) => <li key={x.id}><Link to={`/orders/${x.id}`}>{x.number}</Link><span>{formatDate(x.ordered_on)} · {option('order_status', x.status)?.label}</span></li>)}
        </ul></Side>}
      </>}>
        {status !== 'cancelled' && <Stages label="Order status" at={at < 0 ? stages.length : at} items={stages.map((s) => ({ key: s.key, label: s.label, note: s.note }))} />}
        {results.length > 0 && outcome}
        <Section title="Order">
          <Facts items={[
            ['Tests or items', <ul key="i" className="l-list">{items.map((i) => <li key={i.name}>{i.name}{i.code ? ` (${i.code})` : ''}</li>)}</ul>],
            Boolean(r.reason) && ['Reason for the order', String(r.reason)], diagnoses.length > 0 && ['Diagnoses', <ul key="d" className="l-list">{diagnoses.map((x) => <li key={x.id}>{[x.code, x.description].filter(Boolean).join(' ')}</li>)}</ul>],
            ...answers.map((a) => [a.question, a.answer || 'Not answered'] as [string, string]),
            r.priority !== 'routine' && ['Priority', <MedStatus key="p" list="order_priority" value={r.priority} />], Boolean(r.fasting) && ['Fasting', 'Yes'], Boolean(r.instructions) && ['Instructions', String(r.instructions)],
            ['Ordering provider', String(r.ordering_name ?? '')], ['Order date', formatDate(r.ordered_on)], Boolean(r.signed_at) && ['Signed', `${personName(r.signed_by)} · ${formatDateTime(r.signed_at)}`],
            ['Responsible staff', personName(r.responsible_id)], Boolean(r.due_on) && [HAS_RESULT.includes(type) ? 'Result due' : 'Due', overdue ? <span key="d" className="md-tags">{formatDate(r.due_on)} <Late /></span> : formatDate(r.due_on)],
            Boolean(r.performer_name) && ['Lab or supplier', String(r.performer_name)],
            d.lab && ['Electronic ordering', <span key="e">Not connected{d.lab.agreement && <small className="l-quiet l-block l-small l-plain">Interface agreement signed {formatDate(d.lab.agreement.signed_on)} by {d.lab.agreement.signed_by}</small>}</span>],
            Boolean(labelOf(r, 'episode_id')) && ['Episode', labelOf(r, 'episode_id')], Boolean(labelOf(r, 'monitoring_id')) && ['Monitoring rule', labelOf(r, 'monitoring_id')],
            Boolean(labelOf(r, 'document_id')) && ['Order on file', <Button key="f" type="link" className="md-link" onClick={() => file(`/api/documents/${String(r.document_id)}/content`)}>{labelOf(r, 'document_id')}</Button>],
            Boolean(report) && [type === 'imaging' ? 'Report' : 'Lab report', <Button key="lr" type="link" className="md-link" onClick={() => file(`/api/documents/${report!}/content`)}>Open report</Button>],
            repeat && ['Standing order', repeat], Boolean(r.next_on) && ['Next order date', formatDate(r.next_on)], Boolean(r.completed_on) && ['Completed', formatDate(r.completed_on)],
            Boolean(r.sensitive) && ['Restricted', 'Yes'], Boolean(r.notes) && ['Notes', String(r.notes)],
          ]} />
        </Section>
        {collection.length > 0 && <Section title={r.collected_at || r.collect_here ? 'Collection and sending' : 'Sending'}><Facts items={collection} /></Section>}
        {!results.length && outcome}
        <Trail object="clinical_order" id={r.id} label={String(r.number)} steps={stepsOf(r.steps)} />
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      {open === 'result' && <ResultDrawer detail={d} onClose={() => setOpen(null)} />}
      {open === 'review' && <ReviewDrawer detail={d} onClose={() => setOpen(null)} />}
      {trend && <LabTrend memberId={String(r.member_id)} test={trend} onClose={() => setTrend(null)} />}{sensitive.dialog}
    </Page>
  );
}
