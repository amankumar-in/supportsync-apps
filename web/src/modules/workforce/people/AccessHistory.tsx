// Everything that changed about one person's access, newest first. Precedent: a user's admin log in Google Admin.
import { useQuery } from '@tanstack/react-query';
import { Modal, Skeleton, Timeline, Typography } from 'antd';
import { act } from '../../../lib/act';
import { formatDateTime } from '../../../lib/format';
import { Changes, type ChangeLine } from '../../../platform/Changes';
import { Notice } from '../../../ui/Page';

interface Entry { id: string; at: string; user_name: string | null; summary: string | null; reason: string | null; lines: ChangeLine[] }
export function AccessHistory({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['workforce', 'access-history', userId], queryFn: () => act<{ entries: Entry[] }>('list_access_history', { user_id: userId }) });
  return (
    <Modal open title={`Access history of ${name}`} footer={null} onCancel={onClose} width={680} destroyOnHidden>
      {q.error ? <Notice of={[{ tone: 'bad', title: 'Could not load the history', why: (q.error as Error).message }]} /> : !q.data ? <Skeleton active /> : !q.data.entries.length ? <Typography.Text type="secondary">No changes yet</Typography.Text> : (
        <Timeline className="ss-gap-top" items={q.data.entries.map((e) => ({ key: e.id, content: <><div>{e.summary}</div>{e.lines.length > 0 && <Changes lines={e.lines} />}{e.reason && <div>Reason: {e.reason}</div>}<Typography.Text type="secondary">{[e.user_name, formatDateTime(e.at)].filter(Boolean).join(', ')}</Typography.Text></> }))} />
      )}
    </Modal>
  );
}
