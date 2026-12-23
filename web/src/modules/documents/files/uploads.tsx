// Uploads, the way Google Drive does them: files and whole folders dropped anywhere on the page or
// chosen with a button go into one queue, a panel in the corner shows each file's progress with
// cancel and retry, and a file whose name is already there asks whether to add a new version,
// keep both or skip.
import { App, Button, Progress, Radio } from 'antd';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { API_URL } from '../../../config';
import { activeAgency, api, ApiError } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { errorText, type UploadFields, type UploadResult } from '../api';
import { count } from '../../../lib/words';
import { useRefreshDocuments } from './data';

export interface UploadTarget { folderId?: string | null; record?: { object: string; id: string }; category?: string | null; /** Lands in the unfiled queue. */ unfiled?: boolean; label: string }
type Status = 'waiting' | 'uploading' | 'paused' | 'done' | 'failed' | 'duplicate' | 'skipped' | 'cancelled';
interface Item { key: string; file: File; target: UploadTarget; status: Status; percent: number; message?: string; result?: UploadResult; /** The server's id of the upload, so it goes on from where it stopped. */ upload?: string; stop?: AbortController }

const headers = (): Record<string, string> => { const id = activeAgency.get(); return id ? { 'x-agency-id': id } : {}; };

/** Sends a file in parts. A dropped network or a pause loses at most one part: the server says how far it got. */
async function sendInParts(item: { file: File; upload?: string; target: UploadTarget }, fields: Record<string, string>, signal: AbortSignal, started: (id: string) => void, progress: (percent: number) => void): Promise<void> {
  let state: { id: string; received: number; part: number };
  if (item.upload) state = await api(`/api/documents/uploads/${item.upload}`, { signal });
  else state = await api('/api/documents/uploads', { json: { name: item.file.name, size: item.file.size, fields }, signal });
  started(state.id);
  let at = state.received; let tries = 0;
  while (at < item.file.size) {
    try {
      const response = await fetch(`${API_URL}/api/documents/uploads/${state.id}?offset=${at}`, { method: 'PUT', credentials: 'include', signal, headers: { ...headers(), 'Content-Type': 'application/octet-stream' }, body: item.file.slice(at, at + state.part) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'The upload failed. Please try again.');
      at = body.received; tries = 0;
      progress(Math.round((at / item.file.size) * 100));
    } catch (error) {
      if (signal.aborted || error instanceof ApiError || ++tries > 5) throw error;
      await new Promise((r) => setTimeout(r, tries * 2000));
    }
  }
}

interface UploadApi { add: (files: File[] | FileList, target: UploadTarget) => void; addEntries: (items: DataTransferItemList, target: UploadTarget) => Promise<void> }
const UploadContext = createContext<UploadApi | null>(null);
export const useUploads = () => {
  const value = useContext(UploadContext);
  if (!value) throw new Error('useUploads outside UploadProvider');
  return value;
};

let counter = 0;
const SIMULTANEOUS = 3;

/** Reads every file inside dropped folders, keeping each file's folder path. */
async function readEntries(items: DataTransferItemList): Promise<Array<{ file: File; dir: string[] }>> {
  const found: Array<{ file: File; dir: string[] }> = [];
  const walk = async (entry: FileSystemEntry, dir: string[]): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)));
      if (file) found.push({ file, dir });
      return;
    }
    if (!entry.isDirectory) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children: FileSystemEntry[] = [];
    // A directory reader hands entries over in batches until it returns an empty one.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      children.push(...batch);
    }
    for (const child of children) await walk(child, [...dir, entry.name]);
  };
  const entries = Array.from(items).map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => Boolean(e));
  for (const entry of entries) await walk(entry, []);
  return found;
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const { message } = App.useApp();
  const refresh = useRefreshDocuments();
  const [items, setItems] = useState<Item[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;
  const running = useRef(0);

  const patch = useCallback((key: string, values: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...values } : i))), []);

  const pump = useCallback(() => {
    for (;;) {
      if (running.current >= SIMULTANEOUS) return;
      const next = itemsRef.current.find((i) => i.status === 'waiting');
      if (!next) { if (running.current === 0) void refresh(); return; }
      running.current += 1;
      next.status = 'uploading';
      start(next, 'ask');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function start(item: Item, onDuplicate: UploadFields['on_duplicate']) {
    const fields: Record<string, string> = {};
    if (item.target.folderId) fields.folder_id = item.target.folderId;
    if (item.target.category) fields.category = item.target.category;
    if (item.target.record) { fields.object = item.target.record.object; fields.record_id = item.target.record.id; }
    if (item.target.unfiled) fields.unfiled = 'true';
    const stop = new AbortController();
    let upload = item.upload;
    patch(item.key, { status: 'uploading', stop, message: undefined });
    sendInParts(item, fields, stop.signal, (id) => { upload = id; patch(item.key, { upload: id }); }, (percent) => patch(item.key, { percent }))
      .then(() => api<{ results: UploadResult[] }>(`/api/documents/uploads/${upload}/finish`, { json: { on_duplicate: onDuplicate, ...(item.target.unfiled ? { unfiled: true } : {}) } }))
      .then((body) => {
        const result = body.results[0];
        if (!result) patch(item.key, { status: 'failed', message: 'No response from the server. Retry.' });
        else if (result.status === 'duplicate') patch(item.key, { status: 'duplicate', result, message: result.message });
        else if (result.status === 'skipped') patch(item.key, { status: 'skipped', result });
        else if (result.status === 'failed') patch(item.key, { status: 'failed', result, message: result.message, upload: undefined });
        else patch(item.key, { status: 'done', percent: 100, result, message: result.status === 'new_version' ? `Saved as version ${result.document?.version ?? ''}` : undefined });
      }).catch((error: unknown) => {
        // A pause or cancel aborts on purpose and has already set what the row says.
        if (!stop.signal.aborted) patch(item.key, { status: 'failed', message: errorText(error) });
      }).finally(() => {
        running.current = Math.max(0, running.current - 1);
        setTimeout(pump, 0);
      });
  }

  const drop = (item: Item) => { if (item.upload) void api(`/api/documents/uploads/${item.upload}`, { method: 'DELETE' }).catch(() => undefined /* The server removes it after a day. */); };

  const add = useCallback((files: File[] | FileList, target: UploadTarget) => {
    const list = Array.from(files);
    if (!list.length) return;
    setCollapsed(false);
    const fresh = list.map((file) => ({ key: `u${++counter}`, file, target, status: 'waiting' as Status, percent: 0 }));
    itemsRef.current = [...itemsRef.current, ...fresh];
    setItems(itemsRef.current);
    setTimeout(pump, 0);
  }, [pump]);

  const addEntries = useCallback(async (dataItems: DataTransferItemList, target: UploadTarget) => {
    const found = await readEntries(dataItems);
    if (!found.length) return;
    // Folders inside a record's documents are not kept: a record's files have no folders of their own.
    if (target.record || found.every((f) => !f.dir.length)) { add(found.map((f) => f.file), target); return; }
    const made = new Map<string, string | null>([['', target.folderId ?? null]]);
    const folderFor = async (dir: string[]): Promise<string | null> => {
      const key = dir.join('/');
      if (made.has(key)) return made.get(key)!;
      const parent = await folderFor(dir.slice(0, -1));
      try {
        const created = await api<{ id: string }>('/api/documents/folders', { json: { name: dir[dir.length - 1], parent_id: parent } });
        made.set(key, created.id);
        return created.id;
      } catch (error) {
        message.error(`Folder “${dir[dir.length - 1]}” could not be created: ${errorText(error)}`);
        made.set(key, parent);
        return parent;
      }
    };
    const groups = new Map<string, File[]>();
    for (const f of found) groups.set(f.dir.join('/'), [...(groups.get(f.dir.join('/')) ?? []), f.file]);
    for (const [dir, files] of groups) {
      const folderId = await folderFor(dir ? dir.split('/') : []);
      add(files, { ...target, folderId, label: dir || target.label });
    }
    void refresh();
  }, [add, message, refresh]);

  const answer = (item: Item, choice: 'new_version' | 'keep_both' | 'skip') => {
    if (choice === 'skip') { drop(item); patch(item.key, { status: 'skipped', message: 'Skipped' }); return; }
    running.current += 1;
    start(item, choice);
  };
  const answerAll = (choice: 'new_version' | 'keep_both' | 'skip') => { for (const item of itemsRef.current.filter((i) => i.status === 'duplicate')) answer(item, choice); };
  const retry = (item: Item) => { patch(item.key, { status: 'waiting', message: undefined }); itemsRef.current = itemsRef.current.map((i) => (i.key === item.key ? { ...i, status: 'waiting' } : i)); setTimeout(pump, 0); };
  const pause = (item: Item) => { item.stop?.abort(); patch(item.key, { status: 'paused', message: 'Paused' }); };
  const cancel = (item: Item) => { item.stop?.abort(); drop(item); patch(item.key, { status: 'cancelled', message: 'Canceled' }); };
  const unfinished = (i: Item) => ['uploading', 'waiting', 'paused'].includes(i.status);
  const cancelAll = () => { for (const item of itemsRef.current.filter(unfinished)) cancel(item); };
  const close = () => { cancelAll(); setItems([]); };

  const value = useMemo(() => ({ add, addEntries }), [add, addEntries]);
  const busy = items.filter((i) => i.status === 'uploading' || i.status === 'waiting').length;
  const done = items.filter((i) => i.status === 'done').length;
  const duplicates = items.filter((i) => i.status === 'duplicate');
  const title = busy ? `Uploading ${count(busy, 'document')}` : duplicates.length ? count(duplicates.length, 'duplicate') : `${count(done, 'upload')} complete`;

  return (
    <UploadContext.Provider value={value}>
      {children}
      {items.length > 0 && (
        <section className="dx-uploads" aria-label="Uploads" aria-live="polite">
          <header className="dx-uploads-head">
            <b>{title}</b>
            <span>
              {busy > 0 && <Button size="small" type="text" onClick={cancelAll}>Cancel all</Button>}
              <Button size="small" type="text" aria-label={collapsed ? 'Show uploads' : 'Hide uploads'} icon={<Icon name={collapsed ? 'up' : 'down'} />} onClick={() => setCollapsed(!collapsed)} />
              <Button size="small" type="text" aria-label="Close uploads" icon={<Icon name="close" />} onClick={close} />
            </span>
          </header>
          {!collapsed && (
            <div className="dx-uploads-body">
              {duplicates.length > 1 && (
                <div className="dx-uploads-all">
                  <span>Duplicates</span>
                  <span>
                    <Button size="small" onClick={() => answerAll('new_version')}>New versions</Button>
                    <Button size="small" onClick={() => answerAll('keep_both')}>Keep both</Button>
                    <Button size="small" onClick={() => answerAll('skip')}>Skip</Button>
                  </span>
                </div>
              )}
              <ul className="dx-uploads-list">
                {items.map((item) => (
                  <li key={item.key} className="dx-upload">
                    <span className="dx-upload-icon"><Icon name="file" /></span>
                    <div className="dx-upload-main">
                      <b title={item.file.name}>{item.file.name}</b>
                      <small>{item.message ?? (item.status === 'waiting' ? `Pending · ${item.target.label}` : item.target.label)}</small>
                      {(item.status === 'uploading' || item.status === 'paused') && <Progress percent={item.percent} size="small" showInfo={false} />}
                      {item.status === 'duplicate' && (
                        <Radio.Group size="small" className="dx-upload-choice" onChange={(e) => answer(item, e.target.value as 'new_version' | 'keep_both' | 'skip')} optionType="button"
                          options={[{ value: 'new_version', label: 'New version' }, { value: 'keep_both', label: 'Keep both' }, { value: 'skip', label: 'Skip' }]} />
                      )}
                    </div>
                    <span className="dx-upload-state">
                      {item.status === 'uploading' && <Button size="small" type="text" onClick={() => pause(item)}>Pause</Button>}
                      {item.status === 'paused' && <Button size="small" type="text" onClick={() => retry(item)}>Resume</Button>}
                      {item.status === 'failed' && <Button size="small" type="text" onClick={() => retry(item)}>Retry</Button>}
                      {unfinished(item) && <Button size="small" type="text" aria-label={`Cancel ${item.file.name}`} icon={<Icon name="close" />} onClick={() => cancel(item)} />}
                      {item.status === 'done' && <Icon name="ok" label="Uploaded" className="dx-ok" />}
                      {item.status === 'duplicate' && <Icon name="warning" label="Duplicate" className="dx-warn" />}
                      {item.status === 'failed' && <Icon name="failed" label="Failed" className="dx-bad" />}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </UploadContext.Provider>
  );
}
