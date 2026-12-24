// Choosing the picture on a task's board card, among the pictures attached to the task. Precedent: "Set cover" on an Asana or Trello card.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Modal, Skeleton } from 'antd';
import { API_URL } from '../../config';
import { api } from '../../lib/api';
import { Nothing } from '../../ui/Page';

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');
interface Pictures { pictures: Array<{ id: string; name: string }>; chosen: string | null }

export function TaskCover({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { message } = App.useApp(); const queries = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['task-pictures', taskId], queryFn: () => api<Pictures>('/api/actions/list_task_pictures', { json: { task_id: taskId } }) });
  const choose = async (documentId: string | null) => {
    try { await api('/api/actions/set_task_cover', { json: { task_id: taskId, document_id: documentId } }); void queries.invalidateQueries({ queryKey: ['board-facts'] }); onClose(); }
    catch (e) { void message.error(errorText(e)); }
  };
  return (
    <Modal open title="Card picture" onCancel={onClose} footer={data?.chosen ? [<Button key="none" onClick={() => void choose(null)}>Remove from card</Button>, <Button key="close" onClick={onClose}>Close</Button>] : <Button onClick={onClose}>Close</Button>}>
      {error ? <Nothing title={errorText(error)} /> : !data ? <Skeleton active /> : !data.pictures.length ? <p className="ss-quiet">No pictures. Attach a picture to a comment or the description first.</p> : (
        <ul className="tk-covers">
          {data.pictures.map((p) => (
            <li key={p.id}><button type="button" aria-pressed={p.id === data.chosen} onClick={() => void choose(p.id)}><img src={`${API_URL}/api/documents/${p.id}/content`} alt="" /><span>{p.name}</span></button></li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
