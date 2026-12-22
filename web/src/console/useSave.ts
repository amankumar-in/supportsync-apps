import { App } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { capi, errorText } from './api';

/** Sends a change, refreshes every console screen and says what happened. `problem` is shown inside the open form. */
export function useSave() {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async <T,>(path: string, method: string, json: unknown, done: string): Promise<T | null> => {
    setBusy(true); setProblem(null);
    try {
      const result = await capi<T>(path, { method, ...(json === undefined ? {} : { json }) });
      await client.invalidateQueries({ queryKey: ['console'] });
      if (done) void message.success(done);
      return (result ?? {}) as T;
    } catch (e) { setProblem(errorText(e)); return null; } finally { setBusy(false); }
  };
  return { save, busy, problem, clear: () => setProblem(null) };
}
