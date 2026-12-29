// Admin, Automation rules: the agency's rules, what they did, the messages they sent or held back, ready-made rules, and what rules may reach.
// Precedent: the flow list and run history of the leading CRM.
import { recordPath } from '../../../platform/FieldValue';
import { App, Button, Dropdown, Select, Switch } from 'antd';
import { useState } from 'react';
import { FilterFold, PartTabs } from '../../../platform/Views';
import { Link, Route, Routes, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { useOrigin } from '../../../platform/origin';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Count, Head, Nothing, Page, Status, type Tone } from '../../../ui/Page';
import { act } from '../../cards/data';
import type { Rule } from '../types';
import { CATEGORIES, RUN_STATUS, said, useMessages, useReady, useRefreshAutomation, useRules, type Ready, type RuleMessage } from './data';
import { Reach } from './Reach';
import { RulePage } from './RulePage';
import { Runs, Search } from './Runs';
import { useSwitchRule } from './switch';

const failedToLoad = (what: string, error: unknown, again: () => unknown) => <Nothing title={`The ${what} could not be loaded`} action={<Button onClick={() => void again()}>Try again</Button>}>{said(error, '')}</Nothing>;

function Mine() {
  const phone = useSize() === 'phone'; const [from, setFrom] = useState<string>(); const origin = useOrigin<Rule>('automation_rules', (r) => r.name);
  const { can } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshAutomation(); const { data, isLoading, error, refetch } = useRules(); const switcher = useSwitchRule(); const [search, setSearch] = useState(''); const [object, setObject] = useState<string>(); const [kind, setKind] = useState<string>();
  if (error) return failedToLoad('rules', error, refetch); const all = data?.rules ?? []; const types = [...new Map(all.map((r) => [r.object, r.objectLabel])).entries()].map(([value, label]) => ({ value, label })); const term = search.trim().toLowerCase();
  const rows = all.filter((r) => (!object || r.object === object) && (!kind || r.category === kind) && (!phone || !from || !origin[0] || origin[0].onFilter(from, r)) && (!term || `${r.name} ${r.description ?? ''} ${r.triggerSummary}`.toLowerCase().includes(term)));
  const remove = (r: Rule) => modal.confirm({ title: `Delete “${r.name}”?`, content: 'The rule stops. Its run history is kept.', okText: 'Delete rule', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/automation/rules/${r.id}`, { method: 'DELETE' }); message.success('Rule deleted'); await refresh(); } catch (e) { message.error(said(e), 8); } } });
  const copy = async (r: Rule) => { try { const made = await act<{ id: string }>('copy_automation_rule', { rule_id: r.id }); await refresh(); message.success('Rule copied. The copy is off.'); navigate(`/setup/automation/${made.id}`); } catch (e) { message.error(said(e)); } };
  return (
    <>
      <section className="pg-sheet"><div className="ss-list-toolbar"><Search value={search} onChange={setSearch} /><FilterFold active={[object, kind, phone && from].filter(Boolean).length}>
        <Select className="au-filter" allowClear placeholder="Record type" aria-label="Record type" value={object} options={types} showSearch={searchBox(types.length)} popupMatchSelectWidth={false} onChange={setObject} />
        <Select className="au-filter" allowClear placeholder="Category" aria-label="Category" value={kind} options={CATEGORIES} showSearch={false} popupMatchSelectWidth={false} onChange={setKind} />
        {phone && origin[0] && <Select allowClear placeholder="Origin" aria-label="Origin" value={from} onChange={setFrom} options={origin[0].filters.map((f) => ({ value: f.value, label: f.text }))} />}</FilterFold></div>
      <DataTable<Rule> className="pg-rows" opens={{ to: (r) => `/setup/automation/${r.id}` }} rowKey="id" loading={isLoading} dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['on', 'when', 'last']} locale={{ emptyText: <Nothing title={all.length ? 'No rules found' : 'No rules'} /> }} columns={[
        { title: 'Rule', key: 'name', width: '30%', render: (_, r) => <b>{r.name}</b> },
        { title: 'Trigger', key: 'when', width: '28%', render: (_, r) => r.triggerSummary },
        { title: 'Record type', key: 'type', render: (_, r) => r.objectLabel },
        ...(phone ? [] : origin),
        { title: 'Last run', key: 'last', render: (_, r) => (r.last_run_at ? <>{formatDateTime(r.last_run_at)}{['failed', 'partial', 'stopped_loop', 'stopped_limit'].includes(r.last_status ?? '') && <> <Status tone="bad">{RUN_STATUS[r.last_status!]!.label}</Status></>}</> : null) },
        { title: 'Runs', key: 'runs', align: 'right', render: (_, r) => r.run_count },
        { title: phone ? 'Status' : 'On', key: 'on', render: (_, r) => <>{phone ? <Status tone={r.enabled ? 'good' : 'none'}>{r.enabled ? 'On' : 'Off'}</Status> : <Switch size="small" checked={r.enabled} disabled={!can('automation.activate')} loading={switcher.busy === r.id} aria-label={`${r.name} is on`} onChange={(on) => void switcher.turn(r, on)} />}{r.next_version || r.activate_at ? <> <Status tone="info">{r.activate_at ? 'Planned' : 'New version waits'}</Status></> : null}</> },
        { key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_, r) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'copy', label: 'Copy', onClick: () => void copy(r) }, { key: 'runs', label: 'Run history', onClick: () => navigate(`/setup/automation/${r.id}?tab=runs`) }, { type: 'divider' }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(r) }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${r.name}`} /></Dropdown> },
      ]} /></section>
      {switcher.dialog}
    </>
  );
}

const SENT: Record<string, { label: string; tone: Tone }> = { queued: { label: 'Waiting', tone: 'info' }, sent: { label: 'Sent', tone: 'good' }, delivered: { label: 'Delivered', tone: 'good' }, failed: { label: 'Failed', tone: 'bad' }, blocked: { label: 'Not sent', tone: 'warn' }, refused: { label: 'Not sent', tone: 'warn' }, cancelled: { label: 'Canceled', tone: 'none' }, bounced: { label: 'Failed', tone: 'bad' } };
function Messages() {
  const { object: typeOf, can } = useMeta(); const [status, setStatus] = useState('all'); const { data, isLoading, error, refetch } = useMessages(status === 'all' ? undefined : status); if (error) return failedToLoad('messages', error, refetch);
  return (
    <>
      <section className="pg-sheet"><div className="ss-list-toolbar"><Choose view label="State" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'queued', label: 'Waiting' }, { value: 'sent', label: 'Sent' }, { value: 'not_sent', label: 'Not sent' }]} /><span className="ss-toolbar-spacer" />{can('message_template.view') && <Link to="/messages/templates">Message templates</Link>}</div>
      <DataTable<RuleMessage> className="pg-rows" opens={{ to: (m) => (m.object && m.record_id && typeOf(m.object) ? recordPath(m.object, m.record_id) : '/setup/automation?tab=messages') }} cards={['status', 'reason', 'about']} rowKey="id" loading={isLoading} dataSource={data?.messages} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing title="No messages" /> }} columns={[
        { title: 'Template', key: 'template', width: '24%', render: (_, m) => <b>{m.template ?? 'A template that no longer exists'}</b> },
        { title: 'Sent as', key: 'channel', render: (_, m) => (m.channel === 'sms' ? 'Text' : 'Email') },
        { title: 'About', key: 'about', render: (_, m) => (m.object ? typeOf(m.object)?.label ?? 'A removed record type' : null) },
        { title: 'State', key: 'status', render: (_, m) => <Status tone={SENT[m.status]?.tone ?? 'none'}>{SENT[m.status]?.label ?? 'Not known'}</Status> },
        { title: 'Reason', key: 'reason', width: '26%', render: (_, m) => m.reason ?? (m.status === 'queued' && m.scheduled_at ? `Leaves ${formatDateTime(m.scheduled_at)}` : null) },
        { title: 'Created', key: 'at', render: (_, m) => formatDateTime(m.created_at) },
      ]} /></section>
    </>
  );
}

function ReadyMade() {
  const { data, isLoading, error, refetch } = useReady(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshAutomation(); if (error) return failedToLoad('ready-made rules', error, refetch);
  const add = (r: Ready) => (r.rule_id ? navigate(`/setup/automation/${r.rule_id}`) : modal.confirm({ title: r.name, content: `${r.description} It stays off until you turn it on.`, okText: 'Add rule', onOk: async () => { try { const made = await act<{ id: string }>('add_ready_rule', { key: r.key }); message.success('Rule added'); await refresh(); navigate(`/setup/automation/${made.id}`); } catch (e) { message.error(said(e), 8); } } }));
  return <DataTable<Ready> className="pg-rows" opens={{ run: add }} rowKey="key" loading={isLoading} pagination={false} dataSource={data} cards={['about', 'state']} locale={{ emptyText: <Nothing title="No ready-made rules" /> }} columns={[
    { title: 'Rule', key: 'name', width: '32%', render: (_, r) => <b>{r.name}</b> }, { title: 'What it does', key: 'about', width: '40%', render: (_, r) => r.description }, { title: 'Record type', key: 'type', render: (_, r) => r.object_label },
    { title: 'State', key: 'state', render: (_, r) => (r.rule_id ? <Status tone={r.enabled ? 'good' : 'none'}>{r.enabled ? 'On' : 'Added, off'}</Status> : 'Not added') },
  ]} />;
}

function Home() {
  const navigate = useNavigate(); const rules = useRules().data?.rules; const [params, setParams] = useSearchParams(); const asked = params.get('tab') ?? ''; const tab = ['runs', 'messages', 'ready', 'reach'].includes(asked) ? asked : 'rules';
  return (
    <Page cards parts>
      <Head title="Automation rules" actions={(tab === 'rules' || tab === 'ready') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => navigate('/setup/automation/new')}>New rule</Button>} />
      <PartTabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} destroyOnHidden items={[
        { key: 'rules', label: <>Rules{rules && <Count n={rules.length} />}</>, children: <Mine /> }, { key: 'runs', label: 'Run history', children: <Runs /> }, { key: 'messages', label: 'Messages', children: <Messages /> }, { key: 'ready', label: 'Starter rules', children: <ReadyMade /> }, { key: 'reach', label: 'Destinations and access', children: <Reach /> },
      ]} />
    </Page>
  );
}

export function AutomationSetup() { return <Routes><Route index element={<Home />} /><Route path="new" element={<RulePage key="new" />} /><Route path=":id" element={<RulePage />} /></Routes>; }
