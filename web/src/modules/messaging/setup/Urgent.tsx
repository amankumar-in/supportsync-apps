// Which notifications to staff come through their quiet hours. Precedent: PagerDuty's urgency by service.
import { useQuery } from '@tanstack/react-query';
import { App, Skeleton, Switch } from 'antd';
import { act } from '../../../lib/act';
import { DataTable } from '../../../platform/DataTable';
import { Nothing } from '../../../ui/Page';
import { errorText } from '../data';

interface Kind { key: string; label: string; group: string; urgent: boolean; standard: boolean }
export function Urgent() {
  const { message } = App.useApp(); const { data, error, refetch } = useQuery({ queryKey: ['urgent-notifications'], queryFn: () => act<{ events: Kind[] }>('get_urgent_notifications', {}) });
  const set = async (k: Kind, urgent: boolean) => { try { await act('set_urgent_notifications', { events: { [k.key]: urgent } }); await refetch(); } catch (e) { void message.error(errorText(e)); } };
  if (error) return <Nothing title="Urgent notifications could not load">{errorText(error)}</Nothing>; if (!data) return <Skeleton active />;
  return (
    <>
      <p className="msg-quiet">Urgent notifications come through a staff member’s quiet hours and time off.</p>
      <DataTable<Kind> className="pg-rows" opens={null} rowKey="key" size="small" pagination={false} dataSource={data.events} columns={[{ title: 'Notification', dataIndex: 'label', render: (v: string) => <b>{v}</b> }, { title: 'Area', dataIndex: 'group' }, { title: 'Urgent', align: 'center', render: (_, k) => <Switch size="small" checked={k.urgent} onChange={(on) => void set(k, on)} aria-label={`${k.label}: urgent`} /> }]} />
    </>
  );
}
