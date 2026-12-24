// The part of an agency's own domain that SupportSync does: the records from the email provider, and the web server for its website address.
import { Checkbox, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Section, Status } from '../../ui/Page';
import { Problem } from '../bits';
import { useSave } from '../useSave';

interface Records { dkimHost?: string | null; dkimValue?: string | null; bounceHost?: string | null; bounceTarget?: string | null; spfInclude?: string | null; webTarget?: string | null }
export interface AgencyDomain { id: string; kind: 'email' | 'website'; domain: string; mailbox: string | null; records: Records; ready_at: string | null; ready_by: string | null; is_on: boolean; healthy: boolean; checks: Array<{ key: string; label: string; state: string | null; optional?: boolean }> }
const stands = (d: AgencyDomain): [string, 'good' | 'warn' | 'bad' | 'none'] => (d.is_on ? (d.healthy ? ['On', 'good'] : ['Wrong records', 'bad']) : d.ready_at ? ['Set up, off', 'none'] : ['To set up', 'warn']);

export function AgencyDomains({ id, manage, domains }: { id: string; manage: boolean; domains: AgencyDomain[] }) {
  const [open, setOpen] = useState<AgencyDomain | null>(null); const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm<Records & { ready: boolean }>(); const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
  if (!domains.length) return null;
  return (
    <Section title="Own domains">
      <DataTable<AgencyDomain> rowKey="id" size="small" pagination={false} opens={manage ? { run: (d) => { clear(); setOpen(d); } } : null} cards={['State', 'Set up']} dataSource={domains} columns={[
        { title: 'Domain', render: (_, d) => <strong>{d.mailbox ? `${d.mailbox}@${d.domain}` : d.domain}</strong> }, { title: 'Used for', render: (_, d) => (d.kind === 'email' ? 'Emails' : 'Member website') },
        { title: 'State', render: (_, d) => { const [word, tone] = stands(d); return <Status tone={tone}>{word}</Status>; } }, { title: 'Records to correct', render: (_, d) => d.checks.filter((c) => c.state && c.state !== 'ok' && !c.optional).map((c) => c.label).join(', ') },
        { title: 'Set up', render: (_, d) => (d.ready_at ? `${d.ready_by}, ${formatDateTime(d.ready_at)}` : '') },
      ]} />
      {open && <Modal open title={open.domain} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(null)}>
        <Problem error={problem} />
        <Form form={form} layout="vertical" initialValues={{ ...open.records, ready: Boolean(open.ready_at) }} onFinish={async (v) => { if (await save(`/api/console/agencies/${id}/sending/domains/${open.id}`, 'PUT', v, 'Domain saved')) setOpen(null); }}>
          {open.kind === 'email' ? <>
            <Form.Item name="dkimHost" label="DKIM host" rules={need('DKIM host')}><Input spellCheck={false} maxLength={300} /></Form.Item>
            <Form.Item name="dkimValue" label="DKIM value" rules={need('DKIM value')}><Input.TextArea spellCheck={false} autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item>
            <Form.Item name="bounceHost" label="Bounce host (CNAME)" rules={need('Bounce host')}><Input spellCheck={false} maxLength={300} /></Form.Item>
            <Form.Item name="bounceTarget" label="Bounce value (CNAME)" rules={need('Bounce value')}><Input spellCheck={false} maxLength={300} /></Form.Item>
            <Form.Item name="spfInclude" label="SPF include (optional)" extra="Only if the provider asks for it."><Input spellCheck={false} maxLength={300} /></Form.Item>
          </> : <Form.Item name="webTarget" label="Points to (CNAME)" rules={need('Points to')}><Input spellCheck={false} maxLength={300} /></Form.Item>}
          <Form.Item name="ready" valuePropName="checked"><Checkbox>{open.kind === 'email' ? 'Added at the email provider' : 'Added to the web server'}</Checkbox></Form.Item>
        </Form>
      </Modal>}
    </Section>
  );
}
