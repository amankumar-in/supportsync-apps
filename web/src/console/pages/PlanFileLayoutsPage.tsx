// Console › Plan file layouts: the state's editions of the plan data files and the value lists they refer to. An edition is loaded from its workbook,
// read against the one before it, and put in use from its day. Precedent: Plan forms and Guidance in this console.
import { App, Button, Drawer, Form, Input, Popconfirm, Select, Tabs, Upload } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Facts, Page, Section, Status } from '../../ui/Page';
import { capi, cdownload, errorText, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

interface Changes { added: string[]; removed: string[]; changed: Array<{ label: string; what: string }>; codes: Array<{ list: string; added: string[]; removed: string[] }> }
interface Edition { id: string | null; version: string; edition: string; source: string; effectiveOn: string; status: 'staged' | 'active' | 'retired'; columns: number; addedBy: string | null; activatedBy: string | null; activatedAt: string | null; files: number; changes: Changes | null }
interface LayoutFile { kind: string; name: string; inForce: string; editions: Edition[] }
interface ValueList { key: string; name: string; kind: 'list' | 'pattern'; earlier: number; current: { source: string; edition: string; values: unknown; pattern: string | null; added_by: string; added_at: string } | null }
interface Data { files: LayoutFile[]; lists: ValueList[] }
type Row = Edition & { key: string; kind: string; name: string; inForce: boolean };

const needed = (label: string) => ({ required: true, message: `${label} is required.` });
const state = (r: Row) => (r.status === 'staged' ? <Status tone="warn">Waiting</Status> : r.status === 'retired' ? <Status tone="none">Retired</Status> : r.inForce ? <Status tone="good">In use</Status> : <Status tone="info">Not in use today</Status>);
const said = (c: Changes | null) => (c ? [c.added.length && `${c.added.length} added`, c.removed.length && `${c.removed.length} removed`, c.changed.length && `${c.changed.length} changed`, c.codes.length && `${c.codes.length} code lists`].filter(Boolean).join(', ') || 'No changes' : '');

export function PlanFileLayoutsPage() {
  const query = useConsole<Data>(['plan-file-layouts'], '/api/console/plan-file-layouts'); const may = useOperator().data?.keys.includes('readiness.manage') ?? false; const [tab, setTab] = useState('editions'); const [open, setOpen] = useState<Row | 'new' | null>(null); const [list, setList] = useState<ValueList | null>(null);
  return (
    <Page>
      <PageHead title="Plan file layouts" actions={may && tab === 'editions' ? <Button type="primary" onClick={() => setOpen('new')}>Add edition</Button> : undefined} />
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: 'editions', label: 'Editions' }, { key: 'lists', label: 'Value lists' }]} />
      <QueryState query={query}>{(d) => { const rows: Row[] = d.files.flatMap((f) => f.editions.map((e) => ({ ...e, key: `${f.kind}-${e.id ?? 'first'}`, kind: f.kind, name: f.name, inForce: e.version === f.inForce }))); return <>
        {tab === 'editions' && <DataTable<Row> rowKey="key" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} opens={{ run: setOpen }} cards={['Status', 'Start date', 'Changes']} columns={[
          { title: 'File', key: 'n', render: (_, r) => <><b>{r.name}</b><span className="bl-under">{r.edition}</span></> }, { title: 'Status', key: 's', render: (_, r) => state(r) }, { title: 'Start date', key: 'd', render: (_, r) => formatDate(r.effectiveOn) }, { title: 'Columns', dataIndex: 'columns', align: 'right' }, { title: 'Changes', key: 'c', render: (_, r) => said(r.changes) }, { title: 'Files made', dataIndex: 'files', align: 'right' }]} />}
        {tab === 'lists' && <DataTable<ValueList> rowKey="key" dataSource={d.lists} pagination={false} opens={{ run: setList }} cards={['Status', 'Edition']} columns={[{ title: 'List', key: 'n', render: (_, l) => <b>{l.name}</b> }, { title: 'Status', key: 's', render: (_, l) => (l.current ? <Status tone="good">In use</Status> : <Status tone="warn">Not loaded</Status>) }, { title: 'Edition', key: 'e', render: (_, l) => (l.current ? `${l.current.source}, ${l.current.edition}` : '') }]} />}
        {open === 'new' && <AddEdition files={d.files} onClose={() => setOpen(null)} />}{open && open !== 'new' && <EditionDrawer row={open} may={may} onClose={() => setOpen(null)} />}{list && <ListDrawer list={list} may={may} onClose={() => setList(null)} />}
      </>; }}</QueryState>
    </Page>
  );
}

function EditionDrawer({ row: r, may, onClose }: { row: Row; may: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [failed, setFailed] = useState<string | null>(null); const go = async (step: string, done: string) => { if (await save(`/api/console/plan-file-layouts/${r.id}/${step}`, 'POST', {}, done)) onClose(); }; const c = r.changes;
  const get = () => void cdownload(`/api/console/plan-file-layouts/workbook/${r.kind}?version=${encodeURIComponent(r.version)}`, undefined, `${r.kind}_layout.xlsx`).catch((e) => setFailed(errorText(e)));
  return (
    <Drawer open size={640} title={r.name} onClose={onClose} extra={<span className="bl-row"><Button onClick={get}>Download workbook</Button>{may && r.id && r.status === 'active' && <Popconfirm title="Take this edition out of use?" okText="Retire" onConfirm={() => void go('retire', 'Edition retired')}><Button loading={busy}>Retire</Button></Popconfirm>}{may && r.id && r.status !== 'active' && <Popconfirm title={`Put in use from ${formatDate(r.effectiveOn)}?`} okText="Put in use" onConfirm={() => void go('activate', 'Edition in use')}><Button type="primary" loading={busy}>Put in use</Button></Popconfirm>}</span>}>
      <Problem error={problem ?? failed} />
      <Facts items={[['Status', state(r)], ['Edition', r.edition], ['Document', r.source], ['Start date', formatDate(r.effectiveOn)], ['Columns', r.columns], ['Files made', r.files], ['Added by', r.addedBy], ['Put in use by', r.activatedBy && `${r.activatedBy}, ${formatDate(r.activatedAt)}`]]} />
      {c && c.added.length > 0 && <Section title="Added columns" count={c.added.length}><ul>{c.added.map((x) => <li key={x}>{x}</li>)}</ul></Section>}
      {c && c.removed.length > 0 && <Section title="Removed columns" count={c.removed.length}><ul>{c.removed.map((x) => <li key={x}>{x}</li>)}</ul></Section>}
      {c && c.changed.length > 0 && <Section title="Changed columns" count={c.changed.length}><Facts items={c.changed.map((x) => [x.label, x.what])} /></Section>}
      {c && c.codes.length > 0 && <Section title="Changed code lists" count={c.codes.length}><Facts items={c.codes.map((x) => [x.list, [x.added.length ? `Added: ${x.added.join(', ')}` : '', x.removed.length ? `Removed: ${x.removed.join(', ')}` : ''].filter(Boolean).join('. ')])} /></Section>}
    </Drawer>
  );
}

function AddEdition({ files, onClose }: { files: LayoutFile[]; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const submit = async (v: Record<string, unknown>) => {
    if (!file) { setProblem('Workbook is required.'); return; } setBusy(true); setProblem(null); const body = new FormData(); body.set('meta', JSON.stringify(v)); body.set('file', file);
    try { await capi('/api/console/plan-file-layouts', { method: 'POST', body }); await client.invalidateQueries({ queryKey: ['console'] }); message.success('Edition added'); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open size={640} title="Add edition" onClose={onClose} extra={<Button type="primary" loading={busy} onClick={() => form.submit()}>Add</Button>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v: Record<string, unknown>) => void submit(v)}>
        <Form.Item name="kind" label="File" rules={[needed('File')]}><Select options={files.map((f) => ({ value: f.kind, label: f.name }))} /></Form.Item>
        <Form.Item label="Workbook" required extra="Download the workbook of the edition in use, change it, and add it here."><Upload.Dragger accept=".xlsx" maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)}><p className="ant-upload-drag-icon"><Icon name="upload" size={24} /></p><p>Drop an Excel file, or select one</p></Upload.Dragger></Form.Item>
        <Form.Item name="sourceTitle" label="Document" rules={[needed('Document')]}><Input maxLength={300} /></Form.Item><Form.Item name="edition" label="Edition, as printed" rules={[needed('Edition')]}><Input maxLength={80} /></Form.Item><Form.Item name="effectiveOn" label="Start date" rules={[needed('Start date')]}><DayInput /></Form.Item>
      </Form>
    </Drawer>
  );
}

function ListDrawer({ list: l, may, onClose }: { list: ValueList; may: boolean; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const at = `/api/console/plan-file-layouts/lists/${l.key}`; const values = l.current?.values; const lines = Array.isArray(values) ? (values as Array<string | { code: string; meaning?: string }>).map((v) => (typeof v === 'string' ? v : [v.code, v.meaning].filter(Boolean).join(', '))) : [];
  return (
    <Drawer open size={640} title={l.name} onClose={onClose} extra={may && <span className="bl-row">{l.current && <Popconfirm title="Take this list out of use?" okText="Remove" onConfirm={async () => { if (await save(at, 'DELETE', undefined, 'List removed')) onClose(); }}><Button loading={busy}>Remove</Button></Popconfirm>}<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></span>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark="optional" disabled={!may} initialValues={{ source: l.current?.source, edition: l.current?.edition, pattern: l.current?.pattern ?? undefined, text: lines.join('\n') || undefined }} onFinish={async (v: Record<string, unknown>) => { if (await save(at, 'PUT', v, 'List saved')) onClose(); }}>
        <Form.Item name="source" label="Document" rules={[needed('Document')]}><Input maxLength={200} /></Form.Item><Form.Item name="edition" label="Edition, as printed" rules={[needed('Edition')]}><Input maxLength={80} /></Form.Item>
        {l.kind === 'pattern' ? <Form.Item name="pattern" label="Pattern" extra="A regular expression, such as ^\d{8}[A-Z]$" rules={[needed('Pattern')]}><Input maxLength={120} className="bl-code" /></Form.Item> : <Form.Item name="text" label="Codes" extra="One code per line, then a comma and its meaning." rules={[needed('Codes')]}><Input.TextArea autoSize={{ minRows: 8, maxRows: 20 }} /></Form.Item>}
      </Form>
    </Drawer>
  );
}
