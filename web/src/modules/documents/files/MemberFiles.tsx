// The files of a member as drawn (design/member-pages, documents and upload): one card of rows with the file, what it is and its day, and the window that adds one. Everything a row can do stays
// behind its dots. Precedents: the files of a person in Gusto and Deel.
import { App, Button, Drawer, Dropdown, Form, Input, Select, Skeleton } from 'antd';
import { useRef, useState } from 'react';
import { agencyToday, formatDate, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { errorText, formatBytes, patchDocument, sendInParts, type DocumentRow, type UploadResult } from '../api';
import { api } from '../../../lib/api';
import type { DrawnFiles } from './Browser';
import { useOverview, useRefreshDocuments } from './data';
import '../../../styles/documents-member.css';

/** A file's name as staff read it: no ending, no record number, and a day written as a day. */
export function fileName(name: string): string {
  const plain = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\s*\b[A-Z]{1,4}-\d{3,}\b/g, '').replace(/\s+(\d{4}-\d{2}-\d{2})\b/, (_, d: string) => ` of ${formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '')}`).replace(/\s+version (\d+)$/i, ', version $1');
  return plain.trim() || name;
}
/** A day without its year while it is this year. */
export const shortDay = (value: string) => formatDate(value).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
const isPhoto = (d: Pick<DocumentRow, 'mime'>) => Boolean(d.mime?.startsWith('image/'));
const about = (d: DocumentRow) => (isPhoto(d) ? 'Photo' : d.pages ? `${d.pages} ${d.pages === 1 ? 'page' : 'pages'}` : d.mime?.startsWith('audio/') ? 'Audio' : d.mime?.startsWith('video/') ? 'Video' : '');
const SIGNING: Record<string, string> = { draft: 'Draft for signature', out: 'Waiting for signature', declined: 'Signature declined', expired: 'Signature expired' };

/** The sheet of paper or the photo at the start of a row. */
export const Sheet = ({ photo }: { photo?: boolean }) => <span className={photo ? 'dm-sheet is-photo' : 'dm-sheet'} aria-hidden>{!photo && <><i /><i /><i /><i /></>}</span>;

export function FilesCard({ files }: { files: DrawnFiles }) {
  const { option } = useMeta(); const phone = useSize() === 'phone'; const [finding, setFinding] = useState(false); const [all, setAll] = useState(0); // how many there are with nothing narrowed
  if (!files.search && !files.category && all !== files.total) setAll(files.total);
  const kind = (d: DocumentRow) => (d.category ? option('document_category', d.category)?.label ?? d.category : '');
  // Copies of referrals and notes carry only their number and day: here a referral says what it asks for and of whom, a note what kind it was, and two of one kind and day their time.
  // A file that somebody gave a name of their own keeps it.
  const named = (d: DocumentRow) => {
    if (/^Authorization to Share Confidential Member Information\b/i.test(d.name)) return 'Data sharing'; // one name, as under “has to sign”
    const r = d.referral; if (r?.to && /^Referral RO-\d+/.test(d.name)) { const service = r.service && r.service !== 'other' ? option('referral_out_service', r.service)?.label : null; return `${service ? `${service} referral` : 'Referral'} to ${r.to}`; }
    const type = d.note?.type && /^Note N-\d+/.test(d.name) ? option('note_type', d.note.type)?.label : null;
    return type ? fileName(d.name).replace(/^Note/, `${type} note`) : fileName(d.name);
  };
  const names = files.docs.map(named);
  const titleOf = (d: DocumentRow) => { const title = named(d); return d.note?.at && names.filter((n) => n === title).length > 1 ? `${title}, ${formatTime(d.note.at.slice(0, 5))}` : title; };
  const search = <Input allowClear autoFocus={phone} className="dm-search" prefix={<Icon name="search" />} placeholder={all > 1 ? `Search ${all} files` : 'Search files'} aria-label="Search files" value={files.search} onChange={(e) => files.setSearch(e.target.value)} />;
  const narrowed = Boolean(files.search || files.category);
  return (
    <section className="pg-panel dm-card" aria-label="Files">
      <div className="dm-tools">
        <h2>Files</h2>
        {phone && <Button type="text" shape="circle" className="dm-find" icon={<Icon name="search" />} aria-label="Search files" aria-expanded={finding} onClick={() => { setFinding(!finding); files.setSearch(''); }} />}
        <Select variant="borderless" popupMatchSelectWidth={false} aria-label="Kind of file" value={files.category ?? ''} onChange={(v) => files.setCategory(v || undefined)} options={[{ value: '', label: 'Any kind' }, ...files.categories]} />
        {!phone && search}
      </div>
      {phone && finding && search}
      {files.loading ? <Skeleton active paragraph={{ rows: 4 }} /> : files.error ? <Nothing title={errorText(files.error)} action={<Button onClick={files.retry}>Try again</Button>} />
        : !files.docs.length ? <p className="dm-none">{narrowed ? 'No file matches' : 'No files yet'}</p> : (
          <ul className="dm-list">
            {files.docs.map((d) => {
              const title = titleOf(d); const day = shortDay(d.document_date ?? d.updated_at); const waits = SIGNING[d.signature_status ?? ''];
              return (
                <li key={d.id}>
                  <button type="button" className="dm-open" onClick={() => files.open(d)}>
                    <Sheet photo={isPhoto(d)} />
                    <span className="dm-words"><b>{title}</b>{(phone || about(d)) && <small>{phone ? [kind(d), day].filter(Boolean).join(', ') : about(d)}</small>}{(waits || d.mismatch || d.sensitive) && <span className="dm-marks">{waits && <Status tone="info">{waits}</Status>}{d.sensitive && <Status tone="warn">Sensitive</Status>}{d.mismatch && <Status tone="bad">Failed integrity check</Status>}</span>}</span>
                    {!phone && <><span className="dm-kind">{kind(d)}</span><time>{day}</time></>}
                  </button>
                  {!phone && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: files.menu(d) }}><Button type="text" shape="circle" className="dm-dots" icon={<Icon name="more" />} aria-label={`More for ${title}`} /></Dropdown>}
                </li>
              );
            })}
          </ul>
        )}
      {files.docs.length < files.total && <Button className="dm-more" onClick={files.more}>Show more</Button>}
    </section>
  );
}

const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const ending = (name: string) => (/\.[^.]+$/.exec(name)?.[0] ?? '');

/** Choose files, name what was chosen, say its kind and the day on it, and save. */
export function UploadPanel({ memberId, others, onClose }: { memberId: string; others: RowItem[]; onClose: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const phone = useSize() === 'phone'; const limits = useOverview().data?.limits; const refresh = useRefreshDocuments();
  const [files, setFiles] = useState<File[]>([]); const [name, setName] = useState(''); const [kind, setKind] = useState<string | null>(null); const [on, setOn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [over, setOver] = useState(false); const input = useRef<HTMLInputElement>(null);
  const take = (list: FileList | null) => { if (!list?.length) return; const next = Array.from(list); setFiles(next); setName(next.length === 1 ? stem(next[0]!.name) : ''); setProblem(null); };
  const save = async () => {
    if (!files.length) { setProblem('Choose a file.'); return; }
    if (files.length === 1 && !name.trim()) { setProblem('Name is required.'); return; }
    setBusy(true); setProblem(null); let left = files;
    try {
      for (const picked of files) {
        const file = files.length === 1 ? new File([picked], `${name.trim()}${ending(picked.name)}`, { type: picked.type, lastModified: picked.lastModified }) : picked;
        const id = await sendInParts({ file }, { object: 'member', record_id: memberId, ...(kind ? { category: kind } : {}) }, new AbortController().signal, () => undefined, () => undefined);
        const done = (await api<{ results: UploadResult[] }>(`/api/documents/uploads/${id}/finish`, { json: { on_duplicate: 'ask' } })).results[0];
        if (!done || done.status === 'failed') throw new Error(done?.message ?? 'No response from the server. Try again.');
        if (done.status === 'duplicate') { await api(`/api/documents/uploads/${id}`, { method: 'DELETE' }).catch(() => undefined); throw new Error(`${done.message ?? 'A file with this name is here already.'} Change the name.`); }
        if (on && done.document) await patchDocument(done.document.id, { document_date: on });
        left = left.filter((f) => f !== picked);
      }
      void message.success(files.length === 1 ? 'File saved' : 'Files saved'); await refresh(); onClose();
    } catch (e) { setProblem(errorText(e)); setFiles(left); void refresh(); }
    finally { setBusy(false); }
  };
  return (
    <Drawer open rootClassName="sec-panel dm-upload" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} title="Upload" onClose={onClose}
      footer={files.length ? <div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>{files.length > 1 ? 'Save files' : 'Save file'}</Button></div> : null}>
      <button type="button" className={over ? 'dm-drop is-over' : 'dm-drop'} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); take(e.dataTransfer.files); }}>
        <span><Icon name="upload" size={20} /><b>Choose files</b></span><small>{limits ? `PDF, photo or Word, up to ${formatBytes(limits.maxBytes)} each` : 'PDF, photo or Word'}</small>
      </button>
      <input ref={input} type="file" multiple hidden aria-label="Files" tabIndex={-1} onChange={(e) => take(e.target.files)} />
      {files.map((f) => <div key={`${f.name}${f.size}`} className="dm-chosen"><Sheet photo={f.type.startsWith('image/')} /><span className="dm-words"><b>{f.name}</b><small>{[f.type.startsWith('image/') ? 'Photo' : null, formatBytes(f.size)].filter(Boolean).join(', ')}</small></span><Button type="text" shape="circle" icon={<Icon name="close" />} aria-label={`Do not add ${f.name}`} onClick={() => setFiles((all) => all.filter((x) => x !== f))} /></div>)}
      {problem && <p className="dm-problem" role="alert">{problem}</p>}
      {files.length > 0 && (
        <Form layout="vertical" component="div">
          {files.length === 1 && <Form.Item label="Name" required><Input aria-label="Name" maxLength={180} value={name} onChange={(e) => setName(e.target.value)} /></Form.Item>}
          <div className="dm-two">
            <Form.Item label="Kind"><Select allowClear aria-label="Kind" value={kind ?? undefined} onChange={(v) => setKind(v ?? null)} options={(picklist('document_category')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            <Form.Item label="Date on it"><DateInput aria-label="Date on it" value={on ?? undefined} onChange={(v) => setOn(String(v ?? '') || null)} /></Form.Item>
          </div>
        </Form>
      )}
      {!files.length && <div className="dm-others"><Rows label="Other ways" items={others} /></div>}
    </Drawer>
  );
}
