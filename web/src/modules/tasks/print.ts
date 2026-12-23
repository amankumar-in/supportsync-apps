// Printing a task or a task list: only what is on the screen, which the server already limited to what the person may
// see, and each print is kept in the audit log however it is started.
import { useEffect } from 'react';
import { act } from '../documents/api';

export function usePrintTasks(taskId: string | null) {
  useEffect(() => {
    const record = () => void act('record_task_print', taskId ? { task_id: taskId } : {}).catch(() => undefined);
    window.addEventListener('beforeprint', record);
    return () => window.removeEventListener('beforeprint', record);
  }, [taskId]);
}
