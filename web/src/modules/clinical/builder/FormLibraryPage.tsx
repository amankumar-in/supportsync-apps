// Setup > Forms and note templates: every form the agency uses, with its status, version, licence
// position and where it is used. Build a new one, copy a standard one, retire, confirm licences.
import { CopyOutlined, PlusOutlined, SafetyCertificateOutlined, StopOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Segmented, Space, Tag } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { cPost, errorText, useClinical, useRefreshClinical, type FormDetail, type FormRow } from '../api';
import { Loadable, PageHead } from '../shared';
import { CATEGORY_LABELS } from './defs';
import { LicenseModal, LoadWordingModal, NewFormModal } from './FormDialogs';
import { DataTable } from '../../../platform/DataTable';

const LICENSE_WORDS: Record<string, string> = { public_domain: 'Public domain', free_with_attribution: 'Free to use with credit', permission_needed: 'Permission needed', government_form: 'Government form', agency_owned: 'Our own form', not_recorded: 'License not recorded' };

export function FormLibraryPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const refresh = useRefreshClinical();
  const [category, setCategory] = useState<string>('all');
  const [status, setStatus] = useState<string>('active');
  const [q, setQ] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState<FormRow | null>(null);
  const [license, setLicense] = useState<FormRow | null>(null);
  const [wording, setWording] = useState<FormRow | null>(null);
  const query = useClinical<{ forms: FormRow[]; total: number }>(['forms', 'library'], '/forms');
  const rows = useMemo(() => (query.data?.forms ?? []).filter((f) => (category === 'all' || f.category === category)
    && (status === 'all' || (status === 'active' ? f.status !== 'retired' : f.status === status))
    && (!q.trim() || `${f.name} ${f.key} ${f.description ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))), [query.data, category, status, q]);
  const open = (detail: FormDetail) => navigate(`/setup/forms/${detail.form.id}`);
  const retire = (f: FormRow, retireIt: boolean) => modal.confirm({
    title: retireIt ? `Retire ${f.name}?` : `Reactivate ${f.name}?`, content: retireIt ? 'Staff can no longer start this form. Completed forms are not changed.' : undefined,
    okText: retireIt ? 'Retire' : 'Reactivate', okButtonProps: { danger: retireIt },
    onOk: async () => { try { await cPost(`/forms/${f.id}/retire`, { retire: retireIt }); refresh(); } catch (e) { void message.error(errorText(e)); } },
  });
  const seed = async () => { try { const r = await cPost<{ created: string[] }>('/forms/seed-standard'); void message.success(r.created.length ? `${r.created.length} standard ${r.created.length === 1 ? 'form' : 'forms'} added` : 'Standard forms already added'); refresh(); } catch (e) { void message.error(errorText(e)); } };
  const counts = (query.data?.forms ?? []).reduce<Record<string, number>>((acc, f) => { acc[f.category] = (acc[f.category] ?? 0) + 1; return acc; }, {});
  return (
    <div className="ss-page">
      <PageHead
        title="Forms and note templates"
        extra={<Space>
          <Button onClick={() => void seed()}>Add standard forms</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => { setCopyFrom(null); setNewOpen(true); }}>New form</Button>
        </Space>}
      />
      <Space wrap className="cl-toolbar">
        <Segmented value={category} onChange={(v) => setCategory(String(v))} options={[{ value: 'all', label: `All (${query.data?.forms.length ?? 0})` }, ...Object.entries(CATEGORY_LABELS).filter(([k]) => counts[k]).map(([value, label]) => ({ value, label: `${label} (${counts[value]})` }))]} />
        <Segmented value={status} onChange={(v) => setStatus(String(v))} options={[{ value: 'active', label: 'Active' }, { value: 'draft', label: 'Drafts' }, { value: 'retired', label: 'Retired' }, { value: 'all', label: 'All' }]} />
        <Input.Search allowClear placeholder="Search forms" onChange={(e) => setQ(e.target.value)} className="cl-search" aria-label="Search forms" />
      </Space>
      <Loadable query={query}>
        {() => (
          <DataTable opens={{ to: (f) => `/setup/forms/${f.id}` }}
            rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 960 }}
            columns={[
              { title: 'Form', key: 'name', render: (_, f: FormRow) => <div><Link className="ss-row-link" to={`/setup/forms/${f.id}`}>{f.name}</Link><div className="cl-muted">{f.description ?? f.key}</div></div>, sorter: (a: FormRow, b: FormRow) => a.name.localeCompare(b.name) },
              { title: 'Category', key: 'cat', render: (_, f: FormRow) => CATEGORY_LABELS[f.category] ?? f.category },
              { title: 'Status', key: 'status', render: (_, f: FormRow) => <Space size={4} wrap>
                <Tag color={f.status === 'published' ? 'green' : f.status === 'retired' ? undefined : 'gold'}>{f.status === 'published' ? `v${f.published_version}` : f.status === 'retired' ? 'Retired' : 'Draft'}</Tag>
                {f.standard && <Tag>Standard</Tag>}{f.locked_content && <Tag>Fixed wording</Tag>}
                {f.wording_pending && <Tag color="orange">Wording not loaded</Tag>}{f.license_confirm_needed && !f.license_confirmed_at && <Tag color="orange">License unconfirmed</Tag>}
              </Space> },
              { title: 'License', key: 'license', render: (_, f: FormRow) => LICENSE_WORDS[String(f.license_status)] ?? 'License not recorded' },
              { title: 'Source', key: 'source', render: (_, f: FormRow) => [f.source_name, f.source_edition].filter(Boolean).join(', ') },
              { title: 'Languages', key: 'lang', render: (_, f: FormRow) => (f.languages ?? ['en']).map((l) => (l === 'es' ? 'Spanish' : 'English')).join(', ') },
              { title: 'Date published', key: 'pub', render: (_, f: FormRow) => formatDate(f.published_at) },
              { title: '', key: 'act', width: 120, render: (_, f: FormRow) => (
                <Space>
                  <Dropdown trigger={['click']} menu={{ items: [
                    ...(f.license_status === 'not_recorded' ? [] : [{ key: 'copy', icon: <CopyOutlined />, label: 'Clone' }]),
                    ...(f.license_confirm_needed && !f.license_confirmed_at ? [{ key: 'license', icon: <SafetyCertificateOutlined />, label: 'Confirm license' }] : []),
                    ...(f.wording_pending && f.locked_content ? [{ key: 'wording', label: 'Load licensed wording' }] : []),
                    { key: 'retire', icon: <StopOutlined />, label: f.status === 'retired' ? 'Reactivate' : 'Retire', danger: f.status !== 'retired' },
                  ], onClick: ({ key }) => { if (key === 'copy') { setCopyFrom(f); setNewOpen(true); } else if (key === 'license') setLicense(f); else if (key === 'wording') setWording(f); else if (key === 'retire') retire(f, f.status !== 'retired'); } }}>
                    <Button size="small">More</Button>
                  </Dropdown>
                </Space>
              ) },
            ]}
          />
        )}
      </Loadable>
      <NewFormModal open={newOpen} copyFrom={copyFrom} onClose={() => setNewOpen(false)} onCreated={(d) => { setNewOpen(false); refresh(); open(d); }} />
      <LicenseModal form={license} onClose={() => setLicense(null)} onDone={() => { setLicense(null); refresh(); }} />
      <LoadWordingModal form={wording} onClose={() => setWording(null)} onDone={() => { setWording(null); refresh(); }} />
    </div>
  );
}
