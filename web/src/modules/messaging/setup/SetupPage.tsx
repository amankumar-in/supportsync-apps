// Admin > Texting and email: the connections, the agency's sending rules, team inboxes with their hours, who gets new conversations, and who gets nothing any more.
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../../platform/Views';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Head, Nothing, Page } from '../../../ui/Page';
import { errorText, useBootstrap, useRefreshMessaging } from '../data';
import { AssignRules } from './AssignRules';
import { Connections } from './Connections';
import { useSettings } from './data';
import { Domains } from './Domains';
import { Hours } from './Hours';
import { Inboxes } from './Inboxes';
import { Numbers } from './Numbers';
import { SendingRules } from './SendingRules';
import { Stopped } from './Stopped';
import { Urgent } from './Urgent';
import '../../../styles/messaging.css';

export function MessagingSetupPage() {
  const { can } = useMeta(); const { data: boot } = useBootstrap(can('conversation.view')); const { message } = App.useApp(); const mayView = can('setup.integrations') || can('setup.agency') || can('setup.customize'); const { data, error, refetch } = useSettings(mayView); const refresh = useRefreshMessaging(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'connections'; const [adding, setAdding] = useState(false);
  // A role that manages a team inbox sets up that one, and nothing else here.
  if (!mayView && boot?.queues.some((q) => q.manages)) return <Page cards parts><Head title="Team inboxes" tab="Team inboxes" /><Inboxes data={boot} adding={false} onAdded={() => undefined} /></Page>;
  if (!mayView && can('conversation.view') && !boot) return <Page cards parts><Skeleton active /></Page>;
  if (!mayView) return <Page cards parts><Nothing title="Your role cannot change texting and email" /></Page>;
  if (error) return <Page cards parts><Nothing title="Texting and email could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing></Page>;
  if (!data) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  const said = (text: string) => void message.success(text); const saved = async () => { await refetch(); void refresh(); };
  const add = tab === 'inboxes' && can('message_queue.create') ? 'New team inbox' : tab === 'numbers' && data.canManage ? 'Add number' : tab === 'assignment' && can('setup.customize') ? 'New rule' : null;
  return (
    <Page cards parts>
      <Head title="Texting and email" tab="Texting and email" actions={add && !(tab === 'numbers' && !data.numbers.length) && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>{add}</Button>} />
      <PartTabs activeKey={tab} onChange={(key) => { setAdding(false); setParams(key === 'connections' ? {} : { tab: key }, { replace: true }); }} destroyOnHidden items={[
        { key: 'connections', label: 'Connections', children: <Connections data={data} onSaved={saved} /> },
        { key: 'numbers', label: 'Numbers', children: <Numbers data={data} adding={adding} onAdded={() => setAdding(false)} onAdd={add ? () => setAdding(true) : undefined} onSaved={saved} said={said} /> },
        ...(can('setup.integrations') || can('setup.agency') ? [{ key: 'domain', label: 'Domains', children: <Domains canManage={data.canManage} said={said} /> }] : []),
        { key: 'rules', label: 'Sending rules', children: <SendingRules data={data} onSaved={saved} said={said} /> },
        { key: 'inboxes', label: 'Team inboxes', children: <Inboxes data={data} adding={adding} onAdded={() => setAdding(false)} /> },
        { key: 'hours', label: 'Office hours', children: <Hours key={JSON.stringify([data.settings.officeHours, data.settings.responseTargetMinutes])} data={data} onSaved={saved} said={said} /> },
        { key: 'assignment', label: 'Assignment', children: <AssignRules adding={adding} onAdded={() => setAdding(false)} said={said} /> },
        ...(can('setup.agency') ? [{ key: 'urgent', label: 'Urgent notifications', children: <Urgent /> }] : []),
        { key: 'stopped', label: 'Opted out and blocked', children: <Stopped data={data} /> },
      ]} />
    </Page>
  );
}
