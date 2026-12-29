// Starter packages of SupportSync, installed and updated by the agency itself: what each holds, every item with its source and what it does here, what a new version changed, and the way back.
// Precedents: Salesforce managed packages (install, upgrade without overwriting); Epic Foundation System updates (item by item, with the site's own version beside the new one).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useParams, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import '../../styles/setup.css';
import { useSize } from '../../ui/size';
import { Fold, Head, Notice, Page, Section, Status, type Tone } from '../../ui/Page';

interface Pack { id: string; name: string; about: string; version: number; holds: Array<{ label: string; count: number }>; installed: { version: number; at: string; by: string | null } | null; update: boolean }
/** The kinds of things in a package are named in the plural; one of them is not “1 programs”. */
const one = (s: string) => s.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
const lower = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const failed = (e: unknown) => (e instanceof Error ? e.message : 'Could not finish.');
export function StarterPackagesPage() {
  const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['starter-packages'], queryFn: () => act<{ packages: Pack[]; refused: string[] }>('list_starter_packages') });
  return <Page cards parts>
    <Head title="Starter packages" tab="Starter packages" />
    <Notice of={[q.error && { tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }, ...(q.data?.refused ?? []).map((name) => ({ tone: 'warn' as const, title: `${name} cannot be shown`, why: 'Ask SupportSync to repair this package.' }))]} />
    <DataTable<Pack> className="pg-rows" rowKey="id" loading={q.isLoading} pagination={false} dataSource={q.data?.packages ?? []} opens={{ to: (p) => `/setup/packages/${p.id}` }} cards={['Status']} locale={{ emptyText: 'No starter packages' }} columns={[
      { title: 'Package', key: 'name', render: (_, p) => <><strong>{p.name}</strong><div className="st-about">{p.holds.map((h) => `${h.count}\u00a0${h.count === 1 ? one(lower(h.label)) : lower(h.label)}`).join(', ')}</div></> },
      ...(phone ? [] : [{ title: 'Items', key: 'items', width: 90, align: 'right' as const, render: (_: unknown, p: Pack) => p.holds.reduce((n, h) => n + h.count, 0) }]),
      { title: 'Status', key: 'state', width: 210, render: (_, p) => <>{p.update ? <Status tone="warn">{`Version ${p.version} available`}</Status> : p.installed ? <Status tone="good">Installed</Status> : phone ? null : <Status tone="none">Not installed</Status>}{p.installed && <div className="st-about">{`Version ${p.installed.version}, ${formatDate(p.installed.at)}`}</div>}</> },
    ]} />
  </Page>;
}

type Choice = 'add' | 'update' | 'keep' | 'none' | 'blocked';
interface Line { field: string; label: string; from: string | null; to: string | null; inside?: string[] }
const sourceWords = (s: { label: string; document: string; edition: string }) => `Source: ${s.document}${/not recorded/.test(s.edition) || s.document.includes(s.edition) ? '' : `, ${s.edition}`}`;
interface Item { id: string; label: string; suggested: Choice; words: string; mine: boolean; changes: Line[]; problems: string[]; notes: string[]; source: { label: string; document: string; edition: string; confirmed: boolean; open: string | null } | null }
interface Detail { id: string; name: string; about: string; version: number; token: string; sections: Array<{ key: string; label: string; items: Item[] }>; installed: { version: number; at: string; by: string | null } | null; update: boolean; versions: Array<{ version: number; at: string; news: { added: string[]; changed: string[]; removed: string[] } }>; installs: Array<{ id: string; version: number; at: string; by: string | null; items: number; kept: number; taken_back: boolean }> }
const TONE: Record<Choice, Tone> = { add: 'good', update: 'info', keep: 'warn', none: 'none', blocked: 'bad' };

export function StarterPackagePage() {
  const { id = '' } = useParams(); const [params, setParams] = useSearchParams(); const { message } = App.useApp(); const { refresh } = useMeta(); const q = useQuery({ queryKey: ['starter-package', id], queryFn: () => act<Detail>('show_starter_package', { package: id }) }); const d = q.data;
  const [own, setOwn] = useState<Record<string, boolean>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [skipped, setSkipped] = useState<string[]>([]); const [back, setBack] = useState<string | null>(null);
  const items = d?.sections.flatMap((s) => s.items) ?? []; const can = (i: Item) => !['none', 'blocked'].includes(i.suggested); const on = (i: Item) => can(i) && (own[i.id] ?? i.suggested !== 'keep'); const chosen = items.filter(on); const kept = items.filter((i) => i.suggested === 'keep' && !on(i));
  const install = async () => { setBusy(true); setProblem(null); try { const r = await act<{ installed: number; skipped: Array<{ label: string; reason: string }>; message: string | null }>('install_starter_package', { package: id, version: d!.version, token: d!.token, items: chosen.map((i) => i.id) }); setOwn({}); setSkipped(r.skipped.map((x) => `${x.label}: ${x.reason}`)); await Promise.all([q.refetch(), refresh()]); if (r.message) setProblem(r.message); else message.success(`${count(r.installed, 'item')} installed`); } catch (e) { setProblem(failed(e)); await q.refetch(); } finally { setBusy(false); } };
  const put = (list: Item[], to: boolean) => setOwn((o) => ({ ...o, ...Object.fromEntries(list.filter(can).map((i) => [i.id, to])) }));
  return <Page cards parts>
    <Head title={d?.name ?? 'Starter package'} tab="Starter package" back={{ to: '/setup/packages', label: 'Starter packages' }} status={d && (d.update ? <Status tone="warn">{`Version ${d.version} available`}</Status> : d.installed ? <Status tone="good">Installed</Status> : <Status tone="none">Not installed</Status>)} about={d?.about}
      actions={d && <Button type="primary" loading={busy} disabled={!chosen.length} onClick={() => void install()}>{chosen.length ? `${d.installed ? 'Update' : 'Install'} ${count(chosen.length, 'item')}` : 'Nothing to install'}</Button>} />
    <Notice of={[q.error && { tone: 'bad', title: q.error.message }, problem && { tone: 'bad', title: problem }, skipped.length > 0 && { tone: 'warn', title: `${count(skipped.length, 'item')} not installed`, why: skipped.join(' ') }, kept.length > 0 && { tone: 'info', title: `${count(kept.length, 'item')} of your own ${kept.length === 1 ? 'stays' : 'stay'} as ${kept.length === 1 ? 'it is' : 'they are'}`, why: 'Tick an item to replace yours with the package’s version.' }]} />
    {!d ? !q.error && <Skeleton active /> : <PartTabs activeKey={params.get('tab') ?? 'items'} onChange={(t) => setParams(t === 'items' ? {} : { tab: t }, { replace: true })} items={[
      { key: 'items', label: 'Items', children: <>
        <p className="st-quiet">Automation rules are installed turned off. Templates need your approval before use. Check each rule marked “Not confirmed” against your contract.</p>
        {d.sections.map((s) => { const free = s.items.filter(can); return <Section key={s.key} title={s.label} count={s.items.length} extra={free.length > 1 && <Checkbox checked={free.every(on)} indeterminate={free.some(on) && !free.every(on)} onChange={(e) => put(free, e.target.checked)}>All</Checkbox>}>
          <ul className="st-items">{s.items.map((i) => <li key={i.id}>
            <Checkbox checked={on(i)} disabled={!can(i)} onChange={(e) => put([i], e.target.checked)}><strong>{i.label}</strong></Checkbox><Status tone={TONE[i.suggested]}>{i.words}</Status>
            {(i.source || i.problems.length > 0 || i.notes.length > 0) && <div className="st-more">{i.source && <span>{sourceWords(i.source)}{!i.source.confirmed && <Status tone="warn">Not confirmed</Status>}</span>}{i.source?.open && <span>{i.source.open}</span>}{[...i.problems, ...i.notes].map((t) => <span key={t}>{t}</span>)}</div>}
            {i.changes.length > 0 && <div className="st-more"><Fold title="Compare" summary={`${count(i.changes.length, 'difference')} from yours`}><dl className="fs-lines">{i.changes.map((l) => <div key={l.field}><dt>{l.label}</dt><dd>{l.inside ? <ul>{l.inside.map((x, n) => <li key={n}>{x}</li>)}</ul> : <><span><small>Yours</small>{l.from ?? 'Empty'}</span><span><small>Package</small>{l.to ?? 'Empty'}</span></>}</dd></div>)}</dl></Fold></div>}
          </li>)}</ul>
        </Section>; })}</> },
      { key: 'versions', label: 'Versions', children: <ol className="st-versions">{d.versions.map((v) => { const n = v.news; const parts = [n.added.length && ['Added', n.added], n.changed.length && ['Changed', n.changed], n.removed.length && ['Taken out', n.removed]].filter(Boolean) as Array<[string, string[]]>; return <li key={v.version}><h3>{`Version ${v.version}`} <small>{formatDate(v.at)}</small></h3>{parts.length ? parts.map(([w, list]) => <p key={w}><strong>{w}:</strong> {list.join(', ')}</p>) : <p>First version</p>}</li>; })}</ol> },
      { key: 'installs', label: d.installs.length ? `Installs (${d.installs.length})` : 'Installs', children: <DataTable<Detail['installs'][number]> className="pg-rows" rowKey="id" pagination={false} dataSource={d.installs} opens={null} cards={['Items', 'By']} locale={{ emptyText: 'No installs' }} columns={[
        { title: 'Install', key: 'v', render: (_, i) => <strong>{`Version ${i.version}`}</strong> }, { title: 'When', key: 'at', render: (_, i) => formatDateTime(i.at) }, { title: 'By', key: 'by', render: (_, i) => i.by ?? 'SupportSync' }, { title: 'Items', key: 'n', render: (_, i) => `${i.items}${i.kept ? `, ${i.kept} kept as yours` : ''}` },
        { title: '', key: 'do', render: (_, i) => (i.taken_back ? <Status tone="none">Taken back</Status> : <Button size="small" onClick={() => setBack(i.id)}>Take back</Button>) },
      ]} /> },
    ]} />}
    {back && <TakeBack id={back} onClose={() => setBack(null)} onDone={async () => { setBack(null); await Promise.all([q.refetch(), refresh()]); message.success('Package taken back'); }} />}
    {d && !d.installed && <p className="st-quiet">Something is missing? <Link to="/admin?tab=requests&ask=missing">Ask SupportSync</Link></p>}
  </Page>;
}
function TakeBack({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const q = useQuery({ queryKey: ['package-removal', id], queryFn: () => act<{ possible: boolean; items: Array<{ label: string; section: string; does: string; why: string | null }> }>('preview_package_removal', { install_id: id }), gcTime: 0 });
  const go = async (v: { reason: string }) => { setBusy(true); setProblem(null); try { await act('take_back_package', { install_id: id, reason: v.reason }); await onDone(); } catch (e) { setProblem(failed(e)); } finally { setBusy(false); } };
  return <Modal open width={640} title="Take back this install" okText="Take back" okButtonProps={{ danger: true, disabled: !q.data?.possible }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    <Notice of={[(problem || q.error) && { tone: 'bad', title: problem ?? q.error!.message }, q.data && !q.data.possible && { tone: 'warn', title: 'Nothing can be taken back', why: 'Every item was changed since or is in use.' }]} />
    {!q.data ? !q.error && <Skeleton active /> : <DataTable className="pg-rows" rowKey={(r) => `${r.section}:${r.label}`} size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} opens={null} dataSource={q.data.items} columns={[{ title: 'Item', key: 'l', render: (_, r) => <><strong>{r.label}</strong><div className="st-about">{r.section}</div></> }, { title: 'What happens', key: 'd', render: (_, r) => <>{r.does}{r.why && <div className="st-about">{r.why}</div>}</> }]} />}
    <Form form={form} layout="vertical" className="ss-gap-top" preserve={false} onFinish={(v) => void go(v)}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item></Form>
  </Modal>;
}
