// The unfiled queue: what arrived without a home. One screen files it: the page pictures on the left, member and category
// on the right; a packet is split into parts, pages turned and reordered, and a cover sheet of ours has already filed its
// own packet, which a person checks.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Select, Skeleton, type MenuProps } from 'antd';
import { useRef, useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { Nothing, Status } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { act, contentPath, errorText, fetchBytes, type DocumentRow } from '../api';
import { PdfPages } from '../PdfPages';
import { count, documentsKey, useRefreshDocuments } from './data';
import { PageTools } from './Pages';
import { ScanDialog } from './Scan';
import { useUploads } from './uploads';

interface Item { document_id: string; source: string; sender: string | null; received_at: string; needs_check: boolean; document: DocumentRow }
const SOURCE: Record<string, string> = { fax: 'Fax', email: 'Email', scan: 'Scan', upload: 'Upload', dictation: 'Dictation' };
interface Filing { member_id?: string; category?: string; object?: string; record_id?: string; name?: string }

export function Unfiled() {
  const { message } = App.useApp();
  const { can, picklist } = useMeta();
  const uploads = useUploads();
  const refresh = useRefreshDocuments();
  const q = useQuery({ queryKey: [...documentsKey, 'unfiled'], queryFn: () => act<{ items: Item[] }>('list_unfiled_documents') });
  const [chosen, setChosen] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [merging, setMerging] = useState<string[] | null>(null);
  const [cover, setCover] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const items = q.data?.items ?? [];
  const item = items.find((i) => i.document_id === chosen) ?? items[0];
  const categories = (picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const add: MenuProps['items'] = [{ key: 'scan', label: 'Scan with camera', onClick: () => setScanning(true) }, ...(can('document.edit') && items.filter(mergeable).length > 1 ? [{ key: 'merge', label: 'Merge documents', onClick: () => setMerging(item && mergeable(item) ? [item.document_id] : []) }] : []), ...(can('member.view') ? [{ key: 'cover', label: 'Print a cover sheet', onClick: () => setCover(true) }] : [])];

  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error) return <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const bar = (
    <div className="dx-toolbar">
      {items.length > 0 && <b>{count(items.length, 'document')} to file</b>}
      <span className="dx-toolbar-end">
        <Dropdown trigger={['click']} menu={{ items: add }}><Button icon={<Icon name="more" />} aria-label="More actions" /></Dropdown>
        <Button icon={<Icon name="upload" />} onClick={() => input.current?.click()}>Upload</Button>
      </span>
      <input ref={input} type="file" multiple hidden tabIndex={-1} onChange={(e) => { if (e.target.files) uploads.add(e.target.files, { unfiled: true, label: 'Unfiled' }); e.target.value = ''; }} />
    </div>
  );
  return (
    <div className="dx-unfiled">
      {bar}
      {!item ? <Nothing title="No documents to file" /> : (
        <div className="dx-filing">
          <ul className="dx-queue" aria-label="Unfiled documents">
            {items.map((i) => (
              <li key={i.document_id}>
                <button type="button" aria-current={i.document_id === item.document_id} onClick={() => setChosen(i.document_id)}>
                  <b>{i.document.name}</b><small>{SOURCE[i.source] ?? i.source}{i.sender ? ` from ${i.sender}` : ''} · {formatDateTime(i.received_at)}</small>
                  {i.needs_check && <Status tone="warn">Filed by cover sheet. Please verify.</Status>}
                </button>
              </li>
            ))}
          </ul>
          <Sheet key={`${item.document_id}-${item.document.version}`} doc={item.document} />
          <FileForm key={item.document_id} item={item} categories={categories} arrange={() => setArranging(true)} split={() => setSplitting(true)} />
        </div>
      )}
      {scanning && <ScanDialog unfiled target={{ label: 'Unfiled' }} onClose={() => { setScanning(false); void q.refetch(); }} />}
      {arranging && item && <PageTools doc={item.document} mode="arrange" unfiled onClose={() => { setArranging(false); void q.refetch(); }} />}
      {splitting && item && <Split doc={item.document} categories={categories} onClose={() => { setSplitting(false); void refresh(); }} />}
      {merging && <Merge items={items.filter(mergeable)} start={merging} onClose={(made) => { setMerging(null); if (made) setChosen(made); void refresh(); }} />}
      {cover && <CoverSheet categories={categories} onClose={() => setCover(false)} onError={(e) => void message.error(errorText(e))} />}
    </div>
  );
}

/** One PDF is made from PDFs and pictures. What a cover sheet has filed is somebody's already. */
const mergeable = (i: Item) => !i.needs_check && (i.document.mime === 'application/pdf' || i.document.mime.startsWith('image/'));
function Merge({ items, start, onClose }: { items: Item[]; start: string[]; onClose: (made?: string) => void }) {
  const { message } = App.useApp();
  const [ids, setIds] = useState<string[]>(start);
  const [name, setName] = useState(items.find((i) => i.document_id === start[0])?.document.name.replace(/\.[a-z0-9]{1,8}$/i, '') ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { const made = await act<{ id: string }>('merge_unfiled_documents', { document_ids: ids, name: name.trim() }); void message.success('Documents merged'); onClose(made.id); }
    catch (error) { void message.error(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Merge documents" okText="Merge" okButtonProps={{ disabled: ids.length < 2 || !name.trim() }} confirmLoading={busy} onOk={() => void save()} onCancel={() => onClose()} destroyOnHidden>
      <label className="l-grid l-g4 l-mb12">Documents, in order<Select mode="multiple" value={ids} onChange={(next) => { setIds(next); if (!name && next[0]) setName(items.find((i) => i.document_id === next[0])!.document.name.replace(/\.[a-z0-9]{1,8}$/i, '')); }} options={items.map((i) => ({ value: i.document_id, label: `${i.document.name} · ${formatDateTime(i.received_at)}` }))} showSearch={{ optionFilterProp: 'label' }} placeholder="Select" /></label>
      <label className="l-grid l-g4 l-mb12">Name<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></label>
    </Modal>
  );
}

function Sheet({ doc }: { doc: DocumentRow }) {
  const q = useQuery({ queryKey: [...documentsKey, 'bytes', doc.id, doc.version], queryFn: () => fetchBytes(contentPath(doc.id)), gcTime: 0, retry: false });
  if (q.isLoading) return <div className="dx-sheet-view"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (q.error || !q.data) return <div className="dx-sheet-view"><Nothing title={errorText(q.error)} /></div>;
  if (doc.mime === 'application/pdf') return <div className="dx-sheet-view"><PdfPages data={q.data.data} /></div>;
  if (doc.mime.startsWith('image/')) return <Picture data={q.data.data} type={q.data.type} name={doc.name} />;
  return <div className="dx-sheet-view">{doc.mime.startsWith('text/') ? <pre>{new TextDecoder().decode(q.data.data.slice(0, 200_000))}</pre> : <Nothing title="No preview for this file type" />}</div>;
}
function Picture({ data, type, name }: { data: ArrayBuffer; type: string; name: string }) {
  const [url] = useState(() => URL.createObjectURL(new Blob([data], { type })));
  return <div className="dx-sheet-view"><img src={url} alt={name} /></div>;
}

function FileForm({ item, categories, arrange, split }: { item: Item; categories: Array<{ value: string; label: string }>; arrange: () => void; split: () => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const refresh = useRefreshDocuments();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [form] = Form.useForm<Filing>();
  const picked = Form.useWatch('member_id', form);
  const dictation = item.source === 'dictation';
  const save = async (v: Filing) => {
    setBusy(true); setProblem(null);
    try {
      await act('file_document', { document_id: item.document_id, ...Object.fromEntries(Object.entries(v).filter(([, value]) => value)) });
      void message.success('Document filed');
      await refresh();
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const pdf = item.document.mime === 'application/pdf';
  return (
    <Form form={form} layout="vertical" className="dx-file-form" initialValues={{ member_id: item.document.member_id ?? undefined, category: item.document.category ?? (dictation ? 'clinical' : undefined), name: item.document.name }} onFinish={(v) => void save(v)}>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput purpose="filing" object="member" placeholder="Search members" /></Form.Item>
      <Form.Item name="category" label="Category" rules={[{ required: true, message: 'Category is required.' }]}><Select options={categories} placeholder="Select" showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
      {dictation && picked && can('calendar_event.view') && <Form.Item name="record_id" label="Encounter"><LookupInput object="calendar_event" placeholder="Search appointments" /></Form.Item>}
      <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
      <div className="dx-row-end l-mt12">
        {pdf && (item.document.pages ?? 2) !== 1 && <Button onClick={split}>Split</Button>}
        {pdf && <Button onClick={arrange}>Arrange pages</Button>}
        <Button type="primary" htmlType="submit" loading={busy} onClick={() => { if (dictation && form.getFieldValue('record_id')) form.setFieldValue('object', 'calendar_event'); }}>{item.needs_check ? 'Confirm filing' : 'File'}</Button>
      </div>
      <Form.Item name="object" hidden><Input /></Form.Item>
    </Form>
  );
}

/** A packet into documents: a new part starts at each page listed. */
function Split({ doc, categories, onClose }: { doc: DocumentRow; categories: Array<{ value: string; label: string }>; onClose: () => void }) {
  const { message } = App.useApp();
  const file = useQuery({ queryKey: [...documentsKey, 'bytes', doc.id, doc.version], queryFn: () => fetchBytes(contentPath(doc.id)), gcTime: 0, retry: false });
  const [pages, setPages] = useState(0);
  const [starts, setStarts] = useState<number[]>([]);
  const [filing, setFiling] = useState<Record<number, { member_id?: string; category?: string }>>({});
  const [busy, setBusy] = useState(false);
  const firsts = [1, ...starts].sort((a, b) => a - b);
  const parts = firsts.map((from, i) => ({ from, to: (firsts[i + 1] ?? pages + 1) - 1 }));
  const save = async () => {
    setBusy(true);
    try {
      await act('split_unfiled_document', { document_id: doc.id, parts: parts.map((p, i) => ({ pages: Array.from({ length: p.to - p.from + 1 }, (_, k) => p.from + k), ...(filing[i]?.member_id && filing[i]?.category ? filing[i] : {}) })) });
      void message.success(`${count(parts.length, 'document')} made`);
      onClose();
    } catch (error) { void message.error(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Split" width={640} onCancel={onClose} okText="Split" okButtonProps={{ disabled: parts.length < 2 }} confirmLoading={busy} onOk={() => void save()} destroyOnHidden>
      <Select mode="multiple" className="ss-full" placeholder="A new document starts at page" aria-label="A new document starts at page" value={starts} onChange={setStarts} options={Array.from({ length: Math.max(0, pages - 1) }, (_, i) => ({ value: i + 2, label: `Page ${i + 2}` }))} />
      <ol className="dx-parts">
        {parts.map((p, i) => (
          <li key={p.from}>
            <b>{p.to > p.from ? `Pages ${p.from} to ${p.to}` : `Page ${p.from}`}</b>
            <LookupInput purpose="filing" object="member" value={filing[i]?.member_id} onChange={(v) => setFiling((f) => ({ ...f, [i]: { ...f[i], member_id: v ?? undefined } }))} placeholder="Member (optional)" />
            <Select value={filing[i]?.category} onChange={(v) => setFiling((f) => ({ ...f, [i]: { ...f[i], category: v } }))} options={categories} placeholder="Category" aria-label="Category" showSearch={{ optionFilterProp: 'label' }} />
          </li>
        ))}
      </ol>
      <div className="dx-split-pages">{file.data ? <PdfPages data={file.data.data} zoom={0.5} reader={false} onLoaded={(p) => setPages(p.length)} /> : <Skeleton active />}</div>
    </Modal>
  );
}

function CoverSheet({ categories, onClose, onError }: { categories: Array<{ value: string; label: string }>; onClose: () => void; onError: (e: unknown) => void }) {
  const [member, setMember] = useState<string | undefined>(undefined);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const print = async () => {
    setBusy(true);
    try {
      const file = await fetchBytes(`/api/documents/cover-sheet?member=${member}&category=${encodeURIComponent(category!)}`);
      window.open(URL.createObjectURL(new Blob([file.data], { type: file.type })), '_blank', 'noopener');
      onClose();
    } catch (error) { onError(error); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Print a cover sheet" okText="Open cover sheet" okButtonProps={{ disabled: !member || !category }} confirmLoading={busy} onOk={() => void print()} onCancel={onClose} destroyOnHidden>
      <label className="l-grid l-g4 l-mb12">Member<LookupInput purpose="filing" object="member" value={member} onChange={(v) => setMember(v ?? undefined)} placeholder="Search members" /></label>
      <label className="l-grid l-g4 l-mb12">Category<Select value={category} onChange={setCategory} options={categories} placeholder="Select" showSearch={{ optionFilterProp: 'label' }} /></label>
    </Modal>
  );
}
