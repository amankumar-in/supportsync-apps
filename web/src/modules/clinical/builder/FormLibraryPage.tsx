// Setup > Forms and note templates: every form the agency uses, with its status, version, licence
// position and where it is used. Build a new one, copy a standard one, retire, confirm licences.
import { CopyOutlined, EditOutlined, PlusOutlined, SafetyCertificateOutlined, StopOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Segmented, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { cPost, errorText, useClinical, useRefreshClinical, type FormDetail, type FormRow } from '../api';
import { Loadable, PageHead } from '../shared';
import { CATEGORY_LABELS } from './defs';
import { LicenseModal, LoadWordingModal, NewFormModal } from './FormDialogs';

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
    title: retireIt ? `Retire ${f.name}?` : `Bring back ${f.name}?`, content: retireIt ? 'No one can start it any more. Completed forms stay as they are.' : 'Staff can start it again.',
    okText: retireIt ? 'Retire' : 'Bring back', okButtonProps: { danger: retireIt },
    onOk: async () => { try { await cPost(`/forms/${f.id}/retire`, { retire: retireIt }); refresh(); } catch (e) { void message.error(errorText(e)); } },
  });
  const seed = async () => { try { const r = await cPost<{ created: string[] }>('/forms/seed-standard'); void message.success(r.created.length ? `${r.created.length} standard forms added.` : 'The standard forms are already here.'); refresh(); } catch (e) { void message.error(errorText(e)); } };
  const counts = (query.data?.forms ?? []).reduce<Record<string, number>>((acc, f) => { acc[f.category] = (acc[f.category] ?? 0) + 1; return acc; }, {});
  return (
    <div className="ss-page">
      <PageHead
        title="Forms and note templates" sub="Screening tools, assessments, consents, intake forms and note templates. Published versions never change; edits make a new version."
        extra={<Space>
          <Button onClick={() => void seed()}>Add missing standard forms</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => { setCopyFrom(null); setNewOpen(true); }}>New form</Button>
        </Space>}
      />
      <Space wrap className="cl-toolbar">
        <Segmented value={category} onChange={(v) => setCategory(String(v))} options={[{ value: 'all', label: `All (${query.data?.forms.length ?? 0})` }, ...Object.entries(CATEGORY_LABELS).filter(([k]) => counts[k]).map(([value, label]) => ({ value, label: `${label} (${counts[value]})` }))]} />
        <Segmented value={status} onChange={(v) => setStatus(String(v))} options={[{ value: 'active', label: 'In use' }, { value: 'draft', label: 'Drafts' }, { value: 'retired', label: 'Retired' }, { value: 'all', label: 'All' }]} />
        <Input.Search allowClear placeholder="Find a form" onChange={(e) => setQ(e.target.value)} className="cl-search" aria-label="Find a form" />
      </Space>
      <Loadable query={query}>
        {() => (
          <Table
            rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 960 }}
            onRow={(f) => ({ onDoubleClick: () => navigate(`/setup/forms/${f.id}`) })}
            columns={[
              { title: 'Form', key: 'name', render: (_, f: FormRow) => <div><a onClick={() => navigate(`/setup/forms/${f.id}`)}>{f.name}</a><div className="cl-muted">{f.description ?? f.key}</div></div>, sorter: (a: FormRow, b: FormRow) => a.name.localeCompare(b.name) },
              { title: 'Kind', key: 'cat', render: (_, f: FormRow) => CATEGORY_LABELS[f.category] ?? f.category },
              { title: 'Status', key: 'status', render: (_, f: FormRow) => <Space size={4} wrap>
                <Tag color={f.status === 'published' ? 'green' : f.status === 'retired' ? undefined : 'gold'}>{f.status === 'published' ? `Version ${f.published_version}` : f.status === 'retired' ? 'Retired' : 'Draft'}</Tag>
                {f.standard && <Tag>Standard</Tag>}{f.locked_content && <Tooltip title="Wording is fixed by its owner. Copy it to make your own version."><Tag>Fixed wording</Tag></Tooltip>}
                {f.wording_pending && <Tag color="orange">Wording not loaded</Tag>}{f.license_confirm_needed && !f.license_confirmed_at && <Tag color="orange">Licence to confirm</Tag>}
              </Space> },
              { title: 'Languages', key: 'lang', render: (_, f: FormRow) => (f.languages ?? ['en']).map((l) => (l === 'es' ? 'Spanish' : 'English')).join(', ') },
              { title: 'Published', key: 'pub', render: (_, f: FormRow) => formatDate(f.published_at) },
              { title: '', key: 'act', width: 120, render: (_, f: FormRow) => (
                <Space>
                  <Tooltip title={f.locked_content ? 'Open (wording is fixed)' : 'Open in the builder'}><Button size="small" icon={<EditOutlined />} aria-label="Open" onClick={() => navigate(`/setup/forms/${f.id}`)} /></Tooltip>
                  <Dropdown trigger={['click']} menu={{ items: [
                    { key: 'copy', icon: <CopyOutlined />, label: 'Make a copy to change' },
                    ...(f.license_confirm_needed && !f.license_confirmed_at ? [{ key: 'license', icon: <SafetyCertificateOutlined />, label: 'Confirm the licence terms' }] : []),
                    ...(f.wording_pending ? [{ key: 'wording', label: 'Load the licensed wording' }] : []),
                    { key: 'retire', icon: <StopOutlined />, label: f.status === 'retired' ? 'Bring back' : 'Retire', danger: f.status !== 'retired' },
                  ], onClick: ({ key }) => { if (key === 'copy') { setCopyFrom(f); setNewOpen(true); } else if (key === 'license') setLicense(f); else if (key === 'wording') setWording(f); else if (key === 'retire') retire(f, f.status !== 'retired'); } }}>
                    <Button size="small">More</Button>
                  </Dropdown>
                </Space>
              ) },
            ]}
          />
        )}
      </Loadable>
      <Typography.Paragraph type="secondary" className="cl-muted ss-gap-top">Forms owned by others (for example the C-SSRS) stay locked until an administrator confirms their terms. Forms whose wording needs written permission ship with structure and scoring only.</Typography.Paragraph>
      <NewFormModal open={newOpen} copyFrom={copyFrom} onClose={() => setNewOpen(false)} onCreated={(d) => { setNewOpen(false); refresh(); open(d); }} />
      <LicenseModal form={license} onClose={() => setLicense(null)} onDone={() => { setLicense(null); refresh(); }} />
      <LoadWordingModal form={wording} onClose={() => setWording(null)} onDone={() => { setWording(null); refresh(); }} />
    </div>
  );
}
