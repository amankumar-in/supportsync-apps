// One setup pack: what it holds, who has it, and its releases. It is changed in a draft that is kept as one goes, and saved as the next version.
// Precedents: Salesforce change sets and Notion's template editor.
import { Button, Checkbox, Dropdown, Form, Input, Modal, Space, Tabs } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDateTime, fromNow } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Page, Section } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState, Status } from '../bits';
import { useSave } from '../useSave';
import { ComparePanel } from './PackCompare';
import { ItemPanel, type Item } from './PackItemPanel';
import { LibraryPanel } from './PackLibrary';
import { ReleaseDialog, ReleaseList } from './PackReleases';

interface SectionOf { key: string; label: string; about: string; typed: boolean; items: Item[] }
interface Studio { pack: { id: string; name: string; description: string | null; archived: boolean }; builtIn: boolean; copies: Array<{ id: string; name: string }>; version: number; draft: { rev: number; base: number; at: string; by: string; behind: boolean } | null; rev: number; sections: SectionOf[]; sources: Array<{ value: string; label: string }> }
type Open = { what: 'item'; section: string; key: string | null } | { what: 'library' | 'compare' | 'save' | 'copy' | 'release' } | null;

export function PackEditPage() {
  const { id = '' } = useParams(); const query = useConsole<Studio>(['packs', id, 'draft'], `/api/console/packs/${id}/draft`); const me = useOperator().data; const may = Boolean(me?.keys.includes('packs.manage') && !me.scopeAgencyId);
  return <Page cards sheet><QueryState query={query}>{(d) => <Pack d={d} may={may} />}</QueryState></Page>;
}
function Pack({ d, may }: { d: Studio; may: boolean }) {
  const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'contents'; const [open, setOpen] = useState<Open>(null); const { save, busy, problem } = useSave(); const id = d.pack.id; const edits = may && !d.builtIn && !d.pack.archived; const close = () => setOpen(null); const full = d.sections.filter((s) => s.items.length); const at = open?.what === 'item' ? d.sections.find((s) => s.key === open.section) : undefined;
  const discard = () => Modal.confirm({ title: 'Discard the draft?', content: d.version ? `The pack goes back to version ${d.version}.` : 'The pack stays, without any item.', okText: 'Discard', okButtonProps: { danger: true }, onOk: () => save(`/api/console/packs/${id}/draft/discard`, 'POST', { rev: d.rev }, 'Draft discarded') });
  const more = [...(d.version > 1 || (d.draft && d.version) ? [{ key: 'compare', label: 'Compare versions', onClick: () => setOpen({ what: 'compare' }) }] : []), ...(edits && d.draft && d.version ? [{ key: 'release', label: 'Release', onClick: () => setOpen({ what: 'release' }) }] : []), ...(may && !d.builtIn && d.version ? [{ key: 'copy', label: 'Make a copy', onClick: () => setOpen({ what: 'copy' }) }] : []), ...(edits && d.draft ? [{ key: 'discard', label: 'Discard draft', danger: true, onClick: discard }] : [])];
  return <>
    <PageHead title={d.pack.name} back={{ to: '/console/packs', label: 'Setup packs' }} status={<Status tone={d.draft ? 'warn' : 'none'}>{d.draft ? `Draft${d.version ? ` after version ${d.draft.base}` : ''}` : d.version ? `Version ${d.version}` : 'Empty'}</Status>} subtitle={d.pack.description ?? undefined}
      actions={<Space wrap>{more.length > 0 && <MoreActions items={more} />}{may && d.builtIn && <Button onClick={() => setOpen({ what: 'release' })}>Release</Button>}{may && d.builtIn ? <Button type="primary" onClick={() => setOpen({ what: 'copy' })}>Make a copy</Button> : edits && d.draft ? <Button type="primary" onClick={() => setOpen({ what: 'save' })}>Save version</Button> : edits && d.version > 0 ? <Button type="primary" onClick={() => setOpen({ what: 'release' })}>Release</Button> : null}</Space>} />
    <Problem error={problem} />
    <Notice of={[d.builtIn && may && { tone: 'info', title: 'A built-in pack stays as it is', why: 'Change a copy instead.', action: d.copies[0] && <Link to={`/console/packs/${d.copies[0].id}/edit`}>Open {d.copies[0].name}</Link> }, d.pack.archived && { tone: 'warn', title: 'This pack is archived' }, d.draft?.behind && { tone: 'warn', title: `Version ${d.version} was saved after this draft began`, why: 'Saving the draft replaces it.', action: <Button type="link" onClick={() => setOpen({ what: 'compare' })}>Compare</Button> }]} />
    <Tabs activeKey={tab} onChange={(t) => setParams(t === 'contents' ? {} : { tab: t }, { replace: true })} items={[
      { key: 'contents', label: 'Contents', children: <>
        {(edits || d.draft) && <Space wrap className="ss-gap-bottom">{edits && <><Button icon={<Icon name="plus" />} onClick={() => setOpen({ what: 'library' })}>Add from library</Button><Dropdown menu={{ items: d.sections.filter((s) => s.typed && s.key !== 'picklists').map((s) => ({ key: s.key, label: s.label })), onClick: ({ key }) => setOpen({ what: 'item', section: key, key: null }) }}><Button>New item</Button></Dropdown></>}{d.draft && <span className="pc-quiet" title={formatDateTime(d.draft.at)}>Saved {fromNow(d.draft.at)} by {d.draft.by}</span>}</Space>}
        {!full.length && <Nothing title="This pack is empty" />}
        {full.map((s) => <Section key={s.key} title={s.label} count={s.items.length}><DataTable<Item> rowKey="id" size="small" opens={{ run: (i) => setOpen({ what: 'item', section: s.key, key: i.key }) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['Holds', 'Source']} dataSource={s.items} columns={[{ title: 'Item', render: (_, i) => <strong>{i.label}</strong> }, { title: 'Holds', render: (_, i) => i.lines.slice(0, 3).map((l, n) => <div key={n} className="pc-quiet">{l}</div>) }, { title: 'Source', render: (_, i) => (!i.source ? 'None' : <>{i.source.kind !== 'supportsync' && <Status tone={i.source.confirmed ? 'good' : 'warn'}>{i.source.confirmed ? 'Confirmed' : 'Not confirmed'}</Status>}<div className="pc-quiet">{i.source.kind === 'supportsync' ? 'SupportSync' : i.source.document}</div></>) }]} /></Section>)}
      </> },
      { key: 'agencies', label: 'Agencies', children: <Agencies id={id} /> }, { key: 'releases', label: 'Releases', children: <ReleaseList packId={id} edits={may} /> },
    ]} />
    {open?.what === 'item' && at && <ItemPanel key={`${at.key}:${open.key ?? ''}`} packId={id} rev={d.rev} section={at} item={at.items.find((i) => i.key === open.key) ?? null} edits={edits} saved={d.version > 0} sources={d.sources} onTake={() => setOpen({ what: 'library' })} onClose={close} />}
    {open?.what === 'library' && <LibraryPanel packId={id} rev={d.rev} has={new Set(d.sections.flatMap((s) => s.items.map((i) => i.id)))} onClose={close} />}{open?.what === 'compare' && <ComparePanel packId={id} version={d.version} draft={Boolean(d.draft)} onClose={close} />}{open?.what === 'release' && <ReleaseDialog packId={id} version={d.version} onClose={(done) => { close(); if (done) setParams({ tab: 'releases' }, { replace: true }); }} />}
    {open?.what === 'save' && <SaveDialog d={d} save={save} busy={busy} problem={problem} onClose={close} />}{open?.what === 'copy' && <CopyDialog id={id} name={d.pack.name} onClose={close} />}
  </>;
}
function SaveDialog({ d, save, busy, problem, onClose }: { d: Studio; onClose: () => void } & Pick<ReturnType<typeof useSave>, 'save' | 'busy' | 'problem'>) {
  const [form] = Form.useForm(); const submit = async (v: { notes: string; anyway?: boolean }) => { if (await save(`/api/console/packs/${d.pack.id}/draft/save`, 'POST', { rev: d.rev, notes: v.notes, anyway: v.anyway ?? false }, 'Version saved')) onClose(); };
  return <Modal open title={`Save version ${d.version + 1}`} okText="Save version" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void submit(v as { notes: string })}><Form.Item name="notes" label="What changed" rules={[{ required: true, whitespace: true, min: 3, message: 'What changed is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    {d.draft?.behind && <Form.Item name="anyway" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm this to save.'))) }]}><Checkbox>Replace version {d.version}</Checkbox></Form.Item>}</Form></Modal>;
}
function CopyDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const go = useNavigate(); const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const submit = async (v: { name: string }) => { const r = await save<{ id: string }>(`/api/console/packs/${id}/copy`, 'POST', v, 'Copied'); if (r) { onClose(); void go(`/console/packs/${r.id}/edit`); } };
  return <Modal open title="Make a copy" okText="Make a copy" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}><Problem error={problem} /><Form form={form} layout="vertical" initialValues={{ name: `${name}, our copy` }} onFinish={(v) => void submit(v as { name: string })}><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item></Form></Modal>;
}
function Agencies({ id }: { id: string }) {
  interface Row { agency_id: string; agency: string; version: number; at: string; by: string | null } const go = useNavigate(); const q = useConsole<{ latest: number; agencies: Row[] }>(['packs', id, 'agencies'], `/api/console/packs/${id}/agencies`);
  return <QueryState query={q}>{(d) => <DataTable<Row> rowKey="agency_id" opens={{ to: (r) => `/console/drift?agency=${r.agency_id}&pack=${id}`, run: (r) => void go(`/console/drift?agency=${r.agency_id}&pack=${id}`) }} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Version', 'Installed']} dataSource={d.agencies} locale={{ emptyText: 'No agency has this pack' }} columns={[{ title: 'Agency', render: (_, r) => <strong>{r.agency}</strong> }, { title: 'Version', render: (_, r) => <>Version {r.version}{r.version < d.latest && <> <Status tone="warn">Version {d.latest} is out</Status></>}</> }, { title: 'Installed', render: (_, r) => <>{formatDateTime(r.at)}<div className="pc-quiet">{r.by}</div></> }]} />}</QueryState>;
}
