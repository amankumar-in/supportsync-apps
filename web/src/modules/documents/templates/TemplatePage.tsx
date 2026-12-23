// One template: the text with its merge fields and a preview with a real member, or an agency's own PDF with merge fields
// dragged onto its boxes. A health plan's form is never mapped here.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { getDocument } from 'pdfjs-dist';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { Columns, Head, Notice, Nothing, Page, Side, Status } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { contentPath, errorText, fetchBytes } from '../api';
import { MergeEditor } from '../merge/MergeEditor';
import type { Group } from '../merge/model';
import { PdfPages } from '../PdfPages';
import { KINDS, STATUS } from './TemplatesPage';

interface MapRow { control: string; label?: string; rule: string; source?: string; transform?: string; on_state?: string; blank_when?: string }
interface Template { id: string; name: string; kind: string; status: string; category: string | null; body: string | null; font_size: number | null; blank_document_id: string | null; mapping: MapRow[] | null; version: number; summary: string | null; what_it_means: string | null; check_question: string | null; check_options: string[] | null; check_answer: string | null }
const RULES = [{ value: 'mapped', label: 'From the record' }, { value: 'staff_entry', label: 'A person types it' }, { value: 'attested', label: 'A reviewer ticks it' }, { value: 'never_fill', label: 'Completed by hand' }];
const NONE: Group[] = [];
const DRAG = 'application/x-supportsync-field';

export function TemplatePage() {
  const { id } = useParams();
  const { message, modal } = App.useApp();
  const { can, picklist } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['document-template', id], queryFn: () => api<Template>(`/api/o/document_template/${id}`) });
  const fields = useQuery({ queryKey: ['merge-fields'], queryFn: () => api<{ groups: Group[] }>('/api/documents/merge-fields').then((r) => r.groups) });
  const [draft, setDraft] = useState<Partial<Template>>({});
  const [member, setMember] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const editable = can('document_template.edit');
  const t = q.data ? { ...q.data, ...draft } : null;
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
    queryFn: () => api<{ text: string; missing: string[]; held: Array<{ field: string; reason: string }> }>('/api/documents/templates/preview', { json: { body: shown, member_id: member } }),
  });

  // The same page that is printed, sent or signed.
  const paper = useQuery({
    queryKey: ['template-paper', id, shown, member, t?.font_size], retry: false, gcTime: 0, placeholderData: keepPreviousData, enabled: Boolean(shown.trim()) && t?.kind !== 'pdf_form' && preview.isSuccess,
    queryFn: async () => (await fetchBytes('/api/documents/templates/preview-pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: shown, member_id: member, name: t?.name, font_size: t?.font_size ?? undefined }) })).data,
  });

  const save = async (patch: Partial<Template>, done: string) => {
    setBusy(true); setProblem(null);
    try {
      const { mapping, ...rest } = patch;
      if (Object.keys(rest).length) await api(`/api/o/document_template/${id}`, { method: 'PATCH', json: rest });
      if (mapping) await api(`/api/documents/templates/${id}/mapping`, { method: 'PUT', json: { mapping } });
      await client.invalidateQueries({ queryKey: ['document-template', id] });
      void client.invalidateQueries({ queryKey: ['document-templates'] });
      setDraft({}); void message.success(done);
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };

  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (q.error || !t) return <Page><Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  const set = (patch: Partial<Template>) => setDraft((d) => ({ ...d, ...patch }));
  const status = STATUS[t.status] ?? { tone: 'none' as const, label: t.status };
  const setStatus = (next: string, done: string) => void save({ status: next }, done);

  return (
    <Page>
      <Head back={{ to: '/documents/templates', label: 'Document templates' }} title={t.name} status={<Status tone={status.tone}>{status.label}</Status>} about={`${KINDS.find((k) => k.value === t.kind)?.label} · Version ${t.version}`}
        actions={editable ? (
          <>
            <Dropdown trigger={['click']} menu={{ items: [
              ...(t.status === 'active' ? [{ key: 'draft', label: 'Return to draft', onClick: () => setStatus('draft', 'Template returned to draft') }] : []),
              ...(t.status !== 'retired' ? [{ key: 'retire', label: 'Retire', onClick: () => modal.confirm({ title: 'Retire this template?', content: 'New documents can’t be made from it. Documents already made stay.', okText: 'Retire', onOk: () => save({ status: 'retired' }, 'Template retired') }) }] : []),
            ] }}><Button icon={<Icon name="more" />} aria-label="More actions" /></Dropdown>
            {t.status !== 'active' && !dirty ? <Button type="primary" loading={busy} onClick={() => setStatus('active', 'Template in use')}>Put in use</Button> : <Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save(draft, 'Template saved')}>Save template</Button>}
          </>
        ) : undefined} />
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {t.kind === 'pdf_form' ? <Mapping template={t} groups={fields.data ?? []} editable={editable} onBlank={(blank) => void save({ blank_document_id: blank }, 'Form chosen')} onChange={(mapping) => set({ mapping })} /> : (
        <Columns side={(
          <Side title="Preview" extra={paper.data && <Button type="link" size="small" onClick={() => setLarge(true)}>Enlarge</Button>}>
            {can('member.view') && <LookupInput object="member" value={member ?? undefined} onChange={(v) => setMember(v ?? null)} placeholder="Preview with a member" />}
            {preview.error ? <p className="dx-problem" role="alert">{errorText(preview.error)}</p> : preview.data ? (
              <>
                {preview.data.held.length > 0 && <p className="dx-problem">Not printed: {preview.data.held.map((h) => h.field).join(', ')}. {preview.data.held[0]!.reason}</p>}
                {member && preview.data.missing.length > 0 && <p className="dx-quiet">Not on file: {preview.data.missing.join(', ')}</p>}
                {paper.data ? <PdfPages data={paper.data} className="dx-template-paper" /> : paper.error ? <p className="dx-problem" role="alert">{errorText(paper.error)}</p> : <Skeleton active />}
              </>
            ) : <p className="dx-quiet">{shown ? 'Loading' : 'No text yet'}</p>}
          </Side>
        )}>
          <Form layout="vertical" disabled={!editable}>
            <Form.Item label="Name"><Input value={t.name} onChange={(e) => set({ name: e.target.value })} maxLength={160} /></Form.Item>
            <Form.Item label="Category"><Select allowClear value={t.category ?? undefined} onChange={(v) => set({ category: v ?? null })} options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            <Form.Item label="Text"><MergeEditor value={t.body ?? ''} onChange={(body) => set({ body })} groups={fields.data ?? NONE} label="Text" disabled={!editable} /></Form.Item>
            {t.kind === 'signable' && (
              <>
                <Form.Item label="Summary for the signer"><Input.TextArea value={t.summary ?? ''} onChange={(e) => set({ summary: e.target.value })} autoSize /></Form.Item>
                <Form.Item label="What signing means"><Input.TextArea value={t.what_it_means ?? ''} onChange={(e) => set({ what_it_means: e.target.value })} autoSize /></Form.Item>
                <Form.Item label="Comprehension question"><Input value={t.check_question ?? ''} onChange={(e) => set({ check_question: e.target.value })} /></Form.Item>
                {t.check_question && <Form.Item label="Answers"><Select mode="tags" value={t.check_options ?? []} onChange={(v) => set({ check_options: v })} open={false} suffixIcon={null} /></Form.Item>}
                {t.check_question && <Form.Item label="Correct answer"><Select value={t.check_answer ?? undefined} onChange={(v) => set({ check_answer: v })} options={(t.check_options ?? []).map((o) => ({ value: o, label: o }))} /></Form.Item>}
              </>
            )}
          </Form>
        </Columns>
      )}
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
      <div className="dx-field">
        <span>Blank form (a PDF in Documents)</span>
        <LookupInput object="document" value={pick || undefined} onChange={(v) => setPick(v ?? '')} placeholder="Search documents" />
        <span className="dx-actions">{blank && <Button onClick={() => setPick(null)}>Cancel</Button>}<Button disabled={!pick || !editable} onClick={() => { onBlank(pick!); setPick(null); }}>Use this form</Button></span>
      </div>
    );
  }
  if (info.isLoading || file.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (info.error || file.error || !info.data || !file.data) return <Nothing title={errorText(info.error ?? file.error)} action={<Button onClick={() => setPick('')}>Choose another form</Button>} />;
  if (info.data.plan_form) return <Nothing title={`This is the health plan form ${info.data.plan_form}`} action={<Button onClick={() => setPick('')}>Choose another form</Button>}>Plan forms are filled on the plan form pages, not mapped here.</Nothing>;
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
