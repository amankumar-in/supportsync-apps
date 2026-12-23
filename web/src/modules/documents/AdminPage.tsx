// Admin, Documents: storage, sharing rules, Trash, file types, categories with their folders, tag colors, and what left
// the agency. Precedent: the Drive and Box admin consoles.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Progress, Select, Skeleton, Switch, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Facts, Head, Nothing, Page, Section } from '../../ui/Page';
import '../../styles/documents-files.css';
import { act, errorText, formatBytes, type DocumentSettings } from './api';

interface Category { value: string; label: string; required_fields: string[]; folders: Record<string, string> }
interface Setup {
  settings: { public_links: boolean; upload_links: boolean; trash_days: number; blocked_types: string[]; storage_warn_percent: number }; categories: Category[]; tags: Array<{ tag: string; color: string }>; types: string[];
  usage: { bytes: number; documents: number; trashed: number; versions: number; limitBytes: number | null; byCategory: Array<{ category: string | null; bytes: number; documents: number }> };
}
const DETAILS = [{ value: 'document_date', label: 'Document date' }, { value: 'expires_on', label: 'Expiration date' }, { value: 'member_id', label: 'Member' }, { value: 'description', label: 'Description' }];
const CHARTS = [{ key: 'member', label: 'Folder for members' }, { key: 'organization', label: 'Folder for organizations' }, { key: 'staff_profile', label: 'Folder for staff' }, { key: 'claim', label: 'Folder for claims' }];
const COLORS = ['blue', 'green', 'gold', 'orange', 'red', 'purple', 'cyan'].map((v) => ({ value: v, label: v === 'cyan' ? 'Teal' : v === 'gold' ? 'Yellow' : v.charAt(0).toUpperCase() + v.slice(1) }));

export function DocumentAdminPage() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'rules';
  const q = useQuery({ queryKey: ['documents', 'setup'], queryFn: () => act<Setup>('read_document_setup'), enabled: can('setup.customize') });
  const overview = useQuery({ queryKey: ['documents', 'overview'], queryFn: () => api<{ settings: DocumentSettings }>('/api/documents/overview'), enabled: can('setup.customize') && can('document.view') });
  const [editing, setEditing] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: ['documents'] });
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); void message.success(done); await reload(); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };

  if (!can('setup.customize')) return <Page><Head title="Documents" /><Nothing title="Your role can’t change document settings">An administrator can.</Nothing></Page>;
  if (q.isLoading) return <Page><Head title="Documents" /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (q.error || !q.data) return <Page><Head title="Documents" /><Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  const d = q.data;
  const limit = overview.data?.settings.storage_limit_gb ?? 0;
  const used = d.usage.limitBytes ? Math.round((d.usage.bytes / d.usage.limitBytes) * 100) : null;

  return (
    <Page>
      <Head title="Documents" />
      <Tabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={[
        { key: 'rules', label: 'Sharing and storage', children: (
          <Form key={JSON.stringify([d.settings, limit])} layout="vertical" requiredMark={false} className="dx-admin" initialValues={{ ...d.settings, storage_limit_gb: limit }} onFinish={(v: Setup['settings'] & { storage_limit_gb: number }) => void run(async () => {
            const { storage_limit_gb, ...rest } = v;
            await act('update_document_settings', rest);
            await api('/api/documents/settings', { method: 'PUT', json: { storage_limit_gb } });
          }, 'Settings saved')}>
            <Section title="Sharing">
              <Form.Item name="public_links" label="Links for anyone, for documents about no member" valuePropName="checked"><Switch /></Form.Item>
              <Form.Item name="upload_links" label="Upload links for outside people" valuePropName="checked"><Switch /></Form.Item>
            </Section>
            <Section title="Keeping and limits">
              <Form.Item name="trash_days" label="Days in Trash before permanent delete" rules={[{ required: true, message: 'Days in Trash is required.' }]}><InputNumber min={1} max={3650} /></Form.Item>
              <Form.Item name="blocked_types" label="Refused file types"><Select mode="multiple" options={d.types.map((t) => ({ value: t, label: `.${t}` }))} placeholder="None" /></Form.Item>
              <Form.Item name="storage_limit_gb" label="Storage limit (GB, 0 for none)"><InputNumber min={0} max={100000} /></Form.Item>
              <Form.Item name="storage_warn_percent" label="Warn at (% of the limit)"><InputNumber min={50} max={100} /></Form.Item>
            </Section>
            <Button type="primary" htmlType="submit" loading={busy}>Save settings</Button>
          </Form>
        ) },
        { key: 'categories', label: 'Categories and tags', children: (
          <>
            <DataTable<Category> opens={{ run: setEditing }} rowKey="value" dataSource={d.categories} pagination={false} cards={['Required details']} columns={[
              { title: 'Category', dataIndex: 'label', render: (v: string) => <b>{v}</b> },
              { title: 'Required details', render: (_, c) => c.required_fields.map((f) => DETAILS.find((x) => x.value === f)?.label).join(', ') },
              { title: 'Member folder', render: (_, c) => c.folders.member },
            ]} />
            <Section title="Tag colors">
              <Form layout="inline" className="dx-admin-row" onFinish={(v: { tag: string; color: string }) => void run(() => act('set_document_tag_color', v), 'Tag color saved')}>
                <Form.Item name="tag" label="Tag" rules={[{ required: true, whitespace: true, message: 'Tag is required.' }]}><Input maxLength={40} /></Form.Item>
                <Form.Item name="color" label="Color" rules={[{ required: true, message: 'Color is required.' }]}><Select className="dx-level-pick" options={COLORS} /></Form.Item>
                <Button htmlType="submit" loading={busy}>Save color</Button>
              </Form>
              <ul className="dx-people">
                {d.tags.map((t) => <li key={t.tag}><span><b>{t.tag}</b></span><span className="dx-level">{COLORS.find((c) => c.value === t.color)?.label}</span><Button onClick={() => void run(() => act('set_document_tag_color', { tag: t.tag, color: null }), 'Tag color removed')}>Remove</Button></li>)}
              </ul>
            </Section>
          </>
        ) },
        { key: 'usage', label: 'Usage', children: (
          <>
            {used !== null && <Progress percent={Math.min(100, used)} status={used >= d.settings.storage_warn_percent ? 'exception' : 'normal'} />}
            <Facts items={[['Used', `${formatBytes(d.usage.bytes)}${d.usage.limitBytes ? ` of ${formatBytes(d.usage.limitBytes)}` : ''}`], ['Documents', d.usage.documents.toLocaleString('en-US')], ['Versions', d.usage.versions.toLocaleString('en-US')], ['In trash', d.usage.trashed.toLocaleString('en-US')]]} />
            <DataTable opens={null} rowKey={(r) => r.category ?? 'none'} dataSource={d.usage.byCategory} pagination={false} columns={[
              { title: 'Category', render: (_, r) => <b>{d.categories.find((c) => c.value === r.category)?.label ?? 'No category'}</b> },
              { title: 'Documents', dataIndex: 'documents', align: 'right' },
              { title: 'Size', align: 'right', render: (_, r) => formatBytes(r.bytes) },
            ]} />
          </>
        ) },
        { key: 'reports', label: 'Outside sharing', children: <Report /> },
      ]} />
      {editing && (
        <Drawer open title={editing.label} onClose={() => setEditing(null)} destroyOnHidden>
          <Form layout="vertical" requiredMark={false} initialValues={{ required_fields: editing.required_fields, folders: editing.folders }} onFinish={(v: { required_fields: string[]; folders?: Record<string, string> }) => void run(() => act('set_document_category_rules', { category: editing.value, required_fields: v.required_fields ?? [], folders: Object.fromEntries(Object.entries(v.folders ?? {}).filter(([, name]) => name?.trim())) }), 'Category saved').then((ok) => { if (ok) setEditing(null); })}>
            <Form.Item name="required_fields" label="Required details"><Select mode="multiple" options={DETAILS} placeholder="None" /></Form.Item>
            {CHARTS.map((c) => <Form.Item key={c.key} name={['folders', c.key]} label={c.label}><Input maxLength={80} placeholder={editing.label} /></Form.Item>)}
            <div className="dx-row-end"><Button onClick={() => setEditing(null)}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Save category</Button></div>
          </Form>
        </Drawer>
      )}
    </Page>
  );
}

interface Outside {
  sends: Array<{ number: string; destination: string; route: string; sent_at: string; document: string | null; by_name: string | null; about_member: boolean }>;
  links: Array<{ id: string; kind: string; document: string | null; expires_at: string; opens: number; uploads: number; by_name: string | null; revoked_at: string | null }>;
  downloads: Array<{ at: string; user_name: string | null; record_label: string | null; summary: string | null; size: number | null }>;
  events: Array<{ at: string; user_name: string | null; record_label: string | null; summary: string }>;
}
function Report() {
  const [days, setDays] = useState(90);
  const q = useQuery({ queryKey: ['documents', 'outside', days], queryFn: () => act<Outside>('read_outside_sharing_report', { days }) });
  const { message } = App.useApp();
  const client = useQueryClient();
  if (q.isLoading) return <Skeleton active />;
  if (q.error || !q.data) return <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const r = q.data;
  const off = (id: string) => act('revoke_document_link', { link_id: id }).then(() => client.invalidateQueries({ queryKey: ['documents', 'outside'] }), (e: unknown) => void message.error(errorText(e)));
  return (
    <>
      <Select value={days} onChange={setDays} aria-label="Period" options={[30, 90, 365].map((n) => ({ value: n, label: `Last ${n} days` }))} />
      {r.events.length > 0 && (
        <Section title="Security events" count={r.events.length}>
          <DataTable opens={null} rowKey={(x) => `${x.at}-${x.record_label}`} dataSource={r.events} cards={['Event']} columns={[{ title: 'Date and time', render: (_, x) => formatDateTime(x.at) }, { title: 'Event', dataIndex: 'summary' }, { title: 'User', dataIndex: 'user_name' }]} />
        </Section>
      )}
      <Section title="Sends" count={r.sends.length}>
        {r.sends.length ? <DataTable pagination={false} opens={{ to: () => '/o/document_send' }} rowKey="number" dataSource={r.sends} cards={['Recipient', 'Sent']} columns={[{ title: 'Send', render: (_, x) => <b>{x.number}</b> }, { title: 'Document', dataIndex: 'document' }, { title: 'Recipient', dataIndex: 'destination' }, { title: 'Sent', render: (_, x) => formatDate(x.sent_at) }, { title: 'By', dataIndex: 'by_name' }]} /> : <p className="dx-quiet">No sends</p>}
      </Section>
      <Section title="Links" count={r.links.length}>
        {r.links.length ? <DataTable pagination={false} opens={null} rowKey="id" dataSource={r.links} cards={['Ends', 'Made by']} columns={[{ title: 'Link', render: (_, x) => <b>{x.kind === 'view' ? `Anyone: ${x.document ?? 'document'}` : 'Upload link'}</b> }, { title: 'Made by', dataIndex: 'by_name' }, { title: 'Used', align: 'right', render: (_, x) => x.opens + x.uploads }, { title: 'Ends', render: (_, x) => (x.revoked_at ? 'Turned off' : formatDate(x.expires_at)) }, { title: '', render: (_, x) => (x.revoked_at ? null : <Button onClick={() => void off(x.id)}>Turn off</Button>) }]} /> : <p className="dx-quiet">No links</p>}
      </Section>
      <Section title="Large downloads" count={r.downloads.length}>
        {r.downloads.length ? <DataTable pagination={false} opens={null} rowKey={(x) => `${x.at}-${x.record_label}`} dataSource={r.downloads} cards={['User', 'Date and time']} columns={[{ title: 'Document', render: (_, x) => <b>{x.record_label}</b> }, { title: 'User', dataIndex: 'user_name' }, { title: 'Date and time', render: (_, x) => formatDateTime(x.at) }, { title: 'Size', align: 'right', render: (_, x) => (x.size ? formatBytes(x.size) : null) }]} /> : <p className="dx-quiet">No large downloads</p>}
      </Section>
    </>
  );
}
