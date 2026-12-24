// My devices, and the devices of a staff member for an administrator. Precedent: "Your devices" of Google.
import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, List, Skeleton, Tag } from 'antd';
import { api } from '../../lib/api';
import { formatDateTime, formatIp, fromNow } from '../../lib/format';

interface Device { id: string; name: string; first_seen_at: string; last_seen_at: string; ip: string | null; place: string | null; signed_in: boolean; current?: boolean }

export function DevicesCard({ of }: { /** Another staff member. */ of?: { id: string; name: string } }) {
  const { message, modal } = App.useApp(); const base = of ? `/api/admin/users/${of.id}/devices` : '/api/me/devices';
  const q = useQuery({ queryKey: ['devices', of?.id ?? 'me'], queryFn: () => api<{ devices: Device[] }>(base).then((r) => r.devices) });
  const remove = (d: Device) => modal.confirm({ title: `Remove ${d.name}?`, content: of ? `${of.name} is signed out there, and work kept offline on it is erased.` : 'You are signed out there, and work kept offline on it is erased.', okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`${base}/${encodeURIComponent(d.id)}/remove`, { json: {} }); void message.success('Device removed'); void q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not remove the device.'); } } });
  const list = [...(q.data ?? [])].sort((a, b) => Number(b.current ?? false) - Number(a.current ?? false) || b.last_seen_at.localeCompare(a.last_seen_at));
  return (
    <Card title={of ? undefined : 'My devices'} variant={of ? 'borderless' : 'outlined'}>
      {q.isPending ? <Skeleton active /> : q.error ? <Alert type="error" showIcon title="Could not load devices." /> : (
        <List dataSource={list} locale={{ emptyText: 'No devices' }} renderItem={(d) => (
          <List.Item actions={d.current ? [<Tag key="this" color="green">This device</Tag>] : [<Button key="x" size="small" danger onClick={() => remove(d)}>Remove</Button>]}>
            <List.Item.Meta avatar={/iPhone|Android|iPad/.test(d.name) ? <MobileOutlined /> : <DesktopOutlined />} title={<>{d.name}{d.signed_in && !d.current && <> <Tag>Signed in</Tag></>}</>}
              description={<span>{[d.place, formatIp(d.ip)].filter(Boolean).join(' · ')}{d.place || formatIp(d.ip) ? ' · ' : ''}Last used <span title={formatDateTime(d.last_seen_at)}>{fromNow(d.last_seen_at)}</span></span>} />
          </List.Item>)} />)}
    </Card>
  );
}
