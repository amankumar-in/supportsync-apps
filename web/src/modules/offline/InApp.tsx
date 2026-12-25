// Offline work inside the app: the page with what somebody must decide, the store that opens after a sign-in, and a mark in the top bar while something is not sent.
import { App, Button, Tooltip } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useOnline, useUpdating } from '../../lib/connection';
import { useMeta } from '../../lib/meta';
import { choosePassword, enter, offlineState, stopHere, useOffline } from '../../lib/offline';
import { Icon } from '../../ui/Icon';
import { MoreActions } from '../../ui/Page';
import { Ask } from '../programs/Ask';
import { later } from '../../lib/ahead';
import { NewPassword } from './KeepVisit';
import { OfflinePage as Work } from './OfflinePage';

const Decisions = later(() => import('./Decide'), 'Decisions');

/** Opens the store of whoever signed in, and sends what waits. */
export function useOfflineStore(): void {
  const { meta, can } = useMeta(); const may = can('offline.use') && meta.role.key !== 'trainee' && !meta.support; const { id: agency } = meta.agency; const { id: user, name } = meta.user; const looks = Boolean(meta.support);
  useEffect(() => { if (!looks) void enter(agency, user, name, may); }, [agency, user, name, may, looks]);
}

export function OfflineWork() {
  const state = useOffline(); const online = useOnline(); const { modal, message } = App.useApp(); const [asking, setAsking] = useState(false); const n = state.waiting.length;
  const stop = () => modal.confirm({ title: 'Stop offline work on this device?', content: n ? `Visits are removed. ${n === 1 ? '1 entry that was not sent is lost.' : `${n} entries that were not sent are lost.`}` : 'Visits are removed from this device.', okText: 'Stop offline work', okButtonProps: { danger: true }, onOk: async () => { try { await stopHere(); void message.success('Offline work stopped on this device'); } catch (e) { void message.error(e instanceof Error ? e.message : 'This did not work. Try again.'); } } });
  return (
    <>
      <Work decisions={online ? <Decisions /> : undefined} more={online && state.store !== 'off' ? <MoreActions items={[...(state.mayKeep ? [{ key: 'password', label: 'Change offline password', onClick: () => setAsking(true) }] : []), { key: 'stop', danger: true, label: 'Stop offline work on this device', onClick: stop }]} /> : undefined} />
      {asking && <Ask title="Change offline password" ok="Change password" done="Offline password changed" onClose={() => setAsking(false)} run={async (v) => choosePassword(String(v.password))}><NewPassword /></Ask>}
    </>
  );
}

/** Quiet: nothing is shown while there is a connection and nothing waits. */
export function OfflineMark() {
  const state = useOffline(); const online = useOnline(); const updating = useUpdating(); const navigate = useNavigate(); const n = state.waiting.length;
  const words = updating ? null : !online ? `No connection${n ? `, ${n} not sent yet` : ''}` : state.toCheck ? `${state.toCheck} offline ${state.toCheck === 1 ? 'entry needs' : 'entries need'} a decision` : n ? (state.syncing ? 'Sending offline work' : `${n} not sent yet`) : null; if (!words) return null;
  return <Tooltip title={words}><Button type="text" className="of-mark" icon={<Icon name={online ? 'sync' : 'offline'} size={20} />} aria-label={words} onClick={() => void navigate('/offline')} /></Tooltip>;
}
/** Before a sign-out: work that was not sent stays on the device, and the person should know. */
export const unsent = () => offlineState().waiting.length;
