// The register of outside services: who may touch members' information, where, and under which agreement. A service that is not approved here receives nothing of a real agency.
// Precedents: the subprocessor pages of Zoom and Twilio, and Vanta's vendor list (agreement and approval beside each vendor).
import { Button, Checkbox, Drawer, Form, Input, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Page, Section, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

type Choice = { value: string; label: string };
interface Service { id: string; service: string; provider: string; name: string; purpose: string; countries: string[]; region: string | null; in_california: boolean; data: string[]; baa_reference: string | null; baa_signed_on: string | null; baa_ends_on: string | null; no_training: boolean; keeps_nothing: boolean; terms: string | null; approved_at: string | null; approved_by_name: string | null; created_at: string }
interface Data { services: Choice[]; data: Choice[]; providers: Array<{ service: string; provider: string; name: string }>; processors: Service[] }
const must = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const LEARNS = ['media', 'speech', 'ai'];

export function ServicesPage() {
  const query = useConsole<Data>(['processors'], '/api/console/processors'); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const [open, setOpen] = useState<Service | 'new' | null>(null);
  return (
    <Page>
      <PageHead title="Outside services" actions={may && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add service</Button>} />
      <QueryState query={query}>{(d) => <>
        <DataTable<Service> rowKey="id" pagination={false} opens={{ run: setOpen }} dataSource={d.processors} cards={['Status', 'Service', 'Agreement']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No outside services' }} columns={[
          { title: 'Name', render: (_, s) => <><strong>{s.name}</strong><br /><Typography.Text type="secondary">{s.purpose}</Typography.Text></> }, { title: 'Service', render: (_, s) => d.services.find((x) => x.value === s.service)?.label },
          { title: 'Data', render: (_, s) => s.data.map((v) => d.data.find((x) => x.value === v)?.label).join(', ') }, { title: 'Region', render: (_, s) => [s.region, s.countries.join(', ')].filter(Boolean).join(', ') },
          { title: 'Agreement', render: (_, s) => (s.baa_signed_on ? `Signed ${formatDate(s.baa_signed_on)}` : 'Not on file') }, { title: 'Status', render: (_, s) => <Status tone={s.approved_at ? 'good' : 'warn'}>{s.approved_at ? 'Approved' : 'Not approved'}</Status> },
        ]} />
        {open && <ServiceDrawer key={open === 'new' ? 'new' : open.id} value={open === 'new' ? null : open} d={d} may={may} onClose={() => setOpen(null)} />}
      </>}</QueryState>
    </Page>
  );
}

function ServiceDrawer({ value, d, may, onClose }: { value: Service | null; d: Data; may: boolean; onClose: () => void }) {
  const [form] = Form.useForm(); const { save, busy, problem } = useSave(); const [removing, setRemoving] = useState(false); const [why] = Form.useForm(); const service = Form.useWatch('service', form) as string | undefined;
  const submit = async (v: Record<string, unknown>) => { if (await save('/api/console/processors', 'POST', { ...v, id: value?.id ?? null, countries: String(v.countries ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean) }, 'Service saved')) onClose(); };
  return (
    <Drawer open size={560} title={value?.name ?? 'Add service'} onClose={onClose} className="ss-form-drawer" extra={may && <Space>{value && <Button danger onClick={() => setRemoving(true)}>Remove</Button>}<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" disabled={!may} onFinish={(v) => void submit(v)} initialValues={{ ...value, countries: value?.countries.join(', ') ?? 'US', approved: Boolean(value?.approved_at), data: value?.data ?? [] }}>
        <Form.Item name="service" label="Service" rules={must('Service')}><Select options={d.services} onChange={() => form.setFieldValue('provider', undefined)} /></Form.Item>
        <Form.Item name="provider" label="Key in the product" rules={must('Key in the product')} extra={d.providers.filter((p) => p.service === service).map((p) => p.provider).join(', ') || undefined}><Input maxLength={60} /></Form.Item>
        <Form.Item name="name" label="Name" rules={must('Name')}><Input maxLength={160} /></Form.Item>
        <Form.Item name="purpose" label="Purpose" rules={must('Purpose')}><Input.TextArea rows={2} maxLength={400} /></Form.Item>
        <Form.Item name="data" label="Data"><Checkbox.Group className="pc-modules" options={d.data} /></Form.Item>
        <Form.Item name="countries" label="Countries" rules={must('Countries')}><Input maxLength={60} /></Form.Item>
        <Form.Item name="region" label="Hosting region"><Input maxLength={120} /></Form.Item>
        <Form.Item name="in_california" valuePropName="checked"><Checkbox>Keeps and processes everything in California</Checkbox></Form.Item>
        <Form.Item name="baa_reference" label="Agreement reference"><Input maxLength={200} /></Form.Item>
        <Form.Item name="baa_signed_on" label="Agreement signed"><DayInput /></Form.Item><Form.Item name="baa_ends_on" label="Agreement ends"><DayInput /></Form.Item>
        <Form.Item name="terms" label="Contract terms"><Input.TextArea rows={3} maxLength={2000} placeholder="How long data is kept, and how it is deleted" /></Form.Item>
        {LEARNS.includes(service ?? '') && <Form.Item name="no_training" valuePropName="checked"><Checkbox>The contract forbids training on members’ information</Checkbox></Form.Item>}
        {['ai', 'speech'].includes(service ?? '') && <Form.Item name="keeps_nothing" valuePropName="checked"><Checkbox>The service keeps nothing once it has answered</Checkbox></Form.Item>}
        <Form.Item name="approved" valuePropName="checked"><Checkbox>Approved for members’ information</Checkbox></Form.Item>
        {value?.approved_at && <Typography.Text type="secondary">Approved by {value.approved_by_name}, {formatDateTime(value.approved_at)}</Typography.Text>}
      </Form>
      {removing && <Modal open title={`Remove ${value!.name}?`} okText="Remove" okButtonProps={{ danger: true, loading: busy }} onOk={() => why.submit()} onCancel={() => setRemoving(false)}>
        <Form form={why} layout="vertical" onFinish={(v) => void save(`/api/console/processors/${value!.id}/remove`, 'POST', v, 'Service removed').then((ok) => { if (ok) onClose(); })}><Form.Item name="reason" label="Reason" rules={must('Reason')}><Input.TextArea rows={2} maxLength={300} /></Form.Item></Form>
      </Modal>}
    </Drawer>
  );
}

interface Difference { attached_on: string; compared_at: string; compared_by_name: string; added: string[]; gone: string[] }
/** On an agency's page: the list of services in its agreement, beside the register. */
export function ServiceList({ id, manage }: { id: string; manage: boolean }) {
  const query = useConsole<{ list: Difference | null }>(['agency', id, 'services'], `/api/console/agencies/${id}/services`); const { save, busy, problem } = useSave(); const [asking, setAsking] = useState(false); const [form] = Form.useForm(); const l = query.data?.list;
  const send = (json: object, done: string) => save(`/api/console/agencies/${id}/services`, 'POST', json, done); const differs = Boolean(l && (l.added.length || l.gone.length));
  return (
    <Section title="Outside services in the agreement" extra={manage && <Space>{l && !differs && <Button size="small" loading={busy} onClick={() => void send({ attached_on: null }, 'Comparison recorded')}>Mark as compared</Button>}<Button data-saves size="small" onClick={() => setAsking(true)}>Record new list</Button></Space>}>
      <Problem error={!asking && problem} />
      {!query.data ? null : !l ? <Typography.Text type="secondary">Not recorded</Typography.Text> : <>
        <p>Attached {formatDate(l.attached_on)}. Last compared {formatDateTime(l.compared_at)} by {l.compared_by_name}.</p>
        {l.added.length > 0 && <p><Status tone="warn">Not in the agreement</Status> {l.added.join(', ')}</p>}{l.gone.length > 0 && <p><Status tone="warn">No longer approved</Status> {l.gone.join(', ')}</p>}
      </>}
      {asking && <Modal open title="Record new list" okText="Save" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={() => setAsking(false)}>
        <Problem error={problem} />
        <Form form={form} layout="vertical" onFinish={(v) => void send(v, 'List recorded').then((ok) => { if (ok) setAsking(false); })}><Form.Item name="attached_on" label="Attached to the agreement on" extra="Records the services approved today." rules={must('Date')}><DayInput /></Form.Item></Form>
      </Modal>}
    </Section>
  );
}
