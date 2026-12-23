import { App } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, capi, errorText } from './api';
import { askPassword } from './askPassword';

/** Sends a change, refreshes every console screen and says what happened. `problem` is shown inside the open form.
 *  A change that needs the password again asks for it and is then sent a second time. */
export function useSave() {
  const client = useQueryClient();
  const { message, modal } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async <T,>(path: string, method: string, json: unknown, done: string): Promise<T | null> => {
    setBusy(true); setProblem(null);
    const send = () => capi<T>(path, { method, ...(json === undefined ? {} : { json }) });
    try {
      let result: T;
      try { result = await send(); } catch (e) { if (!(e instanceof ApiError && e.code === 'confirm_identity')) throw e; if (!(await askPassword(modal))) return null; result = await send(); }
      await client.invalidateQueries({ queryKey: ['console'] });
      if (done) void message.success(done);
      return (result ?? {}) as T;
    } catch (e) { setProblem(errorText(e)); return null; } finally { setBusy(false); }
  };
  return { save, busy, problem, clear: () => setProblem(null) };
}
