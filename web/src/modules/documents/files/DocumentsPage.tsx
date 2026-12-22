// The Documents workspace, laid out like Google Drive: places down the left (the agency's files and folders, all
// files, recent, starred, mine, expiring, trash) with the folder tree and how much space is used; the file browser
// on the right with the path to the open folder.
import { ClockCircleOutlined, DeleteOutlined, FieldTimeOutlined, FolderOpenOutlined, HomeOutlined, StarOutlined, UnorderedListOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Breadcrumb, Progress, Skeleton, Tree, Typography } from 'antd';
import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { errorText, formatBytes, type Folder } from '../api';
import { Browser } from './Browser';
import { useOverview, type Scope } from './data';
import { Details } from './Details';
import { FolderIcon } from './FileIcon';
import { folderTree } from './MoveDialog';
import { UploadProvider } from './uploads';

const VIEWS: Array<{ key: Scope['view']; label: string; icon: ReactNode; title: string }> = [
  { key: 'folder', label: 'Agency documents', icon: <HomeOutlined />, title: 'Agency documents' },
  { key: 'all', label: 'All documents', icon: <UnorderedListOutlined />, title: 'All documents' },
  { key: 'recent', label: 'Recent', icon: <ClockCircleOutlined />, title: 'Recent' },
  { key: 'starred', label: 'Starred', icon: <StarOutlined />, title: 'Starred' },
  { key: 'mine', label: 'My documents', icon: <UserOutlined />, title: 'My documents' },
  { key: 'expiring', label: 'Expiring', icon: <FieldTimeOutlined />, title: 'Expiring' },
  { key: 'trash', label: 'Trash', icon: <DeleteOutlined />, title: 'Trash' },
];

function pathTo(folders: Folder[], id: string | null): Folder[] {
  const out: Folder[] = [];
  let at = id ? folders.find((f) => f.id === id) : undefined;
  while (at) { out.unshift(at); at = at.parent_id ? folders.find((f) => f.id === at!.parent_id) : undefined; }
  return out;
}

export function DocumentsPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const overview = useOverview();
  const viewKey = (VIEWS.find((v) => v.key === params.get('view'))?.key ?? 'folder') as Scope['view'];
  const folderId = viewKey === 'folder' ? params.get('folder') : null;
  const view = VIEWS.find((v) => v.key === viewKey)!;
  const folders = useMemo(() => overview.data?.folders ?? [], [overview.data]);
  const path = pathTo(folders, folderId);
  const here = path[path.length - 1];
  const go = (next: Scope['view'], folder?: string | null) => setParams(next === 'folder' ? (folder ? { folder } : {}) : { view: next });
  const usage = overview.data?.usage;
  const scope: Scope = { view: viewKey, folderId };
  const showTrash = can('document.delete') || can('data.restore');

  if (!can('document.view')) return <div className="ss-page"><Alert type="info" showIcon title="Your role can't view Documents." /></div>;
  return (
    <UploadProvider>
      <div className="ss-page dx-page">
        <header className="ss-page-head">
          <div>
            <Typography.Title level={3} className="ss-page-title">Documents</Typography.Title>
            {here?.description && <Typography.Text type="secondary">{here.description}</Typography.Text>}
          </div>
        </header>
        <div className="dx-layout">
          <nav className="dx-rail" aria-label="Places">
            {VIEWS.filter((v) => v.key !== 'trash' || showTrash).map((v) => (
              <button key={v.key} type="button" className={`dx-place${viewKey === v.key && !folderId ? ' is-on' : ''}`} aria-current={viewKey === v.key && !folderId ? 'page' : undefined} onClick={() => go(v.key)}>{v.icon}<span>{v.label}</span></button>
            ))}
            <Typography.Text type="secondary" className="dx-rail-head">Folders</Typography.Text>
            {overview.isLoading ? <Skeleton active paragraph={{ rows: 3 }} title={false} /> : overview.error ? <Typography.Text type="danger">{errorText(overview.error)}</Typography.Text> : folders.length === 0 ? <Typography.Text type="secondary" className="dx-rail-empty">No folders</Typography.Text> : (
              <Tree className="dx-tree" blockNode selectedKeys={folderId ? [folderId] : []} expandedKeys={undefined} defaultExpandedKeys={path.map((f) => f.id)} onSelect={(keys) => go('folder', keys[0] ? String(keys[0]) : folderId)}
                treeData={folderTree(folders)} titleRender={(node) => <span className="dx-tree-node"><FolderIcon color={node.color} /> {node.title}</span>} />
            )}
            {usage && (
              <div className="dx-usage">
                <Typography.Text type="secondary">Storage</Typography.Text>
                {usage.limitBytes ? <Progress percent={Math.min(100, Math.round((usage.bytes / usage.limitBytes) * 100))} size="small" status={usage.bytes / usage.limitBytes > 0.9 ? 'exception' : 'normal'} aria-label="Storage used" /> : null}
                <Typography.Text className="dx-usage-text">{formatBytes(usage.bytes)}{usage.limitBytes ? ` of ${formatBytes(usage.limitBytes)}` : ''} · {usage.documents} {usage.documents === 1 ? 'document' : 'documents'}</Typography.Text>
                {overview.data && !overview.data.limits.scanner.connected && <Typography.Text type="secondary" className="dx-usage-text">{overview.data.limits.scanner.label}</Typography.Text>}
              </div>
            )}
          </nav>
          <section className="dx-main" aria-label={here?.name ?? view.title}>
            <Breadcrumb className="dx-crumbs" items={viewKey === 'folder'
              ? [{ title: path.length ? <button type="button" className="dx-crumb" onClick={() => go('folder')}><FolderOpenOutlined /> Agency documents</button> : <span><FolderOpenOutlined /> Agency documents</span> },
                ...path.map((f, i) => ({ title: i === path.length - 1 ? <span>{f.name}</span> : <button type="button" className="dx-crumb" onClick={() => go('folder', f.id)}>{f.name}</button> }))]
              : [{ title: <span>{view.icon} {view.title}</span> }]} />
            {params.get('doc') && <Details id={params.get('doc')!} folders={folders} onClose={() => { const next = new URLSearchParams(params); next.delete('doc'); setParams(next, { replace: true }); }} />}
            <Browser key={`${viewKey}-${folderId ?? ''}`} scope={scope} target={{ folderId, label: here?.name ?? 'Agency documents' }} onOpenFolder={(id) => go('folder', id)} />
          </section>
        </div>
      </div>
    </UploadProvider>
  );
}
