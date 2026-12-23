// Services that a health plan and a grant may both pay for. One person proposes what happens and a second person decides, like the exception queues of the leading grants products.
// The last tab compares staff time charged to a grant with billed service time. It is for review only and changes nothing.
import { App, Button, Drawer, Form, Input, Select, Skeleton, Tabs } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Count, Facts, Head, Nothing, Notice, Page, Section, Status } from '../../../ui/Page';
import { PeriodSelect, usePeriod } from '../../billing/Period';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type FlagList, type FlagRow, type Overview, type OverlapRow } from './data';
import { count, errorText, FormDialog, LoadError, Money, NoAccess, PickTag, ReasonField, required, text, usePickLabel } from './shared';

const BACK = { to: fundingPaths.home, label: 'Grants' };
const TABS = ['open', 'proposed', 'approved', 'closed'] as const; type Tab = (typeof TABS)[number]; const EMPTY: Record<Tab, string> = { open: 'Nothing to review', proposed: 'Nothing waits for a second person', approved: 'No claims to void', closed: 'Nothing decided yet' };
export const hours = (minutes: number) => { const [h, m] = [Math.floor(minutes / 60), minutes % 60]; return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' '); };

export function FlagsPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const allowed = can('funding_flag.view'); const timeAllowed = can('staff_time.view') && can('grant.view'); const [q, setQ] = useState('');
  const asked = params.get('tab'); const time = asked === 'time' && timeAllowed; const tab = (TABS as readonly string[]).includes(asked ?? '') ? asked as Tab : 'open'; const grant = params.get('grant') ?? undefined; const openId = params.get('flag');
  const list = useFunding<FlagList>(['flags', tab, grant ?? ''], `/flags?status=${tab}${grant ? `&grant=${grant}` : ''}`, allowed); const one = useFunding<FlagList>(['flag', openId], `/flags?status=all&flag=${openId}`, allowed && Boolean(openId)); const grants = useFunding<Overview>(['overview'], '/overview', can('grant.view')).data?.grants ?? [];
  if (!allowed) return <Page><NoAccess what="see duplicate funding" /></Page>;
  const set = (changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k); return next; }, { replace: true });
  const d = list.data; const words = q.trim().toLowerCase(); const rows = (d?.flags ?? []).filter((f) => !words || `${f.number} ${f.grant_name} ${f.service_number ?? ''} ${f.payer_name ?? ''} ${f.claim_number ?? ''}`.toLowerCase().includes(words)); const label = (w: string, n?: number) => <>{w}{n ? <Count n={n} /> : null}</>;
  return (
    <Page className="ss-list">
      <Head title="Duplicate funding" back={BACK} />
      <Notice of={[d?.can_review && d.two_people && d.others === 0 && { tone: 'warn', title: 'Nobody else can decide', why: 'You can propose an outcome, and someone else has to approve it. Give a second person the permission “Resolve possible duplicate funding flags”.', action: can('setup.roles') && <Link className="ant-btn ant-btn-default ant-btn-sm" to="/admin/roles">Roles</Link> }]} />
      <Tabs className="ss-view-tabs" activeKey={time ? 'time' : tab} onChange={(t) => set({ tab: t === 'open' ? null : t, flag: null })} items={[
        { key: 'open', label: label('To review', d?.counts.open) }, { key: 'proposed', label: label('Second person', d?.counts.proposed) }, { key: 'approved', label: label('Claim to void', d?.counts.approved) }, { key: 'closed', label: 'Decided' }, ...(timeAllowed ? [{ key: 'time', label: 'Staff time' }] : []),
      ]} />
      {time ? <StaffTime grant={grant} grants={grants} onGrant={(g) => set({ grant: g })} /> : <>
        <div className="ss-list-toolbar">
          <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Charge, claim or payer" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <GrantSelect grants={grants} value={grant} onChange={(g) => set({ grant: g })} />
        </div>
        {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load duplicate funding" /> : (
          <DataTable<FlagRow> opens={{ run: (f) => set({ flag: f.id }) }} rowKey="id" loading={list.isLoading} dataSource={rows} cards={['Grant', 'Health plan', tab === 'open' ? 'Urgency' : 'Outcome']} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'service') }} locale={{ emptyText: <Nothing title={words || grant ? 'No services match' : EMPTY[tab]} /> }} columns={[
            { title: 'Service', key: 'n', render: (_, f) => <><b>{f.closed ? 'Restricted service' : f.service_number ?? f.number}</b><span className="bl-under">{[f.service_code, formatDate(f.service_date)].filter(Boolean).join(', ')}</span></> },
            { title: 'Grant', key: 'g', render: (_, f) => <>{f.grant_name}<span className="bl-under">{f.allocation_kind === 'charged_to' ? <>Charged, <Money value={f.allocation_amount} /></> : 'Counted'}</span></> },
            { title: 'Health plan', key: 'p', render: (_, f) => <>{text(f.payer_name)}{f.claim_number && <span className="bl-under">Claim {f.claim_number}</span>}</> },
            tab === 'open' ? { title: 'Urgency', key: 'l', render: (_, f) => <><Status tone={f.level === 'review' ? 'bad' : 'warn'}>{f.level === 'review' ? 'Review' : 'Watch'}</Status>{f.paid_on && <span className="bl-under">Paid after a report</span>}</> } : { title: 'Outcome', key: 'o', render: (_, f) => (f.status === 'cleared' ? <Status tone="none">Cleared by itself</Status> : <PickTag list="funding_flag_resolution" value={f.resolution ?? f.proposed_resolution} />) },
            { title: tab === 'closed' ? 'Decided' : 'Since', key: 'd', render: (_, f) => <>{formatDate(tab === 'closed' ? f.resolved_at ?? f.raised_at : tab === 'proposed' ? f.proposed_at : f.raised_at)}{tab === 'proposed' && f.proposed_by_name && <span className="bl-under">{f.proposed_by_name}</span>}{tab === 'closed' && f.resolved_by_name && <span className="bl-under">{f.resolved_by_name}</span>}</> },
          ]} />
        )}
      </>}
      {openId && <Panel query={one} onClose={() => set({ flag: null })} />}
    </Page>
  );
}
const GrantSelect = ({ grants, value, onChange }: { grants: Overview['grants']; value?: string; onChange: (v?: string) => void }) => (grants.length > 1 || value ? <Select allowClear className="bl-filter" placeholder="Grant" aria-label="Grant" value={value} onChange={onChange} showSearch={searchBox(grants.length)} options={grants.map((g) => ({ value: g.id, label: g.name }))} /> : null);

const DID: Record<string, string> = { raised: 'Found by the check', level_changed: 'Changed by the check', facts_changed: 'Changed by the check', proposed: 'Outcome proposed', returned: 'Outcome not approved', approved: 'Outcome approved', claim_voided: 'Claim voided', cleared: 'Cleared by the check', reopened: 'Open again' };
function Panel({ query, onClose }: { query: { data?: FlagList; error: unknown; refetch: () => unknown }; onClose: () => void }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useFundingRefresh(); const pick = usePickLabel(); const [ask, setAsk] = useState<'propose' | 'return' | null>(null); const f = query.data?.flags[0]; const d = query.data;
  const own = Boolean(f?.mine && d?.two_people); const may = Boolean(d?.can_review); const outcome = pick('funding_flag_resolution', f?.resolution ?? f?.proposed_resolution);
  const approve = () => modal.confirm({ title: `Approve “${outcome}”?`, content: CONSEQUENCE[f!.proposed_resolution!], okText: 'Approve outcome', onOk: async () => { try { await fundingPost(`/flags/${f!.id}/decide`, { approve: true }); message.success('Outcome approved'); refresh(); } catch (e) { message.error(errorText(e)); } } });
  const footer = !f || !may ? null : f.status === 'open' ? <Button type="primary" onClick={() => setAsk('propose')}>Propose outcome</Button> : f.status === 'proposed' ? <>{own ? <Button onClick={() => setAsk('propose')}>Change proposal</Button> : <><Button onClick={() => setAsk('return')}>Return</Button><Button type="primary" onClick={approve}>Approve outcome</Button></>}</> : null;
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="bl-phone-drawer" title={f ? <span className="bl-row">{f.closed ? 'Restricted service' : f.service_number ?? f.number}<PickTag list="funding_flag_status" value={f.status} /></span> : 'Duplicate funding'} footer={footer ? <div className="ss-drawer-footer">{footer}</div> : null}>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this service" /> : !d ? <Skeleton active /> : !f ? <Nothing title="This flag no longer exists" /> : <>
        <Notice of={[
          f.status === 'open' && { tone: f.level === 'review' ? 'bad' : 'warn', title: f.message, why: f.detail },
          f.status === 'proposed' && { tone: 'info', title: `${text(f.proposed_by_name, 'Someone')} proposes: ${outcome}`, why: own ? `Someone else must approve it. Reason: ${text(f.proposed_note)}` : f.proposed_note },
          f.status === 'approved' && { tone: 'warn', title: 'Billing has to void the claim', why: 'What the health plan paid then becomes an overpayment case.', action: f.claim_id && can('claim.view') && <Link className="ant-btn ant-btn-default ant-btn-sm" to={`/billing/claims/${f.claim_id}`}>Go to claim</Link> },
        ]} />
        <Section title="Grant"><Facts items={[
          ['Grant', can('grant.view') ? <Link key="g" to={fundingPaths.grantTab(f.grant_id, 'services')}>{f.grant_name}</Link> : f.grant_name], ['What the grant does', f.removed_at ? 'Taken off the grant' : f.allocation_kind === 'charged_to' ? <span key="k">Pays <Money value={f.allocation_amount} /></span> : 'Counts the service in reports'], Boolean(f.allows_payer_overlap) && ['Terms of the grant', `Services a plan paid may count. ${text(f.overlap_clause, '')}`],
          Boolean(f.report_title) && ['Report to the funder', `${f.report_title}, sent ${formatDate(f.report_on)}`],
        ]} /></Section>
        <Section title="Health plan"><Facts items={[
          ['Health plan', text(f.payer_name)], !f.closed && ['Charge', f.service_line_id && can('service_line.view') ? <Link key="c" to={`/billing/charges?tab=all&charge=${f.service_line_id}`}>{f.service_number}</Link> : text(f.service_number)], !f.closed && ['Service code', text(f.service_code)], ['Date of service', formatDate(f.service_date)],
          !f.closed && ['Claim', f.claim_id ? <span key="l" className="bl-row">{can('claim.view') ? <Link to={`/billing/claims/${f.claim_id}`}>{f.claim_number}</Link> : f.claim_number}<PickTag list="claim_status" value={f.claim_status} /></span> : 'None'], f.charge !== null && ['Charge amount', <Money key="a" value={f.charge} />], f.paid !== null && ['Paid by the plan', <span key="p"><Money value={f.paid} />{f.paid_on ? `, ${formatDate(f.paid_on)}` : ''}</span>],
        ]} /></Section>
        {f.resolution && <Section title="Decision"><Facts items={[['Outcome', outcome], ['Reason', text(f.resolution_note)], Boolean(f.counsel_reference) && ['Counsel reference', text(f.counsel_reference)], Boolean(f.clause) && ['Grant clause', text(f.clause)], ['Approved by', `${text(f.resolved_by_name)}, ${formatDateTime(f.resolved_at)}`], Boolean(f.overpayment_number) && ['Overpayment', can('overpayment_case.view') ? <Link key="o" to={`/billing/overpayments/${f.overpayment_id}`}>{f.overpayment_number}</Link> : text(f.overpayment_number)]]} /></Section>}
        <Section title="History"><Facts items={[...(f.history ?? [])].reverse().map((h): [string, string] => [formatDateTime(h.at), `${DID[String(h.action)] ?? String(h.action)}${h.resolution ? `: ${pick('funding_flag_resolution', h.resolution)}` : ''}${['raised', 'level_changed', 'facts_changed', 'cleared', 'reopened'].includes(String(h.action)) ? '' : ` by ${text(h.by_name, 'someone')}`}${h.note || h.detail ? `. ${text(h.note ?? h.detail)}` : ''}`])} /></Section>
      </>}
      {ask === 'propose' && f && <Propose f={f} onClose={() => setAsk(null)} />}
      {ask === 'return' && f && <FormDialog<{ reason: string }> title="Return proposal" ok="Return" onClose={() => setAsk(null)} onSave={async (v) => { await fundingPost(`/flags/${f.id}/decide`, { approve: false, note: v.reason.trim() }); message.success('Proposal returned'); refresh(); }}><ReasonField /></FormDialog>}
    </Drawer>
  );
}

const CONSEQUENCE: Record<string, string> = {
  reporting_only: 'The grant stops paying for the service and keeps counting it. A report already sent is marked for a correction when its amount changes.', remove_from_grant: 'The service leaves the grant. A report already sent is marked for a correction.',
  claim_voided: 'Billing gets a task to void the claim. What the health plan paid becomes an overpayment case.', exception: 'Both stay as they are, on the advice of counsel.',
};
interface ProposeValues { resolution: string; note: string; counsel?: string; clause?: string }
function Propose({ f, onClose }: { f: FlagRow; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const refresh = useFundingRefresh(); const options = (picklist('funding_flag_resolution')?.options ?? []).filter((o) => o.value !== 'claim_voided' || f.claim_id || f.claim_number).map((o) => ({ value: o.value, label: o.label, note: CONSEQUENCE[o.value] }));
  return (
    <FormDialog<ProposeValues> wide title="Propose outcome" ok="Propose outcome" initial={{ resolution: f.proposed_resolution ?? undefined, note: f.proposed_note ?? undefined, counsel: f.counsel_reference ?? undefined, clause: f.clause ?? undefined }} onClose={onClose}
      onSave={async (v) => { await fundingPost(`/flags/${f.id}/propose`, { resolution: v.resolution, note: v.note.trim(), counsel: v.resolution === 'exception' ? v.counsel?.trim() : null, clause: v.clause?.trim() || null }); message.success('Outcome proposed'); refresh(); }}>
      {(form) => <>
        <Form.Item name="resolution" label="Outcome" rules={[required('Outcome')]}><Choose options={options} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a: ProposeValues, b: ProposeValues) => a.resolution !== b.resolution}>{() => form.getFieldValue('resolution') === 'exception' && <Form.Item name="counsel" label="Counsel reference" extra="Who advised, and the date or number of the advice." rules={[required('Counsel reference')]}><Input maxLength={300} /></Form.Item>}</Form.Item>
        <ReasonField name="note" />
        <Form.Item name="clause" label="Grant clause"><Input maxLength={300} /></Form.Item>
      </>}
    </FormDialog>
  );
}

function StaffTime({ grant, grants, onGrant }: { grant?: string; grants: Overview['grants']; onGrant: (g?: string) => void }) {
  const { can } = useMeta(); const { from, to, set } = usePeriod('last_month'); const [open, setOpen] = useState<OverlapRow | null>(null);
  const q = useQuery({ queryKey: ['funding', 'time-overlap', from, to, grant ?? ''], queryFn: () => api<{ list: OverlapRow[] }>('/api/actions/list_grant_time_overlap', { json: { from, to, grant_id: grant ?? null } }) });
  return <>
    <div className="ss-list-toolbar"><PeriodSelect from={from} to={to} onChange={(a, b) => set({ from: a, to: b })} /><GrantSelect grants={grants} value={grant} onChange={onGrant} /></div>
    {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not compare staff time" /> : (
      <DataTable<OverlapRow> opens={{ run: setOpen }} rowKey={(r) => `${r.user_id}${r.date}`} loading={q.isLoading} dataSource={q.data?.list ?? []} cards={['Date', 'Overlap', 'Grant']} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'day') }} locale={{ emptyText: <Nothing title="No overlap in these dates" /> }} columns={[
        { title: 'Staff', key: 'n', render: (_, r) => <b>{r.name}</b> }, { title: 'Date', key: 'd', render: (_, r) => <span className="ss-keep">{formatDate(r.date)}</span> }, { title: 'Grant', key: 'g', render: (_, r) => r.grants.join(', ') },
        { title: 'All time entered', key: 'a', align: 'right', render: (_, r) => hours(r.day_minutes) }, { title: 'Charged to a grant', key: 'c', align: 'right', render: (_, r) => hours(r.grant_minutes) }, { title: 'Billed', key: 'b', align: 'right', render: (_, r) => hours(r.billed_minutes) },
        { title: 'Overlap', key: 'o', align: 'right', render: (_, r) => (r.overlap ? <Status tone="warn">{hours(r.overlap)}</Status> : 'Not known') },
      ]} />
    )}
    {open && <Drawer open onClose={() => setOpen(null)} size={640} rootClassName="bl-phone-drawer" title={`${open.name}, ${formatDate(open.date)}`}>
      <Notice of={[{ tone: 'info', title: open.overlap ? `${hours(open.overlap)} more than the time entered` : 'The billed time is not known', why: open.unknown ? `${count(open.unknown, 'billed service')} without a duration.` : 'Time charged to the grant and billed time do not both fit in the day.' }]} />
      <Section title="Time of the day"><Facts items={[['All time entered', hours(open.day_minutes)], ['Charged to a grant', `${hours(open.grant_minutes)}, ${open.grants.join(', ')}`], ['Billed to health plans', hours(open.billed_minutes)]]} /></Section>
      <Section title="Billed services"><DataTable<OverlapRow['services'][number]> opens={{ to: (s) => (s.claim_id && can('claim.view') ? `/billing/claims/${s.claim_id}` : null) }} rowKey={(s) => s.id ?? `closed${open.services.indexOf(s)}`} dataSource={open.services} pagination={false} cards={['Claim', 'Time']} columns={[{ title: 'Service', key: 'n', render: (_, s) => (s.number ? <><b>{s.number}</b><span className="bl-under">{s.code}</span></> : <b>Restricted service</b>) }, { title: 'Claim', key: 'c', render: (_, s) => s.claim ?? 'Not shown' }, { title: 'Time', key: 't', align: 'right', render: (_, s) => (s.minutes === null ? 'Not known' : hours(s.minutes)) }]} /></Section>
    </Drawer>}
  </>;
}
