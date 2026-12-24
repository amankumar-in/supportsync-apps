// Whether anything may leave for a payer, a plan or a registry, and which health plan each payer stands for. Off until the owner's written go-ahead.
import { Button, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { Section, Status } from '../../ui/Page';
import { DataTable } from '../../platform/DataTable';
import { useConsole, type ConsoleOption } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { AgencyDomains, type AgencyDomain } from './AgencyDomains';

interface Gate { key: string; name: string; open: boolean; evidence: string | null; needs: string | null }
interface Sending { gates: Gate[]; goAhead: { reference: string; by: string; at: string } | null; plans: ConsoleOption[]; payers: Array<{ id: string; name: string; type: string | null; plan: string | null; chosen: boolean }>; domains: AgencyDomain[] }
export function SendingTab({ id, manage }: { id: string; manage: boolean }) {
  const query = useConsole<Sending>(['agency', id, 'sending'], `/api/console/agencies/${id}/sending`); const { save, busy, problem, clear } = useSave(); const [open, setOpen] = useState(false); const [form] = Form.useForm();
  return (
    <QueryState query={query}>{(s) => <>
      {!open && <Problem error={problem} />}
      <Section title={<>Real sending <Status tone={s.goAhead ? 'good' : 'none'}>{s.goAhead ? 'Allowed' : 'Off'}</Status></>} extra={manage && <Button size="small" danger={Boolean(s.goAhead)} onClick={() => { clear(); setOpen(true); }}>{s.goAhead ? 'Stop sending' : 'Record approval'}</Button>}>{s.goAhead ? `${s.goAhead.reference}, recorded by ${s.goAhead.by}, ${formatDateTime(s.goAhead.at)}` : 'No written go-ahead on file'}</Section>
      <AgencyDomains id={id} manage={manage} domains={s.domains} />
      <Section title="Compliance gates">
        <DataTable<Gate> rowKey="key" size="small" pagination={false} opens={null} cards={['State', 'Evidence']} dataSource={s.gates} columns={[{ title: 'Gate', render: (_, g) => <strong>{g.name}</strong> }, { title: 'State', render: (_, g) => <Status tone={g.open ? 'good' : 'none'}>{g.open ? 'Open' : 'Closed'}</Status> }, { title: 'Evidence', render: (_, g) => g.evidence ?? (g.needs ? `Needs: ${g.needs}` : '') }]} />
      </Section>
      <DataTable<Sending['payers'][number]> rowKey="id" size="small" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={null} dataSource={s.payers} locale={{ emptyText: 'No payers' }} columns={[{ title: 'Payer', render: (_, p) => <strong>{p.name}</strong> }, { title: 'Health plan', width: 340, render: (_, p) => <Select className="ss-full" allowClear disabled={!manage || busy} showSearch={{ optionFilterProp: 'label' }} placeholder="Not set up for electronic sending" aria-label={`Health plan of ${p.name}`} value={p.plan ?? undefined} onChange={(v) => void save(`/api/console/agencies/${id}/sending/payers/${p.id}`, 'PUT', { plan: v ?? null }, 'Payer saved')} options={[...s.plans, { value: 'other', label: 'Other payer, may be sent to' }]} /> }]} />
      <Modal open={open} title={s.goAhead ? 'Stop real sending' : 'Record approval'} okText={s.goAhead ? 'Stop' : 'Record'} okButtonProps={{ danger: Boolean(s.goAhead) }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(false)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/agencies/${id}/sending/go-ahead`, 'PUT', { on: !s.goAhead, ...v }, s.goAhead ? 'Sending stopped' : 'Approval recorded')) setOpen(false); }}>{s.goAhead ? <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={500} /></Form.Item> : <Form.Item name="reference" label="Reference of the owner’s written go-ahead" rules={[{ required: true, whitespace: true, message: 'Reference is required.' }]}><Input maxLength={200} /></Form.Item>}</Form></Modal>
    </>}</QueryState>
  );
}
