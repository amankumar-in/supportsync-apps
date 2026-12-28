// One request to share a report outside: the sealed copy as the reader will see it, how it was counted, what was left out and why, and the decision by a second
// person. Precedent: statistical disclosure review (tool output checked before release) and DocuSign's envelope page.
import { historyItem } from '../../platform/FieldValue';
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { act } from '../../lib/act';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime, agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Side } from '../../ui/Page';
import type { ReportDefinition, ReportResult } from './api';
import { Sheet } from './Frame';
import { count } from './format';
import { HowCountedBody, type HowCountedAnswer } from './HowCounted';
import { ReleaseStatus } from './ReportView';
import { RECIPIENTS } from './ShareNamed';
import { DetailTable, isChart, NotShownNote, ReportVisual, SummaryTable } from './ResultView';

interface Left { row: string[]; column: string[]; measure: string; reason: string }
interface History { id: string; number: string; status: string; recipient: string; report_version: number; period_text: string | null; cutoff: string | null; decided_at: string | null; downloads: number }
interface Shared { id: string; name: string; rows: number; basis: string; reason: string }
interface Kept { member_id: string | null; name: string | null; rows: number; why: string; reason: string }
interface Event { kind: string; format: string; route: string | null; members: number; user_name: string; at: string }
interface Release {
  id: string; number: string; report_id: string; report_name: string; report_version: number; status: string; recipient: string; purpose: string; requested_by: string; requested_by_name: string | null; requested_at: string; built_by_name: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; expires_on: string | null;
  copy: { description: string | null; definition: ReportDefinition; period_text: string | null; result: ReportResult; how: HowCountedAnswer; left_out: Left[]; cautions: string[]; pdf_sha256: string; data_sha256: string; practice: boolean; cutoff: string } | null;
  names_members: boolean; recipient_type: string | null; recipient_state: string | null; disclosure_purpose: string | null; legal_basis: string | null; basis_detail: string | null; categories: string[] | null; disclosed_at: string | null;
  members: Shared[]; kept_back: Kept[]; events: Event[]; history: History[]; may_not_decide: string | null; may_download: boolean; rule: string; caution: string;
}
const WHY: Record<string, string> = { small: 'Small number', with_small: 'Would reveal a small number', derived: 'Based on a number that is hidden', differencing: 'Could be worked out from an earlier copy' };

/** The copy holds every row; the page shows them in parts. */
const paged = (result: ReportResult, [page, size]: [number, number]): ReportResult => (result.details ? { ...result, details: { ...result.details, rows: result.details.rows.slice((page - 1) * size, page * size), page, pageSize: size } } : result);

export function ReleasePage() {
  const { id } = useParams(); const { message } = App.useApp(); const client = useQueryClient(); const { meta, picklist } = useMeta(); const [form] = Form.useForm(); const [asking, setAsking] = useState<'approve' | 'decline' | 'pdf' | 'xlsx' | null>(null); const [busy, setBusy] = useState(false); const [page, setPage] = useState<[number, number]>([1, 25]);
  const q = useQuery({ queryKey: ['reports', 'release', id], queryFn: () => act<Release>('show_report_release', { id }), retry: false }); const r = q.data; const back = r ? { to: `/reports/${r.report_id}`, label: 'Report' } : { to: '/reports', label: 'Reports' };
  if (!r) return <Page open className="rp-page"><Head title="Report release" back={back} tab="Report release" />{q.error ? <Nothing title="Could not open this request">{(q.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 8 }} />}</Page>;
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); setAsking(null); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  const label = (list: string, value: string | null) => picklist(list)?.options.find((o) => o.value === value)?.label ?? value; const deciding = asking === 'approve' || asking === 'decline';
  // The first time a copy with names leaves, the disclosure log needs to know how.
  const file = (format: 'pdf' | 'xlsx') => { if (r.names_members && !r.disclosed_at) { form.resetFields(); setAsking(format); return; } void run(() => download(`/api/reports/releases/${r.id}/file?format=${format}`), 'Downloaded'); };
  const waiting = r.status === 'requested'; const over = Boolean(r.expires_on && r.expires_on < agencyToday()); const c = r.copy; const drawn = c && !r.names_members && isChart(c.definition.chart.type); const others = r.history.filter((h) => h.id !== r.id); const mine = r.requested_by === meta.user.id;
  return (
    <Page open className="rp-page">
      <Head title={r.report_name} back={back} tab="Report release" status={<ReleaseStatus of={r.status} />} about={<><span>{r.number}</span><span>For {r.recipient}</span>{r.names_members && <span>Names {count(r.members.length, 'member')}</span>}</>} actions={<>
        {!(r.may_download && !over) && <MoreActions items={[historyItem('report_release', r.id)]} />}
        {waiting && mine && <Button onClick={() => void run(() => act('withdraw_report_release', { id: r.id }), 'Request withdrawn')} loading={busy}>Withdraw</Button>}
        {waiting && !r.may_not_decide && c && <><Button danger onClick={() => { form.resetFields(); setAsking('decline'); }}>Decline</Button><Button type="primary" onClick={() => { form.resetFields(); setAsking('approve'); }}>Approve</Button></>}
        {r.may_download && !over && <><MoreActions items={[{ key: 'x', label: 'Download Excel', onClick: () => file('xlsx') }, historyItem('report_release', r.id)]} /><Button type="primary" icon={<Icon name="download" />} loading={busy} onClick={() => file('pdf')}>Download PDF</Button></>}
      </>} />
      <Notice of={[
        r.status === 'declined' && { tone: 'bad', title: `Declined by ${r.decided_by_name ?? 'an approver'}`, why: r.decision_note }, over && { tone: 'warn', title: 'This approval has ended', why: `It was valid until ${formatDate(r.expires_on)}.` },
        waiting && r.may_not_decide && { tone: 'info', title: 'Someone else has to decide this request', why: r.may_not_decide }, c?.practice && { tone: 'info', title: 'Practice copy with fictional people', why: 'It is marked so on every page.' },
        ...(c?.cautions ?? []).map((why) => ({ tone: 'warn' as const, title: 'Check before approving', why })),
      ]} />
      {!c ? <Nothing title="No copy on file">This request was made before copies were kept.</Nothing> : (
        <Columns side={<>
          <Side title="Request"><Facts items={[['For', r.recipient], r.recipient_type && ['Recipient type', RECIPIENTS.find((x) => x.value === r.recipient_type)?.label], r.names_members && ['State', label('us_state', r.recipient_state) ?? 'Not recorded'], ['Purpose', r.purpose], r.names_members && ['Legal basis', [label('disclosure_basis', r.legal_basis), r.basis_detail].filter(Boolean).join(': ')], r.names_members && ['Information', (r.categories ?? []).map((x) => label('disclosure_category', x)).join(', ')], r.disclosed_at && ['Disclosed', formatDateTime(r.disclosed_at)], ['Period', c.period_text ?? 'All time'], ['Requested by', `${r.requested_by_name ?? ''}, ${formatDate(r.requested_at)}`], ['Built by', r.built_by_name], r.decided_at && ['Decided by', `${r.decided_by_name ?? ''}, ${formatDate(r.decided_at)}`], r.status === 'approved' && r.decision_note && ['Comment', r.decision_note], r.expires_on && ['Valid until', formatDate(r.expires_on)]]} /></Side>
          <Side title="Copy"><Facts items={[['Report version', r.report_version], ['Data as of', formatDateTime(c.cutoff)]]} /></Side>
        </>}>
          {c.description && <p className="rp-means">{c.description}</p>}
          {drawn && <ReportVisual result={c.result} definition={c.definition} height={280} />}
          {r.names_members ? <Sheet title="Records" count={c.result.details?.rows.length}><DetailTable result={paged(c.result, page)} onPage={(n, size) => setPage([n, size])} /></Sheet> : <><Sheet title="Figures"><SummaryTable result={c.result} definition={c.definition} /></Sheet><NotShownNote result={c.result} /></>}
          {r.names_members && (
            <Sheet title="Left out" count={r.kept_back.length || undefined}>
              <DataTable<Kept> opens={null} size="small" rowKey={(x) => `${x.member_id}|${x.why}`} dataSource={r.kept_back} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'Nobody was left out' }} cards={['Rows']} columns={[{ title: 'Member', key: 'm', render: (_, x) => <b>{x.name ?? 'No member'}</b> }, { title: 'Reason', dataIndex: 'reason' }, { title: 'Rows', dataIndex: 'rows', align: 'right' }]} />
            </Sheet>
          )}
          <Sheet><Folds>
            {r.names_members && <Fold title="Members in this copy" summary={count(r.members.length, 'member')}><DataTable<Shared> opens={{ to: (x) => `/o/member/${x.id}` }} size="small" rowKey="id" dataSource={r.members} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Member', key: 'm', render: (_, x) => <b>{x.name}</b> }, { title: 'Legal basis', key: 'b', render: (_, x) => label('disclosure_basis', x.basis) }, { title: 'Why', dataIndex: 'reason' }, { title: 'Rows', dataIndex: 'rows', align: 'right' }]} /></Fold>}
            {!r.names_members && <Fold title="How it is counted" summary={c.how.measures.map((m) => m.label).join(', ')}><HowCountedBody how={c.how} /></Fold>}
            {!r.names_members && <Fold title="Left out" summary={c.left_out.length ? count(c.left_out.length, 'number') : 'Nothing was left out'}>
              <p className="rp-means">Only the agency sees this list. Rule: {r.rule}. {r.caution}</p>
              <DataTable<Left> opens={null} size="small" rowKey={(x) => `${x.row.join('/')}|${x.column.join('/')}|${x.measure}`} dataSource={c.left_out} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'Nothing was left out' }} columns={[{ title: 'Row', key: 'r', render: (_, x) => x.row.join(', ') || 'Total' }, { title: 'Column', key: 'c', render: (_, x) => x.column.join(', ') || 'Total' }, { title: 'Figure', dataIndex: 'measure' }, { title: 'Reason', key: 'w', render: (_, x) => WHY[x.reason] ?? x.reason }]} />
            </Fold>}
            <Fold title="File fingerprints" summary="SHA-256"><Facts items={[['PDF', <code key="p" className="l-small l-any">{c.pdf_sha256}</code>], ['Excel', <code key="x" className="l-small l-any">{c.data_sha256}</code>]]} /></Fold>
          </Folds></Sheet>
          {r.events.length > 0 && <Sheet title="Downloads" count={r.events.length}><DataTable<Event> opens={null} rowKey="at" size="small" dataSource={r.events} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Date and time', key: 'd', render: (_, e) => <b>{formatDateTime(e.at)}</b> }, { title: 'By', dataIndex: 'user_name' }, { title: 'File', key: 'f', render: (_, e) => (e.format === 'pdf' ? 'PDF' : 'Excel') }, { title: 'Sent by', key: 'r', render: (_, e) => label('share_route', e.route) ?? '' }]} /></Sheet>}
          {others.length > 0 && <Sheet title="Other copies of this report" count={others.length}><DataTable<History> opens={{ to: (h) => `/reports/releases/${h.id}` }} rowKey="id" size="small" dataSource={others} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Number', key: 'n', render: (_, h) => <b>{h.number}</b> }, { title: 'For', dataIndex: 'recipient' }, { title: 'Period', key: 'p', render: (_, h) => h.period_text ?? 'All time' }, { title: 'Status', key: 's', render: (_, h) => <ReleaseStatus of={h.status} /> }, { title: 'Downloads', dataIndex: 'downloads', align: 'right' }]} /></Sheet>}
        </Columns>
      )}
      <p className="rp-asof"><Link to="/tasks?view=releases">All report releases</Link></p>
      <Modal open={deciding} width={480} title={asking === 'approve' ? `Approve for ${r.recipient}?` : 'Decline request?'} okText={asking === 'approve' ? 'Approve release' : 'Decline request'} okButtonProps={{ danger: asking === 'decline' }} confirmLoading={busy} onCancel={() => setAsking(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v: { note?: string; expiresOn?: string }) => void run(() => api(`/api/reports/releases/${r.id}/decide`, { json: { approve: asking === 'approve', note: v.note || null, expiresOn: v.expiresOn ?? null } }), asking === 'approve' ? 'Release approved' : 'Request declined')}>
          {asking === 'approve' && <p>{r.names_members ? `The copy names ${count(r.members.length, 'member')}. It can then be downloaded and sent.` : 'This copy can then be downloaded and sent. It never changes.'}</p>}
          <Form.Item name="note" label={asking === 'approve' ? 'Comment' : 'Reason'} rules={asking === 'approve' ? [] : [{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          {asking === 'approve' && <Form.Item name="expiresOn" label="Valid until"><DateInput what="Valid until" min="today" /></Form.Item>}
        </Form>
      </Modal>
      <Modal open={Boolean(asking) && !deciding} width={480} title={`Share with ${r.recipient}`} okText={asking === 'xlsx' ? 'Download Excel' : 'Download PDF'} confirmLoading={busy} onCancel={() => setAsking(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v: { route?: string }) => void run(() => download(`/api/reports/releases/${r.id}/file?format=${asking}&route=${encodeURIComponent(v.route ?? '')}`), 'Downloaded and logged')}>
          <p>This adds {count(r.members.length, 'entry', 'entries')} to the disclosure log, one for each member.</p>
          <Form.Item name="route" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><PicklistInput picklist="share_route" /></Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
