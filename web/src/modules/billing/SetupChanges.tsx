// Changes of billing setup that a second person approves: what changes, before and after, from when, the source, and the charges it would touch. The person who
// asked cannot approve; they can take it back. A change that starts before charges were sent lists those charges, each to be left, corrected or billed again.
// Precedent: staged fee schedule and rule changes with approval in the leading billing products (BILL-018, 036, 275, 278).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Skeleton } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useState, type Key, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { Choose } from '../../ui/Choose';
import { Count, Facts, Head, Nothing, Notice, Page, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useAlone } from './data';
import { useDone } from './memberShared';
import { dayBefore } from './SetupRates';
import { useSecondPerson } from './SecondPerson';
import { count, errorText, FormDialog, label, LoadError, Money, paths, ReasonModal, required, usePickLabel, type ReasonRequest } from './shared';
import { None, SetupPage } from './setupShared';

const SKIP = new Set(['contract_id', 'change_source']); const TONE: Record<string, Tone> = { pending: 'warn', applied: 'good', rejected: 'none', withdrawn: 'none' };
const ChangeStatus = ({ c }: { c: RecordRow }) => { const pick = usePickLabel(); return <Status tone={TONE[String(c.status)] ?? 'none'}>{c.status === 'pending' ? 'To approve' : c.status === 'applied' ? 'Approved' : pick('billing_change_status', c.status)}</Status>; };
const impactWords = (c: RecordRow) => { const i = (c.impact ?? {}) as { open?: number; onClaims?: number; note?: string }; return [`${count(i.open ?? 0, 'unbilled charge')}${i.onClaims ? ` and ${count(i.onClaims, 'charge')} on draft claims` : ''}`, i.note].filter(Boolean).join('. '); };

/** The fields that change, with what stands there now and what will. */
function Fields({ change: c }: { change: RecordRow }) {
  const { field } = useMeta(); const object = String(c.object_key); const after = (c.after ?? {}) as Record<string, unknown>; const before = (c.before ?? {}) as Record<string, unknown>; const update = c.action === 'update'; if (c.action === 'delete') return <p>The entry is removed.</p>;
  const keys = Object.keys(after).filter((k) => !SKIP.has(k) && !k.startsWith('_') && !(k === 'contract_clause' && after[k] === c.source_reference) && (update ? JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null) : after[k] !== null && after[k] !== '' && after[k] !== false));
  // A rate changed from a later date is applied as a new rate from that date; the current one ends the day before.
  const later = object === 'rate' && update && keys.includes('effective_from') && String(after.effective_from ?? '') > String(before.effective_from ?? '');
  const value = (k: string, from: Record<string, unknown>): ReactNode => { const def = field(object, k); const v = from[k]; if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return <None>Empty</None>; if (typeof v === 'object' && !def?.picklist) return Array.isArray(v) ? count(v.length, 'entry', 'entries') : count(Object.keys(v).length, 'value'); return def ? <FieldValue field={def} record={{ id: String(c.record_id ?? ''), [k]: v, _labels: c._labels } as RecordRow} compact /> : String(v); };
  interface Row { k: string; name: string } const rows: Row[] = keys.filter((k) => !(later && k === 'effective_from')).map((k) => ({ k, name: field(object, k)?.label ?? k }));
  return <>
    <DataTable<Row> opens={null} rowKey="k" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} cards={update ? ['Now', 'New'] : ['New']} columns={[{ title: 'Field', key: 'f', render: (_, r) => <b>{r.name}</b> }, ...(update ? [{ title: 'Now', key: 'b', render: (_: unknown, r: Row) => <span className="bl-needs">{value(r.k, before)}</span> }] : []), { title: update ? 'New' : 'Value', key: 'a', render: (_, r) => <span className="bl-needs">{value(r.k, after)}</span> }]} />
    {later && <p className="ss-quiet">The current rate ends {formatDate(dayBefore(String(after.effective_from).slice(0, 10)))}, and the new one starts {formatDate(after.effective_from as string)}.</p>}
  </>;
}

interface Sent { id: string; number: string; service_date: string; code: string | null; member_id: string; member: string; claim_id: string | null; claim: string | null; payer_claim_number: string | null; old_charge: number | null; old_expected: number | null; new_charge: number | null; new_expected: number | null; decision: 'leave' | 'correct' | 'rebill' | null; instruction: string | null; result: string | null; decided_by_name: string | null; decided_at: string | null }
const DECIDED = { leave: 'Left as sent', correct: 'Corrected claim', rebill: 'New claim' };
/** Charges that were sent before the change was on file, each decided once by the plan's instruction (BILL-036). */
function SentCharges({ id }: { id: string }) {
  const { can } = useMeta(); const done = useDone(); const { message } = App.useApp(); const q = useQuery({ queryKey: ['billing', 'retro-charges', id], queryFn: () => act<{ charges: Sent[]; open: number }>('list_retro_charges', { change_id: id }), retry: false }); const [picked, setPicked] = useState<Key[]>([]); const [asking, setAsking] = useState(false); const rows = q.data?.charges ?? []; const decide = can('claim.edit') && can('service_line.edit');
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the sent charges" />; if (!rows.length) return null; const change = (r: Sent) => (r.new_charge !== null && r.old_charge !== null ? r.new_charge - r.old_charge : null);
  return (
    <Section title="Charges already sent" count={rows.length} extra={decide && q.data!.open > 0 && <Button size="small" disabled={!picked.length} onClick={() => setAsking(true)}>{picked.length ? `Decide ${count(picked.length, 'charge')}` : 'Decide'}</Button>}>
      <DataTable<Sent> opens={{ to: (r) => paths.record('service_line', r.id) }} rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Member', 'Date', 'Claim', 'New', 'Decision']} rowSelection={decide && q.data!.open ? { selectedRowKeys: picked, onChange: setPicked, getCheckboxProps: (r) => ({ disabled: Boolean(r.decision), 'aria-label': `Choose ${r.number}` } as object) } : undefined}
        columns={[
          { title: 'Charge', key: 'n', render: (_, r) => <span><b>{r.number}</b><span className="bl-under bl-code">{r.code}</span></span> }, { title: 'Member', key: 'm', render: (_, r) => r.member }, { title: 'Date', key: 'd', render: (_, r) => formatDate(r.service_date) }, { title: 'Claim', key: 'c', render: (_, r) => (r.claim_id ? <Link to={`/billing/claims/${r.claim_id}`}>{r.claim}</Link> : <None />) },
          { title: 'Charged', key: 'o', align: 'right', render: (_, r) => <Money value={r.old_charge} /> }, { title: 'New', key: 'w', align: 'right', render: (_, r) => <span><Money value={r.new_charge} strong />{change(r) ? <span className="bl-under"><Money value={change(r)} /> {change(r)! > 0 ? 'more' : 'less'}</span> : null}</span> },
          { title: 'Decision', key: 's', render: (_, r) => (r.decision ? <span className="bl-needs">{DECIDED[r.decision]}<span className="bl-under">{r.decided_by_name}{r.decided_at ? `, ${formatDate(r.decided_at)}` : ''}. {r.result ?? r.instruction}</span></span> : <Status tone="warn">To decide</Status>) },
        ]} />
      {asking && <FormDialog<{ decision: 'leave' | 'correct' | 'rebill'; instruction: string }> title={`Decide ${count(picked.length, 'charge')}`} ok="Save decision" about="Follow the plan’s instructions. Nothing is sent automatically." onClose={() => setAsking(false)}
        onSave={async (v) => { const out = await done(act<{ done: number; failed: unknown[] }>('decide_retro_charges', { change_id: id, charge_ids: picked, decision: v.decision, instruction: v.instruction.trim() }), (r) => `${count(r.done, 'charge')} decided`); setPicked([]); if (out.failed.length) message.warning(`${count(out.failed.length, 'charge')} could not be decided: ${out.failed.map((x) => (typeof x === 'string' ? x : Object.values(x as object).join(': '))).join('. ')}`, 10); }}>
        <Form.Item name="decision" label="What to do" rules={[required('What to do')]}><Choose options={[{ value: 'leave', label: 'Leave as sent', note: 'The plan doesn’t want these resent.' }, { value: 'correct', label: 'Correct the claims', note: 'Creates a corrected claim for each.' }, { value: 'rebill', label: 'Bill again', note: 'Starts a new claim for each. Not for claims the plan has paid.' }]} /></Form.Item>
        <Form.Item name="instruction" label="The plan’s instruction" rules={[required('The plan’s instruction')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} placeholder="Source" /></Form.Item>
      </FormDialog>}
    </Section>
  );
}

export function ChangePage({ id }: { id: string }) {
  const { meta, can } = useMeta(); const alone = useAlone(); const objects = meta.objects; const done = useDone(); const { message } = App.useApp(); const q = useRecord('billing_change', id); const [reason, setReason] = useState<ReasonRequest | null>(null); const [busy, setBusy] = useState(false); const back = { to: paths.setupAt('changes'), label: 'Changes' }; const c = q.data; const nobody = useSecondPerson('setup_change', c?.status === 'pending' && c.requested_by === meta.user.id && !alone);
  if (!c) return <Page><Head title="Change" back={back} />{q.isLoading ? <Skeleton active /> : <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this change" />}</Page>;
  const mine = c.requested_by === meta.user.id; const pending = c.status === 'pending'; const approves = pending && (!mine || alone) && can('billing.approve_setup'); const contract = c.object_key === 'payer_contract' ? c.record_id : ((c.after ?? {}) as Record<string, unknown>).contract_id ?? ((c.before ?? {}) as Record<string, unknown>).contract_id;
  const approve = async () => { setBusy(true); try { await done(billingPost(`/changes/${c.id}/approve`, {}), 'Change approved'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const no = () => setReason({ title: mine ? 'Withdraw this change' : 'Reject change', okText: mine ? 'Take back' : 'Refuse', onSubmit: (note) => done(billingPost(`/changes/${c.id}/reject`, { note }), mine ? 'Change withdrawn' : 'Change refused') });
  return (
    <SetupPage title={String(c.summary ?? 'Change')} tab="Change of billing setup" back={back} status={<ChangeStatus c={c} />} about={`${String(c.number)}. Asked for by ${label(c, 'requested_by')}, ${formatDateTime(c.created_at)}.`}
      actions={<>{pending && (mine || approves) && <Button onClick={no}>{mine ? 'Take back' : 'Refuse'}</Button>}{approves && <Button type="primary" loading={busy} onClick={() => void approve()}>Approve</Button>}</>}>
      <Notice of={[nobody, pending && mine && !approves && { tone: 'info', title: 'A second person approves this change', why: 'You asked for it, so you cannot approve it.' }, pending && !mine && !approves && { tone: 'info', title: 'Requires a user with higher permissions', why: 'Requires permission to change agency setup or approve write-offs.' }]} />
      <Section title="What changes"><Fields change={c} /></Section>
      <Section title="About the change"><Facts items={[
        ['Effective from', formatDate(c.effective_date as string)], ['Changes', objects.find((o) => o.key === c.object_key)?.label ?? 'Setup'], Boolean(contract) && can('payer_contract.view') && ['Contract', <Link key="c" to={paths.setupAt('contracts', String(contract))}>Open the contract</Link>],
        ['Source', <span key="s">{String(c.source_reference ?? '') || <None>Not recorded</None>}{c.source_document_id ? <> <Link to={recordPath('document', String(c.source_document_id))}>{label(c, 'source_document_id', 'Document')}</Link></> : null}</span>], ['Affects', impactWords(c)],
        Boolean(c.decided_by) && ['Decided by', `${label(c, 'decided_by')}, ${formatDateTime(c.decided_at)}`], Boolean(c.decision_note) && ['Note', String(c.decision_note)],
      ]} /></Section>
      {c.status === 'applied' && can('billing_change.view') && can('service_line.view') && <SentCharges id={c.id} />}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </SetupPage>
  );
}

export function SetupChanges() {
  const [params, setParams] = useSearchParams(); const decided = params.get('show') === 'decided'; const [page, setPage] = useState(1); const waiting = useRecords('billing_change', { filters: [{ field: 'status', op: 'eq', value: 'pending' }], pageSize: 1 });
  const q = useRecords('billing_change', { filters: [{ field: 'status', op: decided ? 'ne' : 'eq', value: 'pending' }], sort: [{ field: decided ? 'decided_at' : 'created_at', dir: 'desc' }], page, pageSize: 50 });
  return (
    <SetupPage title="Changes">
      <PartTabs activeKey={decided ? 'decided' : 'waiting'} onChange={(k) => { setPage(1); setParams(k === 'decided' ? { show: k } : {}, { replace: true }); }} items={[{ key: 'waiting', label: <>To approve{waiting.data?.total ? <Count n={waiting.data.total} /> : null}</> }, { key: 'decided', label: 'Decided' }]} />
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the changes" /> : (
        <DataTable<RecordRow> opens={{ to: (c) => paths.setupAt('changes', c.id) }} rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} pagination={{ current: page, pageSize: 50, total: q.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Effective from', 'Requested by', decided ? 'Status' : 'Affects']} locale={{ emptyText: <Nothing sign="check" title={decided ? 'No decided changes' : 'No changes to approve'} /> }}
          columns={[
            { title: 'Change', key: 'n', render: (_, c) => <span className="bl-needs"><b>{String(c.summary ?? c.number)}</b><span className="bl-under">{String(c.number)}</span></span> }, { title: 'Effective from', key: 'f', render: (_, c) => formatDate(c.effective_date as string) }, { title: 'Requested by', key: 'a', render: (_, c) => <span>{label(c, 'requested_by')}<span className="bl-under">{formatDateTime(c.created_at)}</span></span> },
            { title: 'Source', key: 's', render: (_, c) => <span className="bl-needs">{String(c.source_reference ?? '')}</span> }, ...(decided ? [{ title: 'Status', key: 't', render: (_: unknown, c: RecordRow) => <span className="bl-needs"><ChangeStatus c={c} /><span className="bl-under">{label(c, 'decided_by', '')}{c.decided_at ? `, ${formatDate(c.decided_at as string)}` : ''}</span></span> }] : [{ title: 'Affects', key: 'i', render: (_: unknown, c: RecordRow) => <span className="bl-needs">{impactWords(c)}</span> }]),
          ]} />
      )}
    </SetupPage>
  );
}
