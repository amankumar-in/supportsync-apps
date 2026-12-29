// The Documents workspace, laid out like Google Drive: places down the left (the agency's files and folders, what is
// shared with you, each member's folders, the unfiled queue, Trash), the folder tree and the space used; the file
// browser on the right with the path to the open folder.
import { Button, Skeleton, Tree } from 'antd';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { Icon, type IconName } from '../../../ui/Icon';
import { Count, Head, Nothing, Page, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { ViewSwitch } from '../../../ui/ListBar';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { errorText, formatBytes, type Folder } from '../api';
import { Browser, DRAG_TYPE } from './Browser';
import { CheckOwners } from './CheckOwners';
import { bulkDocuments } from '../api';
import { count, useOverview, useRefreshDocuments, type Scope } from './data';
import { Details } from './Details';
import { FolderIcon } from './FileIcon';
import { folderTree } from './MoveDialog';
import { Suggested } from './Suggested';
import { RecordFiles } from './RecordFiles';
import { RequestDialog } from './Share';
import { Unfiled } from './Unfiled';
import { UploadProvider } from './uploads';
import { AskAdmin } from '../../../platform/denied';

type Place = Scope['view'] | 'home' | 'members' | 'unfiled' | 'owners';
const PLACES: Array<{ key: Place; label: string; icon: IconName }> = [
  { key: 'home', label: 'Recent', icon: 'history' },
  { key: 'mine', label: 'My documents', icon: 'person' },
  { key: 'shared', label: 'Shared with me', icon: 'group' },
  { key: 'folder', label: 'Agency documents', icon: 'documents' },
  { key: 'members', label: 'Member folders', icon: 'members' },
  { key: 'all', label: 'All documents', icon: 'list' },
  { key: 'starred', label: 'Starred', icon: 'star' },
  { key: 'expiring', label: 'Expiring', icon: 'late' },
  { key: 'unfiled', label: 'Unfiled', icon: 'inbox' },
  { key: 'owners', label: 'Check owner', icon: 'members' },
  { key: 'trash', label: 'Trash', icon: 'trash' },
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
  const refresh = useRefreshDocuments();
  const phone = useSize() === 'phone';
  const [member, setMember] = useState<string | null>(null);
  const key = ((params.get('view') === 'recent' ? 'home' : PLACES.find((v) => v.key === params.get('view'))?.key) ?? (params.get('folder') ? 'folder' : 'home')) as Place;
  const folderId = key === 'folder' ? params.get('folder') : null;
  const place = PLACES.find((v) => v.key === key)!;
  const folders = useMemo(() => overview.data?.folders ?? [], [overview.data]);
  const path = pathTo(folders, folderId);
  const here = path[path.length - 1];
  const go = (next: Place, folder?: string | null) => setParams(next === 'folder' ? (folder ? { folder } : { view: 'folder' }) : { view: next });
  const drop = (name: string) => { const next = new URLSearchParams(params); next.delete(name); setParams(next, { replace: true }); };
  const usage = overview.data?.usage;
  const places = PLACES.filter((v) => (v.key !== 'trash' || can('document.delete') || can('data.restore')) && (v.key !== 'unfiled' || overview.data?.unfiled !== null) && (v.key !== 'members' || can('member.view'))
    && (v.key !== 'owners' || (can('setup.customize') && can('document.edit') && can('member.view'))));
  const move = (id: string | null) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault(); },
    onDrop: (e: React.DragEvent) => { const data = e.dataTransfer.getData(DRAG_TYPE); if (data) { e.preventDefault(); void bulkDocuments({ ids: JSON.parse(data) as string[], action: 'move', folder_id: id }).then(refresh); } },
  });

  if (!can('document.view')) return <Page><Head title="Documents" /><Nothing title="Your role can’t open Documents"><AskAdmin /></Nothing></Page>;
  return (
    <UploadProvider>
      <Page cards className="dx-page ss-list ls-led">
        <Head title="Documents" />
        {phone && <ViewSwitch label="Place" value={key} onChange={(v) => go(v as Place)} views={places.map((v) => ({ key: v.key, name: v.label, count: v.key === 'unfiled' ? overview.data?.unfiled || undefined : undefined }))} />}
        <div className="dx-layout">
          {!phone && (
          <nav className="dx-rail" aria-label="Locations">
            {places.map((v) => (
              <button key={v.key} type="button" className={`dx-place${key === v.key && !folderId ? ' is-on' : ''}`} aria-current={key === v.key && !folderId ? 'page' : undefined} onClick={() => go(v.key)} {...(v.key === 'folder' ? move(null) : {})}>
                <Icon name={v.icon} /><span>{v.label}</span>{v.key === 'unfiled' && Boolean(overview.data?.unfiled) && <Count n={overview.data!.unfiled!} tone="fresh" />}
              </button>
            ))}
            {overview.isLoading ? <Skeleton active paragraph={{ rows: 3 }} title={false} /> : overview.error ? <p role="alert">{errorText(overview.error)}</p> : folders.length > 0 && (
              <>
                <h2 className="dx-rail-head">Folders</h2>
                <Tree className="dx-tree" blockNode selectedKeys={folderId ? [folderId] : []} defaultExpandedKeys={path.map((f) => f.id)} onSelect={(keys) => go('folder', keys[0] ? String(keys[0]) : folderId)} treeData={folderTree(folders)}
                  titleRender={(node) => <span className="l-mid l-iflex l-g6" {...move(node.key)}><FolderIcon color={node.color} /> {node.title}</span>} />
              </>
            )}
            {usage && (
              <div className="dx-usage">
                <small>{formatBytes(usage.bytes)} used · {count(usage.documents, 'document')}</small>
                {can('setup.customize') && overview.data && !overview.data.limits.scanner.connected && <Status tone="warn">No virus scanner</Status>}
              </div>
            )}
          </nav>
          )}
          <section className="dx-main" aria-label={here?.name ?? place.label}>
            {key === 'folder' && path.length > 0 && (
              <ol className="dx-crumbs" aria-label="Folder path">
                <li><button type="button" onClick={() => go('folder')}>Agency documents</button></li>
                {path.map((f, i) => <li key={f.id}>{i === path.length - 1 ? <b>{f.name}</b> : <button type="button" onClick={() => go('folder', f.id)}>{f.name}</button>}</li>)}
              </ol>
            )}
            {here?.description && <p className="dx-quiet">{here.description}</p>}
            {key === 'home' ? <Browser top key="home" scope={{ view: 'recent' }} target={{ folderId: null, label: 'Agency documents' }} onOpenFolder={(id) => go('folder', id)} intro={<Suggested />} /> : key === 'unfiled' ? <Unfiled /> : key === 'owners' ? <CheckOwners /> : key === 'members' ? (
              <>
                <div className="dx-member-pick"><LookupInput object="member" value={member ?? undefined} onChange={(v) => setMember(v ?? null)} placeholder="Search members" /></div>
                {member ? <RecordFiles key={member} object="member" id={member} label="Member" /> : <Nothing title="Select a member" />}
              </>
            ) : <Browser top key={`${key}-${folderId ?? ''}`} scope={{ view: key, folderId }} target={{ folderId, label: here?.name ?? 'Agency documents' }} onOpenFolder={(id) => go('folder', id)} toolbarExtra={phone && key === 'folder' && path.length ? <Button onClick={() => go('folder', here?.parent_id ?? null)} icon={<Icon name="back" />} aria-label="Up one folder" /> : undefined} />}
          </section>
        </div>
        {params.get('doc') && <Details key={params.get('doc')!} id={params.get('doc')!} initialTab={params.get('tab') ?? undefined} folders={folders} onClose={() => drop('doc')} />}
        {params.get('request') && <RequestDialog id={params.get('request')!} onClose={() => drop('request')} />}
      </Page>
    </UploadProvider>
  );
}
