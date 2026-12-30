// Admin › Assistant: each AI feature on or off and for which health plans, for whom, how much, and what it did. Precedent: Microsoft 365 admin center, Copilot settings and usage.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Descriptions, Form, InputNumber, Modal, Progress, Select, Switch, Tag } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { LeftOut } from '../../platform/LeftOut';
import { Choose, searchBox } from '../../ui/Choose';
import { useSize } from '../../ui/size';
import { Head, Notice, Page, Section, Status } from '../../ui/Page';
import { useAiSettings } from '../ai/WriteWithAi';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/assistant.css';

interface Settings { on: boolean; roles_off: string[]; monthly_tokens: number }
interface Feature { key: string; name: string; on: boolean; off_cells: string[]; paused: string | null; paused_cells: string[]; tokens: number; requests: number }
interface Setup { settings: Settings; problem: string | null; used: number; version: string; roles: Array<{ key: string; name: string }>; people: Array<{ name: string | null; tokens: number; requests: number }>; features: Feature[]; cells: Array<{ value: string; label: string }>; provider: { name: string; model: string; region: string; approvedForMemberData: boolean }; fictional_only: boolean }
interface Run { id: string; person: string | null; role: string | null; started_at: string; outcome: string; used_for: string; model: string | null; config: string | null; knowledge: string | null; member: { id: string; name: string } | null; members: number; restricted: boolean; cells: Array<{ plan: string; program: string }>; sources: Array<{ title: string; page: number | null; cited: boolean }>; draft: { status: string; by: string | null } | null; steps: Array<{ title: string; effect: string; status: string; at: string }> }

const millions = (n: number) => (n < 100_000 ? n.toLocaleString('en-US') : `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} million`);
const ENDED: Record<string, { label: string; tone: 'none' | 'warn' | 'bad' | 'info' }> = { answered: { label: 'Answered', tone: 'none' }, fallback: { label: 'Not in the library', tone: 'warn' }, refused: { label: 'Declined', tone: 'warn' }, asked: { label: 'Asked a question', tone: 'none' }, waiting: { label: 'Awaiting confirmation', tone: 'none' }, stopped: { label: 'Stopped', tone: 'warn' }, failed: { label: 'Failed', tone: 'bad' }, running: { label: 'Working', tone: 'info' } };
const STEP: Record<string, { label: string; color?: string }> = { done: { label: 'Done' }, failed: { label: 'Refused or failed', color: 'red' }, waiting: { label: 'Not confirmed', color: 'gold' }, cancelled: { label: 'Canceled' }, expired: { label: 'Not confirmed' }, running: { label: 'Working', color: 'blue' } };

export function AssistantAdminPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const setup = can('setup.agency'); const log = can('audit.view'); const tab = params.get('tab') === 'activity' && log ? 'activity' : setup ? 'settings' : 'activity';
  const items = [...(setup ? [{ key: 'settings', label: 'Settings', children: <SettingsTab /> }] : []), ...(log ? [{ key: 'activity', label: 'Activity', children: <ActivityTab /> }] : [])];
  return <Page cards parts className="is-setup"><Head title="Assistant" save={tab === 'settings' && <Button type="primary" htmlType="submit" form="assistant-settings">Save</Button>} /><PartTabs activeKey={tab} onChange={(t) => setParams(t === 'settings' ? {} : { tab: t }, { replace: true })} items={items} /></Page>;
}

function SettingsTab() {
  const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ on: boolean; roles: string[]; millions: number }>(); const [open, setOpen] = useState<Feature | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['assistant', 'settings'], queryFn: () => act<Setup>('get_assistant_settings', {}) });
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />; if (!data) return <div aria-busy="true" />;
  const s = data.settings; const share = Math.min(100, Math.round((data.used / s.monthly_tokens) * 100)); const cell = (c: string) => data.cells.find((x) => x.value === c)?.label ?? c;
  const save = async (v: { on: boolean; roles: string[]; millions: number }) => { if (busy) return; setBusy(true); try { await act('save_assistant_settings', { on: v.on, roles_off: data.roles.map((r) => r.key).filter((k) => !v.roles.includes(k)), monthly_tokens: Math.round(v.millions * 1_000_000) }); await client.invalidateQueries({ queryKey: ['assistant'] }); message.success('Assistant settings saved'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return (
    <>
      {data.problem && s.on && <Notice of={[{ tone: 'warn', title: data.problem }]} />}
      <Section title="Use">
        <Form form={form} name="assistant-settings" layout="vertical" className="pg-asks" requiredMark={false} onFinish={(v) => void save(v)} initialValues={{ on: s.on, roles: data.roles.map((r) => r.key).filter((k) => !s.roles_off.includes(k)), millions: s.monthly_tokens / 1_000_000 }}>
          <Form.Item name="on" label="All AI features" valuePropName="checked" extra="When this is off, AI no longer checks member messages for signs of danger. Clear words of danger still raise an alarm. Every other message shows “Not read for danger by AI” in the inbox until someone opens it."><Switch checkedChildren="On" unCheckedChildren="Off" /></Form.Item>
          <Form.Item name="roles" label="Roles that can use AI features" required><RolesChoice roles={data.roles} /></Form.Item>
          <Form.Item name="millions" label="Monthly limit" rules={[{ required: true, message: 'Monthly limit is required.' }]} extra={<>Prepared drafts stop at 90% of the limit, writing with AI at 95%, everything else at 100%.<span className="as-used">{millions(data.used)} tokens used this month<Progress percent={share} status={share >= 80 ? 'exception' : 'normal'} size="small" aria-label="Share of the monthly limit used" /></span></>}><InputNumber min={1} max={5000} precision={0} suffix="million tokens" className="as-limit" /></Form.Item>
        </Form>
      </Section>
      <Section title="AI features">
        <DataTable<Feature> className="pg-rows" cards={['State', 'Off for']} opens={{ run: setOpen }} rowKey="key" dataSource={data.features} pagination={false} scroll={{ x: 'max-content' }} columns={[
          { title: 'Feature', render: (_, f) => <strong>{f.name}</strong> }, { title: 'State', render: (_, f) => (f.paused ? <Status tone="warn">Paused by SupportSync</Status> : <Status tone={f.on && s.on ? 'good' : 'none'}>{f.on && s.on ? 'On' : 'Off'}</Status>) },
          ...(data.features.some((f) => f.off_cells.length + f.paused_cells.length) ? [{ title: 'Off for', render: (_: unknown, f: Feature) => [...new Set([...f.off_cells, ...f.paused_cells])].map(cell).join('; ') }] : []), { title: 'Requests this month', align: 'right', render: (_, f) => f.requests || '' }, { title: 'Tokens', align: 'right', render: (_, f) => (f.tokens ? millions(f.tokens) : '') }]} />
      </Section>
      {open && <FeatureDialog f={open} cells={data.cells} onClose={() => setOpen(null)} />}
      <Section title="AI provider">
        <Descriptions column={{ xs: 1, md: 2 }} size="small" items={[{ key: 'n', label: 'Provider', children: data.provider.name }, { key: 'm', label: 'Model', children: data.provider.model }, { key: 'r', label: 'Processed in', children: data.provider.region }, { key: 'v', label: 'Version', children: data.version }, { key: 'a', label: 'Agreement for member data', children: data.provider.approvedForMemberData ? <Status tone="good">On file</Status> : <Status tone="warn">None</Status> }]} />
        {!data.provider.approvedForMemberData && <p className="ss-quiet">Without an agreement, the assistant works only for agencies that hold fictional records.</p>}
        <p className="ss-quiet">Social Security numbers are never sent. Restricted records are sent only for tags where the privacy officer allows AI.</p>
      </Section>
      {data.people.length > 0 && <Section title="Use this month by staff"><DataTable className="pg-rows" opens={null} size="small" rowKey={(r) => r.name ?? '-'} dataSource={data.people} pagination={false} columns={[{ title: 'Staff', render: (_, r) => <strong>{r.name ?? 'Former user'}</strong> }, { title: 'Requests', align: 'right', dataIndex: 'requests' }, { title: 'Tokens', align: 'right', render: (_, r) => millions(r.tokens) }]} /></Section>}
    </>
  );
}

/** Every role, or the ones that are ticked. */
function RolesChoice({ roles, value = [], onChange }: { roles: Array<{ key: string; name: string }>; value?: string[]; onChange?: (v: string[]) => void }) {
  const [some, setSome] = useState(value.length < roles.length);
  return <>
    <Choose value={some ? 'some' : 'all'} onChange={(v) => { setSome(v === 'some'); if (v === 'all') onChange?.(roles.map((r) => r.key)); }} options={[{ value: 'all', label: 'All roles' }, { value: 'some', label: 'Only some roles' }]} />
    {some && <Checkbox.Group className="as-roles ss-gap-top" value={value} onChange={(v) => onChange?.(v as string[])} options={roles.map((r) => ({ value: r.key, label: r.name }))} />}
  </>;
}

/** One feature: on or off, for which health plans and programs not, and for prepared drafts which kinds. */
function FeatureDialog({ f, cells, onClose }: { f: Feature; cells: Setup['cells']; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<{ on: boolean; off: string[]; kinds?: string[] }>(); const on = Form.useWatch('on', form) ?? f.on; const kinds = useAiSettings().data; const [busy, setBusy] = useState(false); const drafts = f.key === 'drafts' && kinds;
  const save = async (v: { on: boolean; off?: string[]; kinds?: string[] }) => {
    setBusy(true); try { await act('save_ai_feature', { feature: f.key, on: v.on, off_for: v.on ? v.off ?? [] : [] }); if (drafts && v.on && v.kinds) await act('save_ai_settings', { drafts: v.kinds }); await client.invalidateQueries({ queryKey: ['assistant'] }); void message.success('Settings saved'); onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title={f.name} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      {f.paused && <Notice of={[{ tone: 'warn', title: 'Paused by SupportSync', why: f.paused }]} />}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)} initialValues={{ on: f.on, off: f.off_cells }}>
        <Form.Item name="on" label="Staff can use it" valuePropName="checked"><Switch checkedChildren="On" unCheckedChildren="Off" /></Form.Item>
        {on && cells.length > 0 && <Form.Item name="off" label="Off for these health plans and programs"><Select mode="multiple" allowClear placeholder="None" options={cells} showSearch={searchBox(cells.length)} /></Form.Item>}
        {on && drafts && <Form.Item name="kinds" label="Kinds of drafts" initialValue={kinds.kinds.map((k) => k.key).filter((k) => kinds.drafts[k])}><Checkbox.Group className="as-roles" options={kinds.kinds.map((k) => ({ value: k.key, label: k.label }))} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** A request that failed made no draft that anybody could decide on. */
const draft = (r: Run) => (r.outcome === 'failed' ? '' : r.draft?.status ?? '');
const changes = (r: Run) => r.steps.filter((s) => s.effect !== 'read' && s.status === 'done').length;
function ActivityTab() {
  const [page, setPage] = useState(1); const [days, setDays] = useState(30); const [user, setUser] = useState<string | null>(null); const phone = useSize() === 'phone';
  const { data, error, refetch, isPending } = useQuery({ queryKey: ['assistant', 'activity', page, days, user], queryFn: () => act<{ runs: Run[]; total: number }>('get_assistant_activity', { page, days, user_id: user }) });
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />; const runs = data?.runs ?? [];
  return (
    <>
      <section className="pg-sheet"><div className="ss-list-toolbar as-who"><UserInput value={user ?? undefined} onChange={(v) => { setUser((v as string) ?? null); setPage(1); }} placeholder="Staff" /><Select value={days} aria-label="Period" onChange={(v) => { setDays(v); setPage(1); }} options={[{ value: 7, label: 'Last 7 days' }, { value: 30, label: 'Last 30 days' }, { value: 90, label: 'Last 90 days' }, { value: 365, label: 'Last year' }]} /></div>
      <DataTable<Run> className="pg-rows"
        cards={['Member', 'Result']} opens={null} rowKey="id" size="middle" loading={isPending} dataSource={runs} locale={{ emptyText: 'No assistant activity' }} pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
        expandable={{ expandedRowRender: (r) => <Details r={r} /> }}
        columns={[{ title: 'Staff', render: (_, r) => <><strong>{r.person ?? 'Former user'}</strong>{phone && <small className="l-quiet l-block">{r.used_for} · {formatDateTime(r.started_at)}</small>}</> }, ...(phone ? [] : [{ title: 'Role', render: (_: unknown, r: Run) => r.role ?? '' }, { title: 'Time', render: (_: unknown, r: Run) => formatDateTime(r.started_at) }, { title: 'Used for', dataIndex: 'used_for' }]), { title: 'Member', render: (_, r) => (r.restricted ? 'Restricted' : r.member ? <Link to={`/o/member/${r.member.id}`}>{r.member.name}</Link> : r.members ? `${r.members} members` : '') }, { title: 'Result', render: (_, r) => <Status tone={ENDED[r.outcome]?.tone ?? 'none'}>{ENDED[r.outcome]?.label ?? r.outcome}</Status> }, ...(runs.some(draft) ? [{ title: 'Draft', render: (_: unknown, r: Run) => draft(r) }] : []), ...(runs.some(changes) ? [{ title: 'Changes', align: 'right' as const, render: (_: unknown, r: Run) => changes(r) || '' }] : [])]}
      />
      <LeftOut what="Requests about members you can’t open aren’t shown." /></section>
    </>
  );
}
function Details({ r }: { r: Run }) {
  return (
    <>
      <Descriptions column={{ xs: 1, md: 2 }} size="small" items={[
        ...(r.cells.length ? [{ key: 'c', label: 'Health plan and program', children: r.cells.map((c) => `${c.plan}, ${c.program}`).join('; ') }] : []), ...(r.draft?.by ? [{ key: 'd', label: 'Draft', children: `${r.draft.status}, ${r.draft.by}` }] : []),
        { key: 'm', label: 'Model', children: r.model ?? 'Not recorded' }, { key: 'v', label: 'Version', children: r.config ?? 'Not recorded' }, ...(r.knowledge ? [{ key: 'k', label: 'Guidance library of', children: formatDate(r.knowledge) }] : [])]} />
      {r.sources.length > 0 && <ul className="l-list l-grid l-g6 ss-gap-top">{r.sources.map((s, i) => <li key={i}><span>{s.title}{s.page ? `, p. ${s.page}` : ''}</span><Tag>{s.cited ? 'Cited' : 'Read'}</Tag></li>)}</ul>}
      {r.steps.length > 0 && <ul className="l-list l-grid l-g6 ss-gap-top">{r.steps.map((s, i) => <li key={i}><span>{s.title}</span>{s.effect === 'final' && <Tag>Needs confirmation</Tag>}{s.status !== 'done' && <Tag color={STEP[s.status]?.color}>{STEP[s.status]?.label ?? s.status}</Tag>}</li>)}</ul>}
    </>
  );
}
