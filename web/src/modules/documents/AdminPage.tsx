// Admin, Documents: storage, sharing rules, Trash, file types, categories with their folders, tag colors, and what left
// the agency. Precedent: the Drive and Box admin consoles.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select, Skeleton, Switch, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Head, Nothing, Page, Section, Sums } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { ViewSwitch } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { UserInput } from '../../platform/FieldInput';
import { ListInput } from '../../platform/ListInput';
import { FormPanel } from '../programs/FormPanel';
import '../../styles/documents-files.css';
import { act, errorText, formatBytes } from './api';
import { CopyAccess, Scanners, StoppedFiles } from './Arrivals';
import { AskAdmin } from '../../platform/denied';

interface Category { value: string; label: string; required_fields: string[]; folders: Record<string, string>; access: Array<{ type: 'role' | 'team' | 'user'; id: string; name: string }> }
interface CategoryForm { required_fields?: string[]; folders?: Record<string, string>; role?: string[] | null; team?: string[]; user?: string[] }
const WHO = ['role', 'team', 'user'] as const;
const idsOf = (c: Category, type: string) => c.access.filter((a) => a.type === type).map((a) => a.id);
interface Setup {
  settings: { public_links: boolean; guest_links: boolean; share_domains: string[]; upload_links: boolean; trash_days: number; blocked_types: string[]; max_file_mb: number; storage_warn_percent: number }; categories: Category[]; tags: Array<{ tag: string; color: string }>; types: string[];
  usage: { bytes: number; documents: number; trashed: number; versions: number; limitBytes: number | null; byCategory: Array<{ category: string | null; bytes: number; documents: number }> };
}
const DETAILS = [{ value: 'document_date', label: 'Document date' }, { value: 'expires_on', label: 'Expiration date' }, { value: 'member_id', label: 'Member' }, { value: 'description', label: 'Description' }];
const CHARTS = [{ key: 'member', label: 'Folder for members' }, { key: 'organization', label: 'Folder for organizations' }, { key: 'staff_profile', label: 'Folder for staff' }, { key: 'claim', label: 'Folder for claims' }];
const COLORS = ['blue', 'green', 'gold', 'orange', 'red', 'purple', 'cyan'].map((v) => ({ value: v, label: v === 'cyan' ? 'Teal' : v === 'gold' ? 'Yellow' : v.charAt(0).toUpperCase() + v.slice(1) }));

/** A setting that is on or off: its words and the switch on one line. */
const Toggle = ({ name, label, note }: { name: string; label: string; note?: string }) => (
  <div className="dx-toggle"><span>{label}{note && <small className="dx-note">{note}</small>}</span><Form.Item name={name} valuePropName="checked" noStyle><Switch aria-label={label} /></Form.Item></div>
);

export function DocumentAdminPage() {
  const { message } = App.useApp();
  const { can, meta } = useMeta();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'rules';
  const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['documents', 'setup'], queryFn: () => act<Setup>('read_document_setup'), enabled: can('setup.customize') });
  const [editing, setEditing] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: ['documents'] });
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await work(); void message.success(done); await reload(); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };

  if (!can('setup.customize')) return <Page><Head title="Document settings" /><Nothing title="Your role can’t change document settings"><AskAdmin /></Nothing></Page>;
  if (q.isLoading) return <Page><Head title="Document settings" /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (q.error || !q.data) return <Page><Head title="Document settings" /><Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  const d = q.data;
  const go = (key: string) => setParams({ tab: key }, { replace: true });
  const note = (c: Category) => [c.access.length && `Only ${c.access.map((a) => a.name).join(', ')}`, c.required_fields.length && `Requires ${c.required_fields.map((f) => DETAILS.find((x) => x.value === f)?.label).join(', ')}`, c.folders.member && `Member folder: ${c.folders.member}`].filter(Boolean).join(' · ');
  const parts = [
        { key: 'rules', label: 'Rules', children: (
          <Form key={JSON.stringify(d.settings)} layout="vertical" className="dx-admin" initialValues={d.settings} onFinish={(v: Partial<Setup['settings']>) => void run(async () => {
            // Only what the form shows is sent; every other setting stays as it is.
            await act('update_library_settings', v);
          }, 'Settings saved')}>
            <Section title="Sharing">
              <Toggle name="public_links" label="Public links" note="Never for member documents" />
              <Toggle name="guest_links" label="Email invitations to outside people" note="Never for member documents" />
              <Toggle name="upload_links" label="Upload links for outside people" />
              <Form.Item name="share_domains" label="Allowed email domains" extra="With a domain here, links for anyone stop working." rules={[{ validator: (_, v: string[] | undefined) => ((v ?? []).every((x) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(x.trim())) ? Promise.resolve() : Promise.reject(new Error('Type a domain such as partner.example.org.'))) }]}><Select mode="tags" tokenSeparators={[',', ' ', ';']} open={false} suffixIcon={null} placeholder="Any domain" /></Form.Item>
            </Section>
            <Section title="Retention">
              <Form.Item name="trash_days" label="Days in Trash before permanent delete" rules={[{ required: true, message: 'Days in Trash is required.' }]}><InputNumber min={1} max={3650} /></Form.Item>
            </Section>
            <Section title="Uploads">
              <Form.Item name="max_file_mb" label="Largest file, in MB" rules={[{ required: true, message: 'Largest file is required.' }]}><InputNumber min={1} max={50} precision={0} /></Form.Item>
              <Form.Item name="blocked_types" label="Refused file types"><Select mode="multiple" options={d.types.map((t) => ({ value: t, label: `.${t}` }))} placeholder="None" /></Form.Item>
            </Section>
            <Button type="primary" htmlType="submit" loading={busy}>Save settings</Button>
          </Form>
        ) },
        { key: 'categories', label: 'Categories and tags', children: (
          <>
            {/* A column that says the same on every row is left out, and what it said stands once above the list. */}
            {!d.categories.some((c) => c.access.length) && <p className="dx-quiet">Everyone who can open documents can open every category.</p>}
            <ul className="dx-cats">
              {[...d.categories].sort((a, b) => Number(a.label.startsWith('Other')) - Number(b.label.startsWith('Other')) || a.label.localeCompare(b.label)).map((c) => <li key={c.value}><button type="button" onClick={() => setEditing(c)}><span>{c.label}{note(c) && <small>{note(c)}</small>}</span><Icon name="right" size={16} /></button></li>)}
            </ul>
            <Section title="Tag colors">
              <Form layout="vertical" className="dx-admin-row dx-tag-form" onFinish={(v: { tag: string; color: string }) => void run(() => act('set_document_tag_color', v), 'Tag color saved')}>
                <Form.Item name="tag" label="Tag" rules={[{ required: true, whitespace: true, message: 'Tag is required.' }]}><Input maxLength={40} placeholder="Tag name" /></Form.Item>
                <Form.Item name="color" label="Color" rules={[{ required: true, message: 'Color is required.' }]}><Select className="dx-level-pick" options={COLORS} placeholder="Choose" /></Form.Item>
                <Button type="primary" htmlType="submit" loading={busy}>Save color</Button>
              </Form>
              <ul className="dx-people l-list l-grid l-g4">
                {d.tags.map((t) => <li key={t.tag}><span><b>{t.tag}</b></span><span className="l-quiet">{COLORS.find((c) => c.value === t.color)?.label}</span><Button onClick={() => void run(() => act('set_document_tag_color', { tag: t.tag, color: null }), 'Tag color removed')}>Remove</Button></li>)}
              </ul>
            </Section>
          </>
        ) },
        { key: 'arrivals', label: 'Scanners and fax', children: <Scanners /> },
        { key: 'stopped', label: 'Virus check', children: <StoppedFiles /> },
        { key: 'usage', label: 'Usage', children: (
          <>
            <Sums of={[['Used', formatBytes(d.usage.bytes)], ['Documents', formatNumber(d.usage.documents)], ['Versions', formatNumber(d.usage.versions)], ['In trash', formatNumber(d.usage.trashed)]]} />
            <Section title="By category">
              <ul className="dx-cats is-figures">
                {d.usage.byCategory.map((r) => <li key={r.category ?? 'none'}><span>{d.categories.find((c) => c.value === r.category)?.label ?? 'No category'}<small>{formatNumber(r.documents)} {r.documents === 1 ? 'document' : 'documents'} · {formatBytes(r.bytes)}</small></span></li>)}
              </ul>
            </Section>
          </>
        ) },
        { key: 'reports', label: 'Outside sharing', children: <Report /> },
        { key: 'access', label: 'Copy access', children: <CopyAccess /> },
  ];
  // A phone has no room for six tabs: the top bar names the part, and a press opens the others.
  return (
    <Page cards sheet>
      <Head title="Document settings" />
      {phone ? <><ViewSwitch label="Part" views={parts.map((p) => ({ key: p.key, name: p.label }))} value={tab} onChange={go} /><div className="dx-sheet">{(parts.find((p) => p.key === tab) ?? parts[0]!).children}</div></>
        : <Tabs activeKey={tab} onChange={go} items={parts} />}
      {editing && (
        <FormPanel title={editing.label} ok="Save" done="Category saved" onClose={() => setEditing(null)} initial={{ required_fields: editing.required_fields, folders: editing.folders, role: idsOf(editing, 'role'), team: idsOf(editing, 'team'), user: idsOf(editing, 'user') }}
          run={async (v: CategoryForm) => {
            const access = WHO.flatMap((type) => (v[type] ?? []).map((id) => ({ type, id }))); const words = (list: Array<{ type: string; id: string }>) => list.map((a) => `${a.type}:${a.id}`).sort().join();
            // The details first: a refusal there leaves who may open the category as it was. The change of access asks for the password and comes last.
            await act('set_document_category_rules', { category: editing.value, required_fields: v.required_fields ?? [], folders: Object.fromEntries(Object.entries(v.folders ?? {}).filter(([, name]) => name?.trim())) });
            if (words(access) !== words(editing.access)) await act('set_document_category_access', { category: editing.value, access });
          }}>
          <Section title="Who can open it">
            <p className="rl-note">Without a role, team, or person here, everyone who can open documents opens this category. Whoever added a document can always open it.</p>
            <Form.Item name="role" label="Roles"><ListInput listOf="role" placeholder="None" /></Form.Item>
            <Form.Item name="team" label="Teams"><Select mode="multiple" allowClear placeholder="None" options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} showSearch={{ optionFilterProp: 'label' }} notFoundContent="No teams" /></Form.Item>
            <Form.Item name="user" label="People"><UserInput multiple placeholder="None" /></Form.Item>
          </Section>
          <Section title="Details and folders" className="rl-gap">
            <Form.Item name="required_fields" label="Required details"><Select mode="multiple" options={DETAILS} placeholder="None" /></Form.Item>
            {CHARTS.map((c) => <Form.Item key={c.key} name={['folders', c.key]} label={c.label}><Input maxLength={80} placeholder={editing.label} /></Form.Item>)}
          </Section>
        </FormPanel>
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
        {r.links.length ? <DataTable pagination={false} opens={null} rowKey="id" dataSource={r.links} cards={['Ends', 'Made by']} columns={[{ title: 'Link', render: (_, x) => <b>{x.kind === 'view' ? `Public link: ${x.document ?? 'document'}` : 'Upload link'}</b> }, { title: 'Made by', dataIndex: 'by_name' }, { title: 'Used', align: 'right', render: (_, x) => x.opens + x.uploads }, { title: 'Ends', render: (_, x) => (x.revoked_at ? 'Turned off' : formatDate(x.expires_at)) }, { title: '', render: (_, x) => (x.revoked_at ? null : <Button onClick={() => void off(x.id)}>Turn off</Button>) }]} /> : <p className="dx-quiet">No links</p>}
      </Section>
      <Section title="Large downloads" count={r.downloads.length}>
        {r.downloads.length ? <DataTable pagination={false} opens={null} rowKey={(x) => `${x.at}-${x.record_label}`} dataSource={r.downloads} cards={['User', 'Date and time']} columns={[{ title: 'Document', render: (_, x) => <b>{x.record_label}</b> }, { title: 'User', dataIndex: 'user_name' }, { title: 'Date and time', render: (_, x) => formatDateTime(x.at) }, { title: 'Size', align: 'right', render: (_, x) => (x.size ? formatBytes(x.size) : null) }]} /> : <p className="dx-quiet">No large downloads</p>}
      </Section>
    </>
  );
}
