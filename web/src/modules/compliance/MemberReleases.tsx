// Reports with member records that go outside: the request made on a report, the list of requests, and the page a privacy officer decides on.
// Precedent: Epic Release of Information, where a release shows its authorization, what is left out and what was sent, before anybody approves it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { ApiError, download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Facts, Nothing, Notice, Section, Status, type Tone } from '../../ui/Page';
import { usePickLabel } from '../clinical/shared';
import { Ask } from '../programs/Ask';
import { FormPanel, need, type Values } from '../programs/FormPanel';
import { PERIODS, type DashboardFilters } from '../reports/api';

type State = 'requested' | 'approved' | 'declined' | 'withdrawn' | 'sending' | 'sent';
interface Line { id: string; number: string; report_name: string; period_text: string | null; recipient_name: string; purpose: string; status: State; row_count: number; member_count: number; left_count: number; requested_by_name: string; requested_at: string; sent_at: string | null }
interface Release {
  id: string; number: string; report_id: string; report_name: string; period_text: string | null; filters: string[]; recipient_name: string; recipient_state: string; purpose: string; purpose_detail: string | null; categories: string[]; law: string | null; route: string; columns: string[]; row_count: number;
  members: Array<{ id: string; name: string; basis: string; reason: string }>; left_out: Array<{ id: string; name: string; reason: string }>; no_member: number; practice: boolean; status: State; requested_by_name: string; requested_at: string; decided_by_name: string | null; decided_at: string | null; decision_note: string | null;
  sent_by_name: string | null; sent_at: string | null; rows: Array<Array<string | number | boolean | null>>; mine: boolean; may_decide: boolean; may_send: boolean;
}
const STATE: Record<State, [Tone, string]> = { requested: ['info', 'Waiting for approval'], approved: ['good', 'Approved'], declined: ['bad', 'Declined'], withdrawn: ['none', 'Withdrawn'], sending: ['info', 'Being logged'], sent: ['good', 'Sent'] };
const members = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'member' : 'members'}`;
const NOT_IN_REPORTS = ['sud_part2'];

/** The request, opened from a report with the filters that are on it. */
export function ShareMembers({ report, filters, onClose }: { report: { id: string; dated: boolean }; filters: DashboardFilters; onClose: () => void }) {
  const { picklist, can } = useMeta(); const navigate = useNavigate(); const { date, ...rest } = filters; const own = Array.isArray(date);
  const kinds = (picklist('disclosure_category')?.options ?? []).filter((o) => !NOT_IN_REPORTS.includes(o.value)); const purposes = (picklist('disclosure_purpose')?.options ?? []).filter((o) => !['member_request', 'mistake'].includes(o.value));
  return (
    <FormPanel title="Share with member records" ok="Ask for approval" done="Approval requested" onClose={onClose} initial={{ recipient_state: 'CA', date: own ? undefined : date ?? undefined }} run={async (v: Values) => {
      const { by_law: _b, ...x } = v; const made = await act<{ id: string }>('request_member_release', { report_id: report.id, ...x, date: own ? date : v.date ?? null, filters: rest }); navigate(`/compliance/disclosures?tab=reports&release=${made.id}`);
    }}>
      <Form.Item noStyle shouldUpdate={(a: Values, b: Values) => a.recipient_name !== b.recipient_name}>{(form) => <>
        <Form.Item name="recipient_organization_id" label="Organization"><LookupInput object="organization" placeholder="Search organizations" onPick={(name) => { if (name && !form.getFieldValue('recipient_name')) form.setFieldValue('recipient_name', name); }} /></Form.Item>
      </>}</Form.Item>
      <Form.Item name="recipient_name" label="Recipient" rules={need('Recipient')}><Input maxLength={250} /></Form.Item>
      <div className="cp-two"><Form.Item name="recipient_state" label="Recipient state" rules={need('Recipient state')}><PicklistInput picklist="us_state" /></Form.Item><Form.Item name="route" label="Submission method" rules={need('Submission method')}><PicklistInput picklist="share_route" /></Form.Item></div>
      <div className="cp-two"><Form.Item name="purpose" label="Purpose" rules={need('Purpose')}><Select options={purposes} /></Form.Item><Form.Item name="purpose_detail" label="Purpose details"><Input maxLength={500} /></Form.Item></div>
      {own ? null : report.dated && <Form.Item name="date" label="Period"><Select allowClear showSearch={searchBox(PERIODS.length)} options={PERIODS} placeholder="As in the report" /></Form.Item>}
      <Form.Item name="categories" label="Information categories" rules={need('Information categories')} extra="Everything that the columns of the report show"><Checkbox.Group className="cp-kinds" options={kinds.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      {can('phi.sensitive') && <Form.Item name="by_law" valuePropName="checked"><Checkbox>Required by law</Checkbox></Form.Item>}
      <Form.Item noStyle shouldUpdate={(a: Values, b: Values) => a.by_law !== b.by_law || a.purpose !== b.purpose}>{(form) => (form.getFieldValue('by_law') || form.getFieldValue('purpose') === 'legal') && <Form.Item name="law" label="Law or order" rules={need('Law or order')}><Input maxLength={500} /></Form.Item>}</Form.Item>
    </FormPanel>
  );
}

export function MemberReleases() {
  const [params, setParams] = useSearchParams(); const label = usePickLabel(); const open = params.get('release');
  const q = useQuery({ queryKey: ['compliance', 'member-releases'], queryFn: () => act<{ releases: Line[] }>('list_member_releases', {}) });
  const go = (id: string | null) => setParams(id ? { tab: 'reports', release: id } : { tab: 'reports' }, { replace: true });
  return (
    <>
      <DataTable<Line> rowKey="id" loading={q.isLoading} dataSource={q.data?.releases ?? []} opens={{ run: (r) => go(r.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Recipient', 'Members']} locale={{ emptyText: q.isError ? 'The list could not be loaded' : 'No reports with member records' }} columns={[
        { title: 'Report', render: (_, r) => <><strong>{r.report_name}</strong><br />{[r.number, r.period_text].filter(Boolean).join(', ')}</> }, { title: 'Status', render: (_, r) => <Status tone={STATE[r.status][0]}>{STATE[r.status][1]}</Status> }, { title: 'Recipient', dataIndex: 'recipient_name' },
        { title: 'Purpose', render: (_, r) => label('disclosure_purpose', r.purpose) }, { title: 'Members', render: (_, r) => r.member_count.toLocaleString('en-US') }, { title: 'Left out', render: (_, r) => r.left_count.toLocaleString('en-US') }, { title: 'Requested by', render: (_, r) => `${r.requested_by_name}, ${formatDate(r.requested_at)}` }, { title: 'Sent', render: (_, r) => formatDate(r.sent_at) },
      ]} />
      {open && <ReleasePanel id={open} onClose={() => go(null)} />}
    </>
  );
}

function ReleasePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const label = usePickLabel(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [asking, setAsking] = useState<'approve' | 'decline' | null>(null); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['compliance', 'member-releases', id], queryFn: () => act<Release>('show_member_release', { id }), retry: false }); const r = q.data;
  const file = async () => { setBusy(true); try { await download(`/api/compliance/member-releases/${id}/file`, {}); void message.success(r?.status === 'sent' ? 'Downloaded' : 'Downloaded and logged'); await client.invalidateQueries(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'The download failed. Try again.'); } finally { setBusy(false); } };
  const send = () => (r!.status === 'sent' ? void file() : modal.confirm({ title: 'Download the file to send it?', content: `The disclosure log gets one entry for each of the ${members(r!.members.length)}. This cannot be undone.`, okText: 'Download and log', onOk: file }));
  const withdraw = () => modal.confirm({ title: 'Withdraw this request?', content: 'The file can no longer be sent. You can ask for a new one from the report.', okText: 'Withdraw', okButtonProps: { danger: true }, onOk: async () => { try { await act('withdraw_member_release', { id }); void message.success('Request withdrawn'); await client.invalidateQueries(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved. Try again.'); } } });
  const mayWithdraw = r && ['requested', 'approved'].includes(r.status) && (r.mine || r.may_decide || r.status === 'approved');
  return (
    <Drawer open title={r ? r.report_name : 'Report release'} size={880} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button>
      {mayWithdraw && <Button onClick={withdraw}>Withdraw</Button>}{r?.may_decide && <><Button danger onClick={() => setAsking('decline')}>Decline</Button><Button type="primary" onClick={() => setAsking('approve')}>Approve</Button></>}
      {r?.may_send && <Button type="primary" loading={busy} onClick={send}>Download file</Button>}</div>}>
      {!r ? q.error ? <Nothing title="Could not open this request">{(q.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 8 }} /> : <>
        <Notice of={[
          r.practice && { tone: 'info', title: 'Practice copy with fictional people', why: 'Not for use outside.' }, r.status === 'declined' && { tone: 'bad', title: `Declined by ${r.decided_by_name}`, why: r.decision_note }, r.status === 'requested' && r.mine && { tone: 'info', title: 'The privacy officer decides on this file' },
          r.no_member > 0 && { tone: 'warn', title: `${r.no_member.toLocaleString('en-US')} ${r.no_member === 1 ? 'row is' : 'rows are'} about no member on file and not in the file` },
        ]} />
        <Facts items={[
          ['Status', <Status key="s" tone={STATE[r.status][0]}>{STATE[r.status][1]}</Status>], ['Number', r.number], ['Recipient', `${r.recipient_name}, ${r.recipient_state}`], ['Purpose', [label('disclosure_purpose', r.purpose), r.purpose_detail].filter(Boolean).join('. ')], ['Submission method', label('share_route', r.route)],
          ['Information categories', r.categories.map((c) => label('disclosure_category', c)).join(', ')], ['Legal basis', r.law ? `Required by law: ${r.law}` : 'Checked for each member'], r.filters.length > 0 && ['Limited to', r.filters.join('; ')],
          ['Requested by', `${r.requested_by_name}, ${formatDateTime(r.requested_at)}`], r.decided_at && ['Decided by', `${r.decided_by_name}, ${formatDateTime(r.decided_at)}`], r.status !== 'declined' && r.decision_note && ['Comments', r.decision_note], r.sent_at && ['Sent by', `${r.sent_by_name}, ${formatDateTime(r.sent_at)}`],
        ]} />
        <Section title="Rows in the file" count={r.row_count}>
          <DataTable<{ key: number; v: Release['rows'][number] }> rowKey="key" size="small" opens={null} dataSource={r.rows.map((v, key) => ({ key, v }))} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={r.columns.slice(0, 3)} columns={r.columns.map((title, i) => ({ title, render: (_, x) => say(x.v[i]) }))} />
          {r.row_count > r.rows.length && <p className="cp-quiet">The first {r.rows.length} rows are shown.</p>}
        </Section>
        {r.left_out.length > 0 && <Section title="Left out by the sharing check" count={r.left_out.length}><DataTable rowKey="id" size="small" opens={{ to: (m) => `/members/${m.id}` }} dataSource={r.left_out} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Reason']} columns={[{ title: 'Member', render: (_, m) => <strong>{m.name}</strong> }, { title: 'Reason', dataIndex: 'reason' }]} /></Section>}
        <Section title="Members in the file" count={r.members.length}><DataTable rowKey="id" size="small" opens={{ to: (m) => `/members/${m.id}` }} dataSource={r.members} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Legal basis']} columns={[{ title: 'Member', render: (_, m) => <strong>{m.name}</strong> }, { title: 'Legal basis', render: (_, m) => label('disclosure_basis', m.basis) }, { title: 'Reason', dataIndex: 'reason' }]} /></Section>
      </>}
      {r && asking && <Ask title={asking === 'approve' ? `Approve the file for ${r.recipient_name}?` : 'Decline this request?'} ok={asking === 'approve' ? 'Approve' : 'Decline'} done={asking === 'approve' ? 'Approved' : 'Declined'} danger={asking === 'decline'} onClose={() => setAsking(null)} run={(v) => act('decide_member_release', { id, approve: asking === 'approve', note: v.note || null })}>
        <Form.Item name="note" label={asking === 'approve' ? 'Comments' : 'Reason'} rules={asking === 'decline' ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>
      </Ask>}
    </Drawer>
  );
}
const say = (v: string | number | boolean | null | undefined) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? formatDateTime(v) : typeof v === 'number' ? v.toLocaleString('en-US') : v);
