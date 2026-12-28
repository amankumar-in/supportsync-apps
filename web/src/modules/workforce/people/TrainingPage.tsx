// Staff › Training. Follows Relias and the BambooHR training tab: a person's assigned and completed courses with
// their transcript, a people-by-courses matrix for managers, the course catalog with each requirement's source,
// and the completions waiting for someone to verify the proof.
import { PartsFrame } from '../../../platform/PartsFrame';
import { FilterFold } from '../../../platform/Views';
import { useSize } from '../../../ui/size';
import { SyncOutlined } from '@ant-design/icons';
import { Button, Card, Checkbox, Form, Input, InputNumber, Modal, Radio, Select, Space, Tooltip, Typography, Upload } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { downloadDocument, uploadFile } from '../../documents/api';
import { Loading, errorText, useActions, usePick } from './helpers';
import { count, PersonCell, useWorkforce, useWorkforceRefresh } from './shared';
import { DateInput } from '../../../platform/FieldInput';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { Icon } from '../../../ui/Icon';
import { toneOf } from '../../../ui/tone';
import { Facts, MoreActions, Notice, Status } from '../../../ui/Page';
import { act as namedAct } from '../../cards/data';
import { Courses } from './Courses';

interface Course { language: string | null; credit_hours: number | null; document_id: string | null; id: string; title: string; issuer: string | null; link: string | null; hours: number | null; version: string | null; format: string | null; category: string | null; recurrence_months: number | null; note: string | null; pass_mark: number | null; attestation_text: string | null; has_quiz: boolean }
interface Cell { status: string; label: string; dueDate: string | null; completedOn: string | null; expiresOn: string | null; blocking: boolean }
interface Matrix { today: string; courses: Course[]; rows: Array<{ user_id: string; name: string; title: string | null; role: string; role_key: string; cells: Record<string, Cell>; required: number; done: number; percent: number | null }>; totals: Record<string, number>; canManage: boolean; gateOn: boolean }
interface Why { id: string; label: string | null; status: string; type: string | null; title: string | null; section: string | null; url: string | null; checked_on: string | null; applies_to: string | null; repeats_months: number | null }
interface Item { accommodation: string | null; sources: Why[]; completed_on: string | null; expires_on: string | null; assignment_id: string; course: Course; due_date: string | null; due_rule: string | null; status: string; status_label: string; group: string; blocking: boolean; in_progress: boolean }
interface TranscriptRow { id: string; course_id: string | null; title: string; version: string | null; completed_on: string; proof_type: string; status: string; score: number | null; hours: number | null; expires_on: string | null; provider_name: string | null; certificate_ref: string | null; document_id: string | null; passed: boolean }
interface Mine { today: string; person: { user_id: string; name: string; role: string; title: string | null }; items: Item[]; transcript: TranscriptRow[]; gate: { allowed: boolean; message: string | null; enforced?: boolean }; hours_total: number }

const STATUS_COLOR: Record<string, string | undefined> = { complete: 'green', due: 'blue', overdue: 'red', pending_verification: 'gold', to_confirm: 'orange', recommended: undefined, not_required: undefined };
const GROUPS: Array<[string, string]> = [['blocking', 'Needed before a case is assigned'], ['due_soon', 'Due within 30 days'], ['overdue', 'Overdue'], ['in_progress', 'In progress'], ['assigned', 'Assigned'], ['pending', 'Pending verification'], ['recommended', 'Recommended'], ['completed', 'Completed']];
const REQUIREMENT_FIELDS: Array<[string, string]> = [['source_type', 'Source type'], ['source_title', 'Source title'], ['source_section', 'Source section'], ['source_url', 'Source reference'], ['source_checked_on', 'Source check date'], ['source_checked_by', 'Source checked by']];

export function TrainingPage() {
  const [params] = useSearchParams();
  const { can, meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const matrix = useWorkforce<Matrix>('training/matrix');
  const manage = can('training.manage');
  const person = params.get('person');
  const tab = params.get('tab') ?? 'mine';
  const showTeam = manage || can('workforce.manage') || (matrix.data?.rows.some((r) => r.user_id !== meta.user.id) ?? false);
  // Only people who verify other people's proof ask for the list.
  const pending = useRecords('training_completion', { filters: [{ field: 'status', op: 'eq', value: 'pending_verification' }], sort: [{ field: 'completed_on', dir: 'asc' }], pageSize: 200 }, can('training_completion.view') && showTeam);
  const waiting = pending.data?.records.filter((r) => r.user_id !== meta.user.id).length ?? 0;
  const items = [
    { key: 'mine', label: 'My training', children: <MyTraining userId={person ?? meta.user.id} self={!person || person === meta.user.id} /> },
    ...(showTeam ? [{ key: 'team', label: 'Team', children: <TeamTab manage={manage} /> }] : []),
    ...(manage ? [{ key: 'courses', label: 'Courses and requirements', children: <CoursesTab /> }] : []),
    ...(can('training_completion.view') && (manage || waiting > 0) ? [{ key: 'verify', label: 'To verify', children: <VerifyTab rows={pending.data?.records ?? []} manage={manage} /> }] : []),
  ];
  const shown = items.find((i) => i.key === tab) ?? items[0]!;
  // Another view shows what is on file now, not what was loaded when the page opened.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); }, [shown.key]);
  return (
    <PartsFrame className="wf-page" title="Training" by="tab" views={items.map((i) => ({ key: i.key, label: i.label }))} count={{ verify: waiting }}>
      {shown.children}
    </PartsFrame>
  );
}

// ---------- My training ----------

function MyTraining({ userId, self }: { userId: string; self: boolean }) {
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const data = useWorkforce<Mine>(`training/people/${userId}`);
  const [recording, setRecording] = useState<{ courseId?: string; external?: boolean } | null>(null);
  const [correcting, setCorrecting] = useState<TranscriptRow | null>(null);
  const [why, setWhy] = useState<Item | null>(null);
  const [arranging, setArranging] = useState<Item | null>(null);
  const start = async (i: Item) => { try { await namedAct('start_training', { assignment_id: i.assignment_id }); refresh(); } catch (e) { void act.message.error(errorText(e)); } };
  const manage = can('training.manage'); const phone = useSize() === 'phone';
  return (
    <Loading query={data}>
      {(d) => {
        const grouped = GROUPS.map(([key, title]) => ({ key, title, rows: d.items.filter((i) => i.group === key) })).filter((g) => g.rows.length);
        const itemColumns = (group: string): ColumnsType<Item> => [
          { title: 'Course', key: 'c', sorter: (a, b) => a.course.title.localeCompare(b.course.title), render: (_, i) => <><b>{i.course.title}</b><span className="wf-sub l-quiet l-block l-small">{[i.course.version ? `Version ${i.course.version}` : null, i.course.hours ? `${i.course.hours} ${i.course.hours === 1 ? 'hour' : 'hours'}` : null, i.course.language ? pick('language', i.course.language) : null].filter(Boolean).join(' · ')}</span>{i.accommodation && <span className="wf-sub l-quiet l-block l-small">Accommodation: {i.accommodation}</span>}</> },
          ...(group === 'completed' ? [
            { title: 'Completed', key: 'on', render: (_: unknown, i: Item) => formatDate(i.completed_on) },
            { title: 'Valid until', key: 'd', render: (_: unknown, i: Item) => formatDate(i.expires_on) },
          ] : [
            { title: 'Status', key: 's', render: (_: unknown, i: Item) => <Status tone={toneOf(STATUS_COLOR[i.status])}>{i.status_label}</Status> },
            { title: 'Due date', key: 'd', sorter: (a: Item, b: Item) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')), render: (_: unknown, i: Item) => <>{formatDate(i.due_date)}{i.due_rule && <span className="wf-sub l-quiet l-block l-small">{i.due_rule}</span>}</> },
          ]),
          { title: 'Required by', key: 'src', render: (_, i) => (i.sources.length ? <Button type="link" size="small" className="wf-why" onClick={() => setWhy(i)}>{i.sources.map((w) => w.applies_to ?? pick('wf_source_type', w.type)).filter((v, n, l) => v && l.indexOf(v) === n).join(', ') || 'Agency'}</Button> : '') },
          { title: '', key: 'a', align: 'right', render: (_, i) => (group === 'completed' || group === 'pending' ? null : (
            <Space size={4} wrap>
              {self && i.course.link && <Button size="small" href={i.course.link} target="_blank" rel="noreferrer" onClick={() => void start(i)}>{i.in_progress ? 'Resume' : 'Start'}</Button>}
              {self && i.course.document_id && <Button size="small" onClick={() => { void start(i); void downloadDocument(i.course.document_id!); }}>Course file</Button>}
              <Button data-saves size="small" onClick={() => setRecording({ courseId: i.course.id })}>Record completion</Button>
              {!self && <MoreActions label={`More for ${i.course.title}`} items={[{ key: 'acc', label: i.accommodation ? 'Edit accommodation' : 'Record accommodation', onClick: () => setArranging(i) }]} />}
            </Space>
          )) },
        ];
        const transcriptColumns: ColumnsType<TranscriptRow> = [
          { title: 'Course', key: 'c', sorter: (a, b) => a.title.localeCompare(b.title), render: (_, t) => <span>{t.title}{t.version ? <Typography.Text type="secondary"> · v{t.version}</Typography.Text> : null}</span> },
          { title: 'Completion date', key: 'on', defaultSortOrder: 'descend', sorter: (a, b) => a.completed_on.localeCompare(b.completed_on), render: (_, t) => formatDate(t.completed_on) },
          { title: 'Proof', key: 'p', responsive: ['md'], render: (_, t) => pick('wf_proof_type', t.proof_type) },
          { title: 'Status', key: 's', render: (_, t) => <Status tone={t.status === 'verified' ? 'good' : t.status === 'pending_verification' ? 'warn' : 'none'}>{pick('wf_completion_status', t.status)}</Status> },
          { title: 'Score', dataIndex: 'score', responsive: ['lg'], align: 'right', render: (v) => (v == null ? '' : `${v}%`) },
          { title: 'Hours', dataIndex: 'hours', responsive: ['md'], align: 'right', render: (v) => v ?? '' },
          { title: 'Valid until', key: 'x', responsive: ['lg'], render: (_, t) => formatDate(t.expires_on) },
          ...(manage ? [{ title: '', key: 'fix', align: 'right' as const, render: (_: unknown, t: TranscriptRow) => <Button size="small" type="link" onClick={() => setCorrecting(t)}>Edit record</Button> }] : []),
        ];
        // A column that no completion has anything in is left out.
        const has: Record<string, (t: TranscriptRow) => boolean> = { score: (t) => t.score != null, hours: (t) => t.hours != null, x: (t) => Boolean(t.expires_on) };
        const kept = transcriptColumns.filter((c) => { const test = has[String(c.key ?? (c as { dataIndex?: string }).dataIndex)]; return !test || d.transcript.some(test); });
        const files = [['csv', 'Export CSV'], ['pdf', 'Download PDF']].map(([key, label]) => ({ key: key!, label: label!, onClick: () => void act.download(`/api/workforce/training/transcript/${userId}?format=${key}`) }));
        return (
          <div className="wf-stack l-flex l-col l-g16">
            {!self && <Notice of={[{ tone: 'info', title: <span>Training for <strong>{d.person.name}</strong> · {d.person.role}. <Link to="/workforce/training">Back to my training</Link></span> }]} />}
            {!d.gate.allowed && d.gate.message ? <Notice of={[{ tone: 'warn', title: d.gate.message }]} /> : null}
            <div className="wf-filters">
              <Typography.Text>{d.items.filter((i) => i.group !== 'completed').length} assigned · {d.hours_total.toLocaleString('en-US', { maximumFractionDigits: 2 })} {d.hours_total === 1 ? 'hour' : 'hours'} completed</Typography.Text>
              <Button data-saves type="primary" icon={<Icon name="plus" />} onClick={() => setRecording({ external: true })}>Record external training</Button>
            </div>
            {grouped.length === 0 ? <Typography.Text type="secondary">No assigned training</Typography.Text> : grouped.map((g) => (
              <section key={g.key} aria-label={g.title}>
                <Typography.Title level={5}>{g.title} ({g.rows.length})</Typography.Title>
                <DataTable<Item> opens={null} rowKey="assignment_id" size="small" columns={itemColumns(g.key)} dataSource={g.rows} pagination={false} cards={['s', 'd', 'src']} />
              </section>
            ))}
            <section aria-label="Transcript">
              <div className="wf-filters l-between">
                <Typography.Title level={5}>Transcript</Typography.Title>
                {phone && <span className="ss-toolbar-spacer" />}{phone && <span className="ls-sort-slot" />}
                {phone ? <MoreActions label="Transcript files" items={files} /> : <span className="wf-filters">{files.map((f) => <Button key={f.key} icon={<Icon name="download" />} onClick={f.onClick}>{f.label}</Button>)}</span>}
              </div>
              <DataTable<TranscriptRow> opens={null} rowKey="id" size="small" columns={kept} dataSource={d.transcript} pagination={d.transcript.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: 'No completed training' }} cards={[]} scroll={{ x: 'max-content' }} />
            </section>
            {recording && <CompletionDialog userId={userId} self={self} manage={manage} items={d.items} initial={recording} onClose={() => setRecording(null)} onDone={refresh} />}
            {why && <WhyDialog item={why} onClose={() => setWhy(null)} />}
            {arranging && <AccommodationDialog item={arranging} onClose={() => setArranging(null)} onDone={refresh} />}
            {correcting && <CorrectDialog row={correcting} onClose={() => setCorrecting(null)} onDone={refresh} />}
          </div>
        );
      }}
    </Loading>
  );
}

/** Who asks for the course, where it says so, and when that was last read. */
function WhyDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const pick = usePick();
  return (
    <Modal open title={`Why ${item.course.title} is required`} footer={<Button onClick={onClose}>Close</Button>} onCancel={onClose}>
      <div className="wf-stack l-flex l-col l-g16">
        {item.sources.map((w) => (
          <Facts key={w.id} items={[
            ['Requirement', w.status === 'confirmed' ? 'Required' : w.label === 'recommended' ? 'Recommended' : pick('wf_requirement_status', w.status)], ['Applies to', w.applies_to ?? 'All staff in the chosen roles'],
            ['Source', w.title ? <>{w.url && /^https?:/.test(w.url) ? <a href={w.url} target="_blank" rel="noreferrer">{w.title}</a> : w.title}{w.section ? `, ${w.section}` : ''}</> : 'Not recorded'],
            ['Source checked', w.checked_on ? formatDate(w.checked_on) : 'Not checked'], w.repeats_months !== null && ['Repeats', w.repeats_months === 12 ? 'Every year' : `Every ${count(w.repeats_months, 'month')}`],
          ]} />
        ))}
      </div>
    </Modal>
  );
}

function AccommodationDialog({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const act = useActions(); const [form] = Form.useForm<{ accommodation?: string }>(); const [busy, setBusy] = useState(false);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); const ok = await act.save(() => namedAct('record_training_accommodation', { assignment_id: item.assignment_id, accommodation: v.accommodation?.trim() ?? '' }), 'Accommodation saved'); setBusy(false); if (ok) { onDone(); onClose(); } };
  return (
    <Modal open title={`Accommodation: ${item.course.title}`} okText="Save accommodation" confirmLoading={busy} onCancel={onClose} onOk={() => void save()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ accommodation: item.accommodation ?? '' }}>
        <Form.Item name="accommodation" label="What was arranged"><Input.TextArea rows={3} maxLength={300} placeholder="Interpreter, captions, more time or another format" /></Form.Item>
      </Form>
    </Modal>
  );
}

function CompletionDialog({ userId, self, manage, items, initial, onClose, onDone }: { userId: string; self: boolean; manage: boolean; items: Item[]; initial: { courseId?: string; external?: boolean }; onClose: () => void; onDone: () => void }) {
  const act = useActions();
  const pick = usePick();
  const [form] = Form.useForm();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const proofs = initial.external ? ['external_ce'] : self ? ['attestation', 'certificate', ...(manage ? ['knowledge_check'] : [])] : ['certificate', 'knowledge_check', 'pass_fail', ...(manage ? ['plan_verified'] : [])];
  const courseId = Form.useWatch('courseId', form) as string | undefined;
  const proof = Form.useWatch('proofType', form) as string | undefined;
  const completedOn = Form.useWatch('completedOn', form) as dayjs.Dayjs | undefined;
  const course = items.find((i) => i.course.id === courseId)?.course;
  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try {
      let documentId: string | undefined;
      if (v.proofType === 'certificate' && file) {
        const out = await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', description: 'Training certificate' }, () => undefined).done;
        const first = out.results?.[0];
        if (!first?.document?.id) throw new Error(first?.message ?? 'The certificate could not be uploaded.');
        documentId = first.document.id;
      }
      const body = {
        userId, courseId: initial.external ? undefined : v.courseId, title: v.title, completedOn: (v.completedOn as dayjs.Dayjs).format('YYYY-MM-DD'), proofType: v.proofType, score: v.score, passed: v.passed, hours: v.hours,
        documentId, certificateRef: v.certificateRef?.trim() || undefined, providerName: v.providerName, accreditation: v.accreditation, licenseBoard: v.licenseBoard, attest: v.attest === true ? true : undefined,
      };
      await api('/api/workforce/training/completions', { json: body });
      void act.message.success(v.proofType === 'certificate' && self ? 'Certificate submitted for verification' : 'Completion recorded');
      onDone(); onClose();
    } catch (e) { void act.message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={initial.external ? 'Record external training' : 'Record completion'} okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => void submit()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ courseId: initial.courseId, proofType: proofs[0], completedOn: dayjs(agencyToday()) }}>
        {!initial.external && <Form.Item name="courseId" label="Course" rules={[{ required: true, message: 'Course is required.' }]}><Select showSearch optionFilterProp="label" options={items.map((i) => ({ value: i.course.id, label: i.course.title }))} /></Form.Item>}
        {initial.external && <Form.Item name="title" label="Course title" rules={[{ required: true, whitespace: true, message: 'Course title is required.' }]}><Input maxLength={200} /></Form.Item>}
        <Form.Item name="completedOn" label="Completion date" rules={[{ required: true, message: 'Completion date is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        <Form.Item name="proofType" label="Proof type" hidden={proofs.length === 1} rules={[{ required: true, message: 'Proof type is required.' }]}><Select options={proofs.map((p) => ({ value: p, label: pick('wf_proof_type', p) }))} /></Form.Item>
        {proof === 'attestation' && (
          <Form.Item name="attest" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm the statement to continue.'))) }]}>
            <Checkbox>{course?.attestation_text || `I confirm that I completed “${course?.title ?? 'this course'}”${course?.version ? `, version ${course.version}` : ''}, on ${completedOn ? completedOn.format('MMM D, YYYY') : 'the date above'}.`}</Checkbox>
          </Form.Item>
        )}
        {proof === 'certificate' && (
          <>
            <Form.Item label="Certificate"><Upload maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)}><Button icon={<Icon name="upload" />}>Upload certificate</Button></Upload></Form.Item>
            <Form.Item name="certificateRef" label="Certificate reference" dependencies={[]} rules={[{ validator: (_, v) => (file || String(v ?? '').trim() ? Promise.resolve() : Promise.reject(new Error('Upload the certificate or enter a certificate reference.'))) }]}><Input maxLength={200} /></Form.Item>
          </>
        )}
        {proof === 'knowledge_check' && <Form.Item name="score" label="Score (%)" rules={[{ required: true, message: 'Score is required.' }]}><InputNumber min={0} max={100} /></Form.Item>}
        {proof === 'pass_fail' && <Form.Item name="passed" label="Result" initialValue><Radio.Group options={[{ value: true, label: 'Passed' }, { value: false, label: 'Did not pass' }]} /></Form.Item>}
        {proof === 'plan_verified' && <Form.Item name="certificateRef" label="Plan report or message" rules={[{ required: true, whitespace: true, message: 'Plan report or message is required.' }]}><Input maxLength={200} /></Form.Item>}
        {proof === 'external_ce' && (
          <>
            <Typography.Paragraph type="secondary">Recorded from the certificate. SupportSync does not award or verify credit.</Typography.Paragraph>
            <Form.Item name="providerName" label="Provider" rules={[{ required: true, whitespace: true, message: 'Provider is required.' }]}><Input maxLength={200} /></Form.Item>
            <Form.Item name="accreditation" label="Accreditation"><Input maxLength={200} /></Form.Item>
            <Form.Item name="licenseBoard" label="License board"><Input maxLength={200} /></Form.Item>
            <Form.Item name="certificateRef" label="Certificate reference"><Input maxLength={200} /></Form.Item>
          </>
        )}
        <Form.Item name="hours" label="Hours"><InputNumber min={0} max={1000} step={0.25} /></Form.Item>
      </Form>
    </Modal>
  );
}

function CorrectDialog({ row, onClose, onDone }: { row: TranscriptRow; onClose: () => void; onDone: () => void }) {
  const act = useActions();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title={`Correct entry: ${row.title}`} okText="Save correction" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true);
        const ok = await act.save(() => api(`/api/workforce/training/completions/${row.id}/correct`, { json: { completedOn: v.completedOn?.format('YYYY-MM-DD'), score: v.score ?? undefined, hours: v.hours ?? undefined, certificateRef: v.certificateRef?.trim() || undefined, reason: v.reason } }), 'Correction saved');
        setBusy(false);
        if (ok) { onDone(); onClose(); }
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ completedOn: dayjs(row.completed_on.slice(0, 10)), score: row.score, hours: row.hours, certificateRef: row.certificate_ref }}>
        <Form.Item name="completedOn" label="Completion date"><DatePicker format={DATE_FORMATS} disabledDate={(d) => d.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
        <Form.Item name="score" label="Score (%)"><InputNumber min={0} max={100} /></Form.Item>
        <Form.Item name="hours" label="Hours"><InputNumber min={0} max={1000} step={0.25} /></Form.Item>
        <Form.Item name="certificateRef" label="Certificate reference"><Input maxLength={200} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={600} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ---------- Team ----------

function TeamTab({ manage }: { manage: boolean }) {
  const { can } = useMeta();
  const act = useActions();
  const refresh = useWorkforceRefresh();
  const [role, setRole] = useState<string>();
  const [programId, setProgramId] = useState<string>();
  const [siteId, setSiteId] = useState<string>();
  const sites = useRecords('site', { pageSize: 100 });
  const [q, setQ] = useState('');
  const [syncing, setSyncing] = useState(false); const [exporting, setExporting] = useState(false);
  const programs = useRecords('program', { pageSize: 100 });
  const qs = new URLSearchParams({ ...(role ? { role } : {}), ...(programId ? { programId } : {}), ...(siteId ? { siteId } : {}) }).toString();
  const data = useWorkforce<Matrix>(`training/matrix${qs ? `?${qs}` : ''}`);
  const phone = useSize() === 'phone';
  const roleOptions = useMemo(() => [...new Map((data.data?.rows ?? []).map((r) => [r.role_key, r.role])).entries()].map(([value, label]) => ({ value, label })), [data.data]);
  return (
    <Loading query={data}>
      {(d) => {
        const rows = d.rows.filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
        const labelOf = new Map<string, string>();
        for (const r of d.rows) for (const c of Object.values(r.cells)) labelOf.set(c.status, c.label);
        const totals = Object.entries(d.totals).filter(([status, n]) => status !== 'not_required' && n > 0); const all = totals.reduce((sum, [, n]) => sum + n, 0);
        const mayExport = manage || can('workforce.manage');
        const sync = () => { setSyncing(true); void act.save(() => api<{ created: number; closed: number; updated: number }>('/api/workforce/training/sync', { json: {} }), (r: { created: number; closed: number; updated: number }) => `Assignments synced: ${r.created} added, ${r.updated} updated, ${r.closed} closed`).then(() => { refresh(); setSyncing(false); }); };
        const columns: ColumnsType<Matrix['rows'][number]> = [
          { title: 'Staff member', key: 'n', fixed: 'left', width: 220, sorter: (a, b) => a.name.localeCompare(b.name), render: (_, r) => <PersonCell own person={{ user_id: r.user_id, name: r.name }} sub={r.role} /> },
          // Only when a course is required of somebody; an empty column reads as data that did not load.
          ...(d.rows.some((r) => r.required) ? [{ title: 'Required done', key: 'p', width: 140, sorter: (a: Matrix['rows'][number], b: Matrix['rows'][number]) => (a.percent ?? -1) - (b.percent ?? -1), render: (_: unknown, r: Matrix['rows'][number]) => (r.required ? `${r.done} of ${r.required}` : <Typography.Text type="secondary">None required</Typography.Text>) }] : []),
          // A phone row has room for one answer: how this person stands over all the courses.
          ...(phone ? [{ title: 'Status', key: 'status', render: (_: unknown, r: Matrix['rows'][number]) => { const cells = Object.values(r.cells).filter((c) => c.status !== 'not_required'); const done = cells.filter((c) => c.status === 'complete').length; return !cells.length ? <Status tone="none">None assigned</Status> : <Status tone={cells.some((c) => c.status === 'overdue') ? 'bad' : done === cells.length ? 'good' : 'warn'}>{done} of {cells.length} done</Status>; } }] : []),
          ...d.courses.map((c) => ({
            title: <Tooltip title={[c.issuer, c.version ? `Version ${c.version}` : null].filter(Boolean).join(' · ')}>{c.title}</Tooltip>, key: c.id, width: 150,
            render: (_: unknown, r: Matrix['rows'][number]) => {
              const cell = r.cells[c.id];
              if (!cell || cell.status === 'not_required') return <Typography.Text type="secondary">–</Typography.Text>;
              const detail = [cell.dueDate ? `Due ${formatDate(cell.dueDate)}` : null, cell.completedOn ? `Completed ${formatDate(cell.completedOn)}` : null, cell.expiresOn ? `Valid until ${formatDate(cell.expiresOn)}` : null].filter(Boolean).join(' · ');
              return <Tooltip title={detail || undefined}><Link to={`/workforce/training?person=${r.user_id}`}><Status tone={toneOf(STATUS_COLOR[cell.status])}>{cell.label}{cell.blocking ? ' · needed for a case' : ''}</Status></Link></Tooltip>;
            },
          })),
        ];
        return (
          <div className="wf-stack l-flex l-col l-g16">
            <div className={phone ? 'wf-filters is-line' : 'wf-filters'}>
              <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
              <FilterFold active={[role, programId, siteId].filter(Boolean).length}>
                <Select allowClear placeholder="Role" aria-label="Role" value={role} onChange={setRole} options={roleOptions} />
                <Select allowClear placeholder="Program" aria-label="Program" value={programId} onChange={setProgramId} options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: String(p._name ?? p.name ?? '') }))} />
                {(sites.data?.records.length ?? 0) > 0 && <Select allowClear placeholder="Site" aria-label="Site" value={siteId} onChange={setSiteId} options={(sites.data?.records ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name ?? '') }))} />}
              </FilterFold>
              {phone ? <><span className="ls-sort-slot" /><MoreActions items={[...(mayExport ? [{ key: 'e', label: 'Export', onClick: () => setExporting(true) }] : []), ...(can('training.manage') ? [{ key: 's', label: 'Sync assignments', onClick: sync }] : [])]} /></> : <>
                {mayExport && <Button icon={<Icon name="download" />} onClick={() => setExporting(true)}>Export</Button>}
                {can('training.manage') && <Button icon={<SyncOutlined />} loading={syncing} onClick={sync}>Sync assignments</Button>}
              </>}
            </div>
            {totals.length > 0 && <div className="wf-filters">{totals.map(([status, n]) => (status === 'overdue' ? <Status key={status} tone="bad">{n} overdue</Status> : <span key={status}>{n} of {all} assignments {(labelOf.get(status) ?? status).toLowerCase()}</span>))}</div>}
            <DataTable opens={{ to: (r) => `/workforce/training?person=${r.user_id}` }} rowKey="user_id" size="small" columns={columns} dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} cards={[]} scroll={{ x: 'max-content' }} />
            {d.courses.length === 0 && <Typography.Text type="secondary">No courses</Typography.Text>}
            {exporting && <ExportDialog courses={d.courses} filters={qs} onClose={() => setExporting(false)} />}
          </div>
        );
      }}
    </Loading>
  );
}

/** The list for a plan or an auditor: the filters of the screen, and one course or completion dates when wanted. */
function ExportDialog({ courses, filters, onClose }: { courses: Matrix['courses']; filters: string; onClose: () => void }) {
  const act = useActions(); const [form] = Form.useForm<{ courseId?: string; from?: string; to?: string }>(); const from = Form.useWatch('from', form);
  return (
    <Modal open title="Export training records" okText="Download CSV" onCancel={onClose} destroyOnHidden onOk={() => void form.validateFields().then(async (v) => {
      const q = new URLSearchParams(filters); for (const [k, x] of Object.entries(v)) if (x) q.set(k, x); await act.download(`/api/workforce/training/compliance.csv${q.size ? `?${q}` : ''}`); onClose();
    }).catch(() => null)}>
      <Form form={form} layout="vertical">
        <Form.Item name="courseId" label="Course"><Select allowClear placeholder="All courses" showSearch={{ optionFilterProp: 'label' }} options={courses.map((c) => ({ value: c.id, label: c.title }))} /></Form.Item>
        <Form.Item name="from" label="Completed from"><DateInput /></Form.Item>
        <Form.Item name="to" label="Completed to" rules={[{ validator: (_, to: string | undefined) => (from && to && to < from ? Promise.reject(new Error('Completed to must be on or after Completed from.')) : Promise.resolve()) }]}><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}

// ---------- Courses and requirements ----------

function CoursesTab() {
  const { can, meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const requirements = useRecords('training_requirement', { sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 200 }, can('training_requirement.view'));
  const packs = useWorkforce<{ packs: Array<{ key: string; name: string; description: string; items: number }> }>('training/packs');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const pick = usePick();
  const done = () => { refresh(); void requirements.refetch(); };
  const missingOf = (r: RecordRow) => REQUIREMENT_FIELDS.filter(([key]) => !r[key]).map(([, label]) => label);
  const columns: ColumnsType<RecordRow> = [
    { title: 'Course', key: 'c', sorter: (a, b) => String(a._labels?.course_id ?? '').localeCompare(String(b._labels?.course_id ?? '')), render: (_, r) => <b>{r._labels?.course_id ?? ''}</b> },
    { title: 'Requirement', key: 'l', render: (_, r) => <span>{pick('wf_requirement_label', r.label)}{r.candidate_required ? <span className="wf-sub l-quiet l-block l-small">Proposed</span> : null}</span> },
    { title: 'Source status', key: 's', render: (_, r) => <Status tone={r.status === 'confirmed' ? 'good' : r.status ? 'warn' : 'none'}>{pick('wf_requirement_status', r.status)}</Status> },
    { title: 'Missing', key: 'm', responsive: ['md'], render: (_, r) => { const m = missingOf(r); return m.length ? <Typography.Text type="secondary" className="wf-missing">{m.join(', ')}</Typography.Text> : r.source_verified_by ? '' : <Typography.Text type="secondary">Pending second verification</Typography.Text>; } },
    { title: 'Applies to', key: 'w', render: (_, r) => [r._labels?.payer_id, r._labels?.program_id].filter(Boolean).join(', ') || 'All programs' },
    { title: 'Roles', key: 'r', responsive: ['lg'], render: (_, r) => (Array.isArray(r.roles) ? (r.roles as string[]).map((x) => pick('wf_role', x)).join(', ') : '') },
    { title: 'Required before case access', key: 'b', responsive: ['lg'], render: (_, r) => (r.gate_blocking ? 'Needed' : '') },
    { title: '', key: 'a', align: 'right', render: (_, r) => {
      const missing = missingOf(r);
      const mine = r.source_checked_by === meta.user.id;
      const blockedReason = missing.length ? `Missing: ${missing.join(', ')}.` : mine ? 'Another staff member must verify the source.' : undefined;
      return (
        <>
          {r.status !== 'confirmed' && <Tooltip title={blockedReason}><Button size="small" disabled={Boolean(blockedReason)} onClick={() => void act.save(() => api(`/api/workforce/training/requirements/${r.id}/verify-source`, { json: {} }), 'Source verified').then((ok) => ok && done())}>Verify source</Button></Tooltip>}
        </>
      );
    } },
  ];
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <Courses />
      <Card size="small" title="Requirements" extra={can('training_requirement.create') && <Button onClick={() => setAdding(true)}>Add requirement</Button>}>
        <Loading query={requirements} rows={3}>
          {(d) => <DataTable<RecordRow> opens={{ run: (r) => setEditing(r) }} rowKey="id" size="small" columns={columns} dataSource={d.records} pagination={d.records.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: 'No requirements' }} cards={[]} scroll={{ x: 'max-content' }} />}
        </Loading>
      </Card>
      <Card size="small" title="Starter packs">
        <Loading query={packs} rows={2}>
          {(d) => (
            <div className="wf-stack l-flex l-col l-g16">
              {d.packs.map((p) => (
                <div key={p.key} className="wf-filters l-between">
                  <span><strong>{p.name}</strong><Typography.Text type="secondary"> · {count(p.items, 'course')}</Typography.Text><br /><Typography.Text type="secondary">{p.description}</Typography.Text></span>
                  <Button onClick={() => void act.save(() => api<{ created: number; skipped: number }>(`/api/workforce/training/packs/${p.key}`, { json: {} }), (r: { created: number; skipped: number }) => `Pack installed: ${r.created} added, ${r.skipped} skipped`).then((ok) => ok && done())}>Install pack</Button>
                </div>
              ))}
            </div>
          )}
        </Loading>
      </Card>
      <RecordForm object="training_requirement" open={adding || Boolean(editing)} record={editing ?? undefined} onClose={() => { setAdding(false); setEditing(null); }} onSaved={done} title={editing ? 'Edit requirement' : 'Add requirement'} />
    </div>
  );
}

// ---------- To verify ----------

function VerifyTab({ rows, manage }: { rows: RecordRow[]; manage: boolean }) {
  const { meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const [rejecting, setRejecting] = useState<RecordRow | null>(null);
  const [correcting, setCorrecting] = useState<RecordRow | null>(null);
  const [form] = Form.useForm<{ note: string }>();
  const decide = (r: RecordRow, accept: boolean, note?: string) => act.save(() => api(`/api/workforce/training/completions/${r.id}/verify`, { json: { accept, note } }), accept ? 'Completion accepted' : 'Completion rejected').then((ok) => { if (ok) refresh(); return ok; });
  const columns: ColumnsType<RecordRow> = [
    { title: 'Staff member', key: 'u', sorter: (a, b) => String(a._labels?.user_id ?? '').localeCompare(String(b._labels?.user_id ?? '')), render: (_, r) => <Link to={`/workforce/training?person=${String(r.user_id)}`}>{r._labels?.user_id ?? 'Staff member'}</Link> },
    { title: 'Course', dataIndex: 'course_title' },
    { title: 'Completion date', key: 'on', defaultSortOrder: 'ascend', sorter: (a, b) => String(a.completed_on).localeCompare(String(b.completed_on)), render: (_, r) => formatDate(r.completed_on) },
    { title: 'Proof', key: 'p', responsive: ['md'], render: (_, r) => pick('wf_proof_type', r.proof_type) },
    { title: 'Certificate', key: 'c', responsive: ['md'], render: (_, r) => (r.document_id ? <Button type="link" size="small" onClick={() => void downloadDocument(String(r.document_id)).catch((e) => act.fail(e))}>Open certificate</Button> : String(r.certificate_ref ?? '')) },
    { title: 'Hours', dataIndex: 'hours', responsive: ['lg'], align: 'right' },
    { title: 'Actions', key: 'a', render: (_, r) => (r.user_id === meta.user.id ? <Typography.Text type="secondary">Another staff member must verify this</Typography.Text> : (
      <Space wrap size={4}>
        <Button size="small" type="primary" onClick={() => void decide(r, true)}>Accept</Button>
        <Button size="small" danger onClick={() => { form.resetFields(); setRejecting(r); }}>Reject</Button>
        {manage && <Button size="small" onClick={() => setCorrecting(r)}>Correct</Button>}
      </Space>
    )) },
  ];
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <DataTable<RecordRow> opens={null} rowKey="id" size="middle" columns={columns} dataSource={rows} pagination={false} locale={{ emptyText: 'No pending completions' }} cards={[]} scroll={{ x: 'max-content' }} />
      <Modal open={Boolean(rejecting)} title="Reject completion" okText="Reject" okButtonProps={{ danger: true }} onCancel={() => setRejecting(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { if (await decide(rejecting!, false, v.note)) setRejecting(null); }).catch(() => null)}>
        <Typography.Paragraph>{rejecting?._labels?.user_id} · {String(rejecting?.course_title ?? '')}</Typography.Paragraph>
        <Form form={form} layout="vertical"><Form.Item name="note" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={600} /></Form.Item></Form>
      </Modal>
      {correcting && <CorrectDialog onClose={() => setCorrecting(null)} onDone={refresh} row={{ id: correcting.id, course_id: null, title: String(correcting.course_title ?? ''), version: null, completed_on: String(correcting.completed_on), proof_type: String(correcting.proof_type), status: String(correcting.status), score: correcting.score == null ? null : Number(correcting.score), hours: correcting.hours == null ? null : Number(correcting.hours), expires_on: null, provider_name: null, certificate_ref: correcting.certificate_ref == null ? null : String(correcting.certificate_ref), document_id: null, passed: true }} />}
    </div>
  );
}
