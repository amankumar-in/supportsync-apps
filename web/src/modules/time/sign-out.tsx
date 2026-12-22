// Signing out while the clock runs: the person chooses whether to clock out too.
import type { QueryClient } from '@tanstack/react-query';
import { Button, type ModalFuncProps } from 'antd';
import { api } from '../../lib/api';
import type { ClockState } from './types';

/** Answers whether to go on with signing out. */
export function confirmSignOut(client: QueryClient, modal: { confirm: (props: ModalFuncProps) => { destroy: () => void } }, fail: (e: unknown) => void): Promise<boolean> {
  const clock = client.getQueryData<ClockState>(['time', 'clock']);
  if (!clock?.on || clock.state === 'out' || clock.stale || !clock.prompt) return Promise.resolve(true);
  return new Promise((resolve) => {
    const end = (go: boolean) => { box.destroy(); resolve(go); };
    const box = modal.confirm({
      title: 'You are still clocked in', content: 'Clock out before you sign out?', width: 520, onCancel: () => resolve(false),
      footer: (
        <div className="tm-foot">
          <Button onClick={() => end(false)}>Cancel</Button><Button onClick={() => end(true)}>Stay clocked in and sign out</Button>
          <Button type="primary" onClick={() => void api('/api/time/clock', { json: { action: 'out' } }).then(() => end(true), (e: unknown) => { fail(e); end(false); })}>Clock out and sign out</Button>
        </div>
      ),
    });
  });
}
