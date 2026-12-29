// One medication order as a document: what is to be given and how, for whom, why and by whose order, where it stands, what is
// stored for it and every dose recorded from it. Precedents: PointClickCare order view, Epic MAR order report.
import { Reasons } from './Reasons';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatClock, formatDate, formatDateTime, timesWhole } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { belongsTo } from '../../lib/belongs';
import { memberAddress } from '../../lib/member-places';
import { useWayBack, type WayBack } from '../../lib/way-back';
import { DataTable } from '../../platform/DataTable';
import { Band, Path, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Notice, Page, Panel, Status } from '../../ui/Page';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { OpenStep } from '../compliance/types';
import { DoseDetail } from './DoseDetail';
import { MedOrderDrawer } from './MedOrderDrawer';
import { line } from '../clinical/chart/kit';
import { About, allergyNotice, MedStatus, stepsOf, Trail, Unread, useFile } from './parts';
import { amountOf, labelOf, nameOf, type Dose, type MedOrderDetail } from './types';
import { OrRestricted } from '../../modules/security/RestrictedRecords';

const BACK = { to: '/medications?tab=orders', label: 'Medications' };

export function MedOrderPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['meds', 'order', id], queryFn: () => api<MedOrderDetail>(`/api/meds/orders/${id}`) });
  const { can } = useMeta(); const back = useWayBack(belongsTo(q.data?.record, can, 'med_order') ?? BACK);
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <OrRestricted object="med_order" id={id} status={q.error}><Unread what="Medication order" back={back} error={q.error} retry={() => void q.refetch()} /></OrRestricted>;
  return <OrderDocument key={q.data.record.id} d={q.data} back={back} />;
}

function OrderDocument({ d, back }: { d: MedOrderDetail; back: WayBack }) {
  const r = d.record; const { personName, option } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const file = useFile();
  const [changing, setChanging] = useState(false); const [seen, setSeen] = useState<Dose | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null);
  const status = String(r.status); const prn = r.schedule === 'prn';
  const holds = ((r.holds as Array<{ from: string; until: string | null; reason: string }> | null) ?? []).filter((h) => status === 'held' || (h.until ? new Date(h.until).getTime() : Infinity) > new Date(h.from).getTime());
  const hold = holds.at(-1); const day = (v: unknown) => String(v ?? '').slice(0, 10); const today = agencyToday();
  const paperLate = Boolean(r.signed_copy_due) && !r.signed_copy_on && day(r.signed_copy_due) < today && status !== 'cancelled';
  const authorized = !r.authorization_expires || day(r.authorization_expires) >= today; const open = ['unsigned', 'unchecked', 'active', 'held'].includes(status);
  const start = (s: OpenStep) => setDialog({ ...s, run: async (values) => { const done = await api<{ go?: string | null }>(`/api/meds/orders/${r.id}/steps/${s.key}`, { json: values }); void message.success(`${s.label}: saved`); /* The page shows the new status at once, not the one before the step. */ await client.invalidateQueries({ queryKey: ['meds'] }); if (done.go) navigate(done.go); } });
  const main = d.steps.find((s) => s.primary && !s.danger);
  const sensitive = useSensitiveTags('med_order', { id: String(r.id), memberId: r.member_id, tags: r.sensitive_tags });
  const menu = [
    ...(d.can_change ? [{ key: 'change', label: 'Change order', onClick: () => setChanging(true) }] : []), ...sensitive.items,
    ...d.steps.filter((s) => s !== main && !s.danger).map((s) => ({ key: s.key, label: s.label, onClick: () => start(s) })),
    ...d.steps.filter((s) => s !== main && s.danger).flatMap((s) => [{ type: 'divider' as const }, { key: s.key, label: s.label, danger: true, onClick: () => start(s) }]),
  ];
  const ended = ['completed', 'stopped', 'replaced', 'cancelled'].includes(status);
  const path = [
    { key: 'ordered', label: 'Ordered', done: true, note: formatDate(r.ordered_on) },
    r.origin === 'staff' ? { key: 'signed', label: 'Signed', done: Boolean(r.signed_at), note: r.signed_at ? formatDate(r.signed_at) : undefined } : null,
    r.checked_at || status === 'unchecked' || status === 'unsigned' ? { key: 'checked', label: 'Checked', done: Boolean(r.checked_at), note: r.checked_at ? formatDate(r.checked_at) : undefined } : null,
    { key: 'active', label: status === 'held' ? 'On hold' : 'Active', done: status === 'active' || (ended && status !== 'cancelled'), note: ['active', 'held'].includes(status) || ended ? formatDate(r.start_at) : undefined },
    { key: 'end', label: status === 'stopped' ? 'Stopped' : status === 'replaced' ? 'Replaced' : 'Completed', done: ended, note: r.stopped_at ? formatDate(r.stopped_at) : status === 'completed' ? formatDate(r.end_at) : undefined },
  ].filter((x) => x !== null);
  const at = status === 'active' ? -1 : path.findIndex((s) => !s.done);
  const next: ReactNode = main ? (main.key === 'sign' ? 'Read the order and sign it.' : main.key === 'check' ? 'A second person compares the order with its source.' : `${hold?.until ? `Until ${formatDateTime(hold.until)}` : 'Until someone resumes it'}. ${hold?.reason ? `${hold.reason.replace(/\.$/, '')}. ` : ''}No doses are due meanwhile.`) : null;
  const place = memberAddress(String(r.member_id), 'medicines'); const pass = `/medications?member=${String(r.member_id)}`;
  const title = main ? { sign: 'This order needs your signature', check: 'This order needs a second check', resume: 'The order is on hold' }[main.key] ?? main.label : status === 'unsigned' ? `Waiting for ${String(r.prescriber_name ?? 'the prescriber')} to sign` : status === 'unchecked' ? 'Waiting for a second person to check the order' : null;
  const words = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const unit = words('med_unit', r.dose_unit) ?? '';
  // What the name and the directions already say is not said a third time under them.
  const told = ` ${nameOf(r)} ${String(r.directions ?? '')} `.toLowerCase(); const fact = (label: string, v: string | null): [string, string] | false => Boolean(v) && !told.split(/[\s(),.;]+/).join(' ').includes(` ${v!.toLowerCase()} `) && [label, v!];
  const from = formatClock(r.start_at) === '12:00 AM' ? formatDate(r.start_at) : formatDateTime(r.start_at);
  return (
    <Page cards parts>
      <Head title={nameOf(r)} tab={`Medication order ${String(r.number)}`} status={<MedStatus list="med_order_status" value={r.status} />} back={back}
        about={<About id={String(r.member_id)} name={labelOf(r, 'member_id')} tab="medicines" asked={d.allergies.asked}><span>Medication order {String(r.number)}</span></About>}
        actions={<MoreActions items={menu} />} />
      <Notice of={[
        ...allergyNotice(d.allergies, String(r.member_id)), ...d.allergy_warnings.map((text) => ({ tone: 'warn' as const, title: text })),
        paperLate && { tone: 'bad', title: `The signed copy of this order was due ${formatDate(r.signed_copy_due)}.` },
        open && !authorized && { tone: 'bad', title: `The authorization for this medication ended ${formatDate(r.authorization_expires)}.` },
        (status === 'stopped' || status === 'cancelled') && Boolean(r.stop_reason) && { tone: 'info', title: status === 'stopped' ? 'Stopped' : 'Canceled', why: String(r.stop_reason) },
      ]} />
      {title && <Band calm={!main} mark={<Icon name={main?.key === 'sign' ? 'signature' : main?.key === 'check' ? 'group' : 'clock'} size={24} />} title={title} actions={main ? <Button type="primary" onClick={() => start(main)}>{main.label}</Button> : undefined}>{next}</Band>}
      {sensitive.dialog}
      <Columns side={<>
        {status !== 'cancelled' && <Panel title="Where it stands"><Path label="Steps of the order" items={path.map((s, i) => ({ key: s.key, title: s.label, note: s.note, state: s.done ? 'done' : i === at ? 'now' : 'todo' }))} /></Panel>}
        <Panel title="Linked records"><Rows label="Linked records" items={[
          ...(status === 'active' && d.gives ? [{ key: 'pass', icon: 'assessment' as const, tone: 'none' as const, title: 'Medication pass', note: 'Record a dose', to: pass }] : []),
          { key: 'list', icon: 'pill', tone: 'none', title: 'All medicines of the member', to: place },
          ...(d.replaces ? [{ key: 'old', icon: 'history' as const, tone: 'none' as const, title: `Replaces ${d.replaces.number}`, to: `/medications/orders/${d.replaces.id}` }] : []), ...(d.replaced_by ? [{ key: 'new', icon: 'next' as const, tone: 'none' as const, title: `Replaced by ${d.replaced_by.number}`, to: `/medications/orders/${d.replaced_by.id}` }] : []),
          ...d.supplies.map((x): RowItem => ({ key: x.id, icon: 'data', tone: 'none', title: `Stored medication ${x.number}`, note: line(`${amountOf(x.on_hand, words('med_unit', x.unit) ?? x.unit)} on hand`, x.expires_on && `expires ${formatDate(x.expires_on)}`), to: `/medications/stored/${x.id}` })),
        ]} /></Panel>
      </>}>
        <Panel title="Directions">
          <p className="mhl-lead">{timesWhole(r.directions)}</p>
          {Boolean(r.instructions) && <p>{String(r.instructions)}</p>}
          <Facts items={[
            ['Reason for the medication', String(r.indication ?? '') || <Status key="why" tone={open ? 'warn' : 'none'}>Not recorded</Status>], fact('Dose', amountOf(r.dose_amount, unit)), fact('Route', words('med_route', r.route)), fact('Strength', r.strength ? String(r.strength) : null),
            Boolean(r.units_per_dose) && Boolean(r.stock_unit) && fact('One dose from the container', amountOf(r.units_per_dose, words('med_unit', r.stock_unit) ?? '')), Boolean(r.med_class) && ['Medication class', words('med_class', r.med_class)], Boolean(r.controlled_schedule) && ['Controlled substance', words('med_schedule_class', r.controlled_schedule)],
            ['How it is given', words('med_method', r.method)], r.two_person === true && ['Second person checks each dose', 'Yes'], ((r.check_before as string[] | null) ?? []).length > 0 && ['Readings before the dose', (r.check_before as string[]).map((x) => words('med_vital', x)).join(', ')], Boolean(r.hold_when) && ['Hold the dose when', String(r.hold_when)],
            prn && Boolean(r.prn_symptoms) && ['Indicated symptoms', String(r.prn_symptoms)], prn && Boolean(r.prn_min_hours) && ['Hours between doses', String(Number(r.prn_min_hours))], prn && Boolean(r.prn_max_doses) && ['Maximum doses in 24 hours', String(Number(r.prn_max_doses))], prn && Boolean(r.prn_ability) && ['Member can request it', words('med_ability', r.prn_ability)], prn && Boolean(r.prn_stop_when) && ['When to stop and call the prescriber', String(r.prn_stop_when)],
            ['Program', labelOf(r, 'program_id')], Boolean(labelOf(r, 'episode_id')) && ['Episode', labelOf(r, 'episode_id')], ['Start', from], Boolean(r.end_at) && ['End', formatDateTime(r.end_at)],
            Boolean(labelOf(r, 'medication_id')) && ['Medication on the list', labelOf(r, 'medication_id')], Boolean(r.sensitive) && ['Restricted', 'Yes'], Boolean(r.notes) && ['Notes', String(r.notes)],
          ]} />
        </Panel>
        {d.continued.length > 0 && <Notice of={d.continued.map((m) => ({ tone: 'info' as const, title: m.text, why: `Reason for continuing: ${m.reason}` }))} />}
        {d.reasons.length > 0 && <Panel title="Warnings continued past"><Reasons of={d.reasons} /></Panel>}
        <Panel title="Order and signature">
          <Facts items={[
            ['Prescriber', String(r.prescriber_name ?? '')], Boolean(r.prescriber_phone) && ['Prescriber phone', String(r.prescriber_phone)], ['Order received', words('med_origin', r.origin)], ['Order date', formatDate(r.ordered_on)],
            r.origin === 'phone' && ['Read back to the prescriber', r.read_back ? 'Yes' : 'No'], Boolean(r.signed_copy_due) && ['Signed order due', formatDate(r.signed_copy_due)], Boolean(r.signed_copy_on) && ['Signed order received', formatDate(r.signed_copy_on)],
            Boolean(labelOf(r, 'document_id')) && ['Order on file', <Button key="f" type="link" className="md-link" onClick={() => file(`/api/documents/${String(r.document_id)}/content`)}>{labelOf(r, 'document_id')}</Button>],
            Boolean(r.authorization) && ['Authorization for a minor', words('med_authorization', r.authorization)], Boolean(r.authorization_on) && ['Authorization date', formatDate(r.authorization_on)], Boolean(r.authorization_expires) && ['Authorization expiration', formatDate(r.authorization_expires)],
            Boolean(labelOf(r, 'authorization_document_id')) && ['Authorization on file', <Button key="a" type="link" className="md-link" onClick={() => file(`/api/documents/${String(r.authorization_document_id)}/content`)}>{labelOf(r, 'authorization_document_id')}</Button>],
            Boolean(r.entered_by) && ['Entered by', personName(r.entered_by)], Boolean(r.signed_at) && ['Signed', [personName(r.signed_by), formatDateTime(r.signed_at)].filter(Boolean).join(' · ')], Boolean(r.checked_at) && ['Checked', [personName(r.checked_by), formatDateTime(r.checked_at)].filter(Boolean).join(' · ')],
            Boolean(r.stopped_at) && ['Stopped', formatDateTime(r.stopped_at)], Boolean(r.stop_reason) && ['Stop reason', String(r.stop_reason)],
          ]} />
        </Panel>
        <Panel title="Doses" count={d.doses.length || undefined}>
          {d.doses.length === 0 ? <p className="mhl-none">No doses recorded yet</p> : <DataTable<Dose> rowKey="id" dataSource={d.doses} opens={{ run: setSeen }} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Dose', 'Given by']} columns={[
            { title: 'Time', render: (_, x) => <b>{formatDateTime(x.at)}</b> },
            { title: 'Dose', render: (_, x) => (x.corrected ? <Status tone="bad">Entered in error</Status> : <MedStatus list="dose_outcome" value={x.outcome} />) },
            { title: 'Amount', render: (_, x) => (x.amount == null ? null : <span className={Number(x.amount) !== Number(r.dose_amount) ? 'md-bad' : undefined}>{x.dose}{Number(x.amount) !== Number(r.dose_amount) && `, ordered ${amountOf(r.dose_amount, unit)}`}</span>) },
            { title: 'Given by', dataIndex: 'given_by_name' },
            ...(prn ? [{ title: 'Symptoms', dataIndex: 'symptoms' }, { title: 'Effect', render: (_: unknown, x: Dose) => <MedStatus list="dose_effect" value={x.effect} /> }] : [{ title: 'Due', render: (_: unknown, x: Dose) => formatDateTime(x.due_at) }]),
            { title: 'Reason', dataIndex: 'reason' },
          ]} />}
        </Panel>
        <Trail object="med_order" id={r.id} label={String(r.number)} steps={stepsOf(r.steps)} />
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      {changing && <MedOrderDrawer member={{ id: String(r.member_id), name: labelOf(r, 'member_id') }} replaces={r} onClose={() => setChanging(false)} onSaved={(n) => { setChanging(false); navigate(`/medications/orders/${n.id}`); }} />}
      {seen && <DoseDetail dose={seen} order={r} canGive={d.gives} canManage={d.manages} onClose={() => setSeen(null)} />}
    </Page>
  );
}
