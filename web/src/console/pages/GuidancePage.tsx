// Console › Guidance: the shared documents every agency's guidance library shows, their editions, and which need a check.
import { App, Button, Checkbox, Descriptions, Drawer, Form, Input, Popconfirm, Select, Space, Tabs, Upload } from 'antd';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, errorText, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { GuidanceReports } from './GuidanceReports';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

interface Source { id: string; key: string; title: string; issuer: string; label: string; number: string | null; edition: string; language: string; plan: string | null; url: string | null; checked_on: string | null; check_due: string | null; restricted: boolean; status: 'staged' | 'active' | 'retired'; pages: number; landing_page: string | null; method: string | null; size: number | null; boxes: number | null; link_only: boolean; notes: string | null; approved_by: string | null; starts_on: string | null; approved_at: string | null }
const STATUS = { staged: { label: 'Waiting', color: 'gold' }, active: { label: 'In use', color: 'green' }, retired: { label: 'Retired', color: undefined } } as const;

export function GuidancePage() {
  const query = useConsole<{ sources: Source[]; labels: Record<string, string> }>(['guidance'], '/api/console/guidance'); const may = useOperator().data?.keys.includes('readiness.manage') ?? false; const [open, setOpen] = useState<Source | 'new' | null>(null); const [tab, setTab] = useState('active');
  return (
    <Page>
      <PageHead title="Guidance" actions={may ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add document</Button> : undefined} />
      <QueryState query={query}>{({ sources, labels }) => {
        const today = new Date().toISOString().slice(0, 10); const due = (s: Source) => s.status === 'active' && Boolean(s.check_due && s.check_due < today); const lists: Record<string, Source[]> = { active: sources.filter((s) => s.status === 'active'), staged: sources.filter((s) => s.status === 'staged'), due: sources.filter(due), retired: sources.filter((s) => s.status === 'retired') };
        return (<>
          <Tabs activeKey={tab} onChange={setTab} items={[['active', 'In use'], ['staged', 'Waiting'], ['due', 'Check overdue'], ['retired', 'Retired']].map(([key, label]) => ({ key: key!, label: `${label} (${lists[key!]!.length})` })).concat([{ key: 'reports', label: 'Reports' }])} />
          {tab === 'reports' ? <GuidanceReports /> : (
          <DataTable<Source> rowKey="id" size="middle" dataSource={lists[tab]} pagination={{ pageSize: 50, hideOnSinglePage: true }} opens={{ run: setOpen }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No documents' }} columns={[
            { title: 'Document', render: (_, s) => <strong>{s.title}</strong> }, { title: 'Type', render: (_, s) => labels[s.label] }, { title: 'Issuer', dataIndex: 'issuer' }, { title: 'Edition', dataIndex: 'edition' }, { title: 'Checked', render: (_, s) => (s.checked_on ? formatDate(s.checked_on) : '') }, { title: 'Next check', render: (_, s) => <>{s.check_due ? formatDate(s.check_due) : ''} {due(s) && <Tag tone="bad">Overdue</Tag>}</> }, { title: 'Pages', align: 'right', dataIndex: 'pages' },
          ]} />)}
          {open === 'new' && <AddDrawer labels={labels} sources={sources} onClose={() => setOpen(null)} />}{open && open !== 'new' && <SourceDrawer source={open} labels={labels} may={may} onClose={() => setOpen(null)} />}
        </>);
      }}</QueryState>
    </Page>
  );
}

function SourceDrawer({ source: s, labels, may, onClose }: { source: Source; labels: Record<string, string>; may: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const [from, setFrom] = useState<string | null>(null); const today = new Date().toLocaleDateString('en-CA'); const go = async (step: string, body: unknown, done: string) => { if (await save(`/api/console/guidance/${s.id}/${step}`, 'POST', body, done)) onClose(); };
  return (
    <Drawer open size={560} title={s.title} onClose={onClose} extra={may && <Space>{s.status !== 'retired' && <Popconfirm title="Take this document out of use?" okText="Retire" onConfirm={() => void go('retire', {}, 'Document retired')}><Button loading={busy}>Retire</Button></Popconfirm>}{s.status !== 'active' && <Button type="primary" loading={busy} onClick={() => void go('activate', { from: from || null }, from && from > today ? 'Start date set' : 'Document in use')}>Put in use</Button>}{s.starts_on && <Button loading={busy} onClick={() => void go('cancel-start', {}, 'Start date taken back')}>Cancel start</Button>}</Space>}>
      <Problem error={problem} />
      <Descriptions column={1} size="small" bordered items={[['Status', <Tag key="s" tone={toneOf(STATUS[s.status].color)}>{STATUS[s.status].label}</Tag>], ['Type', labels[s.label]], ['Issuer', s.issuer], ['Number', s.number], ['Edition', s.edition], ['Health plan', s.plan ?? 'All'], ['Language', s.language], ...(s.link_only ? [['Kept as', 'Link to the current text']] : [['For', 'All staff'], ['Use', s.restricted ? 'Short passages only: the publisher limits copying' : 'No restriction'], ['Pages', s.pages], ['Boxes to fill in', s.boxes], ['File size', s.size ? `${Math.max(1, Math.round(s.size / 1024))} KB` : null]]), ['Fetched', s.method], ['Publisher’s page', s.landing_page], ['Original', s.url ? <a key="u" href={s.url} target="_blank" rel="noreferrer noopener">{s.url}</a> : ''], ['Approved', s.approved_by ? `${s.approved_by}, ${formatDate(s.approved_at)}` : ''], ['Starts', s.starts_on ? formatDate(s.starts_on) : ''], ['Notes', s.notes]].filter(([, v]) => v).map(([label, children]) => ({ key: String(label), label, children }))} />
      {may && s.status === 'staged' && !s.starts_on && <div className="ss-gap-top"><label htmlFor="guidance-from">In use from</label><DayInput id="guidance-from" value={from} onChange={setFrom} /></div>}
      {may && s.status === 'active' && <Form form={form} layout="vertical" className="ss-gap-top" initialValues={{ checked_on: s.checked_on, check_due: s.check_due }} onFinish={(v: { checked_on: string; check_due?: string }) => void go('checked', { checked_on: v.checked_on, check_due: v.check_due || null }, 'Check recorded')}>
        <Form.Item name="checked_on" label="Checked against the publisher on" rules={[{ required: true, message: 'Date is required.' }]}><DayInput /></Form.Item><Form.Item name="check_due" label="Next check"><DayInput /></Form.Item><Button htmlType="submit" loading={busy}>Record check</Button></Form>}
    </Drawer>
  );
}

function AddDrawer({ labels, sources, onClose }: { labels: Record<string, string>; sources: Source[]; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const current = sources.filter((s) => s.status === 'active');
  const submit = async (v: Record<string, unknown>) => {
    if (v.link_only) { setBusy(true); setProblem(null); try { await capi('/api/console/guidance/links', { method: 'POST', json: Object.fromEntries(Object.entries(v).filter(([k, x]) => !['replaces', 'link_only', 'restricted'].includes(k) && x !== undefined && x !== '')) }); await client.invalidateQueries({ queryKey: ['console'] }); message.success('Link added'); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } return; }
    if (!file) { setProblem('Choose the document.'); return; } setBusy(true); setProblem(null); const body = new FormData(); body.set('meta', JSON.stringify(Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'replaces' && x !== undefined && x !== '')))); body.set('file', file);
    try { await capi('/api/console/guidance', { method: 'POST', body }); await client.invalidateQueries({ queryKey: ['console'] }); message.success('Document added. Put it in use after you read it.'); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const take = (id: string | undefined) => { const s = current.find((x) => x.id === id); if (s) form.setFieldsValue({ key: s.key, title: s.title, issuer: s.issuer, label: s.label, number: s.number, plan: s.plan, url: s.url, restricted: s.restricted }); };
  return (
    <Drawer open size={560} title="Add document" onClose={onClose} extra={<Button type="primary" loading={busy} onClick={() => form.submit()}>Add</Button>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
        <Form.Item name="link_only" valuePropName="checked"><Checkbox onChange={(e) => e.target.checked && form.setFieldsValue({ label: 'law', edition: 'Current text' })}>A law: keep only the link</Checkbox></Form.Item>
        <Form.Item noStyle dependencies={['link_only']}>{({ getFieldValue }) => (getFieldValue('link_only') ? null : <Form.Item label="Document" required><Upload.Dragger accept="application/pdf" maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)}><p className="ant-upload-drag-icon"><Icon name="upload" size={24} /></p><p>Choose or drop a PDF</p></Upload.Dragger></Form.Item>)}</Form.Item>
        <Form.Item name="replaces" label="New edition of"><Select allowClear showSearch={{ optionFilterProp: 'label' }} onChange={take} options={current.map((s) => ({ value: s.id, label: `${s.title} (${s.edition})` }))} /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, message: 'Title is required.' }]}><Input maxLength={300} /></Form.Item><Form.Item name="key" label="Key" rules={[{ required: true, message: 'Key is required.' }, { pattern: /^[A-Za-z0-9._-]+$/, message: 'Use letters, digits, periods and hyphens.' }]}><Input maxLength={60} /></Form.Item>
        <Form.Item name="label" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><Select options={Object.entries(labels).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="issuer" label="Issuer" rules={[{ required: true, message: 'Issuer is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="number" label="Number"><Input maxLength={60} /></Form.Item><Form.Item name="edition" label="Edition, as printed" rules={[{ required: true, message: 'Edition is required.' }]}><Input maxLength={160} /></Form.Item><Form.Item name="plan" label="Health plan"><Input maxLength={80} placeholder="Leave empty for all plans" /></Form.Item>
        <Form.Item name="url" label="Original address"><Input placeholder="https://" /></Form.Item><Form.Item name="landing_page" label="Publisher’s page"><Input placeholder="https://" /></Form.Item><Form.Item name="method" label="How it was fetched"><Input maxLength={80} placeholder="Downloaded by hand" /></Form.Item><Form.Item name="checked_on" label="Checked on"><DayInput /></Form.Item><Form.Item name="check_due" label="Next check"><DayInput /></Form.Item>
        <Form.Item name="restricted" valuePropName="checked"><Checkbox>The publisher limits copying: show only short passages</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}
