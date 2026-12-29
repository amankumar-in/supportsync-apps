// Support access as the agency sees it: who from SupportSync asks to look at records and why, the decision, what was opened, and the review.
// Precedents: Microsoft Customer Lockbox (a request with a ticket, approve or deny, then the list of what was done) and Salesforce "Grant login access".
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Radio, Select, Tabs } from 'antd';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { activeAgency, api, ApiError } from '../../lib/api';
import { formatClock, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Head, Page, Status } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { ReportConcern } from '../compliance/ReportConcern';
import '../../styles/security.css';

export type SupportState = 'waiting' | 'approved' | 'open' | 'refused' | 'lapsed' | 'ended' | 'reviewed';
export const SUPPORT_STATE: Record<SupportState, [string, 'warn' | 'good' | 'bad' | 'info' | 'none']> = { waiting: ['Waiting for approval', 'warn'], approved: ['Approved', 'info'], open: ['Open', 'warn'], refused: ['Refused', 'none'], lapsed: ['Expired', 'none'], ended: ['Ended', 'none'], reviewed: ['Reviewed', 'good'] };
export interface SupportRow {
  id: string; name: string; purpose: 'look' | 'setup'; state: SupportState; agency_id: string; agency_name?: string; operator_name: string; what: string; tags: string[]; tags_approved: boolean; reason: string; reference: string; minutes: number; renews: boolean; requested_at: string; decided_at: string | null; decided_by_name: string | null; decision_note: string | null;
  opened_at: string | null; expires_at: string | null; ended_at: string | null; ended_by_name: string | null; reviewed_at: string | null; reviewed_by_name: string | null; outcome: string | null; review_note: string | null; entries?: number; members?: number;
}
export const SUPPORT_MINUTES = [30, 60, 120, 240].map((m) => ({ value: m, label: m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours` }));
const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');
const VIEWS: Record<string, SupportState[]> = { waiting: ['waiting'], open: ['approved', 'open'], review: ['ended'], past: ['reviewed', 'refused', 'lapsed'] };

export function SupportAccessList() {
  const [params, setParams] = useSearchParams(); const month = params.get('month') ?? undefined; const [picked, setPicked] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['support-access', month], queryFn: () => act<{ can_review: boolean; accesses: SupportRow[] }>('list_support_access', month ? { month } : {}), refetchInterval: 30_000 });
  const all = q.data?.accesses ?? []; const of = (view: string) => all.filter((a) => VIEWS[view]!.includes(a.state)); const first = Object.keys(VIEWS).find((v) => of(v).length) ?? 'waiting'; const asked = params.get('show'); const view = asked && VIEWS[asked] ? asked : month ? 'review' : first;
  const show = (v: string) => { const next = new URLSearchParams(params); next.set('show', v); setParams(next, { replace: true }); }; const label = (v: string, name: string) => ({ key: v, label: of(v).length ? `${name} (${of(v).length})` : name }); const open = all.find((a) => a.id === picked);
  return (
    <>
      {q.isError && <Alert type="error" showIcon className="ss-gap-bottom" title={q.error instanceof ApiError ? q.error.message : 'The list could not be loaded.'} />}
      <Tabs activeKey={view} onChange={show} items={[label('waiting', 'Waiting'), label('open', 'Approved'), label('review', 'To review'), label('past', 'Past')]} />
      <DataTable<SupportRow> rowKey="id" loading={q.isLoading} dataSource={of(view)} opens={{ run: (a) => setPicked(a.id) }} cards={['Requested by', 'Access to', 'Status']} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No support access to show. SupportSync opens your records only after you approve a request here.' }} columns={[
        { title: 'Requested by', render: (_, a) => <><strong>{a.operator_name}</strong><br />{a.name}</> }, { title: 'Access to', render: (_, a) => a.what }, { title: 'Ticket', dataIndex: 'reference' }, { title: 'Requested', render: (_, a) => formatDateTime(a.requested_at) },
        { title: 'Status', render: (_, a) => <Status tone={SUPPORT_STATE[a.state][1]}>{SUPPORT_STATE[a.state][0]}</Status> }, ...(view === 'waiting' ? [] : [{ title: 'Members opened', render: (_: unknown, a: SupportRow) => (a.opened_at ? a.members : '') }]),
      ]} />
      {open && <AccessDialog access={open} officer={Boolean(q.data?.can_review)} onClose={() => setPicked(null)} />}
    </>
  );
}

function AccessDialog({ access: a, officer, onClose }: { access: SupportRow; officer: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const approve = Form.useWatch('approve', form) as boolean | undefined; const outcome = Form.useWatch('outcome', form) as string | undefined;
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [report, setReport] = useState(false);
  const log = useQuery({ queryKey: ['support-access', 'entries', a.id], enabled: Boolean(a.opened_at), queryFn: () => act<{ entries: Array<{ at: string; action: string; object: string | null; summary: string | null }> }>('show_support_access', { access_id: a.id }) });
  const deciding = a.state === 'waiting'; const reviewing = a.state === 'ended' && officer; const running = ['approved', 'open'].includes(a.state);
  const run = async (name: string, input: object, done: string) => { setBusy(true); setError(null); try { await act(name, { access_id: a.id, ...input }); void message.success(done); void client.invalidateQueries({ queryKey: ['support-access'] }); return true; } catch (e) { setError(text(e)); return false; } finally { setBusy(false); } };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; const note = v.note ? { note: v.note } : {};
    if (deciding) { if (await run('decide_support_access', { approve: v.approve, ...(v.approve ? { minutes: v.minutes, ...(v.allow_restricted ? { allow_restricted: true } : {}) } : {}), ...note }, v.approve ? 'Support access approved' : 'Support access refused')) onClose(); return; }
    if (await run('review_support_access', { outcome: v.outcome, ...note }, 'Review saved')) { if (v.outcome === 'incident') setReport(true); else onClose(); }
  };
  if (report) return <ReportConcern facts={{ what_happened: `Support access ${a.name} by ${a.operator_name}.` }} onClose={onClose} />;
  const asks = deciding || reviewing; const minutes = SUPPORT_MINUTES.filter((m) => m.value < a.minutes).concat({ value: a.minutes, label: SUPPORT_MINUTES.find((m) => m.value === a.minutes)?.label ?? `${a.minutes} minutes` });
  return (
    <Modal open title={`Support access ${a.name}`} width={620} onCancel={onClose} destroyOnHidden footer={<>
      <Button onClick={onClose}>{asks ? 'Cancel' : 'Close'}</Button>{running && <Button danger loading={busy} onClick={() => void run('end_support_access', {}, 'Support access ended').then((ok) => { if (ok) onClose(); })}>End access</Button>}
      {asks && <Button type="primary" loading={busy} onClick={() => void save()}>{deciding ? (approve === false ? 'Refuse' : 'Approve') : 'Save review'}</Button>}</>}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <dl className="sec-facts">
        <dt>Requested by</dt><dd>{a.operator_name}, SupportSync, {formatDateTime(a.requested_at)}</dd><dt>Reason</dt><dd>{a.reason}</dd><dt>Ticket</dt><dd>{a.reference}</dd><dt>Access to</dt><dd>{a.what}</dd>
        {a.tags.length > 0 && <><dt>Restricted records</dt><dd>{a.tags.join(', ')}{deciding ? '' : a.tags_approved ? ', approved' : ', not approved'}</dd></>}
        {a.decided_at && <><dt>Decision</dt><dd>{a.state === 'refused' ? 'Refused' : 'Approved'}{a.decided_by_name ? `, ${a.decided_by_name}` : ''}, {formatDateTime(a.decided_at)}{a.decision_note ? `. ${a.decision_note}` : ''}</dd></>}
        {a.opened_at && <><dt>Access</dt><dd>{formatDateTime(a.opened_at)} to {formatDateTime(a.ended_at ?? a.expires_at)}</dd></>}
        {a.reviewed_at && <><dt>Review</dt><dd>{a.outcome === 'incident' ? 'Privacy incident' : 'As expected'}, {a.reviewed_by_name}, {formatDateTime(a.reviewed_at)}{a.review_note ? `. ${a.review_note}` : ''}</dd></>}
      </dl>
      {asks && <Form form={form} layout="vertical" requiredMark={false} initialValues={{ minutes: a.minutes }}>
        {deciding && <Form.Item name="approve" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: true, label: 'Approve' }, { value: false, label: 'Refuse' }]} /></Form.Item>}
        {deciding && approve && <Form.Item name="minutes" label="Time"><Select options={minutes} /></Form.Item>}
        {deciding && approve && officer && a.tags.length > 0 && <Form.Item name="allow_restricted" valuePropName="checked"><Checkbox>Include restricted records: {a.tags.join(', ')}</Checkbox></Form.Item>}
        {deciding && approve && !officer && a.tags.length > 0 && <Alert type="info" showIcon className="ss-gap-bottom" title="Restricted records stay closed. Only the privacy officer can include them." />}
        {reviewing && <Form.Item name="outcome" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: 'as_expected', label: 'As expected' }, { value: 'incident', label: 'Report a privacy incident' }]} /></Form.Item>}
        {(approve === false || reviewing) && <Form.Item name="note" label="Reason" rules={approve === false || outcome === 'incident' ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>}
      </Form>}
      {a.opened_at && <DataTable<{ at: string; action: string; object: string | null; summary: string | null; key: string }> rowKey="key" size="small" loading={log.isLoading} opens={null} dataSource={(log.data?.entries ?? []).map((e, i) => ({ ...e, key: String(i) }))} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'No records opened' }} columns={[
        { title: 'Opened', render: (_, e) => e.summary ?? '' }, { title: 'Time', render: (_, e) => formatDateTime(e.at) }]} />}
    </Modal>
  );
}

export function SupportAccessPage() { return <Page><Head title="Support access" /><SupportAccessList /></Page>; }

/** Stands on every page while SupportSync staff look at an agency's records. */
export function SupportBar() {
  const { meta } = useMeta(); const s = meta.support; return s ? <SupportLine id={s.id} name={s.name} ends={s.ends} agency={meta.agency.name} /> : null;
}
const leave = () => { activeAgency.clear(); location.assign('/console/support-access'); };
function SupportLine({ id, name, ends, agency }: { id: string; name: string; ends: string; agency: string }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setInterval(() => { if (new Date(ends).getTime() <= Date.now()) leave(); }, 5_000); return () => clearInterval(t); }, [ends]);
  const end = async () => { setBusy(true); try { await api(`/api/console/support-access/${id}/end`, { json: {} }); } finally { leave(); } };
  return <section className="tk-run" aria-label="Support access"><Icon name="shield" /><span>{name}: {agency}, reading only until {formatClock(ends)}</span><span className="tk-run-do"><Button loading={busy} onClick={() => void end()}>End access</Button></span></section>;
}
