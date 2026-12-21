// Uploads, the way Google Drive does them: files and whole folders dropped anywhere on the page or
// chosen with a button go into one queue, a panel in the corner shows each file's progress with
// cancel and retry, and a file whose name is already there asks whether to add a new version,
// keep both or skip.
import { CheckCircleFilled, CloseCircleFilled, CloseOutlined, DownOutlined, ExclamationCircleFilled, FileOutlined, ReloadOutlined, UpOutlined } from '@ant-design/icons';
import { App, Button, Progress, Radio, Space, Tooltip, Typography } from 'antd';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { errorText, uploadFile, type UploadFields, type UploadResult } from '../api';
import { useRefreshDocuments } from './data';

export interface UploadTarget { folderId?: string | null; record?: { object: string; id: string }; category?: string | null; label: string }
type Status = 'waiting' | 'uploading' | 'done' | 'failed' | 'duplicate' | 'skipped' | 'cancelled';
interface Item { key: string; file: File; target: UploadTarget; path: string; status: Status; percent: number; message?: string; result?: UploadResult; cancel?: () => void }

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
    const fields: UploadFields = { folder_id: item.target.folderId ?? undefined, category: item.target.category ?? undefined, on_duplicate: onDuplicate };
    if (item.target.record) { fields.object = item.target.record.object; fields.record_id = item.target.record.id; }
    const handle = uploadFile('/api/documents/upload', item.file, fields, (percent) => patch(item.key, { percent }));
    patch(item.key, { status: 'uploading', percent: 0, cancel: handle.cancel, message: undefined });
    handle.done.then((body) => {
      const result = body.results?.[0];
      if (!result) patch(item.key, { status: 'failed', message: 'The server did not answer. Try again.' });
      else if (result.status === 'duplicate') patch(item.key, { status: 'duplicate', result, message: result.message });
      else if (result.status === 'skipped') patch(item.key, { status: 'skipped', result });
      else if (result.status === 'failed') patch(item.key, { status: 'failed', result, message: result.message });
      else patch(item.key, { status: 'done', percent: 100, result, message: result.status === 'new_version' ? `Saved as version ${result.document?.version ?? ''}` : undefined });
    }).catch((error: unknown) => {
      const cancelled = (error as { code?: string }).code === 'cancelled';
      patch(item.key, { status: cancelled ? 'cancelled' : 'failed', message: cancelled ? 'Cancelled' : errorText(error) });
    }).finally(() => {
      running.current = Math.max(0, running.current - 1);
      setTimeout(pump, 0);
    });
  }

  const add = useCallback((files: File[] | FileList, target: UploadTarget) => {
    const list = Array.from(files);
    if (!list.length) return;
    setCollapsed(false);
    const fresh = list.map((file) => ({ key: `u${++counter}`, file, target, path: file.name, status: 'waiting' as Status, percent: 0 }));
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
        message.error(`The folder “${dir[dir.length - 1]}” could not be made: ${errorText(error)}`);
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
    if (choice === 'skip') { patch(item.key, { status: 'skipped', message: 'Skipped' }); return; }
    running.current += 1;
    start(item, choice);
  };
  const answerAll = (choice: 'new_version' | 'keep_both' | 'skip') => { for (const item of itemsRef.current.filter((i) => i.status === 'duplicate')) answer(item, choice); };
  const retry = (item: Item) => { patch(item.key, { status: 'waiting', percent: 0, message: undefined }); itemsRef.current = itemsRef.current.map((i) => (i.key === item.key ? { ...i, status: 'waiting' } : i)); setTimeout(pump, 0); };
  const cancelAll = () => { for (const item of itemsRef.current) { if (item.status === 'uploading') item.cancel?.(); } setItems((list) => list.map((i) => (i.status === 'waiting' ? { ...i, status: 'cancelled', message: 'Cancelled' } : i))); };
  const close = () => { if (items.some((i) => i.status === 'uploading' || i.status === 'waiting')) cancelAll(); setItems([]); };

  const value = useMemo(() => ({ add, addEntries }), [add, addEntries]);
  const busy = items.filter((i) => i.status === 'uploading' || i.status === 'waiting').length;
  const done = items.filter((i) => i.status === 'done').length;
  const duplicates = items.filter((i) => i.status === 'duplicate');
  const title = busy ? `Uploading ${busy} ${busy === 1 ? 'file' : 'files'}` : duplicates.length ? `${duplicates.length} ${duplicates.length === 1 ? 'file needs' : 'files need'} your choice` : `${done} ${done === 1 ? 'upload' : 'uploads'} complete`;

  return (
    <UploadContext.Provider value={value}>
      {children}
      {items.length > 0 && (
        <section className="dx-uploads" aria-label="Uploads" aria-live="polite">
          <header className="dx-uploads-head">
            <Typography.Text strong>{title}</Typography.Text>
            <Space size={2}>
              {busy > 0 && <Button size="small" type="text" onClick={cancelAll}>Cancel all</Button>}
              <Button size="small" type="text" aria-label={collapsed ? 'Show uploads' : 'Hide uploads'} icon={collapsed ? <UpOutlined /> : <DownOutlined />} onClick={() => setCollapsed(!collapsed)} />
              <Button size="small" type="text" aria-label="Close the upload list" icon={<CloseOutlined />} onClick={close} />
            </Space>
          </header>
          {!collapsed && (
            <div className="dx-uploads-body">
              {duplicates.length > 1 && (
                <div className="dx-uploads-all">
                  <Typography.Text type="secondary">For every file already here:</Typography.Text>
                  <Space wrap size={4}>
                    <Button size="small" onClick={() => answerAll('new_version')}>Add as new versions</Button>
                    <Button size="small" onClick={() => answerAll('keep_both')}>Keep both</Button>
                    <Button size="small" onClick={() => answerAll('skip')}>Skip</Button>
                  </Space>
                </div>
              )}
              <ul className="dx-uploads-list">
                {items.map((item) => (
                  <li key={item.key} className="dx-upload">
                    <span className="dx-upload-icon" aria-hidden><FileOutlined /></span>
                    <div className="dx-upload-main">
                      <Typography.Text ellipsis className="dx-upload-name" title={item.file.name}>{item.file.name}</Typography.Text>
                      <Typography.Text type="secondary" className="dx-upload-where">{item.message ?? (item.status === 'waiting' ? `Waiting · to ${item.target.label}` : `To ${item.target.label}`)}</Typography.Text>
                      {item.status === 'uploading' && <Progress percent={item.percent} size="small" showInfo={false} />}
                      {item.status === 'duplicate' && (
                        <Radio.Group size="small" className="dx-upload-choice" onChange={(e) => answer(item, e.target.value as 'new_version' | 'keep_both' | 'skip')} optionType="button"
                          options={[{ value: 'new_version', label: 'New version' }, { value: 'keep_both', label: 'Keep both' }, { value: 'skip', label: 'Skip' }]} />
                      )}
                    </div>
                    <span className="dx-upload-state">
                      {item.status === 'uploading' && <Tooltip title="Cancel"><Button size="small" type="text" aria-label={`Cancel ${item.file.name}`} icon={<CloseOutlined />} onClick={() => item.cancel?.()} /></Tooltip>}
                      {item.status === 'done' && <CheckCircleFilled className="dx-ok" aria-label="Uploaded" />}
                      {item.status === 'duplicate' && <ExclamationCircleFilled className="dx-warn" aria-label="Already here" />}
                      {(item.status === 'failed' || item.status === 'cancelled') && (
                        <Space size={2}>
                          <CloseCircleFilled className="dx-bad" aria-label={item.status === 'failed' ? 'Failed' : 'Cancelled'} />
                          <Tooltip title="Try again"><Button size="small" type="text" aria-label={`Try ${item.file.name} again`} icon={<ReloadOutlined />} onClick={() => retry(item)} /></Tooltip>
                        </Space>
                      )}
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
