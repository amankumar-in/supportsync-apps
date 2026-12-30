// The file browser, modelled on Google Drive: folders first, then files, as a list or a grid with thumbnails, with search
// and filters, one menu for each row (also on right-click), drag onto folders, and multi-select. The same browser shows
// the Documents workspace and the files of one record (a member, a referral, a case).
import { App, Button, Checkbox, Dropdown, Form, Grid, Input, Modal, Popover, Segmented, Select, Tag, TreeSelect, type MenuProps } from 'antd';
import type { ColumnsType, TablePaginationConfig } from 'antd/es/table';
import type { SorterResult } from 'antd/es/table/interface';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { ActsSlot, NameSlot } from '../../../ui/Frame';
import { DateInput, LookupInput, UserInput } from '../../../platform/FieldInput';
import { act, bulkDocuments, downloadDocument, downloadZip, errorText, formatBytes, patchDocument, type DocumentRow, type Folder } from '../api';
import { count, fileTypeLabel, isSearch, needsReason, useDocumentList, useOverview, useRefreshDocuments, type BrowserRow, type FileItem, type Filters, type FolderItem, type Scope, type Sort } from './data';
import { CreateDocument, useLetterTemplates } from './CreateDocument';
import { Details } from './Details';
import { FileIcon, FolderIcon } from './FileIcon';
import { FolderDialog } from './FolderDialog';
import { useMisfiled } from './Misfiled';
import { folderTree, MoveDialog } from './MoveDialog';
import { Preview } from './Preview';
import { StartSigningButton } from '../sign/StartSigning';
import { useReasonPrompt } from './reason';
import { ScanDialog } from './Scan';
import { ShareDialog, type ShareTarget } from './Share';
import { ShareMany } from './ShareMany';
import { AddFile } from './AddFile';
import type { RowItem } from '../../../ui/Cards';
import { BoxSelect } from './BoxSelect';
import { Thumb } from './Thumb';
import { useUploads, type UploadTarget } from './uploads';
import { DataTable } from '../../../platform/DataTable';

const TYPES = [{ value: 'pdf', label: 'PDFs' }, { value: 'image', label: 'Images' }, { value: 'office', label: 'Word, Excel, PowerPoint' }, { value: 'text', label: 'Text' }, { value: 'media', label: 'Audio and video' }];
const SIGNATURES = [{ value: 'sent', label: 'Out for signature' }, { value: 'completed', label: 'Signed' }, { value: 'declined', label: 'Declined' }, { value: 'expired', label: 'Expired' }];
const EMPTY: Record<Scope['view'], string> = { folder: 'No documents', all: 'No documents', recent: 'No recent documents', starred: 'No starred documents', mine: 'No documents', shared: 'No shared documents', expiring: 'No documents expiring in 60 days', trash: 'Trash is empty' };
/** Where a document stands with its signers, beside its name. A signed copy says so in its name. */
const signing = (doc: DocumentRow) => ({ draft: { tone: 'none' as const, label: 'Draft for signature' }, out: { tone: 'info' as const, label: 'Out for signature' }, declined: { tone: 'bad' as const, label: 'Signature declined' }, expired: { tone: 'warn' as const, label: 'Signature expired' } })[doc.signature_status ?? ''] ?? null;
export const DRAG_TYPE = 'application/x-supportsync-documents';
const VIEW_KEY = 'ss.documents.view';

/** Where a document of a case stands, for the case's own list. */
function state(doc: DocumentRow): { tone: 'good' | 'info' | 'none' | 'warn'; label: string } | null {
  if (doc.superseded_by_id) return { tone: 'none', label: 'Superseded' };
  if (doc.signature_status === 'voided') return { tone: 'none', label: 'Void' };
  if (doc.kind === 'form_draft') return { tone: 'warn', label: 'Draft' };
  if (doc.kind === 'paper_signature') return { tone: 'good', label: 'Paper' };
  if (doc.kind === 'signed') return { tone: 'good', label: 'Sealed' };
  if (doc.kind === 'form_final' || doc.kind === 'record_copy') return { tone: 'good', label: 'Final' };
  return null;
}

/** A table row that opens its menu on right-click, with the same items as its "..." button. */
const RowMenus = createContext<(key: string) => MenuProps['items'] | null>(() => null);
function MenuRow(props: HTMLAttributes<HTMLTableRowElement> & { 'data-row-key'?: string }) {
  const items = useContext(RowMenus)(String(props['data-row-key'] ?? ''));
  const row = <tr {...props} />;
  return items ? <Dropdown trigger={['contextMenu']} menu={{ items }}>{row}</Dropdown> : row;
}

export interface BrowserProps {
  scope: Scope;
  /** Where an upload from here goes, and what it is called in the upload list. */
  target: UploadTarget;
  onOpenFolder?: (folderId: string | null) => void;
  /** A record's files: the columns of a case, no folders. */
  compact?: boolean;
  emptyText?: ReactNode; /** What belongs here: a record without a file says it in the middle, with the way to add one. */ about?: string;
  toolbarExtra?: ReactNode;
  /** The browser is the whole page: its buttons to add stand in the top bar, as on every list. */
  top?: boolean;
  /** Stands under the search, and steps aside while somebody searches or filters. */
  intro?: ReactNode;
  /** Only these categories, chosen from a record's folders. */
  categories?: string[];
  /** The page has its own "Upload" button: the bar shows no second one, and while `open` every way to add a file stands in one window. `ask` sends for it instead. */
  adding?: { open: boolean; onClose: () => void; ask?: () => void; about: string };
  /** A page that draws the files itself (a member's Documents): it replaces the toolbar and the table, and keeps every action, dialog and upload of the browser. */
  drawn?: (files: DrawnFiles) => ReactNode;
  /** Its own window to add files, in place of the usual one. */
  addPanel?: (p: { onFiles: (files: FileList) => void; others: RowItem[]; onClose: () => void }) => ReactNode;
}
export interface DrawnFiles {
  docs: DocumentRow[]; total: number; loading: boolean; error: unknown; retry: () => void; open: (doc: DocumentRow) => void; menu: (doc: DocumentRow) => MenuProps['items']; more: () => void;
  search: string; setSearch: (v: string) => void; category: string | undefined; setCategory: (v: string | undefined) => void; categories: Array<{ value: string; label: string }>;
}

export function Browser({ scope, target, onOpenFolder, compact, emptyText, about, toolbarExtra, intro, categories, adding, top, drawn, addPanel }: BrowserProps) {
  const acts = useContext(ActsSlot).el;
  const nameSlot = useContext(NameSlot);
  const { message, modal } = App.useApp();
  const { can, option, picklist, personName } = useMeta();
  const phone = useSize() === 'phone';
  const uploads = useUploads();
  const refresh = useRefreshDocuments();
  const misfiled = useMisfiled(() => void refresh());
  const overview = useOverview();
  const [ask, reasonDialog] = useReasonPrompt();
  const [toSign, setToSign] = useState<DocumentRow | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>({ key: drawn ? 'day' : scope.view === 'folder' && !scope.record ? 'name' : 'updated_at', dir: scope.view === 'folder' && !scope.record ? 'asc' : 'desc' });
  const [layout, setLayout] = useState<'list' | 'grid'>(() => (localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(compact ? 20 : 50);
  const [selected, setSelected] = useState<string[]>([]);
  const last = useRef<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [details, setDetails] = useState<{ id: string; tab?: string } | null>(null);
  const [moving, setMoving] = useState<{ ids: string[]; as: 'move' | 'copy' | 'shortcut' } | null>(null);
  const [folderEdit, setFolderEdit] = useState<{ folder?: Folder; parentId: string | null } | null>(null);
  const [sharing, setSharing] = useState<ShareTarget | null>(null);
  const [renaming, setRenaming] = useState<DocumentRow | null>(null);
  const [sharingMany, setSharingMany] = useState<DocumentRow[] | null>(null);
  const [tagging, setTagging] = useState<string[] | null>(null);
  const [combining, setCombining] = useState<string[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [creating, setCreating] = useState(false);
  const letters = useLetterTemplates(Boolean(scope.record) && can('document_template.view'));
  const [attach, setAttach] = useState(false);
  const [attachId, setAttachId] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  const [form] = Form.useForm<{ name: string; tag: string }>();

  useEffect(() => {
    const wait = window.setTimeout(() => { const q = search.trim() || undefined; setFilters((f) => (f.q === q ? f : { ...f, q })); setPage(1); }, 400);
    return () => window.clearTimeout(wait);
  }, [search]);

  const list = useDocumentList(scope, categories?.length ? { ...filters, category: categories.join(',') } : filters, sort, page, pageSize);
  const docs = useMemo(() => list.data?.documents ?? [], [list.data]);
  const searching = isSearch(filters);
  const trash = scope.view === 'trash';
  const place = scope.view === 'folder' && scope.folderId ? overview.data?.folders.find((f) => f.id === scope.folderId) : undefined;
  const blind = place?.level === 'uploader';
  const canUpload = can('document.create') && !trash && (!place || place.adds);
  const canEdit = can('document.edit');
  const canDelete = can('document.delete');
  const tagColor = (tag: string) => overview.data?.tag_colors.find((t) => t.tag === tag)?.color;

  // Files can be pasted from the clipboard into the folder or record that is open.
  useEffect(() => {
    if (!canUpload) return undefined;
    const paste = (e: ClipboardEvent) => { const files = e.clipboardData?.files; if (files?.length) { e.preventDefault(); uploads.add(files, target); } };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [canUpload, uploads, target]);

  const folders = useMemo<FolderItem[]>(() => {
    if (scope.record || scope.view !== 'folder' || searching) return [];
    return (overview.data?.folders ?? []).filter((f) => (f.parent_id ?? null) === (scope.folderId ?? null)).sort((a, b) => Number(b.starred) - Number(a.starred) || a.name.localeCompare(b.name))
      .map((f) => ({ rowType: 'folder' as const, id: f.id, name: f.name, color: f.color, count: f.count, parent_id: f.parent_id, restricted: Boolean(f.restricted), shared: f.shared, blind: f.level === 'uploader' }));
  }, [overview.data, scope.record, scope.view, scope.folderId, searching]);
  const rows: BrowserRow[] = useMemo(() => [...(page === 1 ? folders : []), ...docs.map((d) => ({ ...d, rowType: 'file' as const }))], [folders, docs, page]);
  const picked = docs.filter((d) => selected.includes(d.id));

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await work(); if (done) void message.success(done); await refresh(); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const bulk = (ids: string[], body: Record<string, unknown>, done: string) => run(async () => {
    const { results } = await bulkDocuments({ ids, ...body });
    const failed = results.filter((r) => !r.ok);
    if (failed.length) void message.warning(`${failed.length} of ${results.length} couldn’t be changed: ${failed[0]!.message ?? 'not allowed'}`);
    else void message.success(done);
    setSelected([]);
  });
  const download = async (ids: string[]) => {
    const go = async (reason?: string) => (ids.length === 1 ? downloadDocument(ids[0]!, { reason }) : downloadZip(ids, reason));
    try { await go(); }
    catch (error) {
      if (!needsReason(error)) { void message.error(errorText(error)); return; }
      const reason = await ask(ids.length === 1 ? `“${docs.find((d) => d.id === ids[0])?.name ?? 'This document'}”` : 'At least one of these documents');
      if (reason) await go(reason).catch((e: unknown) => void message.error(errorText(e)));
    }
  };
  const toTrash = (ids: string[]) => modal.confirm({
    title: ids.length === 1 ? 'Move this document to trash?' : `Move ${ids.length} documents to trash?`, content: 'Locked, signed, and held documents are not moved.', okText: 'Move to trash', okButtonProps: { danger: true },
    onOk: () => bulk(ids, { action: 'trash' }, 'Moved to trash'),
  });
  const purge = (ids: string[]) => modal.confirm({
    title: ids.length === 1 ? 'Delete this document permanently?' : `Delete ${ids.length} documents permanently?`, content: 'They are removed for good and cannot be restored.', okText: 'Delete permanently', okButtonProps: { danger: true },
    onOk: () => run(async () => { for (const id of ids) await act('delete_document_permanently', { document_id: id }); setSelected([]); }, 'Deleted permanently'),
  });
  const moveTo = (ids: string[], folderId: string | null) => bulk(ids, { action: 'move', folder_id: folderId }, ids.length === 1 ? 'Moved' : `${ids.length} documents moved`);
  const openRow = (row: BrowserRow) => {
    if (row.rowType === 'folder') { onOpenFolder?.(row.id); setPage(1); setSelected([]); return; }
    setPreview(docs.findIndex((d) => d.id === row.id));
  };

  const fileMenu = (doc: DocumentRow): MenuProps['items'] => (trash ? [
    { key: 'restore', label: 'Restore', disabled: !canDelete && !can('data.restore'), onClick: () => void bulk([doc.id], { action: 'restore' }, 'Restored') },
    { key: 'details', label: 'Details', onClick: () => setDetails({ id: doc.id }) },
    ...(can('document.purge') ? [{ type: 'divider' as const }, { key: 'purge', label: 'Delete permanently', danger: true, onClick: () => purge([doc.id]) }] : []),
  ] : [
    { key: 'open', label: 'Open', onClick: () => setPreview(docs.findIndex((d) => d.id === doc.id)) },
    ...(can('signature_request.create') && doc.mime === 'application/pdf' && !doc.locked ? [{ key: 'sign', label: 'Send for signature', onClick: () => setToSign(doc) }] : []),
    ...(can('feature.print') ? [{ key: 'download', label: 'Download', onClick: () => void download([doc.id]) }] : []),
    ...(canEdit ? [{ key: 'share', label: 'Share', onClick: () => setSharing({ type: 'file', id: doc.id, name: doc.name }) }] : []),
    { key: 'details', label: 'Details', onClick: () => setDetails({ id: doc.id }) },
    { key: 'comments', label: 'Comments', onClick: () => setDetails({ id: doc.id, tab: 'comments' }) },
    { type: 'divider' as const },
    ...(canEdit ? [
      { key: 'rename', label: 'Rename', disabled: Boolean(doc.locked), onClick: () => { form.setFieldsValue({ name: doc.name }); setRenaming(doc); } },
      ...(scope.record ? [] : [{ key: 'move', label: 'Move', onClick: () => setMoving({ ids: [doc.id], as: 'move' }) }, { key: 'shortcut', label: 'Add shortcut', onClick: () => setMoving({ ids: [doc.id], as: 'shortcut' }) }]),
      ...(scope.view === 'folder' && scope.folderId && doc.folder_id !== scope.folderId ? [{ key: 'unshortcut', label: 'Remove shortcut', onClick: () => void run(() => act('set_document_shortcut', { document_id: doc.id, folder_id: scope.folderId, on: false }), 'Shortcut removed') }] : []),
      { key: 'star', label: doc.starred ? 'Remove star' : 'Add star', onClick: () => void run(() => patchDocument(doc.id, { starred: !doc.starred })) },
      { key: 'tag', label: 'Add tag', onClick: () => { form.setFieldsValue({ tag: '' }); setTagging([doc.id]); } },
    ] : []),
    ...misfiled.items(doc),
    ...(can('document.create') ? [{ key: 'copy', label: 'Make a copy', onClick: () => void run(() => act('copy_document', { document_id: doc.id }), 'Copy created') }] : []),
    ...(canDelete ? [{ type: 'divider' as const }, { key: 'trash', label: 'Move to trash', danger: true, disabled: Boolean(doc.locked), onClick: () => toTrash([doc.id]) }] : []),
  ]);
  const folderMenu = (row: FolderItem): MenuProps['items'] => {
    const folder = overview.data?.folders.find((f) => f.id === row.id);
    const mayEdit = can('document_folder.edit') && (folder?.level === 'editor' || folder?.level === 'manager');
    return [
      { key: 'open', label: 'Open', onClick: () => openRow(row) },
      ...(mayEdit ? [
        { key: 'share', label: 'Share', onClick: () => setSharing({ type: 'folder', id: row.id, name: row.name }) },
        { key: 'edit', label: 'Edit folder', onClick: () => setFolderEdit({ folder, parentId: row.parent_id }) },
        { key: 'star', label: folder?.starred ? 'Remove star' : 'Add star', onClick: () => void run(() => api(`/api/documents/folders/${row.id}`, { method: 'PATCH', json: { starred: !folder?.starred } })) },
      ] : []),
      ...(mayEdit && can('document_folder.delete') ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete folder', danger: true, onClick: () => modal.confirm({
        title: `Delete folder “${row.name}”?`, content: 'Only empty folders can be deleted.', okText: 'Delete folder', okButtonProps: { danger: true },
        onOk: () => run(() => api(`/api/documents/folders/${row.id}`, { method: 'DELETE' }), 'Folder deleted'),
      }) }] : []),
    ];
  };
  const menuOf = (row: BrowserRow) => (row.rowType === 'folder' ? folderMenu(row) : fileMenu(row));
  const more = (row: BrowserRow) => <Dropdown trigger={['click']} menu={{ items: menuOf(row), className: 'dx-menu' }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`Actions for ${row.name}`} /></Dropdown>;

  // Dragging a file, or the whole selection, onto a folder moves it.
  const dragStart = (row: BrowserRow) => (e: DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(selected.includes(row.id) ? selected : [row.id])); e.dataTransfer.effectAllowed = 'move'; };
  const folderDrop = (id: string) => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.stopPropagation(); } },
    onDrop: (e: DragEvent) => { const data = e.dataTransfer.getData(DRAG_TYPE); if (data) { e.preventDefault(); e.stopPropagation(); void moveTo(JSON.parse(data) as string[], id); } },
  });
  const mayDrag = canEdit && !scope.record && !trash;
  // A row is dragged by its name, or anywhere once it is selected; from any other place of it a box is drawn.
  const drag = (row: BrowserRow) => (row.rowType === 'folder' ? folderDrop(row.id) : { 'data-file': '', ...(mayDrag && selected.includes(row.id) ? { draggable: true, onDragStart: dragStart(row) } : {}) });
  const dragName = (row: BrowserRow) => (mayDrag && row.rowType === 'file' && !selected.includes(row.id) ? { draggable: true, onDragStart: dragStart(row) } : {});

  /** Ctrl or Command adds one; Shift takes everything from the last one picked. */
  const pick = (row: BrowserRow, e: MouseEvent) => {
    if (row.rowType === 'folder' || !(e.metaKey || e.ctrlKey || e.shiftKey)) return false;
    e.preventDefault(); e.stopPropagation();
    const ids = docs.map((d) => d.id);
    if (e.shiftKey && last.current && ids.includes(last.current)) {
      const [a, b] = [ids.indexOf(last.current), ids.indexOf(row.id)].sort((x, y) => x - y);
      setSelected((s) => [...new Set([...s, ...ids.slice(a, b! + 1)])]);
    } else setSelected((s) => (s.includes(row.id) ? s.filter((x) => x !== row.id) : [...s, row.id]));
    last.current = row.id;
    return true;
  };

  const marks = (row: FileItem) => (
    <>
      {row.starred && <Icon name="star" size={12} on label="Starred" className="dx-star" />}
      {row.sensitive && <Icon name="shield" size={12} label="Sensitive" className="dx-sensitive" />}
      {(row.locked || row.locked_by) && <Icon name="lock" size={12} label={row.locked ? 'Locked record' : 'Locked by a user'} className="l-faint l-tiny" />}
      {row.mismatch && <Icon name="warning" size={12} label="Failed integrity check" className="dx-bad" />}
    </>
  );
  const snippet = (row: FileItem) => (
    <>
      {row.snippet && <small className="dx-snippet">{row.snippet.split(/\[\[|\]\]/).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</small>}
      {!scope.record && searching && row.folder_path && <small className="dx-snippet">In {row.folder_path}</small>}
      {(row.tags?.length ?? 0) > 0 && <span className="dx-tags">{row.tags!.map((t) => <Tag key={t} color={tagColor(t)}>{t}</Tag>)}</span>}
    </>
  );
  const name = (row: BrowserRow) => (row.rowType === 'folder' ? (
    <button type="button" className="dx-name" onClick={() => openRow(row)}>
      <FolderIcon color={row.color} /><span className="dx-name-text l-cut">{row.name}</span>
      {row.restricted ? <Icon name="lock" size={12} label="Limited" className="l-faint l-tiny" /> : row.shared ? <Icon name="group" size={12} label="Shared" className="l-faint l-tiny" /> : null}
      {!row.blind && <small className="l-quiet l-plain l-nowrap">{count(row.count, 'document')}</small>}
    </button>
  ) : (
    <div className="l-grid l-g2 l-min0">
      <button type="button" className="dx-name" {...dragName(row)} onClick={(e) => { if (!pick(row, e)) openRow(row); }}>
        <FileIcon doc={row} /><span className="dx-name-text l-cut">{row.name}</span>{marks(row)}{row.version > 1 && <span className="dx-version">v{row.version}</span>}{!compact && 'edition' in row && row.edition && <span className="dx-version">{row.edition}</span>}
      </button>
      {((!compact && signing(row)) || phone) && <span className="dx-line">{!compact && signing(row) && <Status tone={signing(row)!.tone}>{signing(row)!.label}</Status>}{phone && <small>{[row.member_name, row.category && (option('document_category', row.category)?.label ?? row.category), formatDate(trash ? row.deleted_at : row.updated_at)].filter(Boolean).join(' · ')}</small>}</span>}
      {snippet(row)}
    </div>
  ));

  const sorted = (key: string) => ({ key, sorter: true, sortOrder: sort.key === key ? (sort.dir === 'asc' ? 'ascend' as const : 'descend' as const) : null });
  const file = (draw: (d: FileItem) => ReactNode) => (_: unknown, row: BrowserRow) => (row.rowType === 'file' ? draw(row) : null);
  const wide = Grid.useBreakpoint().xxl;
  const columns: ColumnsType<BrowserRow> = [
    { title: 'Name', ...sorted('name'), render: (_, row) => name(row) },
    ...(compact ? [
      { title: 'State', key: 'state', render: file((d) => { const s = state(d); return s ? <Status tone={s.tone}>{s.label}</Status> : null; }) },
      { title: 'Signer', key: 'signer', responsive: ['lg' as const], render: file((d) => d.signers) },
    ] : []),
    { title: 'Category', ...sorted('category'), width: 170, render: (_: unknown, row: BrowserRow) => (row.rowType === 'file' ? (row.category ? option('document_category', row.category)?.label ?? row.category : null) : null) },
    ...(compact ? [{ title: 'Date modified', ...sorted('updated_at'), width: 140, render: file((d) => <span title={formatDateTime(d.updated_at)}>{formatDate(d.updated_at)}</span>) }] : [
      { title: 'Member', key: 'member', width: 180, render: file((d) => (d.member_id ? <Link to={`/o/member/${d.member_id}`}>{d.member_name ?? 'Member'}</Link> : null)) },
      { title: trash ? 'Date deleted' : 'Date modified', ...(trash ? { key: 'deleted_at' } : sorted('updated_at')), width: 140, render: file((d) => <span title={formatDateTime(trash ? d.deleted_at : d.updated_at)}>{formatDate(trash ? d.deleted_at : d.updated_at)}</span>) },
      // Owner, type and size stand only where they fit; the details of a file have them.
      ...(wide ? [{ title: 'Owner', ...sorted('owner_id'), width: 150, render: file((d: FileItem) => personName(d.owner_id ?? d.created_by)) }] : []),
    ]),
    ...(compact || !wide ? [] : [{ title: 'Type', ...sorted('kind'), width: 130, render: file((d) => fileTypeLabel(d)) }]),
    ...(wide ? [{ title: 'Size', ...sorted('size'), width: 90, render: file((d: FileItem) => formatBytes(d.size)) }] : []),
    { title: <span className="ss-sr-only">Actions</span>, key: 'actions', width: 48, align: 'right', render: (_, row) => more(row) },
  ];

  const onTable = (pagination: TablePaginationConfig, _f: unknown, sorter: SorterResult<BrowserRow> | SorterResult<BrowserRow>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (s?.columnKey && s.order) setSort({ key: String(s.columnKey), dir: s.order === 'ascend' ? 'asc' : 'desc' });
    else if (s && !s.order) setSort({ key: 'updated_at', dir: 'desc' });
    setPage(pagination.current ?? 1); setPageSize(pagination.pageSize ?? pageSize);
  };
  const set = (patch: Filters) => { setFilters((f) => ({ ...f, ...patch })); setPage(1); setSelected([]); };
  const categoryOptions = (picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const chips: Array<[keyof Filters, string]> = [
    ...(filters.type ? [['type', TYPES.find((t) => t.value === filters.type)!.label] as [keyof Filters, string]] : []),
    ...(filters.category ? [['category', option('document_category', filters.category)?.label ?? filters.category] as [keyof Filters, string]] : []),
    ...(filters.within ? [['within', `In ${overview.data?.folders.find((f) => f.id === filters.within)?.name ?? 'folder'}`] as [keyof Filters, string]] : []),
    ...(filters.owner ? [['owner', `Owner: ${personName(filters.owner)}`] as [keyof Filters, string]] : []),
    ...(filters.member ? [['member', 'One member'] as [keyof Filters, string]] : []),
    ...(filters.kind ? [['kind', option('document_kind', filters.kind)?.label ?? filters.kind] as [keyof Filters, string]] : []),
    ...(filters.signature ? [['signature', SIGNATURES.find((s) => s.value === filters.signature)!.label] as [keyof Filters, string]] : []),
    ...(filters.from ? [['from', `From ${formatDate(filters.from)}`] as [keyof Filters, string]] : []),
    ...(filters.to ? [['to', `To ${formatDate(filters.to)}`] as [keyof Filters, string]] : []),
  ];
  const filterForm = (
    <div className="dx-filters">
      <label>Type<Select allowClear value={filters.type} onChange={(type) => set({ type })} options={TYPES} placeholder="Any" /></label>
      <label>Category<Select allowClear value={filters.category} onChange={(category) => set({ category })} options={categoryOptions} placeholder="Any" showSearch={{ optionFilterProp: 'label' }} /></label>
      {!scope.record && (overview.data?.folders.length ?? 0) > 0 && <label>Location<TreeSelect allowClear showSearch={{ treeNodeFilterProp: 'title' }} value={filters.within} onChange={(within: string | undefined) => set({ within })} treeData={folderTree(overview.data!.folders)} fieldNames={{ label: 'title', value: 'key' }} placeholder="Any folder" /></label>}
      <label>Owner<UserInput value={filters.owner} onChange={(v) => set({ owner: (v as string | null) ?? undefined })} placeholder="Anyone" /></label>
      {!scope.record && can('member.view') && <label>Member<LookupInput object="member" value={filters.member} onChange={(v) => set({ member: v ?? undefined })} placeholder="Search members" /></label>}
      {compact && <label>Kind<Select allowClear value={filters.kind} onChange={(kind) => set({ kind })} options={(picklist('document_kind')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} placeholder="Any" /></label>}
      <label>Signature<Select allowClear value={filters.signature} onChange={(signature) => set({ signature })} options={SIGNATURES} placeholder="Any" /></label>
      <label>Modified from<DateInput value={filters.from} onChange={(v) => set({ from: v || undefined })} /></label>
      <label>Modified to<DateInput value={filters.to} onChange={(v) => set({ to: v || undefined })} /></label>
    </div>
  );
  const empty = list.error ? <Nothing title={errorText(list.error)} action={<Button onClick={() => void list.refetch()}>Try again</Button>} /> : <Nothing title={emptyText ?? (blind ? 'You can add files here. You can’t see what is in it.' : searching ? 'No documents found' : EMPTY[scope.view])} />;
  const total = list.data?.total ?? 0;
  // A record without a file has nothing to search, filter or show another way: only its way to add stands.
  const bare = Boolean(scope.record && list.data && !total && !searching && !search);
  const show = (next: 'list' | 'grid') => { setLayout(next); localStorage.setItem(VIEW_KEY, next); };
  // With no template in use the entry is not there for somebody who cannot add one.
  const mayWrite = Boolean(scope.record && can('document_template.view') && (letters.data?.length || can('document_template.create'))); const mayLink = Boolean(scope.record && canEdit);
  const newItems: MenuProps['items'] = [
    ...(!scope.record && scope.view === 'folder' && can('document_folder.create') ? [{ key: 'folder', label: 'New folder', onClick: () => setFolderEdit({ parentId: scope.folderId ?? null }) }] : []),
    ...(!scope.record ? [{ key: 'updir', label: 'Upload folder', onClick: () => folderInput.current?.click() }] : []),
    { key: 'scan', label: 'Scan with camera', onClick: () => setScanning(true) },
    ...(mayWrite ? [{ key: 'template', label: 'Create from template', onClick: () => setCreating(true) }] : []),
    ...(mayLink ? [{ key: 'attach', label: 'Link existing document', onClick: () => { setAttachId(null); setAttach(true); } }] : []),
  ];

  // Over the whole page: one way in that shows, the others behind "…", so that the bar has no second "New".
  const upload = <Button type={compact ? 'default' : 'primary'} icon={<Icon name="upload" />} onClick={() => fileInput.current?.click()}>Upload</Button>;
  const addButtons: ReactNode = canUpload && !adding ? (top
    ? <>{upload}<Dropdown trigger={['click']} menu={{ items: newItems }}><Button type="text" icon={<Icon name="more" />} aria-label="More actions" /></Dropdown></>
    : <><Dropdown trigger={['click']} menu={{ items: newItems }}><Button icon={<Icon name="plus" />}>New</Button></Dropdown>{upload}</>
  ) : null;
  const none = bare && about ? <Nothing sign="documents" title={emptyText ?? 'No documents'} action={<span className="l-flex l-g8">{addButtons}</span>}>{about}</Nothing> : empty;
  // On a phone one plus in the top bar holds every way to add, as on every list.
  const addPlus = canUpload && !adding ? <Dropdown trigger={['click']} menu={{ items: [{ key: 'upload', label: 'Upload files', onClick: () => fileInput.current?.click() }, ...newItems] }}><Button type="text" className="ls-plus" icon={<Icon name="plus" />} aria-label="Add" /></Dropdown> : null;

  return (
    <div className={`dx-browser l-min0 l-rel${over ? ' is-over' : ''}`} onDragOver={(e) => { if (canUpload && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }}
      onDrop={(e) => { setOver(false); if (!canUpload || !e.dataTransfer.types.includes('Files')) return; e.preventDefault(); if (e.dataTransfer.items?.length) void uploads.addEntries(e.dataTransfer.items, target); else uploads.add(e.dataTransfer.files, target); }}>
      {drawn ? drawn({
        docs, total, loading: list.isLoading, error: list.error, retry: () => void list.refetch(), open: (d) => setPreview(docs.findIndex((x) => x.id === d.id)), menu: fileMenu, more: () => setPageSize((n) => n + 20),
        search, setSearch, category: filters.category, setCategory: (category) => set({ category }), categories: categoryOptions,
      }) : <>
      <div className="dx-toolbar">
        {!bare && <><Input className="dx-search" allowClear prefix={<Icon name="search" />} placeholder="Search documents" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search documents" />
        <Popover trigger="click" placement="bottomLeft" content={filterForm}><Button type="text" icon={<Icon name="filter" />} aria-label="Filter">{(!phone || !top) && 'Filter'}</Button></Popover></>}
        <span className="dx-toolbar-end">
          {toolbarExtra}
          {bare ? null : phone && top
            ? <Button type="text" icon={<Icon name={layout === 'list' ? 'board' : 'list'} />} aria-label={layout === 'list' ? 'Show as grid' : 'Show as list'} onClick={() => show(layout === 'list' ? 'grid' : 'list')} />
            : <Segmented aria-label="View" value={layout} onChange={(v) => show(v as 'list' | 'grid')} options={[{ value: 'list', icon: <Icon name="list" />, title: 'List' }, { value: 'grid', icon: <Icon name="board" />, title: 'Grid' }]} />}
          {!top && !(bare && about) && addButtons}
        </span>
        {top && (nameSlot ? createPortal(addPlus, nameSlot) : acts && createPortal(addButtons, acts))}
        <input ref={fileInput} type="file" multiple hidden aria-hidden tabIndex={-1} onChange={(e) => { if (e.target.files) uploads.add(e.target.files, target); e.target.value = ''; }} />
        <input ref={folderInput} type="file" multiple hidden aria-hidden tabIndex={-1} {...{ webkitdirectory: '' }} onChange={(e) => { if (e.target.files) uploads.add(e.target.files, target); e.target.value = ''; }} />
      </div>
      {chips.length > 0 && <div className="dx-chips">{chips.map(([key, label]) => <Tag key={key} closable onClose={() => set({ [key]: undefined })}>{label}</Tag>)}<Button type="link" size="small" onClick={() => set({ type: undefined, kind: undefined, category: undefined, within: undefined, owner: undefined, member: undefined, signature: undefined, from: undefined, to: undefined })}>Clear</Button></div>}

      {selected.length > 0 && (
        <div className="dx-bulk" role="toolbar" aria-label="Actions for selected documents">
          <b>{selected.length} selected</b>
          {trash ? (
            <>
              <Button size="small" loading={busy} onClick={() => void bulk(selected, { action: 'restore' }, 'Restored')}>Restore</Button>
              {can('document.purge') && <Button size="small" danger onClick={() => purge(selected)}>Delete permanently</Button>}
            </>
          ) : (
            <>
              {can('feature.print') && <Button size="small" onClick={() => void download(selected)}>Download{selected.length > 1 ? ' as zip' : ''}</Button>}
              {!scope.record && canEdit && <Button size="small" onClick={() => setMoving({ ids: selected, as: 'move' })}>Move</Button>}
              {canEdit && picked.length > 0 && <Button size="small" onClick={() => (picked.length === 1 ? setSharing({ type: 'file', id: picked[0]!.id, name: picked[0]!.name }) : setSharingMany(picked))}>Share</Button>}
              {canEdit && <Button size="small" onClick={() => { form.setFieldsValue({ tag: '' }); setTagging(selected); }}>Add tag</Button>}
              {can('document.create') && selected.length > 1 && <Button size="small" onClick={() => { form.setFieldsValue({ name: 'Combined' }); setCombining(selected); }}>Combine into PDF</Button>}
              {canEdit && <Button size="small" onClick={() => void bulk(selected, { action: picked.every((d) => d.starred) ? 'unstar' : 'star' }, 'Stars updated')}>{picked.every((d) => d.starred) ? 'Remove star' : 'Add star'}</Button>}
              {canDelete && <Button size="small" danger onClick={() => toTrash(selected)}>Move to trash</Button>}
            </>
          )}
          <Button size="small" type="link" onClick={() => setSelected([])}>Clear selection</Button>
        </div>
      )}

      {intro && !Object.values(filters).some(Boolean) && !selected.length && intro}
      <BoxSelect on={!phone && docs.length > 0} selected={selected} onSelect={setSelected}>
      {layout === 'list' ? (
        <RowMenus.Provider value={(key) => { const row = rows.find((r) => r.id === key); return row ? menuOf(row) ?? null : null; }}>
          <DataTable<BrowserRow> opens={{ run: openRow }} cards={[]}
            className="dx-table" scroll={phone ? undefined : { x: 'max-content' }} tableLayout={phone ? 'fixed' : undefined} size={compact ? 'small' : 'middle'} rowKey="id" columns={phone ? [columns[0]!, ...(compact ? [columns[1]!] : []), columns.at(-1)!] : columns} dataSource={rows} loading={list.isLoading}
            components={{ body: { row: MenuRow } }} onRow={(row) => drag(row)}
            onChange={onTable} showSorterTooltip={false}
            rowSelection={phone ? undefined : { selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)), getCheckboxProps: (row) => ({ disabled: row.rowType === 'folder', 'aria-label': `Select ${row.name}` }) }}
            pagination={total > pageSize || page > 1 ? { current: page, pageSize, total, showSizeChanger: !compact, pageSizeOptions: [20, 50, 100, 200], showTotal: (n) => `${count(n, 'document')} · ${formatBytes(list.data?.totalSize)}` } : false}
            locale={{ emptyText: none }}
          />
        </RowMenus.Provider>
      ) : !rows.length ? (list.isLoading ? <ul className="dx-grid is-loading" aria-hidden><li /><li /><li /></ul> : none) : (
        <>
          <ul className="dx-grid">
            {rows.map((row) => (
              <Dropdown key={row.id} trigger={['contextMenu']} menu={{ items: menuOf(row) }}>
                <li className={`${row.rowType === 'folder' ? 'is-folder' : ''}${selected.includes(row.id) ? ' is-picked' : ''}`} data-row-key={row.id} {...drag(row)}>
                  <button type="button" className="dx-card" {...dragName(row)} onClick={(e) => { if (!pick(row, e)) openRow(row); }}>
                    {row.rowType === 'folder' ? <><FolderIcon color={row.color} /><span className="dx-name-text l-cut">{row.name}</span></> : <><Thumb doc={row} /><span className="dx-name-text l-cut">{row.name}</span></>}
                  </button>
                  <span className="dx-card-foot">
                    {row.rowType === 'file' ? <><Checkbox checked={selected.includes(row.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, row.id] : s.filter((x) => x !== row.id)))} aria-label={`Select ${row.name}`} />{marks(row)}<small>{formatDate(row.updated_at)}</small></> : <small>{count(row.count, 'document')}</small>}
                    {more(row)}
                  </span>
                </li>
              </Dropdown>
            ))}
          </ul>
          {total > pageSize && <div className="dx-row-end l-mt12"><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={page * pageSize >= total} onClick={() => setPage(page + 1)}>Next</Button></div>}
        </>
      )}
      </BoxSelect>
      </>}
      {over && <div className="dx-drop" aria-hidden><Icon name="upload" /> Drop to upload to {target.label}</div>}

      {preview !== null && docs[preview] && <Preview docs={docs} index={preview} onIndex={setPreview} onClose={() => setPreview(null)} onDetails={(doc) => { setPreview(null); setDetails({ id: doc.id }); }} />}
      {details && <Details key={details.id} id={details.id} initialTab={details.tab} onClose={() => setDetails(null)} onMade={(made) => setDetails({ id: made })} folders={overview.data?.folders ?? []} recordScope={scope.record} />}
      {sharing && <ShareDialog target={sharing} onClose={() => setSharing(null)} onMove={!scope.record && sharing.type === 'file' ? () => { setMoving({ ids: [sharing.id], as: 'move' }); setSharing(null); } : undefined} />}
      {toSign && <StartSigningButton documentId={toSign.id} documentName={toSign.name} memberId={toSign.member_id} shown={{ open: true, onClose: () => setToSign(null) }} />}
      {sharingMany && <ShareMany docs={sharingMany} onClose={(done) => { setSharingMany(null); if (done) setSelected([]); }} />}
      {creating && scope.record && <CreateDocument record={scope.record} onDetails={(made) => { setCreating(false); setDetails({ id: made }); }} onClose={(made) => { setCreating(false); if (made) setDetails({ id: made }); }} />}
      {scanning && <ScanDialog target={target} onClose={() => setScanning(false)} />}
      {moving && <MoveDialog folders={overview.data?.folders ?? []} count={moving.ids.length} current={scope.folderId ?? null} title={moving.as === 'shortcut' ? 'Add shortcut' : undefined} ok={moving.as === 'shortcut' ? 'Add shortcut' : 'Move'} onCancel={() => setMoving(null)}
        onMove={async (folderId) => {
          if (moving.as === 'move') { if (await moveTo(moving.ids, folderId)) setMoving(null); return; }
          if (!folderId) { void message.error('Choose a folder.'); return; }
          if (await run(() => act('set_document_shortcut', { document_id: moving.ids[0], folder_id: folderId, on: true }), 'Shortcut added')) setMoving(null);
        }} />}
      {folderEdit && <FolderDialog folder={folderEdit.folder} parentId={folderEdit.parentId} onClose={() => setFolderEdit(null)} onSaved={() => { setFolderEdit(null); void refresh(); }} />}

      <Modal open={Boolean(renaming)} title="Rename" okText="Rename" confirmLoading={busy} onCancel={() => setRenaming(null)} destroyOnHidden onOk={() => void form.validateFields(['name']).then(async ({ name: next }) => { if (await run(() => patchDocument(renaming!.id, { name: next.trim() }), 'Renamed')) setRenaming(null); }).catch(() => undefined)}>
        <Form form={form} layout="vertical"><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={200} autoFocus /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(combining)} title="Combine into PDF" okText="Combine" confirmLoading={busy} onCancel={() => setCombining(null)} destroyOnHidden onOk={() => void form.validateFields(['name']).then(async ({ name: next }) => { if (await run(() => act('combine_documents', { document_ids: combining, name: next.trim() }), 'Combined')) { setCombining(null); setSelected([]); } }).catch(() => undefined)}>
        <Form form={form} layout="vertical"><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} autoFocus /></Form.Item></Form>
        <ol className="dx-order">{(combining ?? []).map((id) => <li key={id}>{docs.find((d) => d.id === id)?.name}</li>)}</ol>
      </Modal>
      <Modal open={Boolean(tagging)} title={(tagging?.length ?? 1) === 1 ? 'Add tag' : `Add tag to ${tagging!.length} documents`} okText="Add tag" confirmLoading={busy} onCancel={() => setTagging(null)} destroyOnHidden onOk={() => void form.validateFields(['tag']).then(async ({ tag }) => { if (await bulk(tagging!, { action: 'tag', tag: tag.trim() }, 'Tag added')) setTagging(null); }).catch(() => undefined)}>
        <Form form={form} layout="vertical">
          <Form.Item name="tag" label="Tag" rules={[{ required: true, whitespace: true, message: 'Tag is required.' }]} extra={overview.data?.tags.length ? `Existing tags: ${overview.data.tags.slice(0, 12).map((t) => t.tag).join(', ')}` : undefined}><Input maxLength={40} autoFocus /></Form.Item>
        </Form>
      </Modal>
      <Modal open={attach} title="Link existing document" okText="Link" okButtonProps={{ disabled: !attachId }} confirmLoading={busy} onCancel={() => setAttach(false)} destroyOnHidden
        onOk={() => void run(() => api(`/api/documents/${attachId}/links`, { json: { object: scope.record!.object, record_id: scope.record!.id } }), 'Linked').then((ok) => { if (ok) setAttach(false); })}>
        <LookupInput object="document" value={attachId ?? undefined} onChange={(value) => setAttachId(value ?? null)} placeholder="Search documents" />
      </Modal>
      {adding?.open && canUpload && ((others: RowItem[]) => { const onFiles = (files: FileList) => { uploads.add(files, target); adding.onClose(); }; return addPanel ? addPanel({ onFiles, others, onClose: adding.onClose }) : <AddFile about={adding.about} onFiles={onFiles} onClose={adding.onClose} others={others} />; })([
        { key: 'scan', icon: 'camera', title: 'Scan with the camera', note: 'Paper in front of you becomes a PDF.', onClick: () => { adding.onClose(); setScanning(true); } },
        ...(adding.ask ? [{ key: 'ask', icon: 'send' as const, title: 'Ask the member to send it', note: 'On the member website, or with a link by text or email.', onClick: () => { adding.onClose(); adding.ask!(); } }] : []),
        ...(mayWrite ? [{ key: 'template', icon: 'note' as const, title: 'Write it from a template', note: 'A letter with the member’s details filled in.', onClick: () => { adding.onClose(); setCreating(true); } }] : []),
        ...(mayLink ? [{ key: 'attach', icon: 'link' as const, title: 'Use a file that is here already', note: 'From the agency’s Documents.', onClick: () => { adding.onClose(); setAttachId(null); setAttach(true); } }] : []),
      ])}
      {misfiled.dialog}
      {reasonDialog}
    </div>
  );
}

export type { FileItem };
