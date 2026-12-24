// What was done, with a way back for as long as it can be taken back. Precedent: Gmail and Google Calendar.
import { App, Button } from 'antd';
import { useCallback } from 'react';
import { api } from './api';
import { useInvalidateRecords } from './records';

export type Undo = (said: string, back: () => Promise<unknown>, restored?: string) => void;
export function useUndo(): Undo {
  const { message } = App.useApp(); const invalidate = useInvalidateRecords();
  return useCallback((said, back, restored = 'Undone') => {
    const key = `undo-${said}-${Date.now()}`;
    const run = () => { message.destroy(key); back().then(() => { invalidate(); void message.success(restored); }, (e: unknown) => { void message.error(e instanceof Error ? e.message : 'Could not undo this.'); }); };
    void message.success({ key, duration: 8, content: <span>{said} <Button size="small" type="link" onClick={run}>Undo</Button></span> });
  }, [message, invalidate]);
}
/** Deleted records come back as they were. */
export const restore = async (object: string, ids: string | string[]) => { for (const id of [ids].flat()) await api(`/api/o/${object}/${id}/restore`, { json: {} }); };
