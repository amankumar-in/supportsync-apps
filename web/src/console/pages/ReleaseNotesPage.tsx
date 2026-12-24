// Release notes: a draft, then published to the agencies that hold the module. Precedent: Intercom news.
import { Alert, Button, Drawer, Form, Input, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator, useOptions } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Note { id: string; title: string; text: string; modules: string[]; path: string | null; state: 'draft' | 'published'; published_at: string | null; published_by_name: string | null; updated_at: string }
export function ReleaseNotesPage() {
  const query = useConsole<{ notes: Note[]; without_note: Array<{ release: string; first_at: string }> }>(['release-notes'], '/api/console/release-notes'); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const modules = (useOptions().data?.modules ?? []).filter((m) => m.scope === 'tenant'); const [open, setOpen] = useState<Note | 'new' | null>(null);
  return (
    <Page>
      <PageHead title="Release notes" actions={may ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>New note</Button> : undefined} />
      <QueryState query={query}>{(d) => <>{d.without_note.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={d.without_note.length === 1 ? 'A release has no release note' : `${d.without_note.length} releases have no release note`} description={`${d.without_note.slice(0, 5).map((r) => `${r.release}, ${formatDateTime(r.first_at)}`).join('; ')}. Publish a note about what changed for staff.`} />}<DataTable<Note> cards={['State', 'Published', 'For']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={may ? { run: setOpen } : null} dataSource={d.notes} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No release notes' }} columns={[{ title: 'Note', render: (_, n) => <strong>{n.title}</strong> }, { title: 'For', render: (_, n) => (n.modules.length ? n.modules.map((m) => modules.find((x) => x.key === m)?.name ?? m).join(', ') : 'All agencies') }, { title: 'State', render: (_, n) => <Tag tone={n.state === 'published' ? 'good' : 'none'}>{n.state === 'published' ? 'Published' : 'Draft'}</Tag> }, { title: 'Published', render: (_, n) => <>{formatDateTime(n.published_at)}<div><Typography.Text type="secondary">{n.published_by_name}</Typography.Text></div></> }]} /></>}</QueryState>
      {open && <NoteDrawer key={open === 'new' ? 'new' : open.id} note={open === 'new' ? null : open} modules={modules} onClose={() => setOpen(null)} />}
    </Page>
  );
}
function NoteDrawer({ note, modules, onClose }: { note: Note | null; modules: Array<{ key: string; name: string }>; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const go = async (publish: boolean) => { const v = await form.validateFields().catch(() => null) as Record<string, unknown> | null; if (v && await save('/api/console/release-notes', 'POST', { ...v, path: v.path || null, id: note?.id ?? null, publish }, publish ? 'Published' : 'Saved')) onClose(); }; const live = note?.state === 'published';
  return <Drawer open size={560} title={note?.title ?? 'New note'} onClose={onClose} extra={<Space><Button loading={busy} type={live ? 'primary' : 'default'} onClick={() => void go(false)}>{live ? 'Save' : 'Save draft'}</Button>{!live && <Button type="primary" loading={busy} onClick={() => void go(true)}>Publish</Button>}</Space>}><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ title: note?.title, text: note?.text, modules: note?.modules ?? [], path: note?.path }}><Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={200} /></Form.Item><Form.Item name="text" label="Text" rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea rows={8} maxLength={5000} /></Form.Item><Form.Item name="modules" label="For agencies with"><Select mode="multiple" placeholder="All agencies" options={modules.map((m) => ({ value: m.key, label: m.name }))} /></Form.Item><Form.Item name="path" label="Page it opens"><Input placeholder="/calendar" maxLength={200} /></Form.Item></Form></Drawer>;
}
