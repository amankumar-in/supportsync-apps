// The services a grant counts or pays for. Each new link is checked against the period and what is left, and for a health plan that is billed for the same service.
import { App, Button, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { LookupInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Facts, MoreActions, Nothing, Section, Status } from '../../../ui/Page';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type GrantService, type GrantSummary } from './data';
import { count, errorText, FormDialog, LoadError, Money, money, NoAccess, ReasonModal, required, text } from './shared';

interface Linked { flag: { id: string } | null }
const RELATION: Record<string, string> = { counts_toward: 'Counted', charged_to: 'Charged' };
const Flag = ({ s }: { s: GrantService }) => (s.flag_level ? <Status tone={s.flag_level === 'review' ? 'bad' : 'warn'}>{s.flag_level === 'review' ? 'To review' : 'To watch'}</Status> : <>None</>);

export function ServicesTab({ grantId, summary, canEdit }: { grantId: string; summary: GrantSummary; canEdit: boolean }) {
  const { message } = App.useApp(); const { can } = useMeta(); const refresh = useFundingRefresh(); const allowed = can('grant_allocation.view'); const query = useFunding<{ services: GrantService[]; can_link: boolean }>(['services', grantId], `/grants/${grantId}/services`, allowed);
  const [linking, setLinking] = useState(false); const [show, setShow] = useState<'linked' | 'removed'>('linked'); const [open, setOpen] = useState<string | null>(null); const [removing, setRemoving] = useState<GrantService | null>(null);
  if (!allowed) return <NoAccess what="see services linked to grants" />; if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the services" />;
  const all = query.data?.services ?? []; const gone = all.some((s) => s.removed_at); const rows = all.filter((s) => Boolean(s.removed_at) === (show === 'removed')); const shown = all.find((s) => s.id === open); const link = canEdit && query.data?.can_link && summary.grant.status === 'active' && <Button onClick={() => setLinking(true)}>Link service</Button>;
  const check = async () => { try { const r = await fundingPost<{ checked: number; raised: number; upgraded: number }>(`/grants/${grantId}/check`); message.info(`${count(r.checked, 'service')} checked, ${r.raised + r.upgraded || 'none'} new to review`); refresh(); } catch (e) { message.error(errorText(e)); } };
  return (
    <Section title="Services" extra={<span className="bl-row">{gone && <Choose<'linked' | 'removed'> label="Show" value={show} onChange={setShow} options={[{ value: 'linked', label: 'On the grant' }, { value: 'removed', label: 'Taken off' }]} />}{summary.can.manage && rows.length > 0 && <MoreActions items={[{ key: 'c', label: 'Check for duplicate funding', onClick: () => void check() }]} />}{all.length > 0 && link}</span>}>
      <DataTable<GrantService> opens={{ run: (s) => setOpen(s.id) }} rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'service') }} cards={['Relation', 'Amount', 'Duplicate funding']} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title={all.length ? 'No services' : 'No services linked'} action={all.length ? undefined : link} /> }} columns={[
        { title: 'Service', key: 'n', render: (_, s) => (s.closed ? <><b>Restricted service</b><span className="bl-under">{formatDate(s.service_date)}</span></> : <><b>{s.service_number ?? 'Charge'}</b><span className="bl-under">{[s.service_code, formatDate(s.service_date)].filter(Boolean).join(', ')}</span></>) },
        { title: 'Relation', key: 'k', render: (_, s) => <>{RELATION[s.kind] ?? s.kind}{s.budget_line_name && <span className="bl-under">{s.budget_line_name}</span>}</> },
        { title: 'Health plan', key: 'p', render: (_, s) => <>{s.payer_name ?? 'None'}{s.claim_number && <span className="bl-under">Claim {s.claim_number}</span>}</> },
        { title: 'Duplicate funding', key: 'f', render: (_, s) => (s.removed_at ? 'Taken off' : <Flag s={s} />) }, { title: 'Amount', key: 'a', align: 'right', render: (_, s) => (s.kind === 'charged_to' ? <Money value={s.amount} strong /> : 'No charge') },
      ]} />
      {shown && <Panel s={shown} grantId={grantId} onClose={() => setOpen(null)} onRemove={canEdit && !shown.removed_at ? () => setRemoving(shown) : undefined} />}
      {linking && <LinkDialog grantId={grantId} summary={summary} onClose={() => setLinking(false)} onLinked={(r) => { if (r.flag) message.warning('Service linked. A health plan may pay for it too, so it is on the review list.'); else message.success('Service linked'); refresh(); }} />}
      <ReasonModal request={removing && { title: 'Take service off the grant', okText: 'Take off', danger: true, about: 'A report that already told the funder about this service is marked for a correction.', onSubmit: async (reason) => { await fundingPost(`/services/${removing.id}/remove`, { reason }); message.success('Service taken off the grant'); refresh(); } }} onClose={() => setRemoving(null)} />
    </Section>
  );
}

function Panel({ s, grantId, onClose, onRemove }: { s: GrantService; grantId: string; onClose: () => void; onRemove?: () => void }) {
  const { can } = useMeta();
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="bl-phone-drawer" title={s.closed ? 'Restricted service' : s.service_number ?? 'Service'} footer={onRemove ? <div className="ss-drawer-footer"><Button danger onClick={onRemove}>Take off the grant</Button></div> : null}>
      <Section title="On this grant"><Facts items={[
        ['Relation', s.kind === 'charged_to' ? 'Its cost is charged to the grant' : 'Counted in reports to the funder'], s.kind === 'charged_to' && ['Amount', <Money key="a" value={s.amount} strong />], s.kind === 'charged_to' && ['Budget line', text(s.budget_line_name)], ['Linked by', text(s.allocated_by_name)], Boolean(s.note) && ['Note', text(s.note)], Boolean(s.removed_at) && ['Taken off', `${formatDate(s.removed_at)}. ${text(s.removed_reason, '')}`],
        Boolean(s.flag_id) && ['Duplicate funding', can('funding_flag.view') ? <Link key="f" to={`${fundingPaths.flags}?flag=${s.flag_id}&grant=${grantId}`}><Flag s={s} /></Link> : <Flag key="f" s={s} />],
      ]} /></Section>
      <Section title="Service"><Facts items={[['Date', formatDate(s.service_date)], !s.closed && ['Charge', s.service_line_id && can('service_line.view') ? <Link key="c" to={`/billing/charges?tab=all&charge=${s.service_line_id}`}>{s.service_number ?? 'Charge'}</Link> : text(s.service_number)], !s.closed && ['Service code', text(s.service_code)], s.units !== null && ['Units', s.units], s.charge !== null && ['Charge amount', <Money key="m" value={s.charge} />], ['Health plan', text(s.payer_name)], !s.closed && ['Claim', text(s.claim_number)]]} /></Section>
    </Drawer>
  );
}

interface LinkValues { service_line_id: string; kind: 'counts_toward' | 'charged_to'; amount?: number; budget_line_id?: string; note?: string }
function LinkDialog({ grantId, summary, onClose, onLinked }: { grantId: string; summary: GrantSummary; onClose: () => void; onLinked: (r: Linked) => void }) {
  const lines = summary.budget.lines; const g = summary.grant;
  return (
    <FormDialog<LinkValues> title="Link service" ok="Link service" initial={{ kind: 'counts_toward', budget_line_id: lines.length === 1 ? lines[0]!.id : undefined }} onClose={onClose}
      onSave={async (v) => { const charged = v.kind === 'charged_to'; onLinked(await fundingPost<Linked>(`/grants/${grantId}/services`, { service_line_id: v.service_line_id, kind: v.kind, amount: charged ? v.amount : null, budget_line_id: charged ? v.budget_line_id ?? null : null, note: v.note?.trim() || null })); }}>
      {(form) => <>
        <Form.Item name="service_line_id" label="Charge" extra={`Date of service from ${formatDate(g.period_start)} to ${formatDate(g.period_end)}.`} rules={[required('Charge')]}><LookupInput object="service_line" filters={[{ field: 'service_date', op: 'gte', value: String(g.period_start).slice(0, 10) }, { field: 'service_date', op: 'lte', value: String(g.period_end).slice(0, 10) }]} /></Form.Item>
        <Form.Item name="kind" label="What the grant does" rules={[required('What the grant does')]}><Choose options={[{ value: 'counts_toward', label: 'Counts it', note: 'The service is in the numbers reported to the funder.' }, { value: 'charged_to', label: 'Pays for it', note: 'Its cost is charged to the grant.' }]} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a: LinkValues, b: LinkValues) => a.kind !== b.kind}>{() => form.getFieldValue('kind') === 'charged_to' && <>
          <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} /></Form.Item>
          {lines.length > 0 && <Form.Item name="budget_line_id" label="Budget line" rules={[required('Budget line')]}><Select showSearch={searchBox(lines.length)} placeholder="Select" options={lines.map((l) => ({ value: l.id, label: `${l.name}, ${money(l.remaining)} left` }))} /></Form.Item>}
        </>}</Form.Item>
        <Form.Item name="note" label="Note"><Input maxLength={300} /></Form.Item>
      </>}
    </FormDialog>
  );
}
