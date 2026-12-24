// One request to share a report outside: the sealed copy as the reader will see it, how it was counted, what was left out and why, and the decision by a second
// person. Precedent: statistical disclosure review (tool output checked before release) and DocuSign's envelope page.
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { act } from '../../lib/act';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime, agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Side } from '../../ui/Page';
import type { ReportDefinition, ReportResult } from './api';
import { count } from './format';
import { HowCountedBody, type HowCountedAnswer } from './HowCounted';
import { ReleaseStatus } from './ReportView';
import { isChart, NotShownNote, ReportVisual, SummaryTable } from './ResultView';

interface Left { row: string[]; column: string[]; measure: string; reason: string }
interface History { id: string; number: string; status: string; recipient: string; report_version: number; period_text: string | null; cutoff: string | null; decided_at: string | null; downloads: number }
interface Release {
  id: string; number: string; report_id: string; report_name: string; report_version: number; status: string; recipient: string; purpose: string; requested_by: string; requested_by_name: string | null; requested_at: string; built_by_name: string | null; decided_by_name: string | null; decided_at: string | null; decision_note: string | null; expires_on: string | null;
  copy: { description: string | null; definition: ReportDefinition; period_text: string | null; result: ReportResult; how: HowCountedAnswer; left_out: Left[]; cautions: string[]; pdf_sha256: string; data_sha256: string; practice: boolean; cutoff: string } | null;
  history: History[]; may_not_decide: string | null; may_download: boolean; rule: string; caution: string;
}
const WHY: Record<string, string> = { small: 'Small number', with_small: 'Would reveal a small number', derived: 'Based on a number that is hidden', differencing: 'Could be worked out from an earlier copy' };

export function ReleasePage() {
  const { id } = useParams(); const { message } = App.useApp(); const client = useQueryClient(); const { meta } = useMeta(); const [form] = Form.useForm(); const [asking, setAsking] = useState<'approve' | 'decline' | null>(null); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['reports', 'release', id], queryFn: () => act<Release>('show_report_release', { id }), retry: false }); const r = q.data; const back = r ? { to: `/reports/${r.report_id}`, label: 'Report' } : { to: '/reports', label: 'Reports' };
  if (!r) return <Page><Head title="Report release" back={back} tab="Report release" />{q.error ? <Nothing title="Could not open this request">{(q.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 8 }} />}</Page>;
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); setAsking(null); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  const file = (format: string) => void download(`/api/reports/releases/${r.id}/file?format=${format}`).catch((error: Error) => void message.error(error.message));
  const waiting = r.status === 'requested'; const over = Boolean(r.expires_on && r.expires_on < agencyToday()); const c = r.copy; const drawn = c && isChart(c.definition.chart.type); const others = r.history.filter((h) => h.id !== r.id); const mine = r.requested_by === meta.user.id;
  return (
    <Page>
      <Head title={r.report_name} back={back} tab="Report release" status={<ReleaseStatus of={r.status} />} about={<><span>{r.number}</span><span>For {r.recipient}</span></>} actions={<>
        {waiting && mine && <Button onClick={() => void run(() => act('withdraw_report_release', { id: r.id }), 'Request withdrawn')} loading={busy}>Withdraw</Button>}
        {waiting && !r.may_not_decide && c && <><Button danger onClick={() => { form.resetFields(); setAsking('decline'); }}>Decline</Button><Button type="primary" onClick={() => { form.resetFields(); setAsking('approve'); }}>Approve</Button></>}
        {r.may_download && !over && <><MoreActions items={[{ key: 'x', label: 'Download Excel', onClick: () => file('xlsx') }]} /><Button type="primary" icon={<Icon name="download" />} onClick={() => file('pdf')}>Download PDF</Button></>}
      </>} />
      <Notice of={[
        r.status === 'declined' && { tone: 'bad', title: `Declined by ${r.decided_by_name ?? 'an approver'}`, why: r.decision_note }, over && { tone: 'warn', title: 'This approval has ended', why: `It was valid until ${formatDate(r.expires_on)}.` },
        waiting && r.may_not_decide && { tone: 'info', title: 'Someone else has to decide this request', why: r.may_not_decide }, c?.practice && { tone: 'info', title: 'Practice copy with fictional people', why: 'It is marked so on every page.' },
        ...(c?.cautions ?? []).map((why) => ({ tone: 'warn' as const, title: 'Check before approving', why })),
      ]} />
      {!c ? <Nothing title="No copy on file">This request was made before copies were kept.</Nothing> : (
        <Columns side={<>
          <Side title="Request"><Facts items={[['For', r.recipient], ['Purpose', r.purpose], ['Period', c.period_text ?? 'All time'], ['Requested by', `${r.requested_by_name ?? ''}, ${formatDate(r.requested_at)}`], ['Built by', r.built_by_name], r.decided_at && ['Decided by', `${r.decided_by_name ?? ''}, ${formatDate(r.decided_at)}`], r.status === 'approved' && r.decision_note && ['Comment', r.decision_note], r.expires_on && ['Valid until', formatDate(r.expires_on)]]} /></Side>
          <Side title="Copy"><Facts items={[['Report version', r.report_version], ['Data as of', formatDateTime(c.cutoff)]]} /></Side>
        </>}>
          {c.description && <p className="rp-means">{c.description}</p>}
          {drawn && <ReportVisual result={c.result} definition={c.definition} height={280} />}
          <Section title="Figures"><SummaryTable result={c.result} definition={c.definition} /></Section>
          <NotShownNote result={c.result} />
          <Folds>
            <Fold title="How it is counted" summary={c.how.measures.map((m) => m.label).join(', ')}><HowCountedBody how={c.how} /></Fold>
            <Fold title="Left out" summary={c.left_out.length ? count(c.left_out.length, 'number') : 'Nothing was left out'}>
              <p className="rp-means">Only the agency sees this list. Rule: {r.rule}. {r.caution}</p>
              <DataTable<Left> opens={null} size="small" rowKey={(x) => `${x.row.join('/')}|${x.column.join('/')}|${x.measure}`} dataSource={c.left_out} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'Nothing was left out' }} columns={[{ title: 'Row', key: 'r', render: (_, x) => x.row.join(', ') || 'Total' }, { title: 'Column', key: 'c', render: (_, x) => x.column.join(', ') || 'Total' }, { title: 'Figure', dataIndex: 'measure' }, { title: 'Reason', key: 'w', render: (_, x) => WHY[x.reason] ?? x.reason }]} />
            </Fold>
            <Fold title="File fingerprints" summary="SHA-256"><Facts items={[['PDF', <code key="p" className="rp-hash">{c.pdf_sha256}</code>], ['Excel', <code key="x" className="rp-hash">{c.data_sha256}</code>]]} /></Fold>
          </Folds>
          {others.length > 0 && <Section title="Other copies of this report" count={others.length}><DataTable<History> opens={{ to: (h) => `/reports/releases/${h.id}` }} rowKey="id" size="small" dataSource={others} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Number', key: 'n', render: (_, h) => <b>{h.number}</b> }, { title: 'For', dataIndex: 'recipient' }, { title: 'Period', key: 'p', render: (_, h) => h.period_text ?? 'All time' }, { title: 'Status', key: 's', render: (_, h) => <ReleaseStatus of={h.status} /> }, { title: 'Downloads', dataIndex: 'downloads', align: 'right' }]} /></Section>}
        </Columns>
      )}
      <p className="rp-asof"><Link to="/approvals?tab=releases">All report releases</Link></p>
      <Modal open={Boolean(asking)} width={480} title={asking === 'approve' ? `Approve for ${r.recipient}?` : 'Decline request?'} okText={asking === 'approve' ? 'Approve release' : 'Decline request'} okButtonProps={{ danger: asking === 'decline' }} confirmLoading={busy} onCancel={() => setAsking(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v: { note?: string; expiresOn?: string }) => void run(() => api(`/api/reports/releases/${r.id}/decide`, { json: { approve: asking === 'approve', note: v.note || null, expiresOn: v.expiresOn ?? null } }), asking === 'approve' ? 'Release approved' : 'Request declined')}>
          {asking === 'approve' && <p>This copy can then be downloaded and sent. It never changes.</p>}
          <Form.Item name="note" label={asking === 'approve' ? 'Comment' : 'Reason'} rules={asking === 'approve' ? [] : [{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          {asking === 'approve' && <Form.Item name="expiresOn" label="Valid until"><DateInput disabledDate={(d) => d.format('YYYY-MM-DD') < agencyToday()} /></Form.Item>}
        </Form>
      </Modal>
    </Page>
  );
}
