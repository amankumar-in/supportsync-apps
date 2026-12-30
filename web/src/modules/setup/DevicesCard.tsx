// My devices, and the devices of a staff member for an administrator. Precedent: "Your devices" of Google.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { api } from '../../lib/api';
import { formatDateTime, formatIp, fromNow } from '../../lib/format';
import { Rows } from '../../ui/Cards';
import { Notice, Status } from '../../ui/Page';
import '../../styles/setup.css';

interface Device { id: string; name: string; first_seen_at: string; last_seen_at: string; ip: string | null; place: string | null; signed_in: boolean; current?: boolean }

export function DevicesCard({ of }: { /** Another staff member. */ of?: { id: string; name: string } }) {
  const { message, modal } = App.useApp(); const base = of ? `/api/admin/users/${of.id}/devices` : '/api/me/devices';
  const q = useQuery({ queryKey: ['devices', of?.id ?? 'me'], queryFn: () => api<{ devices: Device[] }>(base).then((r) => r.devices) });
  const remove = (d: Device) => modal.confirm({ title: `Remove ${d.name}?`, content: of ? `${of.name} is signed out there, and work kept offline on it is erased.` : 'You are signed out there, and work kept offline on it is erased.', okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`${base}/${encodeURIComponent(d.id)}/remove`, { json: {} }); void message.success('Device removed'); void q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not remove the device.'); } } });
  const list = [...(q.data ?? [])].sort((a, b) => Number(b.current ?? false) - Number(a.current ?? false) || b.last_seen_at.localeCompare(a.last_seen_at));
  if (q.isPending) return <Skeleton active />;
  if (q.error) return <Notice of={[{ tone: 'bad', title: 'Could not load devices', action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />;
  if (!list.length) return <p className="l-quiet">No devices</p>;
  return <Rows label="Devices" items={list.map((d) => ({ key: d.id, icon: /iPhone|Android|iPad/.test(d.name) ? 'mobile' : 'laptop', tone: 'none', title: d.name,
    note: <>Last used <span title={formatDateTime(d.last_seen_at)}>{fromNow(d.last_seen_at)}</span>{[d.signed_in && !d.current && 'signed in', d.place, formatIp(d.ip)].filter(Boolean).map((x) => `, ${x}`)}</>,
    end: d.current ? <Status tone="good">This device</Status> : <Button type="link" danger className="st-link" aria-label={`Remove ${d.name}`} onClick={() => remove(d)}>Remove</Button> }))} />;
}
