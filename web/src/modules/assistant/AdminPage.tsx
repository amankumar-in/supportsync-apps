// Admin › Assistant: on or off, for whom, how much, and what it did. Precedent: Microsoft 365 admin center, Copilot settings and usage.
import { useAiSettings } from '../ai/WriteWithAi';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Descriptions, Form, InputNumber, Progress, Select, Switch, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/assistant.css';

interface Settings { on: boolean; roles_off: string[]; monthly_tokens: number }
interface Setup { settings: Settings; problem: string | null; used: number; roles: Array<{ key: string; name: string }>; people: Array<{ name: string | null; tokens: number; requests: number }>; features: Array<{ name: string; tokens: number; requests: number }>; provider: { name: string; model: string; region: string; approvedForMemberData: boolean }; fictional_only: boolean }
interface Run { id: string; person: string | null; started_at: string; ended_at: string | null; status: string; used_for: string; model: string | null; tokens: number; steps: Array<{ title: string; effect: string; status: string; at: string }> }

const millions = (n: number) => `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} million`;
const RUN: Record<string, { label: string; color?: string }> = { done: { label: 'Answered' }, asked: { label: 'Asked a question' }, waiting: { label: 'Awaiting confirmation' }, stopped: { label: 'Stopped', color: 'gold' }, failed: { label: 'Failed', color: 'red' }, running: { label: 'Working', color: 'blue' } };
const STEP: Record<string, { label: string; color?: string }> = { done: { label: 'Done' }, failed: { label: 'Refused or failed', color: 'red' }, waiting: { label: 'Not confirmed', color: 'gold' }, cancelled: { label: 'Canceled' }, expired: { label: 'Not confirmed' }, running: { label: 'Working', color: 'blue' } };

export function AssistantAdminPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const setup = can('setup.agency'); const log = can('audit.view'); const tab = params.get('tab') === 'activity' && log ? 'activity' : setup ? 'settings' : 'activity';
  const items = [...(setup ? [{ key: 'settings', label: 'Settings', children: <SettingsTab /> }] : []), ...(log ? [{ key: 'activity', label: 'Activity', children: <ActivityTab /> }] : [])];
  return <div className="ss-page"><header className="ss-page-head"><Typography.Title level={1} className="ss-page-title">Assistant</Typography.Title></header><Tabs activeKey={tab} onChange={(t) => setParams(t === 'settings' ? {} : { tab: t }, { replace: true })} items={items} /></div>;
}

function SettingsTab() {
  const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ on: boolean; roles: string[]; millions: number }>();
  const { data, error, refetch } = useQuery({ queryKey: ['assistant', 'settings'], queryFn: () => act<Setup>('get_assistant_settings', {}) });
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />; if (!data) return <div aria-busy="true" />;
  const s = data.settings; const share = Math.min(100, Math.round((data.used / s.monthly_tokens) * 100));
  const save = async (v: { on: boolean; roles: string[]; millions: number }) => { setBusy(true); try { await act('save_assistant_settings', { on: v.on, roles_off: data.roles.map((r) => r.key).filter((k) => !v.roles.includes(k)), monthly_tokens: Math.round(v.millions * 1_000_000) }); await client.invalidateQueries({ queryKey: ['assistant'] }); message.success('Assistant settings saved'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return (
    <div className="as-admin">
      {data.problem && s.on && <Alert type="warning" showIcon title={data.problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)} initialValues={{ on: s.on, roles: data.roles.map((r) => r.key).filter((k) => !s.roles_off.includes(k)), millions: s.monthly_tokens / 1_000_000 }}>
        <Card className="ss-gap-bottom">
          <Form.Item name="on" label="Assistant" valuePropName="checked"><Switch checkedChildren="On" unCheckedChildren="Off" /></Form.Item>
          <Form.Item name="roles" label="Roles that can use it"><Checkbox.Group className="as-roles" options={data.roles.map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>
          <Form.Item name="millions" label="Monthly limit" rules={[{ required: true, message: 'Monthly limit is required.' }]}><InputNumber min={1} max={5000} precision={0} suffix="million tokens" className="as-limit" /></Form.Item>
          <Typography.Text type="secondary">Used this month: {millions(data.used)}</Typography.Text><Progress percent={share} status={share >= 80 ? 'exception' : 'normal'} size="small" aria-label="Share of the monthly limit used" />
          <Button type="primary" htmlType="submit" loading={busy} className="ss-gap-top">Save</Button>
        </Card>
      </Form>
      <InScreens />
      <Card title="AI provider" className="ss-gap-bottom">
        <Descriptions column={{ xs: 1, md: 2 }} size="small" items={[{ key: 'n', label: 'Provider', children: data.provider.name }, { key: 'm', label: 'Model', children: data.provider.model }, { key: 'r', label: 'Processed in', children: data.provider.region }, { key: 'a', label: 'Agreement for member data', children: data.provider.approvedForMemberData ? <Tag color="green">On file</Tag> : <Tag color="gold">None</Tag> }]} />
        {!data.provider.approvedForMemberData && <Typography.Paragraph type="secondary" className="as-note">Without an agreement, the assistant works only for agencies that hold fictional records.</Typography.Paragraph>}
        <Typography.Paragraph type="secondary" className="as-note">Restricted records and Social Security numbers are never sent.</Typography.Paragraph>
      </Card>
      {data.features.length > 0 && <Card title="Use this month by feature" className="ss-gap-bottom"><DataTable opens={null} size="small" rowKey="name" dataSource={data.features} pagination={false} columns={[{ title: 'Feature', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Requests', align: 'right', dataIndex: 'requests' }, { title: 'Tokens', align: 'right', render: (_, r) => millions(r.tokens) }]} /></Card>}
      {data.people.length > 0 && <Card title="Use this month by staff"><DataTable opens={null} size="small" rowKey={(r) => r.name ?? '-'} dataSource={data.people} pagination={false} columns={[{ title: 'Staff', render: (_, r) => <strong>{r.name ?? 'Former user'}</strong> }, { title: 'Requests', align: 'right', dataIndex: 'requests' }, { title: 'Tokens', align: 'right', render: (_, r) => millions(r.tokens) }]} /></Card>}
    </div>
  );
}

/** The buttons in forms and each kind of draft prepared ahead, apart from the chat. */
function InScreens() {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useAiSettings(); const [busy, setBusy] = useState(false); if (!q.data) return null; const d = q.data;
  const save = async (v: { buttons: boolean; drafts: string[] }) => { setBusy(true); try { await act('save_ai_settings', v); await client.invalidateQueries({ queryKey: ['assistant'] }); void message.success('Settings saved'); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return (
    <Card title="AI in screens" className="ss-gap-bottom"><Form layout="vertical" requiredMark={false} onFinish={(v) => void save(v)} initialValues={{ buttons: d.buttons, drafts: d.kinds.map((k) => k.key).filter((k) => d.drafts[k]) }}>
      <Form.Item name="buttons" label="Write with AI" valuePropName="checked"><Switch checkedChildren="On" unCheckedChildren="Off" /></Form.Item>
      <Form.Item name="drafts" label="Drafts prepared ahead"><Checkbox.Group className="as-roles" options={d.kinds.map((k) => ({ value: k.key, label: k.label }))} /></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Save</Button>
    </Form></Card>
  );
}

function ActivityTab() {
  const [page, setPage] = useState(1); const [days, setDays] = useState(30); const [user, setUser] = useState<string | null>(null);
  const { data, error, refetch, isPending } = useQuery({ queryKey: ['assistant', 'activity', page, days, user], queryFn: () => act<{ runs: Run[]; total: number }>('get_assistant_activity', { page, days, user_id: user }) });
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />;
  return (
    <>
      <div className="as-filters"><UserInput value={user ?? undefined} onChange={(v) => { setUser((v as string) ?? null); setPage(1); }} placeholder="Staff" /><Select value={days} aria-label="Period" onChange={(v) => { setDays(v); setPage(1); }} options={[{ value: 7, label: 'Last 7 days' }, { value: 30, label: 'Last 30 days' }, { value: 90, label: 'Last 90 days' }, { value: 365, label: 'Last year' }]} /></div>
      <DataTable<Run>
        opens={null} rowKey="id" size="middle" loading={isPending} dataSource={data?.runs ?? []} locale={{ emptyText: 'No assistant activity' }} pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
        expandable={{ rowExpandable: (r) => r.steps.length > 0, expandedRowRender: (r) => <ul className="as-steps">{r.steps.map((s, i) => <li key={i}><span>{s.title}</span>{s.effect === 'final' && <Tag>Needs confirmation</Tag>}{s.status !== 'done' && <Tag color={STEP[s.status]?.color}>{STEP[s.status]?.label ?? s.status}</Tag>}</li>)}</ul> }}
        columns={[{ title: 'Staff', render: (_, r) => <strong>{r.person ?? 'Former user'}</strong> }, { title: 'Time', render: (_, r) => formatDateTime(r.started_at) }, { title: 'Used for', dataIndex: 'used_for' }, { title: 'Result', render: (_, r) => <Tag color={RUN[r.status]?.color} variant="filled">{RUN[r.status]?.label ?? r.status}</Tag> }, { title: 'Changes', align: 'right', render: (_, r) => r.steps.filter((s) => s.effect !== 'read' && s.status === 'done').length || '' }, { title: 'Steps', align: 'right', render: (_, r) => r.steps.length || '' }, { title: 'Model', dataIndex: 'model' }]}
      />
    </>
  );
}
