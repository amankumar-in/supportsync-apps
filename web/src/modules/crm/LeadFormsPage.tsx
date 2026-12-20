import { CopyOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Drawer, Empty, Form, Input, Space, Switch, Table, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput, UserInput } from '../../platform/FieldInput';

interface LeadForm { id: string; name: string; token: string; active: boolean; submissions: number; created_at: string; config: { heading?: string; intro?: string; thanks?: string; fields?: string[]; ownerId?: string | null; campaignId?: string | null; consentText?: string } }
const FIELD_CHOICES = [['last_name', 'Last name'], ['company', 'Organization'], ['phone', 'Phone'], ['email', 'Email'], ['preferred_contact', 'Preferred way to be contacted'], ['best_time', 'Best time to reach'], ['language', 'Language'], ['interests', 'What they are interested in'], ['need', 'What they need (free text)'], ['date_of_birth', 'Date of birth'], ['zip', 'ZIP code'], ['county', 'County']] as const;

export function LeadFormsPage() {
  const { can } = useMeta();
  const { message } = App.useApp();
  const client = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['lead-forms'], queryFn: () => api<{ forms: LeadForm[] }>('/api/crm/lead-forms') });
  const [editing, setEditing] = useState<LeadForm | 'new' | null>(null);
  const [form] = Form.useForm();
  const manage = can('setup.customize');
  const link = (token: string) => `${location.origin}/f/${token}`;
  const reload = () => client.invalidateQueries({ queryKey: ['lead-forms'] });
  const open = (item: LeadForm | 'new') => {
    setEditing(item);
    form.resetFields();
    form.setFieldsValue(item === 'new' ? { name: '', heading: 'Ask about our services', intro: 'Tell us how to reach you and someone from our team will call you back.', thanks: 'Thank you. We will contact you soon.', fields: ['last_name', 'phone', 'email', 'interests', 'need'], consentText: 'I agree to be contacted about services.' } : { name: item.name, ...item.config });
  };
  const save = async (values: Record<string, unknown>) => {
    const { name, ...config } = values;
    try {
      if (editing === 'new') await api('/api/crm/lead-forms', { json: { name, config } });
      else if (editing) await api(`/api/crm/lead-forms/${editing.id}`, { method: 'PATCH', json: { name, config } });
      setEditing(null);
      await reload();
      message.success('Form saved');
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const copy = async (text: string, what: string) => { await navigator.clipboard.writeText(text); message.success(`${what} copied`); };

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Lead capture forms</Typography.Title><Typography.Text type="secondary">Public forms you can link from your website, a flyer’s QR code or an email. Each submission becomes a new lead.</Typography.Text></div>
        {manage && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New form</Button>}
      </header>
      <Card>
        <Table<LeadForm> rowKey="id" loading={isLoading} dataSource={data?.forms ?? []} pagination={false} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No forms yet">{manage && <Button type="primary" onClick={() => open('new')}>Create the first form</Button>}</Empty> }}
          columns={[
            { title: 'Form', dataIndex: 'name', render: (name: string, row) => (manage ? <Button type="link" onClick={() => open(row)}>{name}</Button> : name) },
            { title: 'Leads received', dataIndex: 'submissions', align: 'right' },
            { title: 'Created', dataIndex: 'created_at', render: (v: string) => formatDate(v) },
            { title: 'Accepting answers', dataIndex: 'active', render: (active: boolean, row) => <Switch checked={active} disabled={!manage} onChange={async (next) => { await api(`/api/crm/lead-forms/${row.id}`, { method: 'PATCH', json: { active: next } }); await reload(); }} /> },
            { title: 'Share', render: (_, row) => <Space wrap><Button size="small" icon={<CopyOutlined />} onClick={() => void copy(link(row.token), 'Link')}>Copy link</Button><Button size="small" onClick={() => void copy(`<iframe src="${link(row.token)}" title="${row.name}" width="100%" height="760" loading="lazy"></iframe>`, 'Code')}>Copy code for a website</Button><a href={link(row.token)} target="_blank" rel="noreferrer">Preview</a></Space> },
          ]}
        />
      </Card>
      <Drawer title={editing === 'new' ? 'New lead form' : 'Edit lead form'} open={Boolean(editing)} onClose={() => setEditing(null)} size="large" extra={<Button type="primary" onClick={() => form.submit()}>Save</Button>} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
          <Form.Item name="name" label="Form name (only your staff see this)" rules={[{ required: true, message: 'Give the form a name.' }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="heading" label="Heading"><Input maxLength={120} /></Form.Item>
          <Form.Item name="intro" label="Introduction"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={600} /></Form.Item>
          <Form.Item name="fields" label="Questions to ask" extra="First name is always asked. A phone number or an email is always required."><Checkbox.Group options={FIELD_CHOICES.map(([value, label]) => ({ value, label }))} className="ss-check-column" /></Form.Item>
          <Form.Item name="consentText" label="Consent checkbox text" extra="People must tick this before sending."><Input.TextArea autoSize maxLength={600} /></Form.Item>
          <Form.Item name="thanks" label="Message after sending"><Input.TextArea autoSize maxLength={400} /></Form.Item>
          <Form.Item name="ownerId" label="New leads are assigned to" extra="Leave empty to assign them to the person who created the form."><UserInput /></Form.Item>
          <Form.Item name="campaignId" label="Link new leads to a campaign"><LookupInput object="campaign" /></Form.Item>
        </Form>
      </Drawer>
    </div>
  );
}
