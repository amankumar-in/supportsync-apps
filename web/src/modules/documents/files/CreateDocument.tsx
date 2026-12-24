// "Create from template" on a record's documents: the template, what will be missing or held back, then the letter. A PDF
// form becomes a draft that a person checks.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { useOtherPrograms } from '../../../lib/offered';
import { errorText } from '../api';
import { useRefreshDocuments } from './data';

interface Template { id: string; name: string; kind: string; body: string | null }
interface Preview { missing: string[]; held: Array<{ field: string; reason: string }> }

export function CreateDocument({ record, onClose }: { record: { object: string; id: string }; onClose: (documentId?: string) => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const refresh = useRefreshDocuments();
  const [id, setId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const templates = useQuery({ queryKey: ['create-templates'], queryFn: () => api<{ records: Template[] }>('/api/o/document_template/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }).then((r) => r.records.filter((t) => t.kind !== 'signable')) });
  const others = useOtherPrograms('document_template', { member_id: record.object === 'member' ? record.id : null, episode_id: record.object === 'episode' ? record.id : null }); const offered = templates.data?.filter((t) => !others.has(t.id));
  const template = offered?.find((t) => t.id === id);
  const subject = record.object === 'member' ? { member_id: record.id } : record.object === 'episode' ? { episode_id: record.id } : { object: record.object, record_id: record.id };
  const preview = useQuery({ queryKey: ['create-preview', id, record.object, record.id], enabled: Boolean(template?.body) && template?.kind !== 'pdf_form', queryFn: () => api<Preview>('/api/documents/templates/preview', { json: { body: template!.body, ...subject } }) });
  const held = preview.data?.held ?? [];
  const missing = (preview.data?.missing ?? []).filter((m) => !held.some((h) => h.field === m));
  const make = async () => {
    setBusy(true); setProblem(null);
    try {
      if (template!.kind === 'pdf_form') {
        const draft = await api<{ document_id: string }>(`/api/documents/templates/${id}/drafts`, { json: subject });
        void message.success('Draft made. Check every page before using it.');
        await refresh(); onClose(draft.document_id);
      } else {
        const made = await api<{ document: { id: string } }>(`/api/documents/templates/${id}/generate`, { json: { ...subject, ...(held.length ? { without_held: true } : {}) } });
        void message.success('Document created');
        await refresh(); onClose(made.document.id);
      }
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Create from template" width={640} onCancel={() => onClose()} destroyOnHidden
      footer={[<Button key="c" onClick={() => onClose()}>Cancel</Button>, <Button key="s" type="primary" disabled={!template || preview.isFetching} loading={busy} onClick={() => void make()}>{held.length ? 'Create without held details' : 'Create document'}</Button>]}>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      {templates.isLoading ? <Skeleton active /> : !offered?.length ? <p>No templates in use.{can('document_template.create') ? ' Add one under Admin, Document templates.' : ''}</p> : (
        <Select className="ss-full" placeholder="Template" aria-label="Template" value={id} onChange={setId} showSearch={{ optionFilterProp: 'label' }} options={offered.map((t) => ({ value: t.id, label: t.name }))} />
      )}
      {preview.isFetching && <Skeleton active paragraph={{ rows: 2 }} />}
      {held.length > 0 && <div className="dx-held" role="alert"><b>Not printed</b><ul>{[...new Set(held.map((h) => h.reason))].map((reason) => <li key={reason}>{held.filter((h) => h.reason === reason).map((h) => h.field).join(', ')}: {reason}</li>)}</ul></div>}
      {missing.length > 0 && <p className="dx-quiet">Not on file, left blank: {missing.join(', ')}</p>}
    </Modal>
  );
}
