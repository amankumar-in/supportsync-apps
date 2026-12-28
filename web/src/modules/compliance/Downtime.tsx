// The downtime plan: what staff do when the system is down, whom they call, and the kit to print before it happens.
// Precedent: the downtime page of Epic's business continuity access, and the procedure pages of a hospital emergency operations plan.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError, download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Section, Status } from '../../ui/Page';
import { Ask } from '../programs/Ask';
import { Outages } from './Outages';

interface Kit { id: string; made_at: string; made_by_name: string; parts: string[]; pages: number; apart: Apart[] }
interface Apart { title: string; why: string }
interface Plan { steps: string; confirmed: boolean; contacts: Array<{ role: string; name: string; phone: string; email?: string | null }>; parts: Array<{ key: string; name: string; count: number | null }>; missing: Apart[]; kits: Kit[]; practice: { next_due: string; last_done_on: string | null } | null }

export function Downtime() {
  const [asking, setAsking] = useState<'steps' | 'kit' | null>(null);
  const q = useQuery({ queryKey: ['compliance', 'downtime'], queryFn: () => act<Plan>('show_downtime_kit', {}) }); const d = q.data;
  if (!d) return q.isError ? <p className="cp-quiet">{q.error instanceof ApiError ? q.error.message : 'The downtime plan could not be loaded.'}</p> : <Skeleton active />;
  const last = d.kits[0];
  return (
    <>
      <Section title="Downtime kit" extra={<Button type="primary" onClick={() => setAsking('kit')}>Print downtime kit</Button>}><p className="cp-quiet">{last ? `Last printed ${formatDate(last.made_at)} by ${last.made_by_name}` : 'No kit printed yet'}{d.practice && `. Next practice ${formatDate(d.practice.next_due)}`}</p></Section>
      <Section title="Procedure" extra={<>{!d.confirmed && <Status tone="warn">Not confirmed</Status>}<Button type="link" className="cp-flat" onClick={() => setAsking('steps')}>{d.confirmed ? 'Edit' : 'Review and confirm'}</Button></>}><ol className="cp-proc">{d.steps.split('\n').filter((line) => line.trim()).map((line, i) => <li key={i}>{line.replace(/^\s*\d+[.)]\s*/, '')}</li>)}</ol></Section>
      <Section title="Incident contacts" extra={<Link to="/admin/compliance">{d.contacts.length ? 'Edit in Compliance settings' : 'Add contacts'}</Link>}>
        <DataTable rowKey={(c) => `${c.role}${c.name}`} dataSource={d.contacts} opens={null} pagination={false} cards={['Name', 'Phone']} locale={{ emptyText: 'No contacts yet. Step 1 tells staff whom to call.' }} columns={[{ title: 'Role', render: (_, c) => <strong>{c.role}</strong> }, { title: 'Name', render: (_, c) => c.name }, { title: 'Phone', render: (_, c) => <a href={`tel:${c.phone}`}>{c.phone}</a> }, { title: 'Email', render: (_, c) => c.email }]} />
      </Section>
      <Section title="Printed kits">
        <DataTable<Kit> rowKey="id" dataSource={d.kits} opens={null} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Printed by', 'Pages']} locale={{ emptyText: 'No printed kits' }} columns={[
          { title: 'Printed', render: (_, k) => <strong>{formatDateTime(k.made_at)}</strong> }, { title: 'Printed by', dataIndex: 'made_by_name' }, { title: 'Contents', render: (_, k) => k.parts.map((p) => d.parts.find((x) => x.key === p)?.name ?? p).join(', ') }, { title: 'Pages', dataIndex: 'pages' }, { title: 'Print separately', render: (_, k) => k.apart.map((a) => a.title).join(', ') },
        ]} />
      </Section>
      <Outages />
      {asking === 'steps' && <Ask title="Downtime procedure" ok="Save procedure" done="Procedure saved" wide initial={{ steps: d.steps }} onClose={() => setAsking(null)} run={(v) => act('save_downtime_steps', { steps: v.steps })}>
        <Form.Item name="steps" label="What staff do, step by step" rules={[{ required: true, whitespace: true, message: 'Procedure is required.' }]}><Input.TextArea autoSize={{ minRows: 10, maxRows: 24 }} maxLength={6000} /></Form.Item>
      </Ask>}
      {asking === 'kit' && <PrintKit plan={d} onClose={() => setAsking(null)} />}
    </>
  );
}

function PrintKit({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const [form] = Form.useForm<{ parts: string[]; sheets: number }>(); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const parts = Form.useWatch('parts', form) ?? [];
  const print = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await download('/api/compliance/downtime-kit', { parts: v.parts ?? [], sheets: v.sheets ?? 10 }); void client.invalidateQueries({ queryKey: ['compliance', 'downtime'] }); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The kit could not be made. Try again.'); setBusy(false); }
  };
  return (
    <Modal open title="Print downtime kit" okText="Download PDF" onOk={() => void print()} okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ parts: plan.parts.filter((p) => p.count !== 0).map((p) => p.key), sheets: 10 }}>
        <Form.Item name="parts" label="Contents"><Checkbox.Group className="l-flex l-col l-g8" options={plan.parts.map((p) => ({ value: p.key, disabled: p.key === 'procedure' || p.count === 0, label: p.count === null ? p.name : `${p.name} (${p.count})` }))} /></Form.Item>
        {(parts.includes('log') || parts.includes('notes')) && <Form.Item name="sheets" label="Copies of the log sheet and the contact note" rules={[{ required: true, message: 'Copies is required.' }]}><InputNumber min={1} max={50} className="ss-full" /></Form.Item>}
        {parts.includes('due') && <p className="cp-quiet">The list of what is due names members. Keep the kit locked.</p>}
        {parts.includes('plan_forms') && plan.missing.length > 0 && <p className="cp-quiet">Not on file, print these separately: {plan.missing.map((m) => m.title).join(', ')}.</p>}
      </Form>
    </Modal>
  );
}
