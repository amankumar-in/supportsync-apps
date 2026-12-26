// Choosing where files go: the folder tree, as in Drive's Move dialog.
import { Modal, Tree } from 'antd';
import { useMemo, useState } from 'react';
import type { Folder } from '../api';
import { FolderIcon } from './FileIcon';

const TOP = '__top__';

export function folderTree(folders: Folder[], parent: string | null = null): Array<{ key: string; title: string; color: string | null; children: ReturnType<typeof folderTree> }> {
  return folders.filter((f) => (f.parent_id ?? null) === parent).sort((a, b) => a.name.localeCompare(b.name)).map((f) => ({ key: f.id, title: f.name, color: f.color, children: folderTree(folders, f.id) }));
}

export function MoveDialog({ folders, count, current, title, ok = 'Move', onMove, onCancel }: { folders: Folder[]; count: number; current: string | null; title?: string; ok?: string; onMove: (folderId: string | null) => Promise<void>; onCancel: () => void }) {
  const [picked, setPicked] = useState<string>(current ?? TOP);
  const [busy, setBusy] = useState(false);
  const tree = useMemo(() => [{ key: TOP, title: 'Documents', color: null, children: folderTree(folders) }], [folders]);
  return (
    <Modal open title={title ?? (count === 1 ? 'Move document' : `Move ${count} documents`)} okText={ok} confirmLoading={busy} okButtonProps={{ disabled: picked === (current ?? TOP) }} onCancel={onCancel}
      onOk={() => { setBusy(true); void onMove(picked === TOP ? null : picked).finally(() => setBusy(false)); }}>
      {folders.length === 0 && <p>No folders</p>}
      <Tree className="dx-move-tree" blockNode defaultExpandAll selectedKeys={[picked]} onSelect={(keys) => { if (keys[0]) setPicked(String(keys[0])); }} treeData={tree}
        titleRender={(node) => <span className="l-mid l-iflex l-g6"><FolderIcon color={node.color} /> {node.title}</span>} />
    </Modal>
  );
}
