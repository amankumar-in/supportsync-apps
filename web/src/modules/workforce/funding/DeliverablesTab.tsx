// What the grant owes the funder: reports, targets and other duties with an owner and a due date. A report whose figures changed after it went out stays on top until the corrected figures are sent.
import { App, Button, Drawer, Form, Input } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Facts, MoreActions, Nothing, Notice, Section, Status } from '../../../ui/Page';
import { fundingPost, useFundingRefresh } from './data';
import { DeadlineTag, FormDialog, LoadError, Money, PickTag, RecordDialog, ReasonField, required, text, useDelete, usePickLabel } from './shared';

const FIELDS = ['title', 'type', 'due_date', 'assignee_id', 'recurrence', 'source_clause', 'target_value', 'current_value', 'value_as_of', 'measure_definition', 'details'];
interface Correction { at: string; why: string; old_amount: number; new_amount: number; old_total: number; new_total: number; old_services: number; new_services: number; sent_on?: string }
type Ask = 'complete' | 'extend' | 'waive' | 'reopen' | 'correct'; const isOpen = (r: RecordRow) => r.status === 'open';
/** The figures the report gave and the ones that hold now, over all changes that were not sent yet. */
const change = (r: RecordRow) => { const open = ((r.corrections as Correction[] | null) ?? []).filter((c) => !c.sent_on); const [first, last] = [open[0], open.at(-1)]; return first && last ? { open, was: first.old_total, now: last.new_total, wasServices: first.old_services, nowServices: last.new_services } : null; };

export function DeliverablesTab({ grantId, canEdit }: { grantId: string; canEdit: boolean }) {
  const { personName } = useMeta(); const [params, setParams] = useSearchParams(); const [show, setShow] = useState<'open' | 'done'>('open'); const [editing, setEditing] = useState<RecordRow | 'new' | null>(null); const [ask, setAsk] = useState<{ what: Ask; r: RecordRow } | null>(null);
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]); const list = useRecords('grant_deliverable', { filters, sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 300 }); const all = list.data?.records ?? [];
  const waits = (r: RecordRow) => isOpen(r) || r.needs_correction === true; const rows = all.filter((r) => (show === 'open' ? waits(r) : !waits(r))).sort((a, b) => Number(b.needs_correction === true) - Number(a.needs_correction === true)); const shown = all.find((r) => r.id === params.get('open'));
  const open = (id: string | null) => setParams((p) => { const next = new URLSearchParams(p); if (id) next.set('open', id); else next.delete('open'); return next; }, { replace: true });
  const add = canEdit && <Button onClick={() => setEditing('new')}>Add deliverable</Button>;
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load the deliverables" />;
  return (
    <Section title="Deliverables" extra={all.length > 0 && <span className="bl-row"><Choose<'open' | 'done'> label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: 'To do' }, { value: 'done', label: 'Done' }]} />{add}</span>}>
      <DataTable<RecordRow> opens={{ run: (r) => open(r.id) }} rowKey="id" loading={list.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={show === 'open' ? ['Due', 'Owner'] : ['Status', 'Delivered']} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Nothing title={all.length ? (show === 'open' ? 'Nothing left to do' : 'Nothing done yet') : 'No deliverables'} action={all.length ? undefined : add} /> }} columns={[
          { title: 'Deliverable', key: 't', render: (_, r) => <><b>{String(r.title)}</b><span className="bl-under"><Kind r={r} /></span></> },
          { title: 'Owner', key: 'o', render: (_, r) => (r.assignee_id ? personName(r.assignee_id) : 'Nobody') },
          ...(show === 'open' ? [{ title: 'Due', key: 'd', render: (_: unknown, r: RecordRow) => (r.needs_correction ? <Status tone="bad">Needs a correction</Status> : <DeadlineTag date={r.due_date as string} />) }]
            : [{ title: 'Status', key: 's', render: (_: unknown, r: RecordRow) => <PickTag list="grant_duty_status" value={r.status} /> }, { title: 'Delivered', key: 'e', render: (_: unknown, r: RecordRow) => formatDate(r.delivered_on) || 'Not delivered' }]),
        ]} />
      {shown && <Panel r={shown} canEdit={canEdit} onClose={() => open(null)} onEdit={() => setEditing(shown)} onAsk={(what) => setAsk({ what, r: shown })} />}
      {editing && <RecordDialog object="grant_deliverable" fields={FIELDS} addOnly={['due_date']} grantId={grantId} record={editing === 'new' ? null : editing} title={editing === 'new' ? 'Add deliverable' : 'Edit deliverable'} ok={editing === 'new' ? 'Add deliverable' : 'Save'} done={editing === 'new' ? 'Deliverable added' : 'Deliverable saved'} onClose={() => setEditing(null)} />}
      {ask && <Step {...ask} onClose={() => setAsk(null)} />}
    </Section>
  );
}
const Kind = ({ r }: { r: RecordRow }) => { const pick = usePickLabel(); return <>{[pick('grant_duty_type', r.type), r.recurrence && r.recurrence !== 'none' ? pick('grant_recurrence', r.recurrence).toLowerCase() : ''].filter(Boolean).join(', ')}</>; };

function Panel({ r, canEdit, onClose, onEdit, onAsk }: { r: RecordRow; canEdit: boolean; onClose: () => void; onEdit: () => void; onAsk: (what: Ask) => void }) {
  const { personName } = useMeta(); const remove = useDelete('grant_deliverable', 'deliverable'); const c = r.needs_correction ? change(r) : null; const open = isOpen(r);
  const main = !canEdit && !c ? null : c ? <Button type="primary" onClick={() => onAsk('correct')}>Record correction</Button> : open ? <Button type="primary" onClick={() => onAsk('complete')}>Complete</Button> : <Button onClick={() => onAsk('reopen')}>Reopen</Button>;
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="bl-phone-drawer" title={<span className="bl-row">{String(r.title)}{r.needs_correction ? <Status tone="bad">Needs a correction</Status> : <PickTag list="grant_duty_status" value={r.status} />}</span>} extra={canEdit && open && <MoreActions items={[{ key: 'e', label: 'Edit', onClick: onEdit }, { key: 'x', label: 'Change due date', onClick: () => onAsk('extend') }, { key: 'w', label: 'Waive', onClick: () => onAsk('waive') }, { key: 'd', label: 'Delete', danger: true, onClick: () => { onClose(); remove(r.id, String(r.title)); } }]} />} footer={main ? <div className="ss-drawer-footer">{main}</div> : null}>
      <Notice of={[c && { tone: 'bad', title: 'The report needs a correction', why: 'A service in it changed after it went to the funder. Send the corrected figures, and then record it here.' }]} />
      {c && <Section title="What changed"><Facts items={[['Charged to the grant', <span key="a">The report said <Money value={c.was} />, now <Money value={c.now} strong /></span>], ['Services', `The report said ${c.wasServices}, now ${c.nowServices}`], ...c.open.map((x, i): [string, string] => [i ? '' : 'Why', `${x.why} (${formatDate(x.at)})`])]} /></Section>}
      <Section title="Deliverable"><Facts items={[
        ['Type', <Kind key="k" r={r} />], ['Due', open ? <DeadlineTag key="d" date={r.due_date as string} /> : formatDate(r.due_date)], Boolean(r.original_due_date) && ['First due date', formatDate(r.original_due_date)], Boolean(r.extension_reason) && ['Why it moved', text(r.extension_reason)], Boolean(r.extension_approval) && ['Approved by the funder', text(r.extension_approval)], ['Owner', r.assignee_id ? personName(r.assignee_id) : 'Nobody'],
        Boolean(r.source_clause) && ['Where the award says so', text(r.source_clause)], Boolean(r.details) && ['Requirements', <span key="r" className="wf-fund-words">{text(r.details)}</span>], r.type === 'target' && ['Target', `${text(r.current_value, '0')} of ${text(r.target_value, 'no target')}`], Boolean(r.measure_definition) && ['How it is counted', text(r.measure_definition)],
      ]} /></Section>
      {!open && <Section title={r.status === 'waived' ? 'Waived' : 'Delivery'}><Facts items={r.status === 'waived' ? [['Reason', text(r.waived_reason)]] : [
        ['Delivered', [formatDate(r.delivered_on), r.delivery_method].filter(Boolean).join(', ')], ['Evidence', text(r.evidence)], ['Completed by', r.completed_by ? personName(r.completed_by) : 'Unknown'], Boolean(r.corrected_on) && ['Correction sent', [formatDate(r.corrected_on), r.correction_method].filter(Boolean).join(', ')],
      ]} /></Section>}
    </Drawer>
  );
}

interface Values { reason?: string; due_date?: string; approval?: string; evidence?: string; delivered_on?: string; delivery_method?: string; sent_on?: string; method?: string; note?: string }
const ASK: Record<Ask, { title: string; ok: string; done: string; danger?: boolean }> = {
  complete: { title: 'Complete deliverable', ok: 'Complete', done: 'Deliverable completed' }, extend: { title: 'Change due date', ok: 'Change due date', done: 'Due date changed' }, waive: { title: 'Waive deliverable', ok: 'Waive', done: 'Deliverable waived', danger: true },
  reopen: { title: 'Reopen deliverable', ok: 'Reopen', done: 'Deliverable reopened' }, correct: { title: 'Record correction', ok: 'Record correction', done: 'Correction recorded' },
};
function Step({ what, r, onClose }: { what: Ask; r: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useFundingRefresh(); const words = ASK[what]; const past = (d: dayjs.Dayjs) => d.isAfter(dayjs(agencyToday()), 'day'); const none = (v?: string) => v?.trim() || null;
  const save = async (v: Values) => {
    const body = what === 'complete' ? { evidence: none(v.evidence), delivered_on: v.delivered_on ?? null, delivery_method: none(v.delivery_method) } : what === 'extend' ? { due_date: v.due_date, reason: v.reason, approval: v.approval } : what === 'correct' ? { sent_on: v.sent_on, method: v.method, note: none(v.note) } : { reason: v.reason };
    await fundingPost(`/deliverables/${r.id}/${what === 'correct' ? 'correction' : what}`, body); message.success(words.done); refresh();
  };
  return (
    <FormDialog<Values> title={words.title} ok={words.ok} danger={words.danger} about={String(r.title)} initial={what === 'complete' ? { delivered_on: agencyToday() } : what === 'correct' ? { sent_on: agencyToday() } : {}} onClose={onClose} onSave={save}>
      {what === 'complete' && <><Form.Item name="delivered_on" label="Delivery date" rules={[required('Delivery date')]}><DateInput disabledDate={past} /></Form.Item><Form.Item name="delivery_method" label="Submission method"><Input maxLength={200} placeholder="Funder’s website, email or mail" /></Form.Item><ReasonField name="evidence" label="Evidence" optional /></>}
      {what === 'extend' && <><Form.Item name="due_date" label="New due date" rules={[required('New due date')]}><DateInput /></Form.Item><Form.Item name="approval" label="Approval of the funder" extra="Who approved it, and when." rules={[required('Approval of the funder')]}><Input maxLength={500} /></Form.Item><ReasonField /></>}
      {what === 'correct' && <><Form.Item name="sent_on" label="Date sent" rules={[required('Date sent')]}><DateInput disabledDate={past} /></Form.Item><Form.Item name="method" label="Submission method" rules={[required('Submission method')]}><Input maxLength={200} placeholder="Funder’s website, email or mail" /></Form.Item><ReasonField name="note" label="Note" optional /></>}
      {(what === 'waive' || what === 'reopen') && <ReasonField />}
    </FormDialog>
  );
}
