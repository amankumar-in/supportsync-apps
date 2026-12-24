// Incidents: opened, updated and resolved with what the agencies and the public were told. Precedent: Atlassian Statuspage.
import { Alert, Button, Checkbox, Col, Drawer, Form, Input, Modal, Radio, Row, Select, Space, Tabs, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import type { AlertRow } from './HealthPage';
import { DrillsTab, MaintenanceTab } from './ServiceLevels';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

interface Incident { id: string; number: string; title: string; severity: number; state: string; component: string; everyone: boolean; names: string[]; public: boolean; owner: string | null; started_at: string; resolved_at: string | null; cause: string | null; follow_up: string | null; privacy_answer: string | null; privacy_by_name: string | null; updates: Array<{ at: string; by_name: string; state: string; text: string; told: number }> }
interface Data { incidents: Incident[]; components: Record<string, string>; severities: Record<string, string>; states: Record<string, string>; agencies: Array<{ value: string; label: string }> }
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }]; const COLOR: Record<number, string> = { 1: 'red', 2: 'gold', 3: 'blue' }; const options = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const useIncidents = () => useConsole<Data>(['incidents'], '/api/console/incidents');
export function IncidentsPage() {
  const query = useIncidents(); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const [open, setOpen] = useState<string | null>(null); const [make, setMake] = useState(false); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'incidents';
  return (
    <Page>
      <PageHead title="Incidents" actions={<Space><Button href="/status" target="_blank">Status page</Button>{may && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setMake(true)}>New incident</Button>}</Space>} />
      <Tabs activeKey={tab} onChange={(t) => setParams(t === 'incidents' ? {} : { tab: t }, { replace: true })} items={[{ key: 'incidents', label: 'Incidents', children: <QueryState query={query}>{(d) => { const one = d.incidents.find((i) => i.id === open); return <>
        <DataTable<Incident> cards={['State', 'Severity', 'Started', 'Resolved', 'Part']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (i) => setOpen(i.id) }} dataSource={d.incidents} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No incidents' }} columns={[{ title: 'Incident', render: (_, i) => <><strong>{i.title}</strong><div><Typography.Text type="secondary">{i.number}</Typography.Text></div></> }, { title: 'Severity', render: (_, i) => <Tag tone={toneOf(COLOR[i.severity])}>{d.severities[i.severity]}</Tag> }, { title: 'State', render: (_, i) => d.states[i.state] }, { title: 'Part', render: (_, i) => d.components[i.component] }, { title: 'Agencies', render: (_, i) => (i.everyone ? 'All' : i.names.length > 2 ? `${i.names.length} agencies` : i.names.join(', ')) }, { title: 'Started', render: (_, i) => formatDateTime(i.started_at) }, { title: 'Resolved', render: (_, i) => formatDateTime(i.resolved_at) }, { title: 'Owner', dataIndex: 'owner' }]} />
        {one && <IncidentDrawer i={one} d={d} may={may} onClose={() => setOpen(null)} />}{make && <IncidentDialog onClose={() => setMake(false)} />}
      </>; }}</QueryState> }, { key: 'maintenance', label: 'Maintenance', children: <MaintenanceTab /> }, { key: 'drills', label: 'Restore drills', children: <DrillsTab /> }]} />
    </Page>
  );
}
export function IncidentDialog({ alert, onClose }: { alert?: AlertRow; onClose: () => void }) {
  const d = useIncidents().data; const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const who = Form.useWatch('who', form) as string | undefined;
  const submit = async (v: Record<string, unknown>) => { const { who: w, ...rest } = v; if (await save('/api/console/incidents', 'POST', { ...rest, everyone: w === 'all', agencies: w === 'all' ? [] : rest.agencies ?? [], alert_id: alert?.id ?? null }, 'Incident opened')) onClose(); };
  return <Modal open title="New incident" okText="Open and notify" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={620} destroyOnHidden><Problem error={problem} />{d && <Form form={form} layout="vertical" initialValues={{ title: alert?.title, severity: alert?.severity ?? 2, who: alert?.agency_id ? 'some' : 'all', agencies: alert?.agency_id ? [alert.agency_id] : [], component: 'app', public: !alert?.agency_id }} onFinish={(v) => void submit(v)}>
    <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={200} /></Form.Item><Row gutter={16}><Col span={12}><Form.Item name="severity" label="Severity" required><Select options={options(d.severities).map((o) => ({ ...o, value: Number(o.value) }))} /></Form.Item></Col><Col span={12}><Form.Item name="component" label="Part" required><Select options={options(d.components)} /></Form.Item></Col></Row>
    <Form.Item name="who" label="Affected" required><Radio.Group options={[{ value: 'all', label: 'All agencies' }, { value: 'some', label: 'Some agencies' }]} /></Form.Item>{who === 'some' && <Form.Item name="agencies" label="Agencies" rules={[{ required: true, message: 'Agencies are required.' }]}><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={d.agencies} /></Form.Item>}
    <Form.Item name="text" label="First update, sent to their administrators" rules={need('First update')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item><Form.Item name="public" valuePropName="checked"><Checkbox>Show on the public status page</Checkbox></Form.Item></Form>}</Modal>;
}
function IncidentDrawer({ i, d, may, onClose }: { i: Incident; d: Data; may: boolean; onClose: () => void }) {
  const { save, busy, problem, clear } = useSave(); const [ask, setAsk] = useState<'update' | 'privacy' | null>(null); const [form] = Form.useForm(); const state = Form.useWatch('state', form) as string | undefined; const open = (x: 'update' | 'privacy') => { clear(); form.resetFields(); setAsk(x); }; const done = i.state === 'resolved';
  const submit = async (v: Record<string, unknown>) => { if (await save(`/api/console/incidents/${i.id}/${ask === 'update' ? 'updates' : 'privacy'}`, 'POST', v, ask === 'update' ? 'Update added' : 'Answer recorded')) setAsk(null); };
  return (
    <Drawer open size={720} title={`${i.number} ${i.title}`} onClose={onClose} extra={may && !done && <Button type="primary" onClick={() => open('update')}>Add update</Button>}>
      <Space wrap className="ss-gap-bottom"><Tag tone={toneOf(COLOR[i.severity])}>{d.severities[i.severity]}</Tag><Tag tone="none">{d.states[i.state]}</Tag><Typography.Text>{d.components[i.component]}, {i.everyone ? 'all agencies' : i.names.join(', ')}</Typography.Text>{i.public && <Tag tone="none">Public</Tag>}</Space>
      {i.privacy_answer ? <Alert type={i.privacy_answer.startsWith('yes') ? 'error' : 'info'} showIcon className="ss-gap-bottom" title={`Personal information ${i.privacy_answer.startsWith('yes') ? 'affected' : 'not affected'}`} description={`${i.privacy_answer.replace(/^(yes|no): /, '')} (${i.privacy_by_name})`} /> : <Alert type="warning" showIcon className="ss-gap-bottom" title="Was personal information affected?" action={may && <Button size="small" onClick={() => open('privacy')}>Answer</Button>} />}
      {i.cause && <Typography.Paragraph><strong>Cause:</strong> {i.cause}</Typography.Paragraph>}{i.follow_up && <Typography.Paragraph><strong>Follow-up:</strong> {i.follow_up}</Typography.Paragraph>}
      <Timeline items={i.updates.map((u) => ({ content: <><strong>{d.states[u.state]}</strong> {u.text}<div><Typography.Text type="secondary">{formatDateTime(u.at)}, {u.by_name}{u.told > 0 && `, ${u.told} people told`}</Typography.Text></div></> }))} />
      <Modal open={ask !== null} title={ask === 'privacy' ? 'Personal information' : 'Update'} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsk(null)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" initialValues={{ state: i.state, tell: true, answer: 'no' }} onFinish={(v) => void submit(v)}>
        {ask === 'update' && <><Form.Item name="state" label="State" required><Select options={options(d.states)} /></Form.Item><Form.Item name="text" label="Update" rules={need('Update')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>{state === 'resolved' && <><Form.Item name="cause" label="Cause" rules={need('Cause')}><Input.TextArea rows={2} maxLength={2000} /></Form.Item><Form.Item name="follow_up" label="Follow-up"><Input.TextArea rows={2} maxLength={2000} /></Form.Item></>}<Form.Item name="tell" valuePropName="checked"><Checkbox>Tell the administrators of the affected agencies</Checkbox></Form.Item></>}
        {ask === 'privacy' && <><Form.Item name="answer" label="Was personal information affected?" required><Radio.Group options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes, agencies are told now' }]} /></Form.Item><Form.Item name="note" label="Explanation" rules={need('Explanation')}><Input.TextArea rows={2} maxLength={1000} /></Form.Item></>}
      </Form></Modal>
    </Drawer>
  );
}
