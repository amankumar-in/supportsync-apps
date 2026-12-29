// One staff file: the one thing to do now, then what stands in it by kind. The same page for the person ("My file"), the direct supervisor and HR; the server decides what each reads.
// Precedents: the compliance documents of Deel (missing, in review, on file, with one act per line) and the Documents tab of a BambooHR profile.
import { Button, Form, Input, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { RecordForm } from '../../../platform/RecordForm';
import { Band, Quiet, Rows, type RowItem } from '../../../ui/Cards';
import { Fold, Nothing, Section } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';
import { usePick } from '../people/helpers';
import { useWorkforceRefresh } from '../people/shared';
import { AddItem, wantedOf, type Wanted } from './AddItem';
import { ItemPanel } from './ItemPanel';
import { HR_RECORDS, isLate, stepOf, type FileItem, type Screenings, type StaffFileData } from './model';

type Adding = { object: 'staff_credential' | 'staff_document' | 'staff_emergency_contact'; defaults: Record<string, unknown> };
const LIST: Record<string, string> = { oig: 'oig_leie', sam: 'sam', medi_cal: 'medi_cal_suspended' };

export function StaffFile({ file: f, screenings = [] }: { file: StaffFileData; /** The checks of somebody whose role needs no clearance: they stand here all the same. */ screenings?: Screenings }) {
  const { can } = useMeta(); const pick = usePick(); const navigate = useNavigate(); const refresh = useWorkforceRefresh(); const id = f.person.user_id; const worker = f.reader === 'worker'; const hr = f.reader === 'hr';
  const [mine, setMine] = useState<Wanted | true | null>(null); const [adding, setAdding] = useState<Adding | null>(null); const [open, setOpen] = useState<FileItem | null>(null); const [editing, setEditing] = useState<FileItem | null>(null);
  // Asked for from a list elsewhere (?add=tb_test): the form opens with that type, once.
  const [params, setParams] = useSearchParams(); const asked = params.get('add'); const mayAdd = f.may.add;
  useEffect(() => { if (!asked || !mayAdd) return; if (worker) setMine({ kind: 'credential', type: asked }); else setAdding({ object: 'staff_credential', defaults: { subject: 'staff', user_id: id, type: asked } }); setParams((now) => { const next = new URLSearchParams(now); next.delete('add'); return next; }, { replace: true }); }, [asked, mayAdd, worker, id, setParams]);

  const training = worker ? '/workforce/training' : `/workforce/training?person=${id}`;
  /** What a press on an item does for this reader, or nothing. */
  const press = (i: FileItem): (() => void) | null => {
    if (i.kind === 'training') return () => void navigate(training);
    if (i.kind === 'contact') return worker || hr ? () => setAdding({ object: 'staff_emergency_contact', defaults: { user_id: id, is_primary: true } }) : null;
    if (i.kind === 'check') return hr ? () => void navigate(`/workforce/credentials?tab=screening&person=${encodeURIComponent(id)}${LIST[i.type ?? ''] ? `&list=${LIST[i.type!]}` : ''}`) : null;
    if (worker && (!i.id || i.state !== 'waiting' && i.move === 'worker' && i.state !== 'returned')) return HR_RECORDS.includes(i.type ?? '') ? null : () => setMine(wantedOf(i) ?? true);
    if (i.id && (worker || hr)) return hr && f.guided && i.kind === 'credential' ? () => void navigate(`/workforce/credentials?credential=${i.id}`) : () => setOpen(i);
    if (hr) return () => setAdding({ object: 'staff_credential', defaults: { subject: 'staff', user_id: id, ...(i.type ? { type: i.type, name: pick('wf_credential_type', i.type) } : {}) } });
    return i.id && i.kind === 'credential' && can('staff_credential.view') ? () => void navigate(`/o/staff_credential/${i.id}`) : null;
  };
  const row = (i: FileItem): RowItem => ({ key: i.key, title: i.title, note: i.override ? `Allowed until ${formatDate(i.override.until)} by ${i.override.by}` : i.state === 'returned' && i.words !== 'Sent back' ? i.words.replace(/^Sent back: /, '') : undefined, end: i.state === 'returned' ? 'Sent back' : i.words, late: isLate(i), onClick: press(i) ?? undefined });
  const checks = f.items.filter((i) => i.kind === 'check' || HR_RECORDS.includes(i.type ?? '')); const learned = f.items.filter((i) => (i.kind === 'credential' && !HR_RECORDS.includes(i.type ?? '')) || i.kind === 'training'); const papers = f.items.filter((i) => i.kind === 'document');
  const lists: RowItem[] = checks.some((i) => i.kind === 'check') ? [] : screenings.map((s) => { const bad = Boolean(s.result && s.result !== 'clear' && s.result !== 'not_a_match'); return { key: s.list, title: pick('wf_screening_list', s.list), end: bad ? pick('wf_screening_result', s.result) : s.last_checked ? `Checked ${formatDate(s.last_checked)}` : 'Never checked', late: bad, onClick: hr ? () => void navigate(`/workforce/credentials?tab=screening&person=${encodeURIComponent(id)}&list=${s.list}`) : undefined }; });
  const next = f.next; const step = next && stepOf(next, f); const go = next && press(next); const held = f.clearance && !f.clearance.cleared;
  const contact = f.items.some((i) => i.kind === 'contact') && !(next?.kind === 'contact');
  return (
    <Quiet.Provider value>
      {step && next ? (
        <Band title={step.title} over={next.state === 'returned' ? 'HR sent this back' : isLate(next) ? <span className="l-bad">{next.words}</span> : next.words} actions={step.button && go && <Button type="primary" onClick={go}>{step.button}</Button>}
          foot={held ? (worker ? (f.clearance!.enforced ? 'You can’t work with members until your file is complete.' : null) : f.clearance!.enforced ? 'Can’t work with members until this is complete.' : 'Not cleared to work with members.') : null}>
          {step.who ?? (next.state === 'returned' ? next.words.replace(/^Sent back: /, '') : null)}
        </Band>
      ) : <Band slim title={worker ? 'Your file is complete' : hr && f.items.some((i) => i.move === 'worker') ? 'Nothing waits for HR' : 'This file is complete'}>{hr && f.items.some((i) => i.move === 'worker') ? `${f.items.filter((i) => i.move === 'worker').length} for ${f.person.name}` : null}</Band>}
      {(learned.length > 0 || f.done_trainings > 0 || hr) && (
        <Section title="Credentials and training" extra={hr && <Button size="small" onClick={() => setAdding({ object: 'staff_credential', defaults: { subject: 'staff', user_id: id } })}>Add credential</Button>}>
          {learned.length || f.done_trainings ? <Rows label="Credentials and training" items={[...learned.map(row), ...(f.done_trainings ? [{ key: 'done', title: 'Completed training', end: String(f.done_trainings), to: training }] : [])]} /> : <Nothing title="Nothing on file yet" />}
        </Section>
      )}
      {(checks.length > 0 || lists.length > 0) && <Section title="Hiring checks"><Rows label="Hiring checks" items={[...checks.map(row), ...lists]} /></Section>}
      {(papers.length > 0 || worker || hr) && (
        <Section title="Documents" extra={hr && <Button size="small" onClick={() => setAdding({ object: 'staff_document', defaults: { user_id: id } })}>Add document</Button>}>
          {papers.length ? <Rows label="Documents" items={papers.map(row)} /> : <Nothing title="No other documents" />}
        </Section>
      )}
      {contact && <Section title="Emergency contact"><Rows label="Emergency contact" items={f.items.filter((i) => i.kind === 'contact').map(row)} /></Section>}
      {f.earlier.length > 0 && <Fold title="Earlier versions" summary={String(f.earlier.length)}><Rows label="Earlier versions" items={f.earlier.map((i) => ({ ...row(i), late: false }))} /></Fold>}
      {f.sees.openings && <Openings userId={id} />}
      {mine && <AddItem wanted={mine === true ? undefined : mine} onClose={() => { setMine(null); refresh(); }} />}
      {open && <ItemPanel item={open} file={f} onClose={() => setOpen(null)} onAdd={() => { setMine(wantedOf(open) ?? true); setOpen(null); }} onEdit={() => { setEditing(open); setOpen(null); }} />}
      {adding && <RecordForm object={adding.object} open onClose={() => setAdding(null)} defaults={adding.defaults} onSaved={() => { setAdding(null); refresh(); }} />}
      {editing?.id && <EditItem item={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </Quiet.Provider>
  );
}

function EditItem({ item, onClose, onSaved }: { item: FileItem; onClose: () => void; onSaved: () => void }) {
  const object = item.kind === 'credential' ? 'staff_credential' : 'staff_document'; const r = useRecord(object, item.id!);
  return r.data ? <RecordForm object={object} open record={r.data} onClose={onClose} onSaved={onSaved} /> : null;
}

/** Who opened this file and its papers. Read only when somebody asks for it. */
function Openings({ userId }: { userId: string }) {
  return <Fold title="Who opened this file"><OpeningList userId={userId} /></Fold>;
}
function OpeningList({ userId }: { userId: string }) {
  const q = useQuery({ queryKey: ['workforce', 'file-openings', userId], queryFn: () => act<{ openings: Array<{ id: string; at: string; name: string; what: string }> }>('list_staff_file_openings', { user_id: userId, limit: 50 }) });
  if (q.error) return <Nothing title="Could not load the list" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  if (!q.data) return <Skeleton active paragraph={{ rows: 3 }} title={false} />;
  return <Rows label="Who opened this file" items={q.data.openings.map((o) => ({ key: o.id, title: o.name, note: o.what, end: formatDateTime(o.at) }))} />;
}

// ---------- What HR sets for one person, from the menu of the page ----------
/** The right to be a clinical supervisor: given to one person, with the license they supervise under. */
export function ClinicalRight({ file: f, onClose }: { file: StaffFileData; onClose: () => void }) {
  const on = f.clinical_right.on;
  return on ? (
    <Ask title={`Remove ${f.person.name} as a clinical supervisor`} ok="Remove right" done="Right removed" danger onClose={onClose} run={() => act('set_clinical_supervisor_right', { user_id: f.person.user_id, on: false })}>
      <p>{f.person.name} can no longer be named as anyone’s clinical supervisor. Their role stays the same.</p>
    </Ask>
  ) : (
    <Ask title={`Make ${f.person.name} a clinical supervisor`} ok="Make clinical supervisor" done="Clinical supervisor added" onClose={onClose} run={(v) => act('set_clinical_supervisor_right', { user_id: f.person.user_id, on: true, license: v.license })}>
      <Form.Item name="license" label="License they supervise under" extra="Type and number, for example LMFT 12345" rules={[{ required: true, whitespace: true, message: 'License is required.' }]}><Input maxLength={120} /></Form.Item>
    </Ask>
  );
}
/** Who the clinical supervisor of this person is, from a day on, or a substitute for a while. */
export function NameClinical({ file: f, onClose }: { file: StaffFileData; onClose: () => void }) {
  const q = useQuery({ queryKey: ['workforce', 'supervision'], queryFn: () => api<{ supervisors: Array<{ user_id: string; name: string }> }>('/api/workforce/supervision') });
  const options = (q.data?.supervisors ?? []).filter((s) => s.user_id !== f.person.user_id && s.user_id !== f.clinical?.user_id).map((s) => ({ value: s.user_id, label: s.name }));
  return (
    <Ask title={f.clinical ? `Change the clinical supervisor of ${f.person.name}` : `Clinical supervisor of ${f.person.name}`} ok="Save supervisor" done="Clinical supervisor saved" onClose={onClose} initial={{ start_on: f.today }}
      run={(v) => act('change_supervisor_of_record', { supervisee_id: f.person.user_id, supervisor_id: v.supervisor_id, kind: 'new', start_on: v.start_on, reason: v.reason })}>
      <Form.Item name="supervisor_id" label="Clinical supervisor" rules={[{ required: true, message: 'Clinical supervisor is required.' }]}><Select loading={q.isLoading} options={options} showSearch={options.length > 7 ? { optionFilterProp: 'label' } : false} placeholder="Select" notFoundContent="Nobody has this right yet. Open a person’s file and choose Make clinical supervisor." /></Form.Item>
      <Form.Item name="start_on" label="From" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
      <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} /></Form.Item>
    </Ask>
  );
}
/** Lets somebody work before an item is in, for a while and with a reason. */
export function Override({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['staff-clearance', userId], queryFn: () => act<{ items: Array<{ key: string; label: string; mode: string; ok: boolean; override: unknown }> }>('get_staff_clearance', { user_id: userId }) }); const open = (q.data?.items ?? []).filter((i) => i.mode === 'block' && !i.ok && !i.override);
  return (
    <Ask title={`Temporary override for ${name}`} ok="Save override" done="Override recorded" onClose={onClose} initial={{ item: 'all' }}
      run={(v) => (v.item === 'all' ? act('override_staff_clearance', { user_id: userId, reason: v.reason, ends_on: v.ends_on }) : api('/api/o/clearance_override', { json: { user_id: userId, item: v.item, reason: v.reason, ends_on: v.ends_on } }))}>
      <Form.Item name="item" label="For" rules={[{ required: true }]}><Select options={[{ value: 'all', label: 'Everything missing' }, ...open.map((i) => ({ value: i.key, label: i.label }))]} /></Form.Item>
      <Form.Item name="ends_on" label="Until" rules={[{ required: true, message: 'End date is required.' }]}><DateInput min="today" /></Form.Item>
      <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
    </Ask>
  );
}
