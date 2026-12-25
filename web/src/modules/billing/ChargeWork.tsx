// The work around charges: what never became a charge or a claim, who marked what not billable, holds on whole groups,
// and a supervisor's monthly review of one person's services. Precedents: the unbilled and missing charge worklists, claim hold rules and
// rule builders of the leading practice systems.
import { Cut, Named } from '../../ui/ListBar';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Service } from './Service';
import { NewChargeDrawer } from './ChargeForm';
import { billingPost, useBillingRefresh } from './data';
import { count, errorText, FormDialog, LoadError, Money, paths, PickTag, ReasonField, required, usePhone, MoreFilters } from './shared';

// ----- Months -----
const thisMonth = () => agencyToday().slice(0, 7); const monthWords = (m: string) => dayjs(`${m}-01`).format('MMMM YYYY');
function MonthPick({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  const last = [...Array(18).keys()].map((i) => dayjs(`${thisMonth()}-01`).subtract(i, 'month').format('YYYY-MM')); const all = last.includes(value) ? last : [value, ...last];
  return <Select className="bl-filter" aria-label="Month" value={value} onChange={onChange} options={all.map((m) => ({ value: m, label: monthWords(m) }))} />;
}
function useParam(key: string, start: string): [string, (v: string | null) => void] {
  const [params, setParams] = useSearchParams();
  return [params.get(key) ?? start, (v) => setParams((now) => { const next = new URLSearchParams(now); if (v) next.set(key, v); else next.delete(key); return next; })];
}

// ----- Missing -----
interface Missing {
  from: string; to: string; target_days: number; visits: Array<{ id: string; date: string; member_id: string; member: string; staff: string | null; title: string | null; note_id: string | null; note: string | null; note_status: string | null; billable: boolean | null }>;
  notes: Array<{ id: string; number: string; date: string; member_id: string; member: string; staff: string | null }>; late: Array<{ id: string; number: string; date: string; member_id: string; member: string; payer: string | null; charge: number | null; days: number }>;
  classes: Array<{ id: string; event_id: string; date: string; member_id: string; member: string; title: string | null; units: number; attendance: string; program_id: string | null; payer_id: string | null; episode_id: string | null; staff_id: string | null; staff: string | null }>; classes_hidden: number;
}
export function MissingCharges() {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const [days, setDays] = useParam('days', '90'); const [busy, setBusy] = useState<string | null>(null); const [charging, setCharging] = useState<Missing['classes'][number] | null>(null);
  const from = dayjs(agencyToday()).subtract(Number(days) || 90, 'day').format('YYYY-MM-DD'); const q = useQuery({ queryKey: ['billing', 'missing', from], queryFn: () => act<Missing>('get_missing_charges', { from, to: agencyToday() }) }); const d = q.data;
  const make = async (id: string) => { setBusy(id); try { const r = await billingPost<{ created: boolean; line?: { number: string }; reason?: string }>(`/charges/from-note/${id}`); if (r.created) message.success(`Charge ${r.line?.number ?? ''} made`); else message.warning(r.reason ?? 'No charge was made.'); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };
  if (q.error) return <><LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load missing charges" /></>;
  return (
    <>
      <div className="ss-list-toolbar"><MoreFilters active={0}><Select className="bl-filter" aria-label="Period" value={days} onChange={setDays} options={[['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 6 months'], ['365', 'Last 12 months']].map(([value, label]) => ({ value: value!, label: label! }))} /></MoreFilters></div>
      {!d ? <Skeleton active /> : !d.visits.length && !d.notes.length && !d.late.length && !d.classes.length && !d.classes_hidden ? <Nothing title="Nothing is missing" /> : (
        <>
          {d.visits.length > 0 && <Section title="Attended appointments without a charge" count={d.visits.length}>
            <DataTable rowKey="id" dataSource={d.visits} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Date', 'What is missing', 'Staff']} opens={{ to: (v) => (v.note_id ? `/notes/${v.note_id}` : `/calendar?date=${v.date}&event=${v.id}`) }} columns={[
              { title: 'Member', render: (_, v) => <b>{v.member}</b> }, { title: 'Date', render: (_, v) => formatDate(v.date) }, { title: 'Appointment', dataIndex: 'title' }, { title: 'Staff', dataIndex: 'staff' },
              { title: 'What is missing', render: (_, v) => (!v.note_id ? 'Note' : v.note_status === 'signed' || v.note_status === 'amended' ? 'Charge' : `Signature on note ${v.note}`) },
            ]} />
          </Section>}
          {d.notes.length > 0 && <Section title="Signed notes without a charge" count={d.notes.length}>
            <DataTable rowKey="id" dataSource={d.notes} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Date', 'Staff']} opens={{ to: (n) => `/notes/${n.id}` }} columns={[
              { title: 'Member', render: (_, n) => <b>{n.member}</b> }, { title: 'Date', render: (_, n) => formatDate(n.date) }, { title: 'Note', dataIndex: 'number' }, { title: 'Staff', dataIndex: 'staff' }, ...(can('service_line.create') ? [{ title: '', key: 'do', render: (_: unknown, n: Missing['notes'][number]) => <Button size="small" loading={busy === n.id} onClick={() => void make(n.id)}>Make charge</Button> }] : []),
            ]} />
          </Section>}
          {(d.classes.length > 0 || d.classes_hidden > 0) && <Section title="Classes on the county invoice without a charge" count={d.classes.length + d.classes_hidden}>
            {d.classes.length > 0 && <DataTable rowKey="id" dataSource={d.classes} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Class', 'Date', 'Attendance', 'Units']} opens={{ to: (c) => `/calendar?date=${c.date}&event=${c.event_id}` }} columns={[
              { title: 'Member', render: (_, c) => <b>{c.member}</b> }, { title: 'Date', render: (_, c) => formatDate(c.date) }, { title: 'Class', dataIndex: 'title' }, { title: 'Attendance', dataIndex: 'attendance' }, { title: 'Units', align: 'right', dataIndex: 'units' }, ...(can('service_line.create') ? [{ title: '', key: 'do', render: (_: unknown, c: Missing['classes'][number]) => <Button size="small" onClick={() => setCharging(c)}>Enter charge</Button> }] : []),
            ]} />}
            {d.classes_hidden > 0 && <p>{`${count(d.classes_hidden, 'class', 'classes')} for a restricted group. Someone with access must enter the charge.`}</p>}
          </Section>}
          {d.late.length > 0 && <Section title={`Ready over ${count(d.target_days, 'day')}, not on a claim`} count={d.late.length}>
            <DataTable rowKey="id" dataSource={d.late} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Member', 'Since the service', 'Payer']} opens={{ to: (c) => `${paths.charges}?tab=missing&charge=${c.id}` }} columns={[
              { title: 'Member', render: (_, c) => <Named name={c.member} number={c.number} /> }, { title: 'Date', render: (_, c) => formatDate(c.date) }, { title: 'Since the service', render: (_, c) => count(c.days, 'day') }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Charge amount', align: 'right', render: (_, c) => <Money value={c.charge} /> },
            ]} />
          </Section>}
        </>
      )}
      {charging && <NewChargeDrawer open onClose={() => setCharging(null)} memberId={charging.member_id} visit={{ event_id: charging.event_id, values: Object.fromEntries(Object.entries({ service_date: charging.date, units: charging.units, payer_id: charging.payer_id, program_id: charging.program_id, episode_id: charging.episode_id, rendering_user_id: charging.staff_id }).filter(([, x]) => x)) }} />}
    </>
  );
}

// ----- Not billable -----
interface Decisions { month: string; decisions: Array<{ id: string; number: string; date: string; member: string; service_code: string | null; units: number; charge: number | null; reason: string | null; at: string | null; user_id: string | null; person: string | null }>; people: Array<{ user_id: string | null; name: string | null; decisions: number }> }
export function NotBillable({ onOpen }: { onOpen: (id: string) => void }) {
  const [month, setMonth] = useParam('month', thisMonth()); const [person, setPerson] = useParam('by', ''); const q = useQuery({ queryKey: ['billing', 'not-billable', month, person], queryFn: () => act<Decisions>('get_not_billable_decisions', { month, user_id: person || null }) }); const people = (q.data?.people ?? []).filter((p) => p.user_id);
  return (
    <>
      <div className="ss-list-toolbar"><MonthPick value={month} onChange={setMonth} /><MoreFilters active={person ? 1 : 0}><Select allowClear className="bl-filter" placeholder="Decided by" aria-label="Decided by" value={person || undefined} onChange={(v?: string) => setPerson(v ?? null)} showSearch={searchBox(people.length)} options={people.map((p) => ({ value: p.user_id!, label: `${p.name} (${p.decisions})` }))} /></MoreFilters></div>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load these charges" /> : (
        <DataTable rowKey="id" loading={q.isLoading} dataSource={q.data?.decisions ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Member', 'Reason', 'Decided by', 'Decided']} opens={{ run: (d) => onOpen(d.id) }} locale={{ emptyText: <Nothing title={`No charges marked not billable in ${monthWords(month)}`} /> }} columns={[
          { title: 'Member', render: (_, d) => <Named name={d.member} number={d.number} /> }, { title: 'Date of service', render: (_, d) => formatDate(d.date) }, { title: 'Code', render: (_, d) => <Service row={d} short /> }, { title: 'Reason', className: 'ls-wide', render: (_, d) => <Cut>{d.reason}</Cut> }, { title: 'Decided by', render: (_, d) => d.person ?? 'SupportSync' }, { title: 'Decided', render: (_, d) => formatDateTime(d.at) }, { title: 'Charge amount', align: 'right', render: (_, d) => <Money value={d.charge} /> },
        ]} />
      )}
    </>
  );
}

// ----- Holds on groups -----
const SCOPES = [{ value: 'payer', label: 'Payer' }, { value: 'program', label: 'Program' }, { value: 'staff', label: 'Staff member' }, { value: 'member', label: 'Member' }, { value: 'code', label: 'Code' }] as const; type Scope = (typeof SCOPES)[number]['value'];
interface GroupHold { id: string; scope: Scope; target: string; target_label: string; reason_label: string; note: string | null; until: string | null; by_name: string; created_at: string; charges: number; amount: number }
export function GroupHolds() {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const [adding, setAdding] = useState(false); const [ending, setEnding] = useState<GroupHold | null>(null); const canEdit = can('service_line.edit');
  const q = useQuery({ queryKey: ['billing', 'group-holds'], queryFn: () => act<{ holds: GroupHold[] }>('get_group_holds', {}) }); const list = q.data?.holds ?? []; const add = canEdit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add hold</Button>;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load holds" />;
  return (
    <>
      <Head title="Holds on groups" back={{ to: paths.charges, label: 'Charges' }} actions={list.length > 0 && add} />
      <DataTable<GroupHold> rowKey="id" loading={q.isLoading} dataSource={list} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Reason', 'Charges held', 'Last day']} opens={{ to: (h) => (h.scope === 'code' ? null : `${paths.charges}?tab=held&${h.scope}=${h.target}`) }} locale={{ emptyText: <Nothing title="No holds" action={add} /> }} columns={[
        { title: 'On hold', render: (_, h) => <span className="ls-name"><b>{h.target_label}</b><small>{SCOPES.find((s) => s.value === h.scope)?.label}</small></span> }, { title: 'Reason', render: (_, h) => [h.reason_label, h.note].filter(Boolean).join(': ') }, { title: 'Charges held', align: 'right', dataIndex: 'charges' }, { title: 'Amount', align: 'right', render: (_, h) => <Money value={h.amount} /> },
        { title: 'Last day', render: (_, h) => (h.until ? formatDate(h.until) : 'Until released') }, { title: 'Added', render: (_, h) => `${formatDate(h.created_at)}, ${h.by_name}` }, ...(canEdit ? [{ title: '', key: 'do', render: (_: unknown, h: GroupHold) => <Button size="small" onClick={() => setEnding(h)}>Release</Button> }] : []),
      ]} />
      {adding && <AddHold onClose={() => setAdding(false)} />}
      {ending && <FormDialog<{ reason: string }> title={`Release hold on ${ending.target_label}`} ok="Release" about={ending.charges ? `${count(ending.charges, 'charge')} will be checked again.` : undefined} onClose={() => setEnding(null)} onSave={async (v) => { const r = await act<{ charges: number; ready: number }>('release_group_holds', { ids: [ending.id], reason: v.reason.trim() }); message.success(`Hold released, ${r.ready} of ${count(r.charges, 'charge')} ready`); refresh(); }}><ReasonField /></FormDialog>}
    </>
  );
}
function AddHold({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  return (
    <FormDialog<{ scope: Scope; target: string; reason: string; note?: string; until?: string | null }> title="Add hold" ok="Add hold" about="All open and future charges in this group stay off claims until the hold is released." initial={{ scope: 'payer' }} onClose={onClose}
      onSave={async (v) => { const r = await act<{ held: number }>('place_group_hold', { scope: v.scope, target: v.target.trim(), reason: v.reason, note: v.note?.trim() || null, until: v.until || null }); message.success(`Hold added on ${count(r.held, 'charge')}`); refresh(); }}>
      {(form) => (
        <>
          <Form.Item name="scope" required label="Hold charges by"><Choose options={[...SCOPES]} onChange={() => form.setFieldsValue({ target: undefined as never })} /></Form.Item>
          <Form.Item noStyle dependencies={['scope']}>{() => { const scope = (form.getFieldValue('scope') ?? 'payer') as Scope; const name = SCOPES.find((s) => s.value === scope)!.label; return <Form.Item key={scope} name="target" label={name} rules={[required(name)]}>{scope === 'code' ? <Input maxLength={5} className="bl-mono" /> : scope === 'staff' ? <UserInput /> : <LookupInput object={scope} />}</Form.Item>; }}</Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><PicklistInput picklist="hold_reason" /></Form.Item>
          <Form.Item name="note" label="Waiting for"><Input maxLength={200} /></Form.Item>
          <Form.Item name="until" label="Last day, if known"><DateInput what="Last day, if known" min="today" /></Form.Item>
        </>
      )}
    </FormDialog>
  );
}

// ----- One staff member's month -----
interface Service { id: string; number: string; date: string; member: string; service_code: string | null; modifiers: string[]; units: number; minutes: number | null; status: string; note_id: string | null; note: string | null; missing: string[]; mismatches: string[]; note_corrected: boolean | null }
interface Review { month: string; people: Array<{ user_id: string; name: string; services: number; held: number; reviewed_at: string | null; reviewed_by: string | null }>; services: Service[]; review: { at: string; by: string } | null }
export function StaffReview() {
  const { can, meta } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const phone = usePhone(); const [month, setMonth] = useParam('month', thisMonth()); const [person, setPerson] = useParam('person', ''); const [finishing, setFinishing] = useState(false);
  const q = useQuery({ queryKey: ['billing', 'staff-review', month, person], queryFn: () => act<Review>('get_staff_service_review', { month, user_id: person || null }) }); const d = q.data; const me = d?.people.find((p) => p.user_id === person);
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the review" />;
  const flawed = (d?.services ?? []).filter((s) => s.missing.length || s.mismatches.length).length;
  return (
    <>
      <div className="ss-list-toolbar">
        <MonthPick value={month} onChange={setMonth} /><Select allowClear className="bl-filter" placeholder="Staff member" aria-label="Staff member" value={person || undefined} onChange={(v?: string) => setPerson(v ?? null)} showSearch={searchBox(d?.people.length ?? 0)} options={(d?.people ?? []).map((p) => ({ value: p.user_id, label: p.name }))} />
        <span className="ss-toolbar-spacer" />{person && d?.review && <span>Reviewed {formatDate(d.review.at)} by {d.review.by}</span>}{person && can('notes.cosign') && person !== meta.user.id && <Button type={d?.review ? 'default' : 'primary'} disabled={!d?.services.length} onClick={() => setFinishing(true)}>{d?.review ? 'Review again' : 'Finish review'}</Button>}
      </div>
      {!person ? (
        <DataTable scroll={{ x: 'max-content' }} rowKey="user_id" loading={q.isLoading} dataSource={d?.people ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Services', 'On hold', 'Review']} opens={{ run: (p) => setPerson(p.user_id) }} locale={{ emptyText: <Nothing title={`No services in ${monthWords(month)}`} /> }} columns={[
          { title: 'Staff member', render: (_, p) => <b>{p.name}</b> }, { title: 'Services', align: 'right', dataIndex: 'services' }, { title: 'On hold', align: 'right', dataIndex: 'held' }, { title: 'Review', render: (_, p) => (p.reviewed_at ? `${formatDate(p.reviewed_at)}, ${p.reviewed_by}` : <Status tone="none">Not reviewed</Status>) },
        ]} />
      ) : (
        <DataTable<Service> rowKey="id" loading={q.isLoading} dataSource={d?.services ?? []} pagination={{ pageSize: 100, hideOnSinglePage: true }} scroll={phone ? undefined : { x: 'max-content' }} cards={['Date', 'To review', 'Code']} opens={{ to: (s) => (s.note_id ? `/notes/${s.note_id}` : `${paths.charges}?tab=all&charge=${s.id}`) }} locale={{ emptyText: <Nothing title={`No services in ${monthWords(month)}`} /> }} columns={[
          { title: 'Member', render: (_, s) => <b>{s.member}</b> }, { title: 'Date', render: (_, s) => formatDate(s.date) }, { title: 'Code', render: (_, s) => <Service row={s} short /> }, { title: 'Units', align: 'right', dataIndex: 'units' }, { title: 'Minutes', align: 'right', dataIndex: 'minutes' }, { title: 'Note', render: (_, s) => s.note && <Link to={`/notes/${s.note_id}`}>{s.note}{s.note_corrected ? ' (corrected)' : ''}</Link> },
          { title: 'To review', render: (_, s) => { const all = [...s.missing, ...s.mismatches]; return all.length ? <span className="bl-needs">{all.join('. ')}</span> : null; } }, { title: 'Status', render: (_, s) => <PickTag list="line_status" value={s.status} /> },
        ]} />
      )}
      {finishing && <FormDialog<{ note?: string }> title={`Finish review of ${me?.name ?? ''}`} ok="Finish review" about={`${count(d?.services.length ?? 0, 'service')} in ${monthWords(month)}${flawed ? `, ${flawed} with items to review` : ''}.`} onClose={() => setFinishing(false)} onSave={async (v) => { await act('finish_staff_review', { month, user_id: person, note: v.note?.trim() || null }); message.success('Review finished'); refresh(); }}><Form.Item name="note" label="What was found"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={500} /></Form.Item></FormDialog>}
    </>
  );
}
