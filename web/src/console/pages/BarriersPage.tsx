// Reports from the accessibility page, each with an owner and a day to answer by, until it is fixed or closed (NFR-022). Precedent: the issue list of Linear: open first, the oldest date on top.
import { Alert, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select, Space, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Facts, Page, Section, Status as Tag } from '../../ui/Page';
import { DayInput } from '../DayInput';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import '../../styles/accessibility.css';

interface Barrier { id: string; number: string; from: string; agency: string | null; page: string | null; lang: string; doing: string; problem: string; uses: string[]; stops: boolean; state: 'new' | 'working' | 'fixed' | 'closed'; state_name: string; owner_id: string | null; owner: string | null; due_on: string; overdue: boolean; answer: string | null; created_at: string; events: Array<{ at: string; by_name: string; what: string; note: string | null }> }
interface Data { barriers: Barrier[]; states: Record<string, string>; settings: { days: number; owner_id: string | null }; owners: Array<{ value: string; label: string }> }
const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const TONE = { new: 'info', working: 'info', fixed: 'good', closed: 'none' } as const;

export function BarriersPage() {
  const query = useConsole<Data>(['accessibility'], '/api/console/accessibility'); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const [open, setOpen] = useState<string | null>(null); const [setup, setSetup] = useState(false); const [past, setPast] = useState(false);
  return (
    <Page>
      <PageHead title="Accessibility reports" actions={<Space><Button href="/accessibility" target="_blank">Accessibility page</Button>{may && <Button onClick={() => setSetup(true)}>Settings</Button>}</Space>} />
      <QueryState query={query}>{(d) => { const one = d.barriers.find((b) => b.id === open); const rows = d.barriers.filter((b) => past || b.state === 'new' || b.state === 'working'); return <>
        <Checkbox checked={past} onChange={(e) => setPast(e.target.checked)} className="ss-gap-bottom">Show finished reports</Checkbox>
        <DataTable<Barrier> cards={['State', 'Answer by', 'Owner', 'Came from']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (b) => setOpen(b.id) }} dataSource={rows} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No accessibility reports' }} columns={[
          { title: 'Report', render: (_, b) => <><strong>{b.doing}</strong><div><Typography.Text type="secondary">{b.number}</Typography.Text></div></> }, { title: 'State', render: (_, b) => <Tag tone={TONE[b.state]}>{b.state_name}</Tag> },
          { title: 'Answer by', render: (_, b) => <Space>{formatDate(b.due_on)}{b.overdue && <Tag tone="bad">Overdue</Tag>}</Space> }, { title: 'Owner', render: (_, b) => b.owner ?? 'Nobody' }, { title: 'Uses', render: (_, b) => b.uses.join(', ') }, { title: 'Came from', dataIndex: 'from' }, { title: 'Sent', render: (_, b) => formatDate(b.created_at) }]} />
        {one && <Work key={one.id + one.events.length} b={one} d={d} may={may} onClose={() => setOpen(null)} />}{setup && <Setup d={d} onClose={() => setSetup(false)} />}
      </>; }}</QueryState>
    </Page>
  );
}
function Work({ b, d, may, onClose }: { b: Barrier; d: Data; may: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const state = Form.useWatch('state', form) as string | undefined; const due = Form.useWatch('due_on', form) as string | undefined; const ends = state === 'fixed' || state === 'closed';
  return (
    <Drawer open size={640} className="ss-form-drawer" title={`${b.number} ${b.doing}`} onClose={onClose} footer={may ? <div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></div> : null}>
      {b.stops && <Alert type="warning" showIcon className="ss-gap-bottom" title="The person could not finish because of this" />}
      <Typography.Paragraph className="acc-words">{b.problem}</Typography.Paragraph>
      <Facts items={[['Page', b.page ?? 'Not given'], ['Uses', b.uses.join(', ') || 'Not given'], ['Came from', b.agency ? `${b.from}, ${b.agency}` : b.from], ['Language', b.lang === 'es' ? 'Spanish' : 'English'], ['Sent', formatDateTime(b.created_at)]]} />
      {may && <Form form={form} layout="vertical" className="ss-gap-top" initialValues={{ state: b.state, owner_id: b.owner_id ?? undefined, due_on: b.due_on, answer: b.answer }} onFinish={(v: Record<string, unknown>) => void save(`/api/console/accessibility/${b.id}`, 'POST', v, 'Report saved')}>
        <Problem error={problem} />
        <Form.Item name="state" label="State" required><Select options={Object.entries(d.states).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="owner_id" label="Owner" rules={need('Owner')}><Select showSearch={{ optionFilterProp: 'label' }} options={d.owners} /></Form.Item>
        <Form.Item name="due_on" label="Answer by" rules={need('Answer by')}><DayInput /></Form.Item>
        <Form.Item name="answer" label="Answer" extra={`The person who sent the report reads this${b.lang === 'es' ? ', in Spanish' : ''}.`} rules={ends ? need('Answer') : []}><Input.TextArea autoSize={{ minRows: 3, maxRows: 12 }} maxLength={3000} /></Form.Item>
        <Form.Item name="note" label="Note" extra="Only Operators read this." rules={due !== undefined && due !== b.due_on ? need('Note') : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
      </Form>}
      <Section title="History"><Timeline items={b.events.map((e) => ({ content: <>{e.what}{e.note && <div>{e.note}</div>}<div><Typography.Text type="secondary">{formatDateTime(e.at)}, {e.by_name}</Typography.Text></div></> }))} /></Section>
    </Drawer>
  );
}
function Setup({ d, onClose }: { d: Data; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="Accessibility reports" okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" initialValues={d.settings} onFinish={(v: Record<string, unknown>) => void save('/api/console/accessibility/settings', 'PUT', v, 'Settings saved').then((r) => { if (r) onClose(); })}>
    <Form.Item name="owner_id" label="New reports go to"><Select allowClear placeholder="First administrator of the console" showSearch={{ optionFilterProp: 'label' }} options={d.owners} /></Form.Item>
    <Form.Item name="days" label="Days to answer" rules={need('Days to answer')}><InputNumber min={1} max={90} precision={0} /></Form.Item></Form></Modal>;
}
