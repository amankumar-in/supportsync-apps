// One broadcast: how far it is, who got it, and why others did not.
import { historyItem } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Progress, Skeleton } from 'antd';
import { Link, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { States } from '../../platform/Views';
import { Columns, Facts, Head, MoreActions, Nothing, Page, Side, Status } from '../../ui/Page';
import { AUDIENCE, people, RESULT, STATUS, words, type Broadcast, type Recipient } from './broadcasts';
import { errorText } from './data';
import { CHANNEL_NAME } from './templates';
import '../../styles/messaging.css';

export function BroadcastPage() {
  const { id } = useParams(); const { can } = useMeta(); const { message, modal } = App.useApp(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'all'; const back = { to: '/messages/broadcasts', label: 'Broadcasts' }; const mayView = can('broadcast.view');
  const { data, error, isPlaceholderData, refetch } = useQuery({ queryKey: ['messaging', 'broadcast', id, tab], enabled: mayView, placeholderData: (before) => before, refetchInterval: (q) => (['sending', 'scheduled'].includes(q.state.data?.broadcast.status ?? '') ? 5000 : false), queryFn: () => api<{ broadcast: Broadcast; recipients: Recipient[]; hidden: number; reasons: Array<{ reason: string; count: number }> }>(`/api/messaging/broadcasts/${id}${tab === 'all' ? '' : `?status=${tab}`}`) });
  if (!mayView) return <Page cards parts className="msg-ground"><Nothing title="Your role cannot see broadcasts" /></Page>;
  if (error) return <Page cards parts className="msg-ground"><Head title="Broadcast" back={back} /><Nothing title="The broadcast could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing></Page>;
  if (!data) return <Page cards parts className="msg-ground"><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  const b = data.broadcast; const n = (v: number | null) => Number(v ?? 0); const total = n(b.total_count); const done = n(b.sent_count) + n(b.skipped_count) + n(b.failed_count); const open = ['sending', 'scheduled'].includes(b.status); const place = STATUS[b.status];
  const stop = () => modal.confirm({ title: `Stop ${b.name}?`, content: `${people(Math.max(0, total - done))} will not get it. Messages already sent aren’t recalled.`, okText: 'Stop broadcast', okButtonProps: { danger: true }, cancelText: 'Keep sending', onOk: async () => { try { await api(`/api/messaging/broadcasts/${id}/cancel`, { json: {} }); void message.success('Broadcast stopped'); await refetch(); } catch (e) { void message.error(errorText(e)); } } });
  const tabs: Array<[string, string, number]> = [['all', 'All', total], ['sent', 'Sent, not confirmed', n(b.sent_count) - n(b.delivered_count ?? 0)], ['delivered', 'Delivered', n(b.delivered_count ?? 0)], ['skipped', 'Skipped', n(b.skipped_count)], ['failed', 'Not delivered', n(b.failed_count)], ['pending', 'Waiting', Math.max(0, total - done)]];
  return (
    <Page cards parts className="msg-ground">
      <Head back={back} tab="Broadcast" title={b.name} status={place && <Status tone={place.tone}>{place.label}</Status>} about={`${CHANNEL_NAME[b.channel]} to ${AUDIENCE[b.audience]!.toLowerCase()}${b.status === 'scheduled' && b.scheduled_at ? `, starts ${formatDateTime(b.scheduled_at)}` : ''}${n(b.simulated_count) ? `, ${n(b.simulated_count)} simulated: reached no one` : ''}`} actions={<MoreActions items={[historyItem('broadcast', b.id)]}>{open && can('broadcast.edit') && <Button danger onClick={stop}>Stop broadcast</Button>}</MoreActions>} />
      <Columns side={<>
        <Side title="About"><Facts items={[['Template', b.template_id && can('message_template.view') ? <Link to={`/messages/templates/${b.template_id}`}>{b.template_name ?? 'Template'}</Link> : b.template_name ?? 'Deleted'], b.campaign_id && b.campaign_name && ['Campaign', <Link key="c" to={`/o/campaign/${b.campaign_id}`}>{b.campaign_name}</Link>], b.started_at && ['Started', formatDateTime(b.started_at)], b.finished_at && ['Finished', formatDateTime(b.finished_at)], ['Created', `${formatDateTime(b.created_at)}${b.created_by_name ? ` by ${b.created_by_name}` : ''}`], open && ['Messages in a minute', String(b.throttle_per_minute ?? 30)]]} /></Side>
        {data.reasons.length > 0 && <Side title="Not sent because"><ul className="msg-reason-counts l-list l-grid l-g6">{data.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul></Side>}
      </>}>
        {b.status === 'sending' && <Progress percent={total ? Math.round((done / total) * 100) : 0} status="active" format={() => `${done} of ${total}`} />}
        <States value={tab} go={(key) => setParams(key === 'all' ? {} : { tab: key }, { replace: true })} options={tabs.map(([value, label, n]) => (n > 0 || value === 'all' || value === tab) && { value, label, count: n })} />
        <DataTable<Recipient> opens={{ to: (r) => `/o/${r.person_object}/${r.person_id}` }} rowKey="id" loading={isPlaceholderData} dataSource={data.recipients} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Result', 'Message or reason']} locale={{ emptyText: <Nothing sign="members" title="No recipients" /> }} columns={[
          { title: 'Recipient', dataIndex: 'name', render: (v: string | null, r) => <><strong>{v ?? 'No name'}</strong>{r.address && <div className="msg-quiet">{b.channel === 'sms' ? formatPhone(r.address) : r.address}</div>}</> },
          { title: 'Result', dataIndex: 'status', render: (v: string, r) => <><Status tone={RESULT[v]?.tone ?? 'none'}>{RESULT[v]?.label ?? 'Unknown'}</Status>{(r.sent_at || (r.send_at && ['pending', 'queued'].includes(v))) && <div className="msg-quiet">{r.sent_at ? formatDateTime(r.sent_at) : `Sends ${formatDateTime(r.send_at!)}`}</div>}</> },
          { title: 'Message or reason', render: (_, r) => <div className="msg-cell-body-wide">{['skipped', 'failed'].includes(r.status) ? r.reasons[0] : words(r.body)}</div> },
        ]} />
        {data.hidden > 0 && <p className="msg-quiet">{people(data.hidden)} outside your access, not shown.</p>}
      </Columns>
    </Page>
  );
}
