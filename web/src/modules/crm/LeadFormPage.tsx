// One public lead form: its questions in order on the left, where its leads go on the right.
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { HolderOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { LeadFormFields } from './LeadFormFields';
import { STARTERS, embedCode, formLink, popupCode, type FormConfig, type FormField, type FormsAnswer, type LeadForm, type Question } from './forms';
import '../../styles/crm.css';

const SOURCE: FormField = { key: 'source_detail', label: 'Source detail', type: 'text', health: false };

function Row({ q, field, facts, editable, onEdit, onRemove }: { q: Question; field?: FormField; facts: string[]; editable: boolean; onEdit: () => void; onRemove: () => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: q.key, disabled: !editable });
  const name = q.label || field?.label || q.key;
  return (
    // The position while it is dragged is worked out by the drag library, so it can only stand here.
    <li ref={(node) => { setNodeRef(node); if (node) { node.style.transform = CSS.Translate.toString(transform) ?? ''; node.style.transition = transition ?? ''; } }} className={isDragging ? 'is-dragging' : undefined}>
      {editable && <button type="button" ref={setActivatorNodeRef} className="crm-q-move" aria-label={`Move ${name}`} {...attributes} {...listeners}><HolderOutlined /></button>}
      <button type="button" className="crm-q-open" disabled={!editable} onClick={onEdit}><b>{name}</b><span>{facts.join(' · ')}</span></button>
      {editable && <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${name}`} onClick={onRemove} />}
    </li>
  );
}

function QuestionPanel({ q, before, fields, onSave, onClose }: { q: Question; before: Question[]; fields: FormField[]; onSave: (q: Question) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(q); const field = fields.find((f) => f.key === q.key) ?? SOURCE; const set = (patch: Partial<Question>) => setDraft({ ...draft, ...patch });
  const askable = before.filter((b) => fields.find((f) => f.key === b.key)?.options); const on = fields.find((f) => f.key === draft.showIf?.key);
  return (
    <Drawer open title="Question" size={640} onClose={onClose} footer={<div className="crm-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={Boolean(draft.showIf && !draft.showIf.value)} onClick={() => onSave({ ...draft, label: draft.label?.trim() || undefined })}>Save question</Button></div>}>
      <Form layout="vertical">
        <Form.Item label="Saved in"><b>Lead, {field.label}</b></Form.Item>
        {q.key !== 'source_detail' && <Form.Item label="Label" htmlFor="q-label"><Input id="q-label" value={draft.label ?? ''} placeholder={field.label} maxLength={120} onChange={(e) => set({ label: e.target.value })} /></Form.Item>}
        {!draft.hidden && <Form.Item><Checkbox checked={draft.required ?? false} onChange={(e) => set({ required: e.target.checked || undefined })}>Required</Checkbox></Form.Item>}
        {!draft.hidden && !['phone', 'email'].includes(q.key) && <Form.Item><Checkbox checked={draft.once ?? false} onChange={(e) => set({ once: e.target.checked || undefined })}>Ask once per device</Checkbox></Form.Item>}
        {!draft.hidden && askable.length > 0 && (
          <Form.Item label="Show">
            <Choose label="Show" value={draft.showIf ? 'after' : 'always'} onChange={(v) => set({ showIf: v === 'after' ? { key: askable[0]!.key, value: '' } : undefined })} options={[{ value: 'always', label: 'Always' }, { value: 'after', label: 'After an answer' }]} />
          </Form.Item>
        )}
        {draft.showIf && <>
          <Form.Item label="Question"><Select aria-label="Question" value={draft.showIf.key} onChange={(key) => set({ showIf: { key, value: '' } })} showSearch={searchBox(askable.length)} options={askable.map((b) => ({ value: b.key, label: b.label || fields.find((f) => f.key === b.key)?.label || b.key }))} /></Form.Item>
          <Form.Item label="Answer"><Select aria-label="Answer" value={draft.showIf.value || undefined} placeholder="Select" onChange={(value) => set({ showIf: { key: draft.showIf!.key, value } })} showSearch={searchBox(on?.options?.length ?? 0)} options={on?.options} /></Form.Item>
        </>}
        {q.key !== 'source_detail' && !['phone', 'email'].includes(q.key) && <Form.Item><Checkbox checked={draft.hidden ?? false} onChange={(e) => set(e.target.checked ? { hidden: true, required: undefined, showIf: undefined, once: undefined } : { hidden: undefined, value: undefined, param: undefined })}>Hidden</Checkbox></Form.Item>}
        {draft.hidden && <>
          <Form.Item label="Value" htmlFor="q-value">{field.options ? <Select id="q-value" allowClear value={draft.value} onChange={(value) => set({ value })} showSearch={searchBox(field.options.length)} options={field.options} /> : <Input id="q-value" value={draft.value ?? ''} maxLength={200} onChange={(e) => set({ value: e.target.value || undefined })} />}</Form.Item>
          <Form.Item label="Or from this part of the web address" htmlFor="q-param"><Input id="q-param" value={draft.param ?? ''} placeholder="utm_source" maxLength={40} onChange={(e) => set({ param: e.target.value.trim() || undefined })} /></Form.Item>
        </>}
      </Form>
    </Drawer>
  );
}

function TryForm({ config, fields, onClose }: { config: FormConfig; fields: FormField[]; onClose: () => void }) {
  const [form] = Form.useForm(); const [writes, setWrites] = useState<Array<{ field: string; value: unknown }> | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const words = (v: unknown, label: string) => { const options = fields.find((f) => f.label === label)?.options; return [v].flat().map((x) => (x === true ? 'Yes' : options?.find((o) => o.value === x)?.label ?? String(x))).join(', '); };
  const run = async (answers: Record<string, unknown>) => {
    setBusy(true); setProblem(null); setWrites(null);
    try { setWrites((await api<{ writes: Array<{ field: string; value: unknown }> }>('/api/crm/lead-forms/test', { json: { config, answers } })).writes); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not try the form.'); } finally { setBusy(false); }
  };
  const asked = config.questions.filter((q) => !q.hidden).map((q) => { const f = fields.find((x) => x.key === q.key); return { ...q, label: q.label || f?.label || q.key, type: f?.type ?? 'text', required: q.required === true, hidden: false, options: f?.options }; });
  return (
    <Drawer open title="Try form" size={640} onClose={onClose} footer={<div className="crm-foot"><Button onClick={onClose}>Close</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Try form</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void run(v)}><LeadFormFields questions={asked} /></Form>
      {writes && <Section title="Saved on the lead"><Facts items={writes.map((w) => [w.field, words(w.value, w.field)])} /></Section>}
    </Drawer>
  );
}

function ShareDialog({ form, onClose }: { form: LeadForm; onClose: () => void }) {
  const { message } = App.useApp();
  const copy = async (text: string, what: string) => { await navigator.clipboard.writeText(text); message.success(`${what} copied`); };
  return (
    <Modal open title="Share form" width={640} onCancel={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <Form layout="vertical">
        {([['Link', formLink(form.token)], ['Embed code', embedCode(form)], ['Popup code', popupCode(form)]] as const).map(([what, text]) => (
          <Form.Item key={what} label={what}><div className="crm-share"><Input.TextArea readOnly value={text} aria-label={what} autoSize={{ minRows: 1, maxRows: 4 }} /><Button onClick={() => void copy(text, what)}>Copy</Button></div></Form.Item>
        ))}
      </Form>
    </Modal>
  );
}

export function LeadFormPage() {
  const { id } = useParams(); const [params] = useSearchParams(); const { data, isLoading, error, refetch } = useQuery({ queryKey: ['lead-forms'], queryFn: () => api<FormsAnswer>('/api/crm/lead-forms') });
  const fresh = id === 'new'; const saved = data?.forms.find((f) => f.id === id);
  if (isLoading) return <Page><Skeleton active /></Page>;
  if (error || !data) return <Page><Nothing title="The form could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /></Page>;
  if (!fresh && !saved) return <Page><Nothing title="This form no longer exists" /></Page>;
  const start = STARTERS[params.get('kind') === 'partner' ? 'partner' : 'member'];
  return <Builder key={saved ? `${saved.id}` : 'new'} saved={saved} start={saved ?? start} answer={data} />;
}

const readDraft = (key: string): { name: string; config: FormConfig } | null => { try { return JSON.parse(sessionStorage.getItem(key) ?? 'null'); } catch { return null; } };

function Builder({ saved, start, answer }: { saved?: LeadForm; start: { name: string; config: FormConfig }; answer: FormsAnswer }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const go = useNavigate(); const editable = can('setup.customize');
  // Edits that were not saved wait in this tab, so leaving the page never loses them.
  const draftKey = `supportsync.lead-form.${saved?.id ?? start.config.kind}`; const [draft] = useState(() => readDraft(draftKey)); const [kept, setKept] = useState(Boolean(draft));
  const [name, setName] = useState(draft?.name ?? start.name); const [config, setConfig] = useState(draft?.config ?? start.config); const [changed, setChanged] = useState(!saved || Boolean(draft)); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<Question | null>(null); const [trying, setTrying] = useState(false); const [sharing, setSharing] = useState(false);
  const queues = useQuery({ queryKey: ['records', 'task_queue', 'choices'], queryFn: () => api<{ records: Array<{ id: string; name: string }> }>('/api/o/task_queue/query', { json: { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 } }), enabled: editable });
  const fields = [...answer.fields[config.kind], SOURCE]; const asked = config.questions; const left = fields.filter((f) => !asked.some((q) => q.key === f.key));
  const set = (patch: Partial<FormConfig>) => { setConfig({ ...config, ...patch }); setChanged(true); };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const drop = ({ active, over }: DragEndEvent) => { if (over && active.id !== over.id) set({ questions: arrayMove(asked, asked.findIndex((q) => q.key === active.id), asked.findIndex((q) => q.key === over.id)) }); };
  const label = (key: string) => asked.find((q) => q.key === key)?.label || fields.find((f) => f.key === key)?.label || key;
  const factsOf = (q: Question) => { const f = fields.find((x) => x.key === q.key); return [q.required && 'Required', q.hidden && (q.param ? `Hidden, from ${q.param}` : `Hidden, ${f?.options?.find((o) => o.value === q.value)?.label ?? q.value ?? 'empty'}`), q.showIf && `After ${label(q.showIf.key)}: ${fields.find((x) => x.key === q.showIf!.key)?.options?.find((o) => o.value === q.showIf!.value)?.label ?? q.showIf.value}`, q.once && 'Once per device'].filter((x): x is string => Boolean(x)); };
  const health = config.kind === 'member' && asked.some((q) => fields.find((f) => f.key === q.key)?.health);
  useEffect(() => { if (changed && (name !== start.name || config !== start.config)) sessionStorage.setItem(draftKey, JSON.stringify({ name, config })); }, [changed, name, config, start, draftKey]);
  const discard = () => { sessionStorage.removeItem(draftKey); setName(start.name); setConfig(start.config); setChanged(!saved); setKept(false); };
  const save = async () => {
    setBusy(true); setProblem(null);
    try {
      const done = await api<{ id: string; active: boolean; approval: string }>(saved ? `/api/crm/lead-forms/${saved.id}` : '/api/crm/lead-forms', { method: saved ? 'PATCH' : 'POST', json: { name, config } });
      sessionStorage.removeItem(draftKey); setChanged(false); setKept(false); await client.invalidateQueries({ queryKey: ['lead-forms'] }); message.success('Form saved'); if (!saved) setTimeout(() => void go(`/crm/lead-forms/${done.id}`, { replace: true }));
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the form.'); } finally { setBusy(false); }
  };
  const act = async (work: () => Promise<unknown>, said: string) => { try { await work(); message.success(said); await client.invalidateQueries({ queryKey: ['lead-forms'] }); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } };
  const turn = (active: boolean) => act(() => api(`/api/crm/lead-forms/${saved!.id}`, { method: 'PATCH', json: { active } }), active ? 'Form turned on' : 'Form turned off');
  const approve = () => act(() => api('/api/actions/approve_lead_form', { json: { form_id: saved!.id } }), 'Form approved');
  const needs = saved?.approval === 'needed' && !changed;
  const main = changed ? editable && <Button type="primary" loading={busy} onClick={() => void save()}>Save form</Button>
    : needs && answer.canApprove && saved?.config.privacyNoticeUrl ? <Button type="primary" onClick={() => void approve()}>Approve form</Button>
      : saved && !saved.active && !needs && editable ? <Button type="primary" onClick={() => void turn(true)}>Turn on</Button> : saved?.active ? <Button type="primary" onClick={() => setSharing(true)}>Share form</Button> : null;
  return (
    <Page>
      <Head back={{ to: '/crm/lead-forms', label: 'Web-to-lead forms' }} tab={name || 'Lead form'} title={name || 'New form'} status={saved && (needs ? <Status tone="warn">Needs approval</Status> : saved.active ? <Status tone="good">On</Status> : <Status tone="none">Off</Status>)}
        about={config.kind === 'partner' ? 'For partners' : 'For people who ask for services'}
        actions={<><MoreActions items={saved && editable && saved.active ? [{ key: 'off', label: 'Turn off', onClick: () => void turn(false) }] : []}><Button onClick={() => setTrying(true)}>Try form</Button></MoreActions>{main}</>} />
      <Notice of={[
        problem && { tone: 'bad', title: problem },
        kept && { tone: 'info', title: 'These changes are not saved yet', action: <Button onClick={discard}>Discard changes</Button> },
        health && !config.privacyNoticeUrl && { tone: 'warn', title: 'Add the link to your privacy notice', why: 'This form asks about health. It stays off until the privacy officer approves it.' },
        needs && saved?.config.privacyNoticeUrl && !answer.canApprove && { tone: 'info', title: 'Waiting for the privacy officer', why: 'This form asks about health. The privacy officer has a task to approve it.' },
      ]} />
      <Columns side={<>
        <Side title="Leads">
          <Form layout="vertical" disabled={!editable}>
            <Form.Item label="Queue"><Select aria-label="Queue" allowClear placeholder="None" value={config.queueId ?? undefined} onChange={(queueId) => set({ queueId: queueId ?? null, ...(queueId ? { ownerId: null } : {}) })} showSearch={searchBox(queues.data?.records.length ?? 0)} options={(queues.data?.records ?? []).map((q) => ({ value: q.id, label: q.name }))} notFoundContent="No queues" /></Form.Item>
            {!config.queueId && <Form.Item label="Owner"><UserInput value={config.ownerId ?? undefined} onChange={(v) => set({ ownerId: (v as string | null) ?? null })} /></Form.Item>}
            <Form.Item label="Campaign"><LookupInput object="campaign" value={config.campaignId ?? undefined} onChange={(v) => set({ campaignId: (v as string | null) ?? null })} /></Form.Item>
          </Form>
        </Side>
        {saved && <Side title="About"><Facts items={[['Leads', saved.submissions], ['Created', formatDate(saved.created_at)], saved.approval === 'approved' && ['Approved', `${saved.approver ?? ''}, ${formatDate(saved.approved_at)}`]]} /></Side>}
      </>}>
        <Form layout="vertical" disabled={!editable}>
          <Form.Item label="Form name" htmlFor="form-name" required><Input id="form-name" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setChanged(true); }} /></Form.Item>
          <Form.Item label="Heading" htmlFor="form-heading"><Input id="form-heading" value={config.heading ?? ''} maxLength={120} onChange={(e) => set({ heading: e.target.value })} /></Form.Item>
          <Form.Item label="Introduction" htmlFor="form-intro"><Input.TextArea id="form-intro" value={config.intro ?? ''} maxLength={600} autoSize={{ minRows: 2, maxRows: 6 }} onChange={(e) => set({ intro: e.target.value })} /></Form.Item>
        </Form>
        <Section title="Questions" count={asked.length + 1} extra={editable && left.length > 0 && <Dropdown trigger={['click']} menu={{ className: 'crm-q-menu', items: left.map((f) => ({ key: f.key, label: f.label })), onClick: ({ key }) => set({ questions: [...asked, key === 'source_detail' ? { key, hidden: true, param: 'utm_source' } : { key }] }) }}><Button>Add question</Button></Dropdown>}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
            <SortableContext items={asked.map((q) => q.key)} strategy={verticalListSortingStrategy}>
              <ol className="crm-q">
                <li className="is-fixed"><div className="crm-q-open"><b>First name</b><span>Required</span></div></li>
                {asked.map((q) => <Row key={q.key} q={q} field={fields.find((f) => f.key === q.key)} facts={factsOf(q)} editable={editable} onEdit={() => setEditing(q)} onRemove={() => set({ questions: asked.filter((x) => x.key !== q.key).map((x) => (x.showIf?.key === q.key ? { ...x, showIf: undefined } : x)) })} />)}
              </ol>
            </SortableContext>
          </DndContext>
        </Section>
        <Section title="Consent and confirmation">
          <Form layout="vertical" disabled={!editable}>
            <Form.Item label="Consent text" htmlFor="form-consent"><Input.TextArea id="form-consent" value={config.consentText ?? ''} placeholder="I agree to be contacted." maxLength={600} autoSize onChange={(e) => set({ consentText: e.target.value })} /></Form.Item>
            {config.kind === 'member' && <Form.Item label="Privacy notice link" htmlFor="form-notice" required={health}><Input id="form-notice" type="url" value={config.privacyNoticeUrl ?? ''} placeholder="https://" maxLength={500} onChange={(e) => set({ privacyNoticeUrl: e.target.value.trim() })} /></Form.Item>}
            <Form.Item label="After sending"><Choose label="After sending" disabled={!editable} value={config.redirectUrl === undefined || config.redirectUrl === null ? 'message' : 'page'} onChange={(v) => set({ redirectUrl: v === 'page' ? '' : null })} options={[{ value: 'message', label: 'Show a message' }, { value: 'page', label: 'Go to a page' }]} /></Form.Item>
            {config.redirectUrl === undefined || config.redirectUrl === null ? <Form.Item label="Message" htmlFor="form-thanks"><Input.TextArea id="form-thanks" value={config.thanks ?? ''} maxLength={400} autoSize onChange={(e) => set({ thanks: e.target.value })} /></Form.Item>
              : <Form.Item label="Page address" htmlFor="form-page"><Input id="form-page" type="url" value={config.redirectUrl} placeholder="https://" maxLength={500} onChange={(e) => set({ redirectUrl: e.target.value.trim() })} /></Form.Item>}
          </Form>
        </Section>
      </Columns>
      {editing && <QuestionPanel q={editing} before={asked.slice(0, asked.findIndex((q) => q.key === editing.key))} fields={fields} onClose={() => setEditing(null)} onSave={(next) => { set({ questions: asked.map((q) => (q.key === next.key ? next : q)) }); setEditing(null); }} />}
      {trying && <TryForm config={config} fields={fields} onClose={() => setTrying(false)} />}
      {sharing && saved && <ShareDialog form={saved} onClose={() => setSharing(false)} />}
    </Page>
  );
}
