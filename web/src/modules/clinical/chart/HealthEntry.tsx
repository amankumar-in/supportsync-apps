// One line of the health record, opened: its facts, what was done with it and how it changed, and the steps from here. Precedents: the detail pane of a
// medication or problem in Epic (facts, history, "Discontinue"), athenahealth's problem detail.
import { Reasons, type Reason } from '../../meds/Reasons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Modal, Radio, Select, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { FieldValue } from '../../../platform/FieldValue';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, MoreActions, Side } from '../../../ui/Page';
import { Said } from '../../../ui/ListBar';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { LoadError } from '../shared';
import { Mark } from './kit';

export type EntryKind = 'medication' | 'diagnosis' | 'allergy';
interface Change { at: string; by: string | null; action: string; summary: string | null; reason: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }
interface Linked { id: string; number: string; status: string; on: string | null }
interface Entry { record: RecordRow; changes: Change[]; continued: Reason[]; prescriptions: Linked[]; orders: Linked[] }

const SHOWN: Record<EntryKind, string[]> = {
  medication: ['dose', 'route', 'frequency', 'as_needed', 'indication', 'obtained', 'prescriber', 'pharmacy', 'start_date', 'stop_date', 'stop_reason', 'adherence', 'source', 'last_verified_on', 'controlled', 'injection_every_days', 'injection_last_on', 'injection_next_on', 'rxnorm_code', 'notes'],
  diagnosis: ['code', 'snomed_code', 'kind', 'rank', 'onset_date', 'diagnosed_on', 'resolved_date', 'diagnosed_by', 'source', 'notes'],
  allergy: ['type', 'reaction', 'severity', 'onset_date', 'source', 'notes'],
};
const NAME: Record<EntryKind, string> = { medication: 'name', diagnosis: 'description', allergy: 'allergen' };
const STATUS: Record<EntryKind, string> = { medication: 'med_status', diagnosis: 'diagnosis_status', allergy: 'allergy_status' };
const has = (v: unknown) => v !== null && v !== undefined && v !== '' && v !== false;

export function HealthEntry({ kind, id, onClose, onEdit, onChanged, menu = [], main }: { kind: EntryKind; id: string; onClose: () => void; onEdit: (r: RecordRow) => void; onChanged: () => void; menu?: NonNullable<Parameters<typeof MoreActions>[0]['items']>; main?: (r: RecordRow) => ReactNode }) {
  const { can, field } = useMeta(); const q = useQuery({ queryKey: ['clinical', 'health-entry', kind, id], queryFn: () => act<Entry>('get_health_entry_history', { object: kind, id }) }); const r = q.data?.record; const [teaching, setTeaching] = useState(false);
  const facts = r ? SHOWN[kind].flatMap((key): Array<[ReactNode, ReactNode]> => { const f = field(kind, key); return f && has(r[key]) ? [[key === 'code' ? <Said words="The international code for this condition (ICD-10). Claims and other clinics use it.">Code</Said> : f.label, <FieldValue key={key} field={f} record={r} />]] : []; }) : [];
  const words = (key: string, v: unknown): ReactNode => { const f = field(kind, key); return !has(v) ? 'empty' : f ? <FieldValue field={f} record={{ [key]: v, id } as unknown as RecordRow} compact /> : String(v); };
  return (
    <Drawer open size={520} onClose={onClose} title={r ? <span className="hr-title">{String(r[NAME[kind]] ?? '')}<Mark list={STATUS[kind]} value={r.status} /></span> : ' '}
      footer={r && <div className="hr-foot"><MoreActions items={[...(kind !== 'allergy' ? [{ key: 'edu', label: 'Education material', onClick: () => setTeaching(true) }] : []), ...menu]} /><span>{can(`${kind}.edit`) && <>{main?.(r)}<Button type="primary" onClick={() => onEdit(r)}>Edit</Button></>}</span></div>}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !q.data || !r ? <Skeleton active /> : (
        <>
          <Facts items={facts} />
          {([['Prescriptions', q.data.prescriptions, '/prescriptions/', 'rx_status'], ['Orders for giving it', q.data.orders, '/medications/orders/', 'med_order_status']] as const).map(([title, rows, to, list]) => rows.length > 0 && <Side key={title} title={title}><ul className="hr-list">{rows.map((x) => <li key={x.id}><Link to={`${to}${x.id}`}>{x.number}</Link><Mark list={list} value={x.status} /><span>{formatDate(x.on)}</span></li>)}</ul></Side>)}
          {q.data.continued.length > 0 && <Side title="Warnings continued past"><Reasons of={q.data.continued} /></Side>}
          <Side title="History">
            <ol className="hr-history">{q.data.changes.map((c, i) => {
              const parts = Object.entries(c.changes ?? {}).filter(([k, v]) => field(kind, k) && (has(v?.from) || has(v?.to))); const first = c.action === 'create';
              return <li key={i}><p><b>{first ? 'Added' : c.summary && !parts.length ? c.summary : c.reason ?? 'Changed'}</b></p>{!first && parts.map(([k, v]) => <p key={k}>{field(kind, k)!.label}: {words(k, v.from)} to {words(k, v.to)}</p>)}<small>{[c.by, formatDateTime(c.at)].filter(Boolean).join(', ')}</small></li>;
            })}</ol>
          </Side>
        </>
      )}
      {teaching && kind !== 'allergy' && <Education kind={kind} id={id} onClose={() => { setTeaching(false); void q.refetch(); onChanged(); }} />}
    </Drawer>
  );
}

/** Off the list with its reason; the reason stands in the history of the medication. */
export function StopMedication({ med, onClose, onDone }: { med: RecordRow; onClose: () => void; onDone: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm<{ reason: string; comment?: string; stopped_on: string }>(); const [busy, setBusy] = useState(false); const reason = Form.useWatch('reason', form);
  const options = (picklist('med_stop_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: { reason: string; comment?: string; stopped_on: string }) => { setBusy(true); try { await act('discontinue_medication', { medication_id: med.id, ...v }); void message.success('Medicine stopped'); onDone(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={`Stop ${String(med.name)}`} okText="Stop medicine" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ stopped_on: agencyToday() }} onFinish={(v) => void save(v)}>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select showSearch={searchBox(options.length)} options={options} /></Form.Item>
        <Form.Item name="stopped_on" label="Stop date" rules={[{ required: true, message: 'Stop date is required.' }]}><DateInput what="Stop date" max="today" /></Form.Item>
        <Form.Item name="comment" label="Comment" rules={reason === 'other' ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea rows={2} maxLength={400} /></Form.Item>
      </Form>
    </Modal>
  );
}

/** The parts of the record where "there is none" is an answer that is written down, with who asked and when. */
export type AskedPart = 'problems' | 'labs' | 'immunizations' | 'procedure' | 'family' | 'social' | 'stays';

// One way to answer everywhere: a part with no answer is “Not asked yet” with Add. Add offers “there is none” first, saved as said by the member unless another is chosen, or the entry itself.
// Asked and none is an answer of its own: an empty list alone does not say that somebody asked.
export type AnswerKind = 'medications' | 'allergies' | AskedPart;
const ANSWERS: Record<AnswerKind, { title: string; none: string; add: string }> = {
  allergies: { title: 'Allergies', none: 'No known allergies', add: 'Add an allergy' }, medications: { title: 'Medicines', none: 'Takes no medicine', add: 'Add a medicine' },
  problems: { title: 'Conditions', none: 'No health conditions', add: 'Add a condition' }, stays: { title: 'Hospital stays', none: 'No hospital stays', add: 'Add a hospital stay' },
  immunizations: { title: 'Vaccines', none: 'No vaccines', add: 'Add a vaccine' }, labs: { title: 'Test results', none: 'No test results', add: 'Add a result' },
  procedure: { title: 'Surgeries and procedures', none: 'No past surgeries', add: 'Add a surgery or procedure' }, family: { title: 'Family history', none: 'No family history', add: 'Add family history' },
  social: { title: 'Social history', none: 'No social history', add: 'Add social history' },
};
export const noneWords = (kind: AnswerKind) => ANSWERS[kind].none;

export function AnswerDialog({ kind, memberId, said, mayNone = true, onAdd, onClose, onDone }: { kind: AnswerKind; memberId: string; /** The answer “there is none” that is on file, to change or take back. */ said?: { source: string }; mayNone?: boolean; onAdd?: () => void; onClose: () => void; onDone: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [source, setSource] = useState(said?.source ?? 'member'); const [busy, setBusy] = useState(false); const words = ANSWERS[kind];
  const run = async (name: string, more: Record<string, string>, done: string) => { setBusy(true); try { await act(name, { member_id: memberId, ...more }); void message.success(done); onDone(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  const none = () => (kind === 'medications' || kind === 'allergies' ? run(kind === 'medications' ? 'record_no_medications' : 'record_no_known_allergies', { source }, 'Recorded') : run('record_none_reported', { section: kind, source }, 'Recorded'));
  return (
    <Modal open title={words.title} footer={null} onCancel={onClose} destroyOnHidden>
      <div className="ss-answers l-grid l-g12">
        {mayNone && <label className="l-flex l-mid l-g8 l-quiet">Who said so<Select className="l-grow" aria-label="Who said so" value={source} onChange={setSource} options={(picklist('med_source')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></label>}
        {mayNone && <Button data-saves size="large" block loading={busy} onClick={() => void none()}>{words.none}</Button>}
        {onAdd && <Button type="primary" size="large" block icon={<Icon name="plus" />} onClick={() => { onClose(); onAdd(); }}>{words.add}</Button>}
        {said && kind !== 'medications' && kind !== 'allergies' && <Button type="text" data-saves disabled={busy} onClick={() => void run('withdraw_none_reported', { section: kind }, 'Back to not asked')}>Not asked after all</Button>}
      </div>
    </Modal>
  );
}

// ----- Material for the member -----
interface Material { language: string; own: Array<{ id: string; title: string; language: string; document_id: string | null; link: string | null; reviewed_on: string; reviewer: string | null; theirs: boolean }>; library: Array<{ language: string; url: string; theirs: boolean }> }
function Education({ kind, id, onClose }: { kind: 'medication' | 'diagnosis'; id: string; onClose: () => void }) {
  const { option, can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const q = useQuery({ queryKey: ['clinical', 'education', kind, id], queryFn: () => act<Material>('list_education_material', { object: kind, id }) }); const [given, setGiven] = useState<{ title: string; language: string } | null>(null); const [how, setHow] = useState<'printed' | 'shown' | 'sent'>('printed');
  const word = (l: string) => option('language', l)?.label ?? l; const d = q.data;
  const save = async () => { try { await act('record_education_given', { object: kind, id, ...given, how }); void message.success('Recorded in the history'); await client.invalidateQueries({ queryKey: ['clinical', 'health-entry', kind, id] }); onClose(); } catch (e) { void message.error(errorText(e)); } };
  const line = (key: string, title: string, language: string, to: string, detail: string) => (
    <li key={key}><div><a href={to} target="_blank" rel="noreferrer">{title}<Icon name="link" size={12} /></a><span>{detail}</span></div>{can(`${kind}.edit`) && <Button data-saves size="small" onClick={() => setGiven({ title, language })}>Record as given</Button>}</li>
  );
  return (
    <Modal open title={given ? 'Record material given' : 'Education material'} onCancel={given ? () => setGiven(null) : onClose} footer={given ? undefined : null} okText="Record" onOk={() => void save()} destroyOnHidden>
      {given ? <><p><b>{given.title}</b>, {word(given.language)}</p><Radio.Group value={how} onChange={(e) => setHow(e.target.value)} options={[{ value: 'printed', label: 'Given on paper' }, { value: 'shown', label: 'Reviewed together' }, { value: 'sent', label: 'Sent to the member' }]} /></>
        : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !d ? <Skeleton active /> : (
          <>
            <p>The member reads {word(d.language)}.{!d.own.some((m) => m.theirs) && !d.library.some((m) => m.theirs) && ' There is no reviewed material in that language.'}</p>
            <ul className="hr-material">
              {d.own.map((m) => line(m.id, m.title, m.language, m.document_id ? `/documents?doc=${m.document_id}` : m.link!, `${word(m.language)}, reviewed ${formatDate(m.reviewed_on)}${m.reviewer ? ` by ${m.reviewer}` : ''}`))}
              {d.library.map((m) => line(m.language, 'MedlinePlus, National Library of Medicine', m.language, m.url, `${word(m.language)}. Opens in a new window, where it can be printed or saved.`))}
            </ul>
            {!d.own.length && !d.library.length && <p>Add {kind === 'diagnosis' ? 'the ICD-10 code' : 'the RxNorm code'} to find material.</p>}
          </>
        )}
    </Modal>
  );
}
