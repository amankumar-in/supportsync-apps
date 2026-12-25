// "Create from template" on a record's documents: the template, what will be missing or held back, then the letter. A PDF
// form becomes a draft that a person checks.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { useOtherPrograms } from '../../../lib/offered';
import { errorText, getDetail } from '../api';
import { Preview } from './Preview';
import { useRefreshDocuments } from './data';

interface Template { id: string; name: string; kind: string; body: string | null; language?: string | null }
interface Merged { text: string; missing: string[]; held: Array<{ field: string; reason: string }> }

/** The templates a letter or form can be made from: in use, and no paper to sign. */
export const useLetterTemplates = (enabled = true) => useQuery({ queryKey: ['create-templates'], enabled, queryFn: () => api<{ records: Template[] }>('/api/o/document_template/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }).then((r) => r.records.filter((t) => t.kind !== 'signable')) });

export function CreateDocument({ record, onClose, onDetails }: { record: { object: string; id: string }; onClose: (documentId?: string) => void; onDetails?: (documentId: string) => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const refresh = useRefreshDocuments();
  const [id, setId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The finished letter opens to be read, sent or downloaded; its details are one tap away.
  const [madeId, setMadeId] = useState<string | null>(null);
  const made = useQuery({ queryKey: ['documents', 'detail', madeId], enabled: Boolean(madeId), queryFn: () => getDetail(madeId!) });
  const templates = useLetterTemplates();
  const others = useOtherPrograms('document_template', { member_id: record.object === 'member' ? record.id : null, episode_id: record.object === 'episode' ? record.id : null }); const offered = templates.data?.filter((t) => !others.has(t.id));
  const template = offered?.find((t) => t.id === id);
  const subject = record.object === 'member' ? { member_id: record.id } : record.object === 'episode' ? { episode_id: record.id } : { object: record.object, record_id: record.id };
  const preview = useQuery({ queryKey: ['create-preview', id, record.object, record.id], enabled: Boolean(template?.body) && template?.kind !== 'pdf_form', queryFn: () => api<Merged>('/api/documents/templates/preview', { json: { body: template!.body, language: template!.language ?? null, marked: true, ...subject } }) });
  const held = preview.data?.held ?? [];
  // The letter itself, to read and finish before it becomes a PDF that cannot be changed. What was typed belongs to the template it was typed for.
  const [typed, setTyped] = useState<{ id: string; text: string } | null>(null);
  const words = typed && typed.id === id ? typed.text : preview.data?.text;
  const gaps = template?.kind !== 'pdf_form' && /\[[^\]\n]+\]/.test(words ?? '');
  const missing = (preview.data?.missing ?? []).filter((m) => !held.some((h) => h.field === m));
  const make = async () => {
    setBusy(true); setProblem(null);
    try {
      if (template!.kind === 'pdf_form') {
        const draft = await api<{ document_id: string }>(`/api/documents/templates/${id}/drafts`, { json: subject });
        void message.success('Draft made. Check every page before using it.');
        await refresh(); onClose(draft.document_id);
      } else {
        const made = await api<{ document: { id: string }; own_words: boolean }>(`/api/documents/templates/${id}/generate`, { json: { ...subject, ...(held.length ? { without_held: true } : {}), ...(words !== undefined ? { text: words } : {}) } });
        void message.success(made.own_words ? 'Created as a letter in your own words' : 'Document created');
        await refresh(); setMadeId(made.document.id);
      }
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  if (madeId && made.data) return <Preview docs={[made.data.document]} index={0} onIndex={() => undefined} onClose={() => onClose()} {...(onDetails ? { onDetails: () => onDetails(madeId) } : {})} />;
  return (
    <Modal open title="Create from template" width={640} onCancel={() => onClose()} destroyOnHidden
      footer={[<Button key="c" onClick={() => onClose()}>Cancel</Button>, <Button key="s" type="primary" disabled={!template || preview.isFetching || gaps} loading={busy} onClick={() => void make()}>{held.length ? 'Create without held details' : 'Create document'}</Button>]}>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      {templates.isLoading ? <Skeleton active /> : !offered?.length ? <p>No letter templates in use. {can('document_template.create') ? <>Add one under <Link to="/documents/templates">Document templates</Link>.</> : 'An administrator adds them under Admin, Document templates.'}</p> : (
        <Select className="ss-full" placeholder="Template" aria-label="Template" value={id} onChange={setId} showSearch={{ optionFilterProp: 'label' }} options={offered.map((t) => ({ value: t.id, label: t.name }))} />
      )}
      {preview.isFetching && <Skeleton active paragraph={{ rows: 2 }} />}
      {held.length > 0 && <div className="dx-held" role="alert"><b>Not printed</b><ul>{[...new Set(held.map((h) => h.reason))].map((reason) => <li key={reason}>{held.filter((h) => h.reason === reason).map((h) => h.field).join(', ')}: {reason}</li>)}</ul></div>}
      {template && template.kind !== 'pdf_form' && words !== undefined && !preview.isFetching && <Input.TextArea className="ss-gap-top" aria-label="Letter" autoSize={{ minRows: 8, maxRows: 18 }} value={words} onChange={(e) => setTyped({ id: id!, text: e.target.value })} />}
      {gaps && <p className="dx-quiet" role="status">Fill in or remove what stands in square brackets{missing.length ? `. Not on file: ${missing.join(', ')}` : ''}.</p>}
    </Modal>
  );
}
