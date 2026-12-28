// Setup packs: a versioned copy of an agency's configuration that can be compared with another agency, installed and taken back.
// Precedents: Salesforce change sets (validate, then deploy) and GitHub's compare view (what is added and changed, by file).
import { Notice } from '../../ui/Page';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Collapse, Drawer, Dropdown, Form, Input, Modal, Radio, Select, Space, Tabs, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { fetchBytes, saveBytes } from '../../modules/documents/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, errorText, useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

interface Count { key: string; label: string; count: number }
interface Pack { id: string; key: string; name: string; description: string | null; kind: 'pack' | 'template' | 'starter'; latest: number | null; installs: number; latestAt: string | null; contents: Count[] }
export interface Install { id: string; pack_id: string; pack_name: string; version: number; agency_id: string; agency_name: string; status: 'applied' | 'rolled_back' | 'partly_rolled_back'; summary: { added?: number; changed?: number; skipped?: Array<{ section: string; label: string; reason: string }> }; items: number; installed_at: string; installed_by_name: string | null; rolled_back_at: string | null; rolled_back_by_name: string | null }
interface Agency { id: string; name: string; status: string; kindLabel: string }
interface Data { refused?: Array<{ name: string; reason: string }>; packs: Pack[]; agencies: Agency[]; installs: Install[] }
interface Detail { pack: Pack; versions: Array<{ id: string; version: number; notes: string | null; source: string | null; created_at: string; created_by_name: string | null; contents: Count[]; leftOut: Array<{ label: string; reason: string }>; items: Record<string, Array<{ key: string; label: string }>> }>; installs: Install[] }
interface Section { section: string; label: string; added: number; changed: number; unchanged: number; blocked: number; wouldRemove: Array<{ key: string; label: string }>; items: Array<{ key: string; label: string; change: 'added' | 'changed' | 'unchanged'; fields: Array<{ path: string; from: unknown; to: unknown }>; problems: string[]; warnings: string[]; mapping: string[] }> }
interface Preview { agency: { id: string; name: string }; version: number; sections: Section[]; totals: { added: number; changed: number; blocked: number; wouldRemove: number }; token: string; nothingToDo: boolean }
interface Result_ { agencyId: string; agencyName: string; ok: boolean; applied?: number; skipped?: Array<{ section: string; label: string; reason: string }>; message?: string }
const KIND: Record<Pack['kind'], string> = { pack: 'Pack', template: 'Template', starter: 'Starter' }; const STATUS: Record<Install['status'], [string, string | undefined]> = { applied: ['Installed', 'green'], rolled_back: ['Rolled back', undefined], partly_rolled_back: ['Partly rolled back', 'gold'] };
const word = (v: unknown) => (v === null || v === undefined || v === '' ? 'Empty' : typeof v === 'string' ? v : JSON.stringify(v));

export function PacksPage() {
  const query = useConsole<Data>(['packs'], '/api/console/packs'); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'packs'; const [open, setOpen] = useState<string | null>(null); const [make, setMake] = useState(false); const [file, setFile] = useState<unknown>(null); const { message } = App.useApp();
  const read = async (f: File) => { try { setFile(JSON.parse(await f.text())); } catch { void message.error('This is not a pack file.'); } };
  return (
    <Page>
      <PageHead title="Setup packs" actions={<Space><Upload showUploadList={false} accept=".json" beforeUpload={(f) => { void read(f); return false; }}><Button icon={<Icon name="upload" />}>Upload</Button></Upload><Button type="primary" icon={<Icon name="plus" />} onClick={() => setMake(true)}>New pack</Button></Space>} />
      <QueryState query={query}>{(d) => <>
        <Notice of={(d.refused ?? []).map((r) => ({ tone: 'warn' as const, title: `${r.name} cannot be shown`, why: r.reason }))} />
        <Tabs activeKey={tab} onChange={(t) => setParams(t === 'packs' ? {} : { tab: t }, { replace: true })} items={[
          { key: 'packs', label: `Packs (${d.packs.length})`, children: <DataTable<Pack> cards={['Type', 'Version', 'Agencies', 'Contents']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (p) => setOpen(p.id) }} dataSource={d.packs} columns={[{ title: 'Pack', render: (_, p) => <><strong>{p.name}</strong>{p.description && <div><Typography.Text type="secondary">{p.description}</Typography.Text></div>}</> }, { title: 'Type', responsive: ['sm'], render: (_, p) => KIND[p.kind] }, { title: 'Version', align: 'right', dataIndex: 'latest' }, { title: 'Contents', responsive: ['lg'], render: (_, p) => p.contents.map((c) => `${c.label} (${c.count})`).join(', ') }, { title: 'Agencies', align: 'right', dataIndex: 'installs' }, { title: 'Last version', responsive: ['md'], render: (_, p) => formatDateTime(p.latestAt) }]} /> },
          { key: 'installs', label: `Installs (${d.installs.length})`, children: <InstallTable rows={d.installs} /> },
        ]} />
        {open && <PackDrawer id={open} agencies={d.agencies} onClose={() => setOpen(null)} />}{make && <ExportDialog agencies={d.agencies} packs={d.packs} onClose={(id) => { setMake(false); if (id) setOpen(id); }} />}{file !== null && <UploadDialog content={file} onClose={(id) => { setFile(null); if (id) setOpen(id); }} />}
      </>}</QueryState>
    </Page>
  );
}
export function InstallTable({ rows }: { rows: Install[] }) {
  const [back, setBack] = useState<Install | null>(null);
  return <><DataTable<Install> cards={['Agency', 'Status', 'Installed', 'Changes']} rowKey="id" size="small" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: setBack, when: (i) => i.status === 'applied' }} dataSource={rows} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No installs' }} columns={[{ title: 'Pack', render: (_, i) => <strong>{i.pack_name}, version {i.version}</strong> }, { title: 'Agency', dataIndex: 'agency_name' }, { title: 'Changes', render: (_, i) => `${formatNumber(i.summary.added ?? 0)} added, ${formatNumber(i.summary.changed ?? 0)} changed${i.summary.skipped?.length ? `, ${i.summary.skipped.length} skipped` : ''}` }, { title: 'Installed', render: (_, i) => <>{formatDateTime(i.installed_at)}<div><Typography.Text type="secondary">{i.installed_by_name}</Typography.Text></div></> }, { title: 'Status', render: (_, i) => <Tag tone={toneOf(STATUS[i.status][1])}>{STATUS[i.status][0]}</Tag> }, { title: 'Rolled back', render: (_, i) => formatDateTime(i.rolled_back_at) }]} />{back && <RollbackDialog install={back} onClose={() => setBack(null)} />}</>;
}
interface Undo { items: Array<{ section: string; sectionLabel: string; key: string; label: string; action: string; ok: boolean; reason: string | null }>; canRollBack: boolean }
function RollbackDialog({ install, onClose }: { install: Install; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const { modal } = App.useApp(); const [form] = Form.useForm(); const q = useQuery({ queryKey: ['console', 'install', install.id], queryFn: () => capi<Undo>(`/api/console/packs/installs/${install.id}/rollback`), retry: false });
  const submit = async (v: { reason: string }) => { const r = await save<{ kept: Array<{ label: string; reason: string }> }>(`/api/console/packs/installs/${install.id}/rollback`, 'POST', v, 'Rolled back'); if (!r) return; onClose(); if (r.kept.length) modal.info({ title: 'Not rolled back', content: r.kept.map((k) => <div key={k.label}>{k.label}: {k.reason}</div>) }); };
  return <Modal open title={`${install.pack_name} in ${install.agency_name}`} okText="Roll back" okButtonProps={{ danger: true, disabled: !q.data?.canRollBack }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={720} destroyOnHidden><Problem error={problem ?? q.error} />
    <DataTable<Undo['items'][number]> rowKey={(i) => i.section + i.key} size="small" loading={q.isLoading} pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={null} dataSource={q.data?.items ?? []} columns={[{ title: 'Item', render: (_, i) => <><strong>{i.label}</strong><div><Typography.Text type="secondary">{i.sectionLabel}</Typography.Text></div></> }, { title: 'Rollback', render: (_, i) => (i.ok ? i.action : <Typography.Text type="warning">{i.reason}</Typography.Text>) }]} />
    <Form form={form} layout="vertical" className="ss-gap-top" onFinish={(v) => void submit(v as { reason: string })}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={1000} /></Form.Item></Form></Modal>;
}
function ExportDialog({ agencies, packs, onClose }: { agencies: Agency[]; packs: Pack[]; onClose: (id?: string) => void }) {
  const { save, busy, problem } = useSave(); const go = useNavigate(); const [form] = Form.useForm(); const agency = Form.useWatch('agencyId', form) as string | undefined; const into = Form.useWatch('into', form) as string | undefined; const q = useQuery({ queryKey: ['console', 'agency', agency, 'setup'], enabled: Boolean(agency), queryFn: () => capi<{ sections: Array<Count & { about: string; leftOut: Array<{ label: string; reason: string }> }> }>(`/api/console/agencies/${agency}/setup`), retry: false }); const full = (q.data?.sections ?? []).filter((s) => s.count);
  const start = async (v: { name: string; description?: string }) => { const r = await save<{ id: string }>('/api/console/packs/new', 'POST', { name: v.name, description: v.description || null }, 'Pack started'); if (r) void go(`/console/packs/${r.id}/edit`); }; const empty = into === 'empty';
  const submit = async (v: { agencyId: string; into: string; packId?: string; name?: string; description?: string; notes?: string; sections?: string[] }) => { const r = await save<{ pack: { id: string } }>('/api/console/packs/export', 'POST', { agencyId: v.agencyId, sections: v.sections ?? full.map((s) => s.key), packId: v.into === 'version' ? v.packId : null, name: v.into === 'version' ? undefined : v.name, description: v.description || null, notes: v.notes || null, asTemplate: v.into === 'template' }, 'Pack saved'); if (r) onClose(r.pack.id); };
  return <Modal open title="New pack" okText="Save" okButtonProps={{ disabled: !empty && !full.length }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => onClose()} width={600} destroyOnHidden><Problem error={problem ?? q.error} />
    <Form form={form} layout="vertical" initialValues={{ into: 'pack' }} onFinish={(v) => void (empty ? start(v as never) : submit(v as never))}>
      <Form.Item name="into" label="Save as" required><Radio.Group options={[{ value: 'pack', label: 'New pack' }, { value: 'template', label: 'Template with everything' }, { value: 'version', label: 'Next version of a pack' }, { value: 'empty', label: 'Empty pack' }]} /></Form.Item>
      {!empty && <Form.Item name="agencyId" label="From agency" rules={[{ required: true, message: 'Agency is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={agencies.map((a) => ({ value: a.id, label: a.name }))} onChange={() => form.setFieldValue('sections', undefined)} /></Form.Item>}
      {into === 'version' ? <Form.Item name="packId" label="Pack" rules={[{ required: true, message: 'Pack is required.' }]}><Select options={packs.filter((p) => p.kind !== 'starter').map((p) => ({ value: p.id, label: p.name }))} /></Form.Item> : <><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="description" label="Description"><Input maxLength={1000} /></Form.Item></>}
      {!empty && agency && q.data && (into === 'template' ? null : full.length ? <Form.Item name="sections" label="Contents" initialValue={full.map((s) => s.key)} rules={[{ required: true, message: 'Choose at least one.' }]}><Checkbox.Group className="pc-modules" options={full.map((s) => ({ value: s.key, label: `${s.label} (${s.count})` }))} /></Form.Item> : <Alert type="info" showIcon className="ss-gap-bottom" title="This agency has no setup of its own" />)}
      {!empty && <><LeftOut rows={(q.data?.sections ?? []).flatMap((s) => s.leftOut)} /><Form.Item name="notes" label="What changed"><Input maxLength={1000} /></Form.Item></>}
    </Form></Modal>;
}
const LeftOut = ({ rows }: { rows: Array<{ label: string; reason: string }> }) => (rows.length ? <Collapse size="small" className="ss-gap-bottom" items={[{ key: 'l', label: `Not copied (${rows.length})`, children: rows.map((r) => <div key={r.label + r.reason}><strong>{r.label}</strong>: {r.reason}</div>) }]} /> : null);
function UploadDialog({ content, onClose }: { content: unknown; onClose: (id?: string) => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const name = (content as { name?: string } | null)?.name; const submit = async (v: { name: string; notes?: string }) => { const r = await save<{ pack: { id: string } }>('/api/console/packs/upload', 'POST', { content, name: v.name, notes: v.notes || null }, 'Pack saved'); if (r) onClose(r.pack.id); };
  return <Modal open title="Upload pack" okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => onClose()} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" initialValues={{ name }} onFinish={(v) => void submit(v as { name: string })}><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="notes" label="What changed"><Input maxLength={1000} /></Form.Item></Form></Modal>;
}
function PackDrawer({ id, agencies, onClose }: { id: string; agencies: Agency[]; onClose: () => void }) {
  const query = useConsole<Detail>(['packs', id], `/api/console/packs/${id}`); const go = useNavigate(); const { save, busy, problem } = useSave(); const { modal, message } = App.useApp(); const [install, setInstall] = useState(false); const [version, setVersion] = useState<number | null>(null); const d = query.data; const shown = d?.versions.find((v) => v.version === (version ?? d.versions[0]?.version));
  const get = async () => { try { const f = await fetchBytes(`/api/console/packs/${id}/file${shown ? `?version=${shown.version}` : ''}`); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } }; const archive = () => modal.confirm({ title: `Archive ${d?.pack.name}?`, content: 'Agencies that installed it keep what they have.', okText: 'Archive', onOk: async () => { if (await save(`/api/console/packs/${id}`, 'PATCH', { archived: true }, 'Pack archived')) onClose(); } });
  return (
    <Drawer open size={820} title={d?.pack.name ?? 'Pack'} onClose={onClose} extra={d && <Space><Dropdown menu={{ items: [{ key: 'file', label: 'Download file', onClick: () => void get() }, ...(d.pack.kind === 'starter' ? [] : [{ key: 'archive', label: 'Archive', danger: true, onClick: archive }])] }}><Button loading={busy}>More</Button></Dropdown><Button onClick={() => void go(`/console/packs/${id}/edit`)}>{d.pack.kind === 'starter' ? 'Open' : 'Edit'}</Button><Button type="primary" onClick={() => setInstall(true)}>Install</Button></Space>}>
      <QueryState query={query}>{(x) => <><Problem error={problem} />{x.pack.description && <Typography.Paragraph>{x.pack.description}</Typography.Paragraph>}
        {shown && <><Space className="ss-gap-bottom"><Select aria-label="Version" value={shown.version} onChange={setVersion} options={x.versions.map((v) => ({ value: v.version, label: `Version ${v.version}` }))} /><Typography.Text type="secondary">{[shown.source, shown.created_by_name, formatDateTime(shown.created_at)].filter(Boolean).join(', ')}</Typography.Text></Space>{shown.notes && <Typography.Paragraph>{shown.notes}</Typography.Paragraph>}
          <Collapse size="small" className="ss-gap-bottom" items={shown.contents.map((c) => ({ key: c.key, label: `${c.label} (${c.count})`, children: (shown.items[c.key] ?? []).map((i) => <div key={i.key}>{i.label}</div>) }))} /><LeftOut rows={shown.leftOut} /></>}
        <Typography.Title level={5}>Installs</Typography.Title><InstallTable rows={x.installs.map((i) => ({ ...i, pack_name: x.pack.name }))} />
        {install && shown && <InstallDialog pack={x.pack} version={shown.version} agencies={agencies} onClose={() => setInstall(false)} />}
      </>}</QueryState>
    </Drawer>
  );
}
/** Compares first, one agency at a time or many, and installs only what was shown. */
export function InstallDialog({ pack, version, agencies, only, onClose }: { pack: { id: string; name: string }; version: number; agencies: Agency[]; only?: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [chosen, setChosen] = useState<string[]>(only ? [only] : []); const [results, setResults] = useState<Result_[] | null>(null);
  const q = useQuery({ queryKey: ['console', 'pack-preview', pack.id, version, chosen], enabled: chosen.length > 0 && !results, retry: false, queryFn: () => Promise.all(chosen.map((agencyId) => capi<Preview>(`/api/console/packs/${pack.id}/preview`, { json: { agencyId, version } }))) }); const seen = q.data ?? []; const ready = chosen.length > 0 && seen.length === chosen.length && !q.isFetching; const work = seen.filter((p) => !p.nothingToDo);
  const go = async () => { const r = await save<{ results: Result_[] }>(`/api/console/packs/${pack.id}/install`, 'POST', { agencyIds: work.map((p) => p.agency.id), version, tokens: Object.fromEntries(work.map((p) => [p.agency.id, p.token])) }, ''); if (r) setResults(r.results); };
  return (
    <Modal open title={`Install ${pack.name}, version ${version}`} okText={results ? 'Close' : 'Install'} okButtonProps={{ disabled: !results && (!ready || !work.length) }} confirmLoading={busy} onOk={() => (results ? onClose() : void go())} onCancel={onClose} width={860} destroyOnHidden><Problem error={problem ?? q.error} />
      {results ? results.map((r) => <Alert key={r.agencyId} className="ss-gap-bottom" showIcon type={r.ok ? (r.skipped?.length ? 'warning' : 'success') : 'error'} title={`${r.agencyName}: ${r.ok ? `${formatNumber(r.applied ?? 0)} installed` : r.message ?? 'Not installed'}`} description={r.skipped?.length ? r.skipped.map((s) => <div key={s.section + s.label}>{s.label}: {s.reason}</div>) : undefined} />) : <>
        {!only && <Select className="ss-full ss-gap-bottom" mode="multiple" aria-label="Agencies" placeholder="Agencies" value={chosen} onChange={setChosen} showSearch={{ optionFilterProp: 'label' }} options={agencies.filter((a) => a.status === 'active').map((a) => ({ value: a.id, label: `${a.name}, ${a.kindLabel}` }))} />}
        {q.isFetching && <Typography.Text type="secondary">Comparing</Typography.Text>}
        {seen.map((p) => <div key={p.agency.id}><Typography.Title level={5}>{p.agency.name}: {p.nothingToDo ? 'no differences' : `${p.totals.added} added, ${p.totals.changed} changed${p.totals.blocked ? `, ${p.totals.blocked} cannot be installed` : ''}`}</Typography.Title><Differences sections={p.sections} /></div>)}
      </>}
    </Modal>
  );
}
function Differences({ sections }: { sections: Section[] }) {
  const shown = sections.filter((s) => s.added || s.changed || s.blocked || s.wouldRemove.length); if (!shown.length) return null;
  return <Collapse size="small" className="ss-gap-bottom" items={shown.map((s) => ({ key: s.section, label: `${s.label}: ${s.added} added, ${s.changed} changed`, children: <>
    {s.items.filter((i) => i.change !== 'unchanged').slice(0, 200).map((i) => <div key={i.key} className="ss-gap-bottom"><Tag tone={i.problems.length ? 'bad' : i.change === 'added' ? 'good' : 'info'}>{i.problems.length ? 'Cannot be installed' : i.change === 'added' ? 'Added' : 'Changed'}</Tag><strong>{i.label}</strong>{[...i.problems, ...i.warnings, ...i.mapping].map((x) => <div key={x}><Typography.Text type="secondary">{x}</Typography.Text></div>)}{i.fields.map((f) => <div key={f.path}><Typography.Text type="secondary">{f.path.replace(/^data\./, '')}: </Typography.Text><Typography.Text delete>{word(f.from)}</Typography.Text> {word(f.to)}</div>)}</div>)}
    {s.wouldRemove.length > 0 && <Typography.Text type="secondary">Only in this agency, stays: {s.wouldRemove.map((w) => w.label).join(', ')}</Typography.Text>}</> }))} />;
}
