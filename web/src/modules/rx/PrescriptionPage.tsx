// One prescription as a record: how it stands, what is in the way, what was written, and the one next step. The prescriber
// approves and signs here; a controlled substance also asks for the code from their authenticator app.
import { historyItem, recordPath } from '../../platform/FieldValue';
import { AllergyLine } from '../meds/AllergyLine';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone, timesWhole } from '../../lib/format';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Band } from '../../ui/Cards';
import { allergyNotice } from '../meds/parts';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Panel } from '../../ui/Page';
import { MemberFacts } from '../members/Head';
import { RestrictedMatch } from '../security/RestrictedMatch';
import { amountWords, ReasonDialog, RxStatus } from './parts';
import { RxDrawer } from './RxDrawer';
import { act, problem, type Detail } from './types';
import '../../styles/rx.css';

type Open = 'approve' | 'edit' | 'return' | 'cancel' | 'fax' | 'pdmp' | 'favorite' | null;

export function PrescriptionPage() {
  const { id = '' } = useParams(); const { option, can } = useMeta(); const { message, modal } = App.useApp(); const [open, setOpen] = useState<Open>(null);
  const q = useQuery({ queryKey: ['rx', 'one', id], queryFn: () => act<Detail>('get_prescription', { prescription_id: id }) });
  const held = q.data; const who0 = held ? `${held.member.last_name}, ${held.member.first_name}` : null;
  const back = useWayBack(held && can('member.view') ? memberWay(held.member.id, who0, 'medicines') : { to: '/prescriptions', label: 'Prescriptions' });
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <Page cards parts><Head title="Prescription" back={back} /><Nothing title="This prescription could not be opened" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></Page>;
  const d = q.data; const r = d.record; const name = [r.name, r.strength].filter(Boolean).join(' '); const who = `${d.member.last_name}, ${d.member.first_name}`; const unit = option('med_unit', r.quantity_unit)?.label ?? '';
  const run = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); void message.success(done); await q.refetch(); } catch (e) { void message.error(problem(e)); } };
  const print = () => void download(`/api/rx/prescriptions/${id}/pdf`).catch((e: unknown) => message.error(problem(e)));
  const printed = () => modal.confirm({ title: 'Mark as printed', content: 'The prescriber signed the printed copy by hand and it was handed over.', okText: 'Mark printed', onOk: () => run(() => act('record_prescription_delivery', { prescription_id: id, method: 'print' }), 'Marked as printed') });
  // While the notice says it cannot be signed yet, no Approve button leads into a dialog that ends gray.
  const main = d.can.approve ? (d.blocked ? null : { label: 'Approve', run: () => setOpen('approve') }) : d.can.submit ? { label: 'Submit for approval', run: () => void run(() => act('submit_prescription', { prescription_id: id }), 'Submitted for approval') }
    : d.can.resend ? { label: 'Send again', run: () => void run(() => act('send_prescription_again', { prescription_id: id }), 'Sent again') } : d.can.deliver ? (r.route_chosen === 'fax' ? { label: 'Record fax', run: () => setOpen('fax') } : d.can.print ? { label: 'Print', run: print } : { label: 'Mark printed', run: printed }) : null;
  const menu = [
    ...(d.can.edit ? [{ key: 'edit', label: 'Edit prescription', onClick: () => setOpen('edit') }] : []),
    ...(d.can.return ? [{ key: 'return', label: 'Return to preparer', onClick: () => setOpen('return') }] : []),
    ...(d.can.print && main?.label !== 'Print' ? [{ key: 'print', label: 'Print', onClick: print }] : []),
    ...(d.can.deliver && main?.label !== 'Record fax' ? [{ key: 'fax', label: 'Record fax', onClick: () => setOpen('fax') }] : []),
    ...(d.can.deliver && main?.label !== 'Mark printed' ? [{ key: 'printed', label: 'Mark printed', onClick: printed }] : []),
    ...(d.on && (can('rx.prepare') || can('rx.manage')) ? [{ key: 'favorite', label: 'Save as favorite', onClick: () => setOpen('favorite') }] : []),
    historyItem('prescription', r.id),
    ...(d.can.cancel ? [{ type: 'divider' as const }, { key: 'cancel', label: 'Cancel prescription', danger: true, onClick: () => setOpen('cancel') }] : []),
  ];
  // How it stands and whose step is next, in one line each.
  const STAND: Record<string, [string, string]> = {
    draft: ['This prescription is a draft', d.can.submit ? `${d.prescriber} approves it after you send it.` : 'Whoever prepared it sends it for approval.'], pending: d.can.approve ? ['This prescription needs your approval', d.blocked ? 'What is in the way stands above.' : 'Read it, and choose how it goes to the pharmacy.'] : [`Waiting for ${d.prescriber} to approve`, ''],
    signed: ['Not at the pharmacy yet', 'The prescriber signs the printed copy by hand before it is handed over or faxed.'], error: ['The pharmacy did not receive it', String(r.transmission_error ?? '')],
  };
  const stand = STAND[String(r.status)] ?? ['The prescription is done', [d.pharmacy?.name, r.sent_at ? formatDateTime(r.sent_at) : null].filter(Boolean).join(', ') || 'It is on the medicine list of the member.'];
  const controlled = Boolean(r.controlled_schedule); const waiting = r.status === 'draft' || r.status === 'pending';
  return (
    <Page cards parts>
      <Head title={name} tab="Prescription" back={back} status={<RxStatus value={r.status} />} about={<span className="pg-who"><Link to={`/o/member/${d.member.id}?tab=medicines`}>{who}</Link><MemberFacts id={d.member.id} asked={!waiting || d.allergies.asked} /></span>}
        actions={<MoreActions items={menu} />} />
      <Notice of={[
        ...(waiting ? allergyNotice(d.allergies, d.member.id) : []), d.blocked && { tone: 'bad', title: 'This prescription cannot be signed yet', why: d.blocked, action: can('workforce.manage') ? <Link to="/workforce/credentials"><Button size="small">Open credentials</Button></Link> : undefined },
        // One reason given for several warnings is said once, under the last of them.
        ...d.warnings.map((w, i, all) => ({ tone: (waiting ? 'warn' : 'info') as 'warn' | 'info', title: w.severity ? `${w.text.replace(/\.$/, '')} · ${w.severity}` : w.text, why: (w.reason ?? r.override_reason) && !all.slice(i + 1).some((x) => String(x.reason ?? r.override_reason) === String(w.reason ?? r.override_reason)) ? `Reason for continuing: ${String(w.reason ?? r.override_reason)}` : undefined, action: w.match_id ? <RestrictedMatch id={w.match_id} /> : w.about ? <Link to={w.about.object === 'med_order' ? `/medications/orders/${w.about.id}` : recordPath(w.about.object, w.about.id)}>Open {w.about.object === 'med_order' ? 'the order' : w.about.object === 'prescription' ? 'the prescription' : 'the medication'}</Link> : undefined })),
        Boolean(r.return_reason) && { tone: 'warn', title: 'Returned', why: String(r.return_reason) },
        r.status === 'cancelled' && { tone: 'info', title: 'Canceled', why: String(r.cancel_reason ?? '') },
      ]} />
      {!['cancelled'].includes(String(r.status)) && <Band calm={!main} mark={<Icon name={main ? 'signature' : waiting || r.status === 'signed' ? 'clock' : r.status === 'error' ? 'error' : 'ok'} size={24} className={!main && !waiting && !['signed', 'error'].includes(String(r.status)) ? 'is-good' : undefined} />} title={stand[0]} actions={main ? <Button type="primary" onClick={main.run}>{main.label}</Button> : undefined}>{stand[1] || null}</Band>}
      <Columns side={<>
        <Panel title="Pharmacy" extra={!d.pharmacy && d.can.edit ? <span className="pg-line-do"><Button onClick={() => setOpen('edit')}>Add pharmacy</Button></span> : undefined}>{d.pharmacy ? <Facts items={[['Name', d.pharmacy.name], ['Address', [d.pharmacy.street, d.pharmacy.city, d.pharmacy.state, d.pharmacy.zip].filter(Boolean).join(', ')], d.pharmacy.phone && ['Phone', formatPhone(d.pharmacy.phone)], d.pharmacy.fax && ['Fax', formatPhone(d.pharmacy.fax)]]} /> : <Typography.Text type="secondary">No pharmacy</Typography.Text>}</Panel>
        {controlled && <Panel title={d.pdmp_name || 'Prescription monitoring database'} extra={d.pdmp_url ? <a href={d.pdmp_url} target="_blank" rel="noreferrer noopener">Open database</a> : undefined}>
          {r.pdmp_checked_at ? <Facts items={[['Checked by', d.pdmp_checked_by], ['Date and time', formatDateTime(r.pdmp_checked_at)], Boolean(r.pdmp_note) && ['Note', String(r.pdmp_note)]]} /> : <Typography.Paragraph type="secondary">Not checked</Typography.Paragraph>}
          {d.can.pdmp && <Button data-saves onClick={() => setOpen('pdmp')}>Record check</Button>}
        </Panel>}
      </>}>
        <Panel title="Prescription">
          <Facts items={[
            ['Directions', timesWhole(r.directions)], ['Quantity', amountWords(Number(r.quantity), unit)], ['Days’ supply', String(Number(r.days_supply))], ['Refills', String(Number(r.refills))],
            Boolean(r.daw) && ['Dispense as written', 'Yes'], Boolean(r.earliest_fill_on) && ['Earliest fill date', formatDate(r.earliest_fill_on)], Boolean(r.indication) && ['Reason for the medication', String(r.indication)],
            Boolean(r.pharmacy_note) && ['Note to the pharmacist', String(r.pharmacy_note)], Boolean(r.ingredients) && ['Ingredients', String(r.ingredients)], controlled && ['Controlled substance', option('med_schedule_class', r.controlled_schedule)?.label],
            Boolean(r.weight_lb) && ['Weight used', `${Number(r.weight_lb)} lb, ${formatDate(r.weight_on)}`], Boolean(r.sensitive) && ['Restricted', 'Yes'],
          ]} />
        </Panel>
        <Panel title="Prescriber">
          <Facts items={[
            ['Prescriber', d.prescriber], Boolean(d.prepared_by) && ['Prepared by', d.prepared_by], Boolean(d.location) && ['Prescribing location', d.location],
            Boolean(r.approved_at) && ['Approved', `${d.approved_by} · ${formatDateTime(r.approved_at)}`], Boolean(r.dea_number) && ['DEA number used', String(r.dea_number)],
            Boolean(r.route_chosen) && ['Sent by', option('rx_route_chosen', r.route_chosen)?.label], Boolean(r.sent_at) && ['Sent on', formatDateTime(r.sent_at)], Boolean(r.sent_to) && ['Sent to', String(r.sent_to)], ['Number', String(r.number)],
            Boolean(d.replaces) && ['Replaces', <Link key="r" to={`/prescriptions/${d.replaces?.id}`}>{d.replaces?.number}</Link>], Boolean(d.request) && ['Pharmacy request', d.request?.number],
          ]} />
        </Panel>
        {d.series.length > 1 && <Panel title="Prescribed together">
          <DataTable rowKey="id" dataSource={d.series} opens={{ to: (x) => (x.id === id ? null : `/prescriptions/${x.id}`) }} pagination={false} columns={[{ title: 'Number', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Earliest fill date', render: (_, x) => formatDate(x.earliest_fill_on) }, { title: 'Status', render: (_, x) => <RxStatus value={x.status} /> }]} />
        </Panel>}
        <Panel title="History">
          <DataTable rowKey="id" dataSource={d.events} opens={null} pagination={false} locale={{ emptyText: 'No history' }} columns={[{ title: 'Event', render: (_, x) => <strong>{x.label}</strong> }, { title: 'Details', dataIndex: 'detail' }, { title: 'Staff', dataIndex: 'user_name' }, { title: 'Date and time', render: (_, x) => formatDateTime(x.at) }]} />
        </Panel>
      </Columns>
      {open === 'edit' && <RxDrawer record={r} member={{ id: d.member.id, name: who }} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void q.refetch(); }} />}
      {open === 'approve' && <ApproveDialog d={d} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void q.refetch(); }} />}
      {open === 'return' && <ReasonDialog title="Return to preparer" ok="Return to preparer" onClose={() => setOpen(null)} run={async (v) => { await act('return_prescription', { prescription_id: id, reason: v.reason }); await q.refetch(); }} />}
      {open === 'cancel' && <ReasonDialog title="Cancel prescription" ok="Cancel prescription" keep="Keep prescription" danger label="Cancellation reason" onClose={() => setOpen(null)} run={async (v) => { await act('cancel_prescription', { prescription_id: id, reason: v.reason, stop_on_list: v.stop_on_list === true }); await q.refetch(); }}
        extra={r.approved_at ? <Form.Item name="stop_on_list" valuePropName="checked"><Checkbox>Also stop it on the medication list</Checkbox></Form.Item> : undefined} />}
      {open === 'pdmp' && <NoteDialog title="Record check" ok="Record check" label="Note" onClose={() => setOpen(null)} run={async (v) => { await act('record_pdmp_check', { prescription_id: id, note: v.value }); await q.refetch(); }} />}
      {open === 'fax' && <NoteDialog title="Record fax" ok="Record fax" label="Fax number" required initial={d.pharmacy?.fax ?? undefined} onClose={() => setOpen(null)} run={async (v) => { await act('record_prescription_delivery', { prescription_id: id, method: 'fax', to: v.value }); await q.refetch(); }} />}
      {open === 'favorite' && <FavoriteDialog shared={can('rx.manage')} initial={name} onClose={() => setOpen(null)} run={async (v) => { await act('save_prescription_favorite', { prescription_id: id, ...v }); void message.success('Favorite saved'); }} />}
    </Page>
  );
}

function ApproveDialog({ d, onClose, onDone }: { d: Detail; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null); const r = d.record; const controlled = Boolean(r.controlled_schedule);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setFailed(null);
    try { await api(`/api/rx/prescriptions/${r.id}/approve`, { json: v }); void message.success('Approved'); onDone(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open width={480} title="Approve prescription" okText="Approve" okButtonProps={{ loading: busy, disabled: Boolean(d.blocked) }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <p className="rx-sig"><strong>{[r.name, r.strength].filter(Boolean).join(' ')}</strong><br />{String(r.directions ?? '')}</p>
      <div className="md-line"><AllergyLine a={d.allergies} memberId={d.member.id} away /></div>
      {d.warnings.length > 0 && <Notice of={d.warnings.map((w) => ({ tone: 'warn' as const, title: w.severity ? `${w.text.replace(/\.$/, '')} · ${w.severity}` : w.text }))} />}
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Form.Item name="route" label="Send by" rules={[{ required: true, message: 'Send by is required.' }]}><Choose options={[{ value: 'electronic', label: 'Electronic', disabled: !d.network_connected || !d.pharmacy, note: !d.network_connected ? 'Not connected' : !d.pharmacy ? 'No pharmacy' : undefined }, { value: 'print', label: 'Print' }, { value: 'fax', label: 'Fax', disabled: !d.pharmacy?.fax, note: d.pharmacy?.fax ? undefined : 'No pharmacy fax number' }, { value: 'chart', label: 'Add to chart without sending' }]} /></Form.Item>
        {!d.network_connected && <p className="rx-unchecked"><Icon name="info" />Drug interactions, conditions and dose range are not checked here.</p>}
        {d.warnings.length > 0 && <Form.Item name="override_reason" label="Reason for continuing" rules={[{ required: true, message: 'Reason for continuing is required.' }]}><Input maxLength={500} /></Form.Item>}
        {controlled && <Form.Item name="code" label="Authenticator code" rules={[{ required: true, message: 'Authenticator code is required.' }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} /></Form.Item>}
        {failed && <Typography.Paragraph type="danger" role="alert">{failed}</Typography.Paragraph>}
      </Form>
    </Modal>
  );
}

function NoteDialog({ title, ok, label, required, initial, onClose, run }: { title: string; ok: string; label: string; required?: boolean; initial?: string; onClose: () => void; run: (v: { value: string }) => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const save = async (v: { value: string }) => { setBusy(true); setFailed(null); try { await run(v); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ value: initial }} onFinish={(v) => void save(v as { value: string })}>
        <Form.Item name="value" label={label} validateStatus={failed ? 'error' : undefined} help={failed ?? undefined} rules={required ? [{ required: true, message: `${label} is required.` }] : []}><Input maxLength={160} /></Form.Item>
      </Form>
    </Modal>
  );
}

function FavoriteDialog({ shared, initial, onClose, run }: { shared: boolean; initial: string; onClose: () => void; run: (v: Record<string, unknown>) => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await run(v); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Save as favorite" okText="Save favorite" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: initial }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Form.Item name="name" label="Name" validateStatus={failed ? 'error' : undefined} help={failed ?? undefined} rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
        {shared && <><Form.Item name="set_name" label="Order set"><Input maxLength={120} /></Form.Item><Form.Item name="shared" valuePropName="checked"><Checkbox>Share with the agency</Checkbox></Form.Item></>}
      </Form>
    </Modal>
  );
}
