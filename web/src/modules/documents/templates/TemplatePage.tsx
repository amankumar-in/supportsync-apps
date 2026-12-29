// One template: the text with its merge fields and a preview with a real member, or an agency's own PDF with merge fields
// dragged onto its boxes. A health plan's form is never mapped here.
import { historyItem } from '../../../platform/FieldValue';
import { count } from '../../../lib/format';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, AutoComplete, Button, Checkbox, Dropdown, Form, Input, InputNumber, Modal, Segmented, Select, Skeleton, Typography } from 'antd';
import { getDocument } from 'pdfjs-dist';
import { Fragment, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { act } from '../../../lib/act';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput } from '../../../platform/FieldInput';
import { ListInput } from '../../../platform/ListInput';
import { Section, Columns, Head, MoreActions, Notice, Nothing, Page, Side, Status } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { contentPath, errorText, fetchBytes } from '../api';
import { MergeEditor } from '../merge/MergeEditor';
import type { Group } from '../merge/model';
import { PdfPages } from '../PdfPages';
import { SendManyDrawer } from '../sign/SigningDialogs';
import { ApproveTemplate } from '../../../shell/TemplateApproval';
import { approvalOf, KINDS, STATUS } from './TemplatesPage';
import '../../../styles/documents-merge.css';

interface MapRow { control: string; label?: string; rule: string; source?: string; transform?: string; on_state?: string; blank_when?: string }
interface Template { id: string; name: string; kind: string; status: string; folder: string | null; category: string | null; letter_use: string | null; language: string | null; body: string | null; font_size: number | null; blank_document_id: string | null; mapping: MapRow[] | null; version: number; summary: string | null; what_it_means: string | null; signing_message: string | null; lawyer_approval: string | null; consent_type: string | null; approved_at: string | null; approved_by: string | null; translator_review: string | null; verbal_allowed: boolean | null; verbal_script: string | null; placed_fields: unknown[] | null; program_ids: string[] | null; role_ids: string[] | null }
interface State { next: { values: Partial<Template>; starts_on: string | null; written_by_name: string | null; written_at: string } | null; versions: Array<{ version: number; created_at: string; created_by_name: string | null }>; uses: Array<{ kind: string; name: string; to: string | null }> }
const RULES = [{ value: 'mapped', label: 'From the record' }, { value: 'staff_entry', label: 'Entered manually' }, { value: 'attested', label: 'Checked by reviewer' }, { value: 'never_fill', label: 'Completed by hand' }];
const NONE: Group[] = [];
const DRAG = 'application/x-supportsync-field';

export function TemplatePage() {
  const { id } = useParams();
  const { message, modal } = App.useApp();
  const { can, personName, picklist } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['document-template', id], queryFn: () => api<Template>(`/api/o/document_template/${id}`) });
  const fields = useQuery({ queryKey: ['merge-fields'], queryFn: () => api<{ groups: Group[] }>('/api/documents/merge-fields').then((r) => r.groups) });
  const state = useQuery({ queryKey: ['document-template-state', id], queryFn: () => act<State>('get_document_template_state', { template_id: id }) }); const next = q.data?.status === 'active' ? state.data?.next ?? null : null;
  const [draft, setDraft] = useState<Partial<Template>>({}); const [publishing, setPublishing] = useState(false); const [when] = Form.useForm<{ starts_on?: string | null }>();
  const [member, setMember] = useState<string | null>(null);
  const [many, setMany] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The fields the server named when it refused: marked in red until they are changed.
  const [refused, setRefused] = useState<Record<string, string>>({});
  const editable = can('document_template.edit');
  // A template in use shows its draft, when there is one: that is what is being written. What is in use stays until the draft is published.
  const t = q.data ? { ...q.data, ...(next?.values ?? {}), ...draft } : null; const beside = t?.status === 'active' && t.kind !== 'pdf_form';
  const dirty = Object.keys(draft).length > 0;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const [shown, setShown] = useState('');
  useEffect(() => { const timer = setTimeout(() => setShown(t?.body ?? ''), 500); return () => clearTimeout(timer); }, [t?.body]);
  const preview = useQuery({
    queryKey: ['template-preview', id, shown, member], retry: false, enabled: Boolean(shown) && t?.kind !== 'pdf_form',
    queryFn: () => api<{ text: string; missing: string[]; held: Array<{ field: string; reason: string }>; stops: string | null; unknown: string[]; unwritten: string[] }>('/api/documents/templates/preview', { json: { body: shown, member_id: member, sample: !member } }),
  });

  const filed = useQuery({ queryKey: ['template-folders'], enabled: editable, queryFn: () => api<{ records: Array<{ folder: string | null }> }>('/api/o/document_template/query', { json: { pageSize: 200 } }).then((r) => [...new Set(r.records.flatMap((x) => (x.folder ? [x.folder] : [])))].sort((a, b) => a.localeCompare(b))) }); const folders = filed.data ?? [];
  const link = useQuery({ queryKey: ['template-open-link', id], enabled: t?.status === 'active' && editable && t.kind !== 'pdf_form', queryFn: () => api<{ active: boolean; used: number }>(`/api/esign/templates/${id}/link`) });
  // The same page that is printed, sent or signed.
  // What stops a letter, or a paper to sign that is no consent form, from being put in use: a field that does not exist, a blank nobody filled in.
  const stops = t && (t.kind === 'letter' || (t.kind === 'signable' && !t.consent_type)) ? preview.data?.stops ?? null : null;
  const paper = useQuery({
    queryKey: ['template-paper', id, shown, member, t?.font_size], retry: false, gcTime: 0, placeholderData: keepPreviousData, enabled: Boolean(shown.trim()) && t?.kind !== 'pdf_form' && preview.isSuccess,
    queryFn: async () => (await fetchBytes('/api/documents/templates/preview-pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: shown, member_id: member, sample: !member, name: t?.name, font_size: t?.font_size ?? undefined }) })).data,
  });

  const save = async (patch: Partial<Template>, done: string) => {
    setBusy(true); setProblem(null); setRefused({});
    try {
      const { mapping, folder, ...rest } = patch;
      // The text first: it is what a server refuses. Folder and field mapping follow only when it was saved, so a refusal leaves nothing half changed.
      if (beside && !('status' in rest)) { if (Object.keys(rest).length) await act('save_document_template_draft', { template_id: id, values: rest }); }
      else if (Object.keys(rest).length) await api(`/api/o/document_template/${id}`, { method: 'PATCH', json: rest });
      if (mapping) await api(`/api/documents/templates/${id}/mapping`, { method: 'PUT', json: { mapping } });
      // Where a template is filed is no part of its text: it moves also when the text waits as a draft.
      if (folder !== undefined) await api(`/api/o/document_template/${id}`, { method: 'PATCH', json: { folder } });
      await client.invalidateQueries({ queryKey: ['document-template', id] });
      void client.invalidateQueries({ queryKey: ['document-templates'] }); await client.invalidateQueries({ queryKey: ['document-template-state', id] });
      setDraft({}); void message.success(done);
    } catch (error) { setProblem(errorText(error)); void client.invalidateQueries({ queryKey: ['document-template', id] }); if (error instanceof ApiError) setRefused(Object.fromEntries(error.fields.map((f) => [f.path, f.message]))); }
    finally { setBusy(false); }
  };

  const publish = async (v: { starts_on?: string | null }) => {
    try {
      const { starts_on } = await act<{ starts_on: string | null }>('publish_document_template', { template_id: id, starts_on: v.starts_on ?? null }); setPublishing(false);
      await client.invalidateQueries({ queryKey: ['document-template', id] }); await client.invalidateQueries({ queryKey: ['document-template-state', id] }); void client.invalidateQueries({ queryKey: ['document-templates'] });
      void message.success(starts_on ? `New version starts on ${formatDate(starts_on)}` : 'New version in use');
    } catch (error) { setPublishing(false); setProblem(errorText(error)); if (error instanceof ApiError) setRefused(Object.fromEntries(error.fields.map((f) => [f.path, f.message]))); }
  };
  const [approving, setApproving] = useState(false); const [view, setView] = useState<'read' | 'edit'>();
  const unwritten = preview.data?.unwritten ?? [];
  const toWrite = unwritten.length ? `Nothing is written under ${unwritten.map((p) => `“${p}”`).join(' and ')}. Whoever sends this letter has to write it.` : ''; const refreshAll = async () => { await client.invalidateQueries({ queryKey: ['document-template', id] }); await client.invalidateQueries({ queryKey: ['document-template-state', id] }); void client.invalidateQueries({ queryKey: ['document-templates'] }); };
  const discard = async () => { try { await act('discard_document_template_draft', { template_id: id }); setDraft({}); await client.invalidateQueries({ queryKey: ['document-template-state', id] }); void message.success('Draft discarded'); } catch (error) { setProblem(errorText(error)); } };

  if (q.isLoading || state.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (q.error || !t) return <Page><Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  const set = (patch: Partial<Template>) => { setDraft((d) => ({ ...d, ...patch })); setRefused((r) => Object.fromEntries(Object.entries(r).filter(([path]) => !(path in patch)))); };
  const red = (path: keyof Template) => (refused[path] ? { validateStatus: 'error' as const, help: refused[path] } : {});
  const status = STATUS[t.status] ?? { tone: 'none' as const, label: t.status }; 
  // New words in the draft take the approval of the version in use away, until the draft has its own.
  const reworded = next && (['body', 'summary', 'what_it_means', 'verbal_script', 'language'] as const).some((k) => k in next.values && (next.values[k] ?? null) !== (q.data?.[k] ?? null)); const approval = approvalOf(reworded ? { ...t, approved_at: next.values.approved_at ?? null, lawyer_approval: next.values.lawyer_approval ?? null } : t);
  // Said once: by the notice with its button while there is one, else beside the status.
  const unapproved = approval?.tone === 'warn' && !dirty;
  const signable = t.kind === 'signable'; const sends = t.status === 'active' && !dirty && ['signable', 'letter'].includes(t.kind);
  // An open link is for people we do not know yet, so its text can name no member.
  const forAnyone = !/\{\{[^}]*\b(member|episode|record|staff)\./.test(t.body ?? '');
  /** An earlier wording comes back as changes that are not saved yet. */
  const bringBack = async (version: number) => {
    try { const { versions } = await api<{ versions: Array<{ version: number; snapshot: Partial<Template> }> }>(`/api/documents/templates/${id}/versions`); const old = versions.find((v) => v.version === version)?.snapshot; if (old) set({ body: old.body, font_size: old.font_size, summary: old.summary, what_it_means: old.what_it_means, verbal_allowed: old.verbal_allowed, verbal_script: old.verbal_script, signing_message: old.signing_message }); void message.info(`Version ${version} is in the editor. Save it to keep it.`); } catch (error) { setProblem(errorText(error)); }
  };
  const openLink = async (method: 'POST' | 'DELETE') => {
    setProblem(null);
    try { const r = await api<{ path?: string }>(`/api/esign/templates/${id}/link`, { method }); if (r.path) setMade(`${window.location.origin}${r.path}`); else void message.success('Open link turned off'); await link.refetch(); } catch (error) { setProblem(errorText(error)); }
  };
  const setStatus = (next: string, done: string) => void save({ status: next }, done);

  return (
    <Page cards parts>
      <Head back={{ to: '/documents/templates', label: 'Templates' }} title={t.name} status={<>{!(unapproved && t.status === 'active') && <Status tone={status.tone}>{status.label}</Status>}{approval && !unapproved && ' '}{approval && !unapproved && <Status tone={approval.tone}>{approval.label}</Status>}</>} about={`${KINDS.find((k) => k.value === t.kind)?.label} · Version ${t.version}${t.placed_fields?.length ? ` · ${count(t.placed_fields.length, 'field')} placed` : ''}`}
        actions={editable ? (
          <>
            <Dropdown trigger={['click']} menu={{ items: [
              ...(sends && can('signature_request.create') ? [{ key: 'many', label: 'Send to many', onClick: () => setMany(true) }] : []),
              ...(sends ? [link.data?.active ? { key: 'unlink', label: 'Turn off open link', onClick: () => modal.confirm({ title: 'Turn off open link?', content: `Signed ${link.data!.used} times. The link stops working at once.`, okText: 'Turn off', onOk: () => openLink('DELETE') }) } : { key: 'link', label: 'Make open link', disabled: !forAnyone, title: forAnyone ? undefined : 'The text uses member information', onClick: () => void openLink('POST') }, { type: 'divider' as const }] : []),
              ...(next ? [{ key: 'discard', label: 'Discard draft', onClick: () => modal.confirm({ title: 'Discard this draft?', content: `Version ${q.data!.version} stays in use.`, okText: 'Discard', okButtonProps: { danger: true }, onOk: discard }) }] : []),
              ...(t.status === 'active' && !next ? [{ key: 'draft', label: 'Return to draft', onClick: () => setStatus('draft', 'Template returned to draft') }] : []),
              ...(t.status !== 'retired' ? [{ key: 'retire', label: 'Retire', onClick: () => modal.confirm({ title: 'Retire this template?', content: `${state.data?.uses.length ? `${state.data.uses.length === 1 ? 'One place uses' : `${state.data.uses.length} places use`} it: ${state.data.uses.slice(0, 5).map((u) => u.name).join(', ')}. ` : ''}You can’t create new documents from it. Existing documents aren’t affected.`, okText: 'Retire', onOk: () => save({ status: 'retired' }, 'Template retired') }) }] : []),
              historyItem('document_template', id!),
            ] }}><Button icon={<Icon name="more" />} aria-label="More actions" /></Dropdown>
            {beside && next && !dirty ? <Button type="primary" onClick={() => setPublishing(true)}>Publish</Button> : t.status !== 'active' && !dirty ? <Button type="primary" loading={busy} onClick={() => setStatus('active', 'Template in use')}>Put in use</Button> : dirty && <Button type="primary" loading={busy} onClick={() => void save(draft, beside ? 'Draft saved' : 'Template saved')}>{beside ? 'Save draft' : 'Save template'}</Button>}
          </>
        ) : <MoreActions items={[historyItem('document_template', id!)]} />} />
      <Notice of={[problem && { tone: 'bad', title: problem }, next && { tone: 'info', title: next.starts_on ? `This version starts on ${formatDate(next.starts_on)}. Version ${q.data!.version} is in use until then.` : `You are looking at a draft. Version ${q.data!.version} is in use.`, why: next.written_by_name && `Changed by ${next.written_by_name}, ${formatDateTime(next.written_at)}` }, unapproved && { tone: 'warn', title: next ? 'This draft is not approved for real members' : 'Not approved for real members', why: toWrite || undefined, action: can('setup.customize') ? <Button data-saves type={t.status === 'active' && !next && !toWrite ? 'primary' : 'default'} onClick={() => setApproving(true)}>Approve</Button> : undefined }]} />
      {approving && <ApproveTemplate template={{ template_id: t.id, name: t.name, language: t.language ?? 'English', can_approve: true }} draft={Boolean(next)} unwritten={toWrite} onClose={(done) => { setApproving(false); if (done) void refreshAll(); }} />}
      {t.kind === 'pdf_form' ? <Mapping template={t} groups={fields.data ?? []} editable={editable} onBlank={(blank) => void save({ blank_document_id: blank }, 'Form chosen')} onChange={(mapping) => set({ mapping })} /> : (
        <Columns side={(
          <>
          <Side title="Sample" extra={paper.data && <Button type="link" size="small" onClick={() => setLarge(true)}>See the page</Button>}>
            {can('member.view') && <LookupInput object="member" value={member ?? undefined} onChange={(v) => setMember(v ?? null)} placeholder="Sample person" />}
            {preview.error ? <p className="dx-problem" role="alert">{errorText(preview.error)}</p> : preview.data ? (
              <>
                {stops && <p className="dx-problem" role="alert">{t.status === 'active' && !next && !dirty ? 'To correct' : 'Before this template can be in use'}: {stops}</p>}
                {preview.data.held.length > 0 && <p className="dx-problem">Not printed: {preview.data.held.map((h) => h.field).join(', ')}. {preview.data.held[0]!.reason}</p>}
                {member && preview.data.missing.length > 0 && <p className="dx-quiet">Not on file: {preview.data.missing.join(', ')}</p>}
                {paper.error && <p className="dx-problem" role="alert">{errorText(paper.error)}</p>}
              </>
            ) : <p className="dx-quiet">{shown ? 'Loading' : 'No text yet'}</p>}
          </Side>
          {approval?.tone === 'good' && <Side title="Approval"><p>{t.approved_at ? `Approved${t.approved_by ? ` by ${personName(t.approved_by)}` : ''}, ${formatDate(t.approved_at)}` : 'Approved'}</p>{t.lawyer_approval && <p className="dx-quiet">Lawyer: {t.lawyer_approval}</p>}{t.translator_review && <p className="dx-quiet">Translation: {t.translator_review}</p>}<p className="dx-quiet">New wording needs a new approval.</p></Side>}
          {state.data && <Side title="Where it is used">{state.data.uses.length ? <ul className="dx-uses">{state.data.uses.map((u, i) => <li key={i}><span className="dx-quiet">{u.kind}</span> {u.to ? <Link to={u.to}>{u.name}</Link> : u.name}</li>)}</ul> : <p className="dx-quiet">No rule, workflow or packet uses it.</p>}</Side>}
          {state.data && state.data.versions.length > 0 && <Side title="Versions"><ul className="dx-uses">{state.data.versions.map((v) => <li key={v.version}><b>Version {v.version}</b>{v.version === q.data!.version && q.data!.status === 'active' ? ' · In use' : ''}<div className="dx-quiet">From {formatDate(v.created_at)}{v.created_by_name && ` · ${v.created_by_name}`}{editable && v.version !== q.data!.version && <> · <Button type="link" size="small" className="dx-inline" onClick={() => void bringBack(v.version)}>Use this wording</Button></>}</div></li>)}</ul></Side>}
          </>
        )}>
          <Section title="Text">
            <Segmented block={false} value={view ?? (t.body && !refused.body ? 'read' : 'edit')} onChange={(v) => setView(v as 'read' | 'edit')} options={[{ value: 'read', label: 'As sent' }, { value: 'edit', label: 'Edit' }]} />
            {(view ?? (t.body && !refused.body ? 'read' : 'edit')) === 'read'
              ? <div className="ss-gap-top">{preview.data ? <Finished text={preview.data.text} unwritten={unwritten} /> : preview.error ? <p className="dx-problem" role="alert">{errorText(preview.error)}</p> : <Skeleton active />}</div>
              : <Form layout="vertical" disabled={!editable} className="ss-gap-top"><Form.Item required {...red('body')}><MergeEditor value={t.body ?? ''} onChange={(body) => set({ body })} groups={fields.data ?? NONE} label="Text" disabled={!editable} wrong={stops ? preview.data?.unknown : undefined} /></Form.Item></Form>}
          </Section>
          <Section title="Settings"><Form layout="vertical" disabled={!editable}>
            <Form.Item label="Name" required {...red('name')}><Input value={t.name} onChange={(e) => set({ name: e.target.value })} maxLength={160} /></Form.Item>
            <Form.Item label="Folder"><AutoComplete allowClear value={t.folder ?? ''} onChange={(v?: string) => set({ folder: v || null })} options={folders.map((f) => ({ value: f }))}><Input maxLength={80} /></AutoComplete></Form.Item>
            <Form.Item label="Category"><Select allowClear value={t.category ?? undefined} onChange={(v) => set({ category: v ?? null })} options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            {t.kind === 'letter' && <Form.Item label="Used for"><Select allowClear value={t.letter_use ?? undefined} onChange={(v) => set({ letter_use: v ?? null })} options={(picklist('letter_use')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
            {t.kind === 'letter' && <Form.Item label="Language"><Select showSearch={{ optionFilterProp: 'label' }} value={t.language ?? 'English'} onChange={(v) => set({ language: v })} options={(picklist('language')?.options ?? []).map((o) => ({ value: o.label, label: o.label }))} /></Form.Item>}
            <Form.Item label="Programs" htmlFor="dt-programs"><ListInput id="dt-programs" listOf="program" placeholder="Every program" disabled={!editable} value={t.program_ids} onChange={(program_ids) => set({ program_ids })} /></Form.Item>
            <Form.Item label="Roles" htmlFor="dt-roles"><ListInput id="dt-roles" listOf="role" placeholder="Every role" disabled={!editable} value={t.role_ids} onChange={(role_ids) => set({ role_ids })} /></Form.Item>
            <Form.Item label="Font size" required={signable} {...red('font_size')}><InputNumber min={9} max={18} precision={0} value={t.font_size ?? 11} onChange={(v) => set({ font_size: v ?? 11 })} /></Form.Item>
            {signable && (
              <>
                <Form.Item label="Summary for the signer" required={signable} {...red('summary')}><Input.TextArea value={t.summary ?? ''} onChange={(e) => set({ summary: e.target.value })} autoSize /></Form.Item>
                <Form.Item label="Meaning of signature" required={signable} {...red('what_it_means')}><Input.TextArea value={t.what_it_means ?? ''} onChange={(e) => set({ what_it_means: e.target.value })} autoSize /></Form.Item>
                <Form.Item><Checkbox checked={t.verbal_allowed === true} onChange={(e) => set({ verbal_allowed: e.target.checked })}>Verbal consent allowed</Checkbox></Form.Item>
                {t.verbal_allowed && <Form.Item label="Verbal consent script"><Input.TextArea value={t.verbal_script ?? ''} onChange={(e) => set({ verbal_script: e.target.value })} autoSize={{ minRows: 2 }} /></Form.Item>}
                <Form.Item label="Message to signers"><Input.TextArea value={t.signing_message ?? ''} onChange={(e) => set({ signing_message: e.target.value })} autoSize /></Form.Item>
              </>
            )}
          </Form></Section>
        </Columns>
      )}
      <Modal open={publishing} title={`Publish version ${q.data!.version + 1}`} okText="Publish" onOk={() => when.submit()} onCancel={() => setPublishing(false)} destroyOnHidden>
        <Form form={when} layout="vertical" onFinish={(v: { starts_on?: string | null }) => void publish(v)}>
          <Form.Item name="starts_on" label="In use from (optional)" extra="Leave it empty to start now. Documents already made keep their version."><DateInput /></Form.Item>
        </Form>
      </Modal>
      {many && <SendManyDrawer templateId={t.id} onClose={() => setMany(false)} />}
      <Modal open={Boolean(made)} title="Open link" footer={<Button onClick={() => setMade(null)}>Close</Button>} onCancel={() => setMade(null)}><p>Shown once. Copy it now.</p><Typography.Text copyable>{made}</Typography.Text></Modal>
      <Modal open={large} title="Preview" width={900} footer={null} onCancel={() => setLarge(false)} destroyOnHidden><PdfPages data={paper.data ?? null} /></Modal>
    </Page>
  );
}

interface Box { control: string; page: number; x: number; y: number; w: number; h: number }
/** Where each box of the form sits, read from the PDF in the browser. */
async function boxesOf(data: ArrayBuffer): Promise<Box[]> {
  const task = getDocument({ data: new Uint8Array(data.slice(0)) });
  const out: Box[] = [];
  try {
    const pdf = await task.promise;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const view = page.getViewport({ scale: 1 });
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== 'Widget' || !a.fieldName) continue;
        const r = a.rect as number[];
        const [x1, y1] = view.convertToViewportPoint(r[0]!, r[1]!) as [number, number];
        const [x2, y2] = view.convertToViewportPoint(r[2]!, r[3]!) as [number, number];
        out.push({ control: a.fieldName as string, page: n, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      }
    }
  } finally { void task.destroy(); }
  return out;
}

function Mapping({ template, groups, editable, onBlank, onChange }: { template: Template; groups: Group[]; editable: boolean; onBlank: (id: string) => void; onChange: (mapping: MapRow[]) => void }) {
  const blank = template.blank_document_id;
  const info = useQuery({ queryKey: ['form-controls', blank], enabled: Boolean(blank), retry: false, queryFn: () => api<{ plan_form: string | null; controls: Array<{ name: string; type: string; signature: boolean }> }>(`/api/documents/forms/${blank}/controls`) });
  const file = useQuery({ queryKey: ['form-bytes', blank], enabled: Boolean(blank), retry: false, gcTime: 0, queryFn: async () => { const got = await fetchBytes(contentPath(blank!)); return { data: got.data, boxes: await boxesOf(got.data) }; } });
  const [picked, setPicked] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const rows = template.mapping ?? [];
  const row = (control: string) => rows.find((r) => r.control === control);
  const put = (control: string, patch: Partial<MapRow> | null) => {
    const rest = rows.filter((r) => r.control !== control);
    onChange(patch ? [...rest, { control, rule: 'mapped', ...row(control), ...patch }] : rest);
  };
  if (!blank || pick !== null) {
    return (
      <div className="l-grid l-g4 l-mb12">
        <span>Blank form (a PDF in Documents)</span>
        <LookupInput object="document" value={pick || undefined} onChange={(v) => setPick(v ?? '')} placeholder="Search documents" />
        <span className="dx-actions l-m0">{blank && <Button onClick={() => setPick(null)}>Cancel</Button>}<Button disabled={!pick || !editable} onClick={() => { onBlank(pick!); setPick(null); }}>Use this form</Button></span>
      </div>
    );
  }
  if (info.isLoading || file.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (info.error || file.error || !info.data || !file.data) return <Nothing title={errorText(info.error ?? file.error)} action={<Button onClick={() => setPick('')}>Choose another form</Button>} />;
  if (info.data.plan_form) return <Nothing title={`This is the health plan form ${info.data.plan_form}`} action={<Button onClick={() => setPick('')}>Choose another form</Button>}>Fill plan forms from the Plan forms pages.</Nothing>;
  if (!info.data.controls.length) return <Nothing title="This PDF has no boxes to fill" action={<Button onClick={() => setPick('')}>Choose another form</Button>} />;
  const all = groups.filter((g) => !g.list).flatMap((g) => g.fields.map((f) => ({ value: f.path, label: `${g.label}: ${f.label}` })));
  const sel = picked ? info.data.controls.find((c) => c.name === picked) : null;
  const current = picked ? row(picked) : undefined;
  return (
    <Columns side={(
      <>
        {sel && (
          <Side title={sel.name}>
            {sel.signature ? <p>A signature box. A person signs it by hand.</p> : (
              <Form layout="vertical" disabled={!editable}>
                <Form.Item label="Filled"><Select allowClear value={current?.rule} onChange={(rule) => put(sel.name, rule ? { rule } : null)} options={RULES} placeholder="Not set" /></Form.Item>
                {current?.rule === 'mapped' && <Form.Item label="Field"><Select value={current.source} onChange={(source) => put(sel.name, { source })} options={all} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
              </Form>
            )}
          </Side>
        )}
        <Side title="Fields" extra={<Button type="link" size="small" onClick={() => setPick('')}>Change form</Button>}>
          <p className="dx-quiet">{rows.length} of {info.data.controls.length} boxes set</p>
          <ul className="dx-fields">
            {all.map((f) => <li key={f.value}><button type="button" draggable={editable} disabled={!editable} onDragStart={(e) => e.dataTransfer.setData(DRAG, f.value)} onClick={() => { if (picked) put(picked, { rule: 'mapped', source: f.value }); }}>{f.label}</button></li>)}
          </ul>
        </Side>
      </>
    )}>
      <PdfPages data={file.data.data} overlay={(page) => file.data!.boxes.filter((b) => b.page === page.number).map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} className={`dx-box${row(b.control) ? ' is-set' : ''}${picked === b.control ? ' is-picked' : ''}`} tabIndex={0} role="button" aria-label={b.control} onClick={() => setPicked(b.control)} onKeyDown={(e) => { if (e.key === 'Enter') setPicked(b.control); }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const source = e.dataTransfer.getData(DRAG); if (source && editable) { e.preventDefault(); put(b.control, { rule: 'mapped', source }); setPicked(b.control); } }}><title>{row(b.control)?.source ?? b.control}</title></rect>
      ))} />
    </Columns>
  );
}

/** The words as the finished letter has them: its headings, its lists, and a marked place where something is still to be written. */
function Finished({ text, unwritten }: { text: string; unwritten: string[] }) {
  const plain = (line: string) => line.replace(/^#{1,6}\s+|^\*\*|\*\*$/g, '');
  return (
    <div className="dm-read">
      {text.split('\n').map((line, i, all) => {
        const l = line.trim(); if (!l || /^([-•*]|---)$/.test(l)) return null;
        // Lines that belong together, such as an address, stand close; a free line in the text parts them.
        if (!/^(#{1,6}\s|\*\*[^*]+\*\*$)/.test(l)) return <p key={i} className={all[i + 1]?.trim() ? 'is-near' : undefined}>{plain(l.replace(/^[-*]\s+/, '• '))}</p>;
        return <Fragment key={i}><h3>{plain(l)}</h3>{unwritten.includes(plain(l).replace(/:$/, '')) && <p className="is-unwritten">To be written for each letter</p>}</Fragment>;
      })}
    </div>
  );
}
