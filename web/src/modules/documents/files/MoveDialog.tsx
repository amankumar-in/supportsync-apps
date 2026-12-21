// Choosing where files go: the folder tree, as in Drive's Move dialog.
import { Modal, Tree, Typography } from 'antd';
import { useMemo, useState } from 'react';
import type { Folder } from '../api';
import { FolderIcon } from './FileIcon';

const TOP = '__top__';

export function folderTree(folders: Folder[], parent: string | null = null): Array<{ key: string; title: string; color: string | null; children: ReturnType<typeof folderTree> }> {
  return folders.filter((f) => (f.parent_id ?? null) === parent).sort((a, b) => a.name.localeCompare(b.name)).map((f) => ({ key: f.id, title: f.name, color: f.color, children: folderTree(folders, f.id) }));
}

export function MoveDialog({ folders, count, current, onMove, onCancel }: { folders: Folder[]; count: number; current: string | null; onMove: (folderId: string | null) => Promise<void>; onCancel: () => void }) {
  const [picked, setPicked] = useState<string>(current ?? TOP);
  const [busy, setBusy] = useState(false);
  const tree = useMemo(() => [{ key: TOP, title: 'Documents (top level)', color: null, children: folderTree(folders) }], [folders]);
  return (
    <Modal open title={count === 1 ? 'Move this file' : `Move ${count} files`} okText="Move here" confirmLoading={busy} okButtonProps={{ disabled: picked === (current ?? TOP) }} onCancel={onCancel}
      onOk={() => { setBusy(true); void onMove(picked === TOP ? null : picked).finally(() => setBusy(false)); }}>
      {folders.length === 0 && <Typography.Paragraph type="secondary">There are no folders yet. Make one with “New folder”.</Typography.Paragraph>}
      <Tree className="dx-move-tree" blockNode defaultExpandAll selectedKeys={[picked]} onSelect={(keys) => { if (keys[0]) setPicked(String(keys[0])); }} treeData={tree}
        titleRender={(node) => <span className="dx-tree-node"><FolderIcon color={node.color} /> {node.title}</span>} />
    </Modal>
  );
}
