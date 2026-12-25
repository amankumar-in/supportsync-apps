// Payer money that has to go back: the list by return-by date, and one case worked in order. The notice is written, a second person approves the
// notice and the return, and the return is recorded with its proof. The agency sends the notice and the money itself.
import { OwnHead } from '../../platform/RecordOffers';
import { AiText } from '../ai/AiText';
import { App, Button, Checkbox, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Cut, ListHead, Named, NewButton, ViewSwitch } from '../../ui/ListBar';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Side, Stages, Status } from '../../ui/Page';
import { RecordFiles } from '../documents/files/RecordFiles';
import { ReturnFields } from './BalancesPage';
import { billingPost, useBilling, useAlone, useBillingRefresh } from './data';
import { useSecondPerson } from './SecondPerson';
import { count, DeadlineTag, DueSoon, errorText, FormDialog, label, LoadError, Money, money, NoAccess, paths, PickTag, required, useListExport } from './shared';

const OPEN = ['open', 'confirmed', 'notice_sent']; const isOpen = (r: RecordRow) => OPEN.includes(String(r.status)); const size = (r: RecordRow) => Math.abs(Number(r.amount ?? 0));
/** What is still to return: the payer may have taken part of it back already. */
const left = (r: RecordRow) => Math.max(0, Math.round((size(r) - Number(r.recouped ?? 0)) * 100) / 100);
const lines = (of: Array<{ key: string; label: string }>) => <span className="bl-stack-tight">{of.map((i) => <span key={i.key}>{i.label}</span>)}</span>;
/** The step a case waits for. */
const nextStep = (r: RecordRow) => (!isOpen(r) ? 'Done' : !r.reason_sent || !r.notice_approved_by && !(r.notice_checklist as string[] | null)?.length ? 'Write the notice' : !r.notice_approved_by ? 'Approve the notice' : !r.approved_by ? 'Approve the return' : 'Refund payer');

export function OverpaymentsPage() {
  const { can } = useMeta(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') === 'closed' ? 'closed' : 'open'; const [page, setPage] = useState(1); const [adding, setAdding] = useState(false); const allowed = can('overpayment_case.view');
  const ask = (t: string) => ({ filters: [{ field: 'status', op: t === 'open' ? 'in' as const : 'not_in' as const, value: OPEN }], sort: [{ field: 'return_by', dir: t === 'open' ? 'asc' as const : 'desc' as const }] });
  const files = useListExport(); const list = useRecords('overpayment_case', { ...ask(tab), page, pageSize: 50 }, allowed); const open = useRecords('overpayment_case', { ...ask('open'), page: 1, pageSize: 1 }, allowed); const closed = useRecords('overpayment_case', { ...ask('closed'), page: 1, pageSize: 1 }, allowed);
  if (!allowed) return <Page><NoAccess what="see overpayments" /></Page>;
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Overpayments" view={<ViewSwitch value={tab} onChange={(t) => { setParams(t === 'open' ? {} : { tab: t }); setPage(1); }} views={[{ key: 'open', name: 'To return', count: open.data?.total }, { key: 'closed', name: 'Closed', count: closed.data?.total }]} />} actions={<><MoreActions items={files('overpayment_case', ask(tab), ['number', 'payer_id', 'claim_id', 'cause', 'status', 'amount', 'identified_on', 'return_by', 'assignee_id'])} />{can('overpayment_case.create') && <NewButton words="New overpayment" onClick={() => setAdding(true)} />}</>} />
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load overpayments" /> : (
        <DataTable<RecordRow> opens={{ to: (r) => paths.overpayment(r.id) }} rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }} cards={[tab === 'open' ? 'Next step' : 'Status', tab === 'open' ? 'Return by' : 'Returned']} locale={{ emptyText: <Nothing title={tab === 'open' ? 'No overpayments to return' : 'No closed overpayments'} /> }}
          pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showTotal: (k) => count(k, 'overpayment') }} columns={[
            { title: 'Payer', key: 'n', render: (_, r) => <Named name={label(r, 'payer_id', 'No payer')} number={String(r.number)} /> },
            ...(tab === 'open' ? [{ title: 'Next step', key: 's', className: 'ls-wide', render: (_: unknown, r: RecordRow) => <Cut>{nextStep(r)}</Cut> }, { title: 'Return by', key: 'd', render: (_: unknown, r: RecordRow) => (r.return_by ? <DeadlineTag date={r.return_by as string} warnDays={14} showDate /> : null) }] : [{ title: 'Status', key: 's', className: 'ls-wide', render: (_: unknown, r: RecordRow) => <PickTag list="overpayment_status" value={r.status} /> }, { title: 'Returned', key: 'd', render: (_: unknown, r: RecordRow) => formatDate(r.returned_on) }]),
            { title: 'Claim', key: 'c', render: (_, r) => label(r, 'claim_id', '') }, { title: 'Cause', key: 'w', render: (_, r) => <PickTag list="overpayment_cause" value={r.cause} fallback="" /> },
            { title: 'Assigned to', key: 'o', render: (_, r) => label(r, 'assignee_id', 'Unassigned') }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={size(r)} strong /> },
          ]} />
      )}
      {adding && <CaseForm onClose={() => setAdding(false)} onSaved={(id) => { refresh(); navigate(paths.overpayment(id)); }} />}
    </Page>
  );
}

interface CaseValues { amount: number; payer_id: string; cause?: string | null; claim_id?: string | null; member_id?: string | null; identified_on: string; return_by?: string | null; assignee_id?: string | null; notes?: string | null }
/** What the case is about. The notice, both approvals and the return have their own steps, so they are not asked for here. */
function CaseForm({ c, onClose, onSaved }: { c?: RecordRow; onClose: () => void; onSaved: (id: string) => void }) {
  const v = (k: string) => (c?.[k] as string | null | undefined) ?? undefined; const settled = Boolean(c?.approved_by);
  const save = async (values: CaseValues) => {
    const json = Object.fromEntries(Object.entries(values).map(([k, x]) => [k, x === undefined || x === '' ? null : x])); if (settled) { delete json.amount; delete json.payer_id; } if (!c && !json.return_by) delete json.return_by;
    const saved = await api<RecordRow>(c ? `/api/o/overpayment_case/${c.id}` : '/api/o/overpayment_case', { ...(c ? { method: 'PATCH' } : {}), json: c ? json : { status: 'open', ...json } }); onSaved(saved.id);
  };
  return (
    <FormDialog<CaseValues> wide title={c ? `Edit ${String(c.number)}` : 'New overpayment'} ok={c ? 'Save' : 'Add overpayment'} about={settled ? 'The return is approved, so the amount and the payer stay as they are.' : undefined} onClose={onClose} onSave={save}
      initial={{ amount: c ? size(c) : undefined, payer_id: v('payer_id'), cause: v('cause'), claim_id: v('claim_id'), member_id: v('member_id'), identified_on: v('identified_on') ?? agencyToday(), return_by: v('return_by'), assignee_id: v('assignee_id'), notes: v('notes') }}>
      <div className="bl-form-row">
        <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" disabled={settled} initialLabel={c ? label(c, 'payer_id', '') : undefined} /></Form.Item>
        <Form.Item name="amount" label="Amount to return" rules={[{ required: true, message: 'Amount to return is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} disabled={settled} /></Form.Item>
        <Form.Item name="cause" label="Cause"><PicklistInput picklist="overpayment_cause" /></Form.Item>
        <Form.Item name="claim_id" label="Claim"><LookupInput object="claim" initialLabel={c ? label(c, 'claim_id', '') : undefined} /></Form.Item>
        <Form.Item name="member_id" label="Member"><LookupInput object="member" initialLabel={c ? label(c, 'member_id', '') : undefined} /></Form.Item>
        <Form.Item name="assignee_id" label="Assigned to"><UserInput /></Form.Item>
        <Form.Item name="identified_on" label="Date identified" rules={[required('Date identified')]}><DateInput what="Date identified" max="today" /></Form.Item>
        <Form.Item name="return_by" label="Return by" extra={c ? undefined : 'If blank, counted from the date identified.'}><DateInput /></Form.Item>
      </div>
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
    </FormDialog>
  );
}

const BACK = { to: paths.overpayments, label: 'Overpayments' };
export function OverpaymentPage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = can('overpayment_case.view'); const query = useRecord('overpayment_case', allowed ? id : undefined);
  if (!allowed) return <Page><NoAccess what="see overpayments" /></Page>;
  if (query.error) return <Page><Head title="Overpayment" back={BACK} /><LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this overpayment" /></Page>;
  if (!query.data) return <Page><Head title="Overpayment" back={BACK} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  return <Case c={query.data} />;
}

function Case({ c }: { c: RecordRow }) {
  const { can, meta } = useMeta(); const alone = useAlone(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useBillingRefresh(); const [ask, setAsk] = useState<'notice' | 'return' | 'edit' | null>(null); const [busy, setBusy] = useState(false);
  const items = useBilling<{ items: Array<{ key: string; label: string }> }>(['overpayment-notice-items'], '/overpayments/notice-items', { staleTime: 3_600_000 }).data?.items ?? [];
  const open = isOpen(c); const canEdit = can('overpayment_case.edit') && open; const canApprove = (can('billing.write_off') || can('setup.agency')) && open; const checked = Array.isArray(c.notice_checklist) ? (c.notice_checklist as string[]) : []; const missing = items.filter((i) => !checked.includes(i.key)); const written = Boolean(c.reason_sent) && items.length > 0 && !missing.length;
  const mine = c.approved_by === meta.user.id && !alone;
  const at = !open ? 4 : !written && !c.notice_approved_by ? 0 : !c.notice_approved_by ? 1 : !c.approved_by ? 2 : 3;
  const nobody = useSecondPerson(at === 3 ? 'overpayment_return' : 'overpayment', open && !alone && ((at === 3 && mine) || (at === 2 && canApprove && c.assignee_id === meta.user.id)), null);
  const approve = (what: 'notice' | 'return') => modal.confirm({ title: what === 'notice' ? 'Approve the notice?' : `Approve the return of ${money(left(c))}?`, content: what === 'notice' ? 'You confirm that the notice is complete and its reason is correct.' : 'Another person then records that the money went back.', okText: 'Approve', onOk: async () => {
    setBusy(true); try { await billingPost(`/overpayments/${c.id}/${what === 'notice' ? 'notice/approve' : 'approve-return'}`); refresh(); message.success(what === 'notice' ? 'Notice approved' : 'Return approved'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  } });
  const main = at === 0 && canEdit ? <Button type="primary" onClick={() => setAsk('notice')}>Write notice</Button> : at === 1 && canApprove ? <Button type="primary" loading={busy} onClick={() => approve('notice')}>Approve notice</Button> : at === 2 && canApprove ? <Button type="primary" loading={busy} onClick={() => approve('return')}>Approve return</Button> : at === 3 && can('billing.post') && !mine ? <Button type="primary" onClick={() => setAsk('return')}>Record return</Button> : null;
  const saveNotice = async (v: { reason: string; checked?: string[] }) => { if (v.reason.trim() !== c.reason_sent) await api(`/api/o/overpayment_case/${c.id}`, { method: 'PATCH', json: { reason_sent: v.reason.trim() } }); await billingPost(`/overpayments/${c.id}/notice`, { checked: v.checked ?? [] }); refresh(); message.success('Notice saved'); };
  const late = open && Boolean(c.return_by) && String(c.return_by) < agencyToday();
  return (
    <Page>
      <OwnHead of="overpayment_case" id={c.id} tab="Overpayment" back={BACK} title={String(c.number)} status={<><PickTag list="overpayment_status" value={c.status} />{open && <DueSoon date={c.return_by as string | null} />}</>} about={<span><Money value={open ? left(c) : size(c)} /> to {label(c, 'payer_id', 'the payer')}</span>}
        actions={<><MoreActions items={[...(canEdit && at > 0 ? [{ key: 'notice', label: 'Change notice', onClick: () => setAsk('notice') }] : []), ...(canEdit ? [{ key: 'edit', label: 'Edit', onClick: () => setAsk('edit') }] : []), { key: 'record', label: 'Full record', onClick: () => navigate(paths.record('overpayment_case', c.id)) }]} />{main}</>} />
      <Stages label="Steps of the return" at={at} items={[{ key: 'write', label: 'Write notice' }, { key: 'notice', label: 'Approve notice' }, { key: 'return', label: 'Approve return' }, { key: 'back', label: 'Refund payer' }]} />
      <Notice of={[nobody, late && { tone: 'bad', title: `This was to be returned by ${formatDate(c.return_by)}` }, open && !main && (at === 1 || at === 2) && { tone: 'info', title: `Waiting for a second person to approve the ${at === 1 ? 'notice' : 'return'}`, why: 'Someone who can approve write-offs, or an administrator.' }, open && at === 3 && mine && { tone: 'info', title: 'Waiting for another person to record the return', why: 'You approved it, so another user who posts payments must record the return.' }]} />
      <Columns side={<Side title="Overpayment"><Facts items={[
        ['Amount', <Money key="a" value={size(c)} strong />], Number(c.recouped ?? 0) > 0 && ['Recouped by the payer', <Money key="r" value={c.recouped} />], open && Number(c.recouped ?? 0) > 0 && ['Still to return', <Money key="s" value={left(c)} strong />], ['Cause', <PickTag key="c" list="overpayment_cause" value={c.cause} fallback="None" />], ['Claim', c.claim_id ? <Link key="l" to={paths.claim(String(c.claim_id))}>{label(c, 'claim_id')}</Link> : 'None'], c.member_id && ['Member', <Link key="m" to={paths.record('member', String(c.member_id))}>{label(c, 'member_id')}</Link>],
        c.remittance_id && ['Remittance', <Link key="e" to={paths.remittance(String(c.remittance_id))}>{label(c, 'remittance_id')}</Link>], ['Identified', formatDate(c.identified_on)], ['Return by', formatDate(c.return_by) || 'None'], ['Assigned to', label(c, 'assignee_id', 'Unassigned')],
      ].map((x) => x || false) as Array<[string, React.ReactNode] | false>} /></Side>}>
        <Section title="Notice to the payer" extra={c.notice_approved_by ? <Status tone="good">Approved</Status> : undefined}>
          <Facts items={[['Reason', String(c.reason_sent ?? '') || 'Not written yet'], ['Contains', checked.length ? lines(items.filter((i) => checked.includes(i.key))) : 'Nothing marked yet'], missing.length > 0 && checked.length > 0 && ['Still missing', lines(missing)], Boolean(c.notice_approved_by) && ['Approved by', `${label(c, 'notice_approved_by')}${c.notice_approved_at ? `, ${formatDateTime(String(c.notice_approved_at))}` : ''}`]]} />
        </Section>
        <Section title="Return"><Facts items={[['Approved by', label(c, 'approved_by', 'No one yet')], ['Returned', c.returned_on ? formatDate(c.returned_on) : c.status === 'recouped' ? 'Recouped by the payer' : 'Not yet'], Boolean(c.return_method) && ['How', String(c.return_method)], Boolean(c.proof) && ['Proof', String(c.proof)]]} /></Section>
        {c.notes ? <Section title="Notes"><p className="ss-longtext">{String(c.notes)}</p></Section> : null}
        <Section title="Documents"><RecordFiles object="overpayment_case" id={c.id} label={String(c.number)} emptyText="No documents" /></Section>
      </Columns>
      {ask === 'notice' && <FormDialog<{ reason: string; checked?: string[] }> wide title="Notice to the payer" ok="Save notice" about={c.notice_approved_by ? 'A changed notice has to be approved again.' : 'Your agency writes and sends the notice. Record its contents here.'} initial={{ reason: String(c.reason_sent ?? ''), checked }} onClose={() => setAsk(null)} onSave={saveNotice}>
        <AiText place="billing" field="payer_reason" name="reason" label="Reason given to the payer" rules={[required('Reason given to the payer')]} />
        <Form.Item name="checked" label="The notice contains"><Checkbox.Group className="bl-stack-tight" options={items.map((i) => ({ value: i.key, label: i.label }))} /></Form.Item>
      </FormDialog>}
      {ask === 'return' && <FormDialog<{ method: string; on: string; proof: string }> title="Record return" ok="Record return" about={`${money(left(c))} went back to ${label(c, 'payer_id', 'the payer')}. This is posted to the ledger and closes the case.`} initial={{ on: agencyToday() }} onClose={() => setAsk(null)} onSave={async (v) => { await billingPost(`/overpayments/${c.id}/return`, { method: v.method, on: v.on, proof: v.proof.trim() }); refresh(); message.success('Return recorded'); }}>
        <Form.Item name="on" label="Date returned" rules={[required('Date returned')]}><DateInput what="Date returned" max="today" /></Form.Item><ReturnFields />
      </FormDialog>}
      {ask === 'edit' && <CaseForm c={c} onClose={() => setAsk(null)} onSaved={() => { refresh(); message.success('Overpayment saved'); }} />}
    </Page>
  );
}
