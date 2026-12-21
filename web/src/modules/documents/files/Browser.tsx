// The file browser, modelled on Google Drive's list: folders first, then files, with search and filters above, a row
// menu, a bar of actions for whatever is ticked, drag and drop to upload, and a full-screen preview. The same browser
// shows the Documents workspace and the files of one record (a member, a referral, a case), so files behave the same
// everywhere.
import { DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, FolderAddOutlined, FolderOpenOutlined, InfoCircleOutlined, LinkOutlined, LockOutlined, MoreOutlined, RollbackOutlined, SafetyOutlined, StarFilled, StarOutlined, TagOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Empty, Form, Input, Modal, Select, Space, Table, Tag, Tooltip, Typography, type MenuProps } from 'antd';
import type { ColumnsType, TablePaginationConfig } from 'antd/es/table';
import type { SorterResult } from 'antd/es/table/interface';
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { bulkDocuments, downloadDocument, downloadZip, errorText, formatBytes, patchDocument, type DocumentRow, type Folder } from '../api';
import { fileTypeLabel, needsReason, useDocumentList, useOverview, useRefreshDocuments, type BrowserRow, type FileItem, type Filters, type FolderItem, type Scope, type Sort } from './data';
import { Details } from './Details';
import { FileIcon, FolderIcon } from './FileIcon';
import { FolderDialog } from './FolderDialog';
import { MoveDialog } from './MoveDialog';
import { Preview } from './Preview';
import { useReasonPrompt } from './reason';
import { useUploads, type UploadTarget } from './uploads';

const TYPES = [{ value: 'pdf', label: 'PDFs' }, { value: 'image', label: 'Images' }, { value: 'office', label: 'Word, Excel, PowerPoint' }, { value: 'text', label: 'Text' }, { value: 'media', label: 'Audio and video' }];
const EMPTY: Record<Scope['view'], { title: string; text: string }> = {
  folder: { title: 'Nothing here yet', text: 'Drop files here, or use Upload.' },
  all: { title: 'No files match', text: 'Try fewer filters or other words.' },
  recent: { title: 'Nothing changed in the last 30 days', text: 'Files you add or change show here.' },
  starred: { title: 'No starred files', text: 'Star a file to keep it close.' },
  mine: { title: 'You have not added any files', text: 'Files you upload or own show here.' },
  expiring: { title: 'Nothing expires in the next 60 days', text: 'Files with an expiry date show here as it nears.' },
  trash: { title: 'The trash is empty', text: 'Files moved to the trash stay here until they are restored.' },
};

export interface BrowserProps {
  scope: Scope;
  /** Where an upload from here goes, and what it is called in the upload list. */
  target: UploadTarget;
  onOpenFolder?: (folderId: string | null) => void;
  /** A record's files: fewer columns, no folders. */
  compact?: boolean;
  emptyText?: ReactNode;
  toolbarExtra?: ReactNode;
}

export function Browser({ scope, target, onOpenFolder, compact, emptyText, toolbarExtra }: BrowserProps) {
  const { message, modal } = App.useApp();
  const { can, option, picklist, personName } = useMeta();
  const uploads = useUploads();
  const refresh = useRefreshDocuments();
  const overview = useOverview();
  const [ask, reasonDialog] = useReasonPrompt();
  const [filters, setFilters] = useState<Filters>({});
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>({ key: scope.view === 'folder' && !scope.record ? 'name' : 'updated_at', dir: scope.view === 'folder' && !scope.record ? 'asc' : 'desc' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(compact ? 20 : 50);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<number | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [folderEdit, setFolderEdit] = useState<{ folder?: Folder; parentId: string | null } | null>(null);
  const [renaming, setRenaming] = useState<DocumentRow | null>(null);
  const [tagging, setTagging] = useState<string[] | null>(null);
  const [attach, setAttach] = useState(false);
  const [attachId, setAttachId] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  const [form] = Form.useForm<{ name: string; tag: string }>();

  const list = useDocumentList(scope, filters, sort, page, pageSize);
  const docs = useMemo(() => list.data?.documents ?? [], [list.data]);
  const searching = Boolean(filters.q || filters.category || filters.type);
  const trash = scope.view === 'trash';
  const canUpload = can('document.create') && !trash;
  const canEdit = can('document.edit');
  const canDelete = can('document.delete');

  // Folders show above the files while browsing a folder, as they do in Drive.
  const folders = useMemo<FolderItem[]>(() => {
    if (scope.record || scope.view !== 'folder' || searching) return [];
    return (overview.data?.folders ?? []).filter((f) => (f.parent_id ?? null) === (scope.folderId ?? null)).sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({ rowType: 'folder' as const, id: f.id, name: f.name, color: f.color, count: f.count, parent_id: f.parent_id, restricted: Boolean(f.allowed_roles?.length) }));
  }, [overview.data, scope.record, scope.view, scope.folderId, searching]);
  const rows: BrowserRow[] = useMemo(() => [...(page === 1 ? folders : []), ...docs.map((d) => ({ ...d, rowType: 'file' as const }))], [folders, docs, page]);
  const picked = docs.filter((d) => selected.includes(d.id));

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await work(); if (done) void message.success(done); await refresh(); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const bulk = (ids: string[], body: Record<string, unknown>, done: (n: number) => string) => act(async () => {
    const { results } = await bulkDocuments({ ids, ...body });
    const failed = results.filter((r) => !r.ok);
    if (failed.length) void message.warning(`${failed.length} of ${results.length} could not be changed: ${failed[0]!.message ?? 'not allowed'}`);
    const ok = results.length - failed.length;
    if (ok) void message.success(done(ok));
    setSelected([]);
  });
  const many = (n: number, one: string, more: string) => (n === 1 ? one : more.replace('{n}', String(n)));
  const download = async (ids: string[]) => {
    const run = async (reason?: string) => (ids.length === 1 ? downloadDocument(ids[0]!, { reason }) : downloadZip(ids, reason));
    try { await run(); }
    catch (error) {
      if (!needsReason(error)) { void message.error(errorText(error)); return; }
      const reason = await ask(ids.length === 1 ? `“${docs.find((d) => d.id === ids[0])?.name ?? 'This file'}”` : 'At least one of these files');
      if (reason) await run(reason).catch((e: unknown) => void message.error(errorText(e)));
    }
  };
  const toTrash = (ids: string[]) => modal.confirm({
    title: many(ids.length, 'Move this file to the trash?', 'Move {n} files to the trash?'), content: 'It stays in the trash and can be restored. Files that are locked, signed or on hold are kept.', okText: 'Move to trash', okButtonProps: { danger: true },
    onOk: () => bulk(ids, { action: 'trash' }, (n) => many(n, 'Moved to the trash.', '{n} files moved to the trash.')),
  });
  const openRow = (row: BrowserRow) => {
    if (row.rowType === 'folder') { onOpenFolder?.(row.id); setPage(1); setSelected([]); return; }
    setPreview(docs.findIndex((d) => d.id === row.id));
  };
  const drop = (event: DragEvent) => {
    event.preventDefault(); setOver(false);
    if (!canUpload) return;
    if (event.dataTransfer.items?.length) void uploads.addEntries(event.dataTransfer.items, target);
    else if (event.dataTransfer.files?.length) uploads.add(event.dataTransfer.files, target);
  };

  const fileMenu = (doc: DocumentRow): MenuProps['items'] => (trash ? [
    { key: 'restore', icon: <RollbackOutlined />, label: 'Restore', disabled: !canDelete && !can('data.restore'), onClick: () => void bulk([doc.id], { action: 'restore' }, () => 'Restored.') },
    { key: 'details', icon: <InfoCircleOutlined />, label: 'Details', onClick: () => setDetails(doc.id) },
  ] : [
    { key: 'open', icon: <EyeOutlined />, label: 'Open', onClick: () => setPreview(docs.findIndex((d) => d.id === doc.id)) },
    { key: 'download', icon: <DownloadOutlined />, label: 'Download', onClick: () => void download([doc.id]) },
    { key: 'details', icon: <InfoCircleOutlined />, label: 'Details, versions and activity', onClick: () => setDetails(doc.id) },
    { type: 'divider' as const },
    { key: 'rename', icon: <EditOutlined />, label: 'Rename', disabled: !canEdit || Boolean(doc.locked), onClick: () => { form.setFieldsValue({ name: doc.name }); setRenaming(doc); } },
    ...(scope.record ? [] : [{ key: 'move', icon: <FolderOpenOutlined />, label: 'Move', disabled: !canEdit, onClick: () => setMoving([doc.id]) }]),
    { key: 'star', icon: doc.starred ? <StarFilled /> : <StarOutlined />, label: doc.starred ? 'Remove star' : 'Add star', disabled: !canEdit, onClick: () => void act(() => patchDocument(doc.id, { starred: !doc.starred })) },
    { key: 'tag', icon: <TagOutlined />, label: 'Add a tag', disabled: !canEdit, onClick: () => { form.setFieldsValue({ tag: '' }); setTagging([doc.id]); } },
    { type: 'divider' as const },
    { key: 'trash', icon: <DeleteOutlined />, label: 'Move to trash', danger: true, disabled: !canDelete || Boolean(doc.locked), onClick: () => toTrash([doc.id]) },
  ]);
  const folderMenu = (row: FolderItem): MenuProps['items'] => {
    const folder = overview.data?.folders.find((f) => f.id === row.id);
    return [
      { key: 'open', icon: <FolderOpenOutlined />, label: 'Open', onClick: () => openRow(row) },
      { key: 'edit', icon: <EditOutlined />, label: 'Rename, colour and access', disabled: !can('document_folder.edit') || !folder, onClick: () => setFolderEdit({ folder, parentId: row.parent_id }) },
      { key: 'delete', icon: <DeleteOutlined />, label: 'Delete folder', danger: true, disabled: !can('document_folder.delete'), onClick: () => modal.confirm({
        title: `Delete the folder “${row.name}”?`, content: 'Only an empty folder can be deleted.', okText: 'Delete folder', okButtonProps: { danger: true },
        onOk: () => act(() => api(`/api/documents/folders/${row.id}`, { method: 'DELETE' }), 'Folder deleted.'),
      }) },
    ];
  };

  const name = (row: BrowserRow) => (row.rowType === 'folder' ? (
    <button type="button" className="dx-name" onClick={() => openRow(row)}>
      <FolderIcon color={row.color} /><span className="dx-name-text">{row.name}</span>
      {row.restricted && <Tooltip title="Only some roles can open this folder"><LockOutlined className="dx-mark" /></Tooltip>}
    </button>
  ) : (
    <div className="dx-name-cell">
      <button type="button" className="dx-name" onClick={() => openRow(row)}>
        <FileIcon doc={row} /><span className="dx-name-text">{row.name}</span>
        {row.starred && <StarFilled className="dx-mark dx-star" aria-label="Starred" />}
        {row.sensitive && <Tooltip title="Sensitive: opening it needs a reason, which is recorded"><SafetyOutlined className="dx-mark dx-sensitive" /></Tooltip>}
        {row.locked && <Tooltip title={row.lock_reason ?? 'Locked: it cannot be changed'}><LockOutlined className="dx-mark" /></Tooltip>}
        {row.version > 1 && <span className="dx-version">v{row.version}</span>}
      </button>
      {row.snippet && <Typography.Text type="secondary" className="dx-snippet">{row.snippet.split(/\[\[|\]\]/).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</Typography.Text>}
      {!scope.record && searching && row.folder_path && <Typography.Text type="secondary" className="dx-snippet">In {row.folder_path}</Typography.Text>}
    </div>
  ));

  const columns: ColumnsType<BrowserRow> = [
    { title: 'Name', key: 'name', sorter: true, sortOrder: sort.key === 'name' ? (sort.dir === 'asc' ? 'ascend' : 'descend') : null, render: (_, row) => name(row) },
    { title: 'Category', key: 'category', width: 170, sorter: true, sortOrder: sort.key === 'category' ? (sort.dir === 'asc' ? 'ascend' : 'descend') : null, responsive: ['md'],
      render: (_, row) => (row.rowType === 'file' && row.category ? <Tag color={option('document_category', row.category)?.color ?? 'default'} variant="filled">{option('document_category', row.category)?.label ?? row.category}</Tag> : row.rowType === 'folder' ? <Typography.Text type="secondary">{row.count} {row.count === 1 ? 'file' : 'files'}</Typography.Text> : null) },
    ...(compact || scope.record?.object === 'member' ? [] : [{ title: 'Member', key: 'member', width: 190, responsive: ['lg' as const], render: (_: unknown, row: BrowserRow) => (row.rowType === 'file' && row.member_id ? <Link to={`/o/member/${row.member_id}`}>{row.member_name ?? 'Member'}</Link> : null) }]),
    ...(compact ? [] : [{ title: 'Owner', key: 'owner_id', width: 160, responsive: ['xl' as const], render: (_: unknown, row: BrowserRow) => (row.rowType === 'file' ? personName(row.owner_id ?? row.created_by) : null) }]),
    { title: trash ? 'Trashed' : 'Modified', key: 'updated_at', width: 150, sorter: !trash, sortOrder: sort.key === 'updated_at' ? (sort.dir === 'asc' ? 'ascend' : 'descend') : null, responsive: ['sm'],
      render: (_, row) => (row.rowType === 'file' ? <Tooltip title={formatDateTime(trash ? row.deleted_at : row.updated_at)}>{formatDate(trash ? row.deleted_at : row.updated_at)}</Tooltip> : null) },
    { title: 'Size', key: 'size', width: 100, align: 'right', sorter: true, sortOrder: sort.key === 'size' ? (sort.dir === 'asc' ? 'ascend' : 'descend') : null, responsive: ['md'],
      render: (_, row) => (row.rowType === 'file' ? <Tooltip title={fileTypeLabel(row)}>{formatBytes(row.size)}</Tooltip> : null) },
    { title: <span className="ss-sr-only">Actions</span>, key: 'actions', width: 48, align: 'right',
      render: (_, row) => <Dropdown trigger={['click']} menu={{ items: row.rowType === 'folder' ? folderMenu(row) : fileMenu(row) }}><Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Actions for ${row.name}`} /></Dropdown> },
  ];

  const onTable = (pagination: TablePaginationConfig, _f: unknown, sorter: SorterResult<BrowserRow> | SorterResult<BrowserRow>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    if (s?.columnKey && s.order) setSort({ key: String(s.columnKey), dir: s.order === 'ascend' ? 'asc' : 'desc' });
    else if (s && !s.order) setSort({ key: 'updated_at', dir: 'desc' });
    setPage(pagination.current ?? 1); setPageSize(pagination.pageSize ?? pageSize);
  };
  const applySearch = (value: string) => { setFilters((f) => ({ ...f, q: value.trim() || undefined })); setPage(1); };
  const empty = EMPTY[scope.view];

  return (
    <div className={`dx-browser${over ? ' is-over' : ''}${compact ? ' is-compact' : ''}`} onDragOver={(e) => { if (canUpload && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }} onDrop={drop}>
      <div className="dx-toolbar">
        <Input.Search className="dx-search" allowClear placeholder={scope.record ? 'Search these files' : 'Search names and what the files say'} value={search} onChange={(e) => { setSearch(e.target.value); if (!e.target.value) applySearch(''); }} onSearch={applySearch} aria-label="Search files" />
        {!compact && (
          <>
            <Select className="dx-filter" allowClear placeholder="Category" value={filters.category} onChange={(category) => { setFilters((f) => ({ ...f, category })); setPage(1); }} options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} aria-label="Category" />
            <Select className="dx-filter" allowClear placeholder="Type" value={filters.type} onChange={(type) => { setFilters((f) => ({ ...f, type })); setPage(1); }} options={TYPES} aria-label="Type of file" />
          </>
        )}
        <span className="dx-toolbar-end">
          {toolbarExtra}
          {scope.record && canEdit && <Button icon={<LinkOutlined />} onClick={() => { setAttachId(null); setAttach(true); }}>Attach a file already here</Button>}
          {!scope.record && scope.view === 'folder' && can('document_folder.create') && <Button icon={<FolderAddOutlined />} onClick={() => setFolderEdit({ parentId: scope.folderId ?? null })}>New folder</Button>}
          {canUpload && (
            <Space.Compact>
              <Button type="primary" icon={<UploadOutlined />} onClick={() => fileInput.current?.click()}>Upload</Button>
              {!scope.record && <Dropdown trigger={['click']} menu={{ items: [{ key: 'files', label: 'Upload files', onClick: () => fileInput.current?.click() }, { key: 'folder', label: 'Upload a folder', onClick: () => folderInput.current?.click() }] }}><Button type="primary" icon={<MoreOutlined />} aria-label="More ways to upload" /></Dropdown>}
            </Space.Compact>
          )}
        </span>
        <input ref={fileInput} type="file" multiple hidden aria-hidden tabIndex={-1} onChange={(e) => { if (e.target.files) uploads.add(e.target.files, target); e.target.value = ''; }} />
        <input ref={folderInput} type="file" multiple hidden aria-hidden tabIndex={-1} {...{ webkitdirectory: '' }} onChange={(e) => { if (e.target.files) uploads.add(e.target.files, target); e.target.value = ''; }} />
      </div>

      {selected.length > 0 && (
        <div className="dx-bulk" role="toolbar" aria-label="Actions for the selected files">
          <Typography.Text strong>{selected.length} selected</Typography.Text>
          {trash ? <Button size="small" icon={<RollbackOutlined />} loading={busy} onClick={() => void bulk(selected, { action: 'restore' }, (n) => many(n, 'Restored.', '{n} files restored.'))}>Restore</Button> : (
            <>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => void download(selected)}>Download{selected.length > 1 ? ' as a zip' : ''}</Button>
              {!scope.record && canEdit && <Button size="small" icon={<FolderOpenOutlined />} onClick={() => setMoving(selected)}>Move</Button>}
              {canEdit && <Button size="small" icon={<TagOutlined />} onClick={() => { form.setFieldsValue({ tag: '' }); setTagging(selected); }}>Tag</Button>}
              {canEdit && <Select size="small" className="dx-bulk-category" placeholder="Set category" value={null} onChange={(category: string | null) => void bulk(selected, { action: 'category', category }, (n) => many(n, 'Category set.', 'Category set on {n} files.'))} options={(picklist('document_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} aria-label="Set category" />}
              {canEdit && <Button size="small" icon={<StarOutlined />} onClick={() => void bulk(selected, { action: picked.every((d) => d.starred) ? 'unstar' : 'star' }, () => 'Stars updated.')}>{picked.every((d) => d.starred) ? 'Remove star' : 'Star'}</Button>}
              {canDelete && <Button size="small" danger icon={<DeleteOutlined />} onClick={() => toTrash(selected)}>Move to trash</Button>}
            </>
          )}
          <Button size="small" type="link" onClick={() => setSelected([])}>Clear</Button>
        </div>
      )}

      <Table<BrowserRow>
        className="dx-table" size={compact ? 'small' : 'middle'} rowKey="id" columns={columns} dataSource={rows} loading={list.isLoading || (list.isFetching && !rows.length)}
        onChange={onTable} showSorterTooltip={false}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)), getCheckboxProps: (row) => ({ disabled: row.rowType === 'folder', 'aria-label': `Select ${row.name}` }) }}
        onRow={(row) => ({ onDoubleClick: () => openRow(row) })}
        pagination={(list.data?.total ?? 0) > pageSize || page > 1 ? { current: page, pageSize, total: list.data?.total ?? 0, showSizeChanger: !compact, pageSizeOptions: [20, 50, 100, 200], showTotal: (total) => `${total} files · ${formatBytes(list.data?.totalSize)}` } : false}
        locale={{ emptyText: list.error ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={errorText(list.error)} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText ?? <><strong>{searching ? EMPTY.all.title : empty.title}</strong><br />{searching ? EMPTY.all.text : canUpload ? empty.text : ''}</>} /> }}
      />
      {over && <div className="dx-drop" aria-hidden><UploadOutlined /> Drop to upload to {target.label}</div>}

      {preview !== null && docs[preview] && <Preview docs={docs} index={preview} onIndex={setPreview} onClose={() => setPreview(null)} onDetails={(doc) => { setPreview(null); setDetails(doc.id); }} />}
      {details && <Details id={details} onClose={() => setDetails(null)} folders={overview.data?.folders ?? []} recordScope={scope.record} />}
      {moving && <MoveDialog folders={overview.data?.folders ?? []} count={moving.length} current={scope.folderId ?? null} onCancel={() => setMoving(null)} onMove={async (folderId) => { if (await bulk(moving, { action: 'move', folder_id: folderId }, (n) => many(n, 'Moved.', '{n} files moved.'))) setMoving(null); }} />}
      {folderEdit && <FolderDialog folder={folderEdit.folder} parentId={folderEdit.parentId} roles={overview.data?.roles ?? []} onClose={() => setFolderEdit(null)} onSaved={() => { setFolderEdit(null); void refresh(); }} />}

      <Modal open={Boolean(renaming)} title="Rename" okText="Rename" confirmLoading={busy} onCancel={() => setRenaming(null)} destroyOnHidden onOk={() => void form.validateFields(['name']).then(async ({ name: next }) => { if (await act(() => patchDocument(renaming!.id, { name: next.trim() }), 'Renamed.')) setRenaming(null); })}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give the file a name.' }]}><Input maxLength={200} autoFocus /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(tagging)} title={many(tagging?.length ?? 1, 'Add a tag', 'Add a tag to {n} files')} okText="Add tag" confirmLoading={busy} onCancel={() => setTagging(null)} destroyOnHidden onOk={() => void form.validateFields(['tag']).then(async ({ tag }) => { if (await bulk(tagging!, { action: 'tag', tag: tag.trim() }, (n) => many(n, 'Tag added.', 'Tag added to {n} files.'))) setTagging(null); })}>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="tag" label="Tag" rules={[{ required: true, whitespace: true, message: 'Type a tag.' }]} extra={overview.data?.tags.length ? `Tags in use: ${overview.data.tags.slice(0, 12).map((t) => t.tag).join(', ')}` : undefined}><Input maxLength={40} autoFocus /></Form.Item>
        </Form>
      </Modal>
      <Modal open={attach} title="Attach a file already in Documents" okText="Attach" okButtonProps={{ disabled: !attachId }} confirmLoading={busy} onCancel={() => setAttach(false)} destroyOnHidden
        onOk={() => void act(() => api(`/api/documents/${attachId}/links`, { json: { object: scope.record!.object, record_id: scope.record!.id } }), 'Attached.').then((ok) => { if (ok) setAttach(false); })}>
        <Typography.Paragraph type="secondary">The file stays where it is and also shows here. Nothing is copied.</Typography.Paragraph>
        <LookupInput object="document" value={attachId ?? undefined} onChange={(value) => setAttachId(value ?? null)} placeholder="Search documents by name" />
      </Modal>
      {reasonDialog}
    </div>
  );
}

export type { FileItem };
