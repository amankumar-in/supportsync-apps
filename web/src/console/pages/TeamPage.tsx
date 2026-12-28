// Who covers while somebody is away, the roles that fill an Operator's permissions, and what is risky about who holds what.
// Precedents: Stripe's team roles, Google Workspace's pre-built admin roles, PagerDuty's overrides.
import { Button, Checkbox, Drawer, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { ListViews } from '../../ui/ListBar';
import { Facts, Page, Section } from '../../ui/Page';
import { useConsole, type ConsoleOption } from '../api';
import { PageHead, Problem, ListCard, ListName, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

export interface Role { key: string; name: string; keys: string[]; admin: boolean; own: boolean; people: string[] }
interface Person { user_id: string; name: string; role_key: string | null; role: string | null; admin: boolean; keys: number; agency: string | null; open: boolean; last_used: string | null; differs: { more: string[]; less: string[] } | null }
interface Away { id: string; user_id: string; name: string; cover: string; from_on: string; to_on: string; now: boolean; may: boolean; lacks: string[] }
interface Risk { key: string; user_id: string | null; title: string; why: string; tone: 'bad' | 'warn'; accepted: { by: string; until: string; reason: string } | null }
export interface Team { today: string; manage: boolean; me: string; people: ConsoleOption[]; away: Away[]; keys: Record<string, string>; roles: Role[]; operators: Person[]; risks: Risk[] }
const ROOT = '/api/console/team'; const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
export const useTeam = (enabled = true) => useConsole<Team>(['team'], ROOT, { enabled });

export function TeamPage() {
  const query = useTeam(); const [params, setParams] = useSearchParams(); const d = query.data; const tab = d?.manage ? params.get('tab') ?? 'cover' : 'cover'; const [role, setRole] = useState<Role | 'new' | null>(null); const [away, setAway] = useState(false); const waiting = d?.risks.filter((r) => !r.accepted).length ?? 0;
  return (
    <Page cards sheet className="lk">
      <PageHead title={d && !d.manage ? 'Cover' : 'Roles and cover'} actions={d && (tab === 'cover' ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAway(true)}>Add cover</Button> : tab === 'roles' ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setRole('new')}>New role</Button> : undefined)} />
      <QueryState query={query}>{(t) => <>
        {t.manage && <ListViews label="Roles and cover" items={[{ key: 'cover', label: 'Cover' }, { key: 'roles', label: 'Roles' }, { key: 'risks', label: 'Risks', count: waiting || undefined }].map((v) => ({ ...v, on: tab === v.key, onPick: () => setParams(v.key === 'cover' ? {} : { tab: v.key }, { replace: true }) }))} />}
        {!t.manage && <ListName name="Cover" />}
        {tab === 'roles' ? <Roles t={t} onOpen={setRole} /> : tab === 'risks' ? <Risks t={t} /> : <Cover t={t} />}
        {away && <AddCover t={t} onClose={() => setAway(false)} />}
        {role && <RoleDrawer key={role === 'new' ? 'new' : role.key} value={role === 'new' ? null : role} keys={t.keys} onClose={() => setRole(null)} />}
      </>}</QueryState>
    </Page>
  );
}

function Cover({ t }: { t: Team }) {
  const { save, busy, problem } = useSave();
  return <><Problem error={problem} /><ListCard><DataTable<Away> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} opens={null} dataSource={t.away} cards={['Covered by', 'Away', 'Cannot settle']} locale={{ emptyText: 'Nobody is away' }} columns={[
    { title: 'Operator', render: (_, w) => <strong>{w.name}</strong> }, { title: 'Covered by', dataIndex: 'cover' }, { title: 'Away', render: (_, w) => <>{formatDate(w.from_on)} to {formatDate(w.to_on)}{w.now && <> <Status tone="info">Now</Status></>}</> },
    // Cover gives no permission, so what stays undone is said here before the person leaves.
    { title: 'Cannot settle', render: (_, w) => <div className="pc-wrap">{w.lacks.length ? w.lacks.join('; ') : 'Nothing'}</div> },
    { title: '', key: 'do', align: 'right', render: (_, w) => w.may && <Button size="small" disabled={busy} aria-label={`End cover for ${w.name}`} onClick={() => void save(`${ROOT}/away/${w.id}`, 'DELETE', undefined, 'Cover ended')}>End cover</Button> },
  ]} /></ListCard></>;
}
function AddCover({ t, onClose }: { t: Team; onClose: () => void }) {
  const [form] = Form.useForm(); const { save, busy, problem } = useSave(); const who = Form.useWatch('user_id', form) as string | undefined;
  return <Modal open title="Add cover" okText="Add cover" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ user_id: t.me, from_on: t.today }} onFinish={async (v: Record<string, unknown>) => { if (await save(`${ROOT}/away`, 'POST', { user_id: t.me, ...v }, 'Cover added')) onClose(); }}>
      {t.manage && <Form.Item name="user_id" label="Who is away" rules={need('Who is away')}><Select showSearch={searchBox(t.people.length)} options={t.people} /></Form.Item>}
      <Form.Item name="cover_id" label="Covered by" extra="Sees their items on Today. Gets no new permissions." rules={need('Covered by')}><Select showSearch={searchBox(t.people.length)} options={t.people.filter((p) => p.value !== (who ?? t.me))} /></Form.Item>
      <Form.Item name="from_on" label="First day away" rules={need('First day away')}><DayInput /></Form.Item><Form.Item name="to_on" label="Last day away" rules={need('Last day away')}><DayInput /></Form.Item>
    </Form></Modal>;
}

function Roles({ t, onOpen }: { t: Team; onOpen: (r: Role) => void }) {
  const navigate = useNavigate(); const total = Object.keys(t.keys).length;
  return <>
    <ListCard><DataTable<Role> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} opens={{ run: onOpen }} dataSource={t.roles} cards={['Permissions', 'Operators']} columns={[
      { title: 'Role', render: (_, r) => <><strong>{r.name}</strong>{r.own && <div className="pc-quiet">Your own</div>}</> }, { title: 'Permissions', render: (_, r) => (r.admin ? 'All, as administrator' : r.keys.length ? `${r.keys.length} of ${total}` : 'Only looks') }, { title: 'Operators', render: (_, r) => r.people.join(', ') },
    ]} /></ListCard>
    <Section title="Operators" count={t.operators.length}>
      <DataTable<Person> rowKey="user_id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} opens={{ run: (p) => void navigate(`/console/operators?id=${encodeURIComponent(p.user_id)}`) }} dataSource={t.operators} cards={['Role', 'Compared with the role', 'Last used']} columns={[
        { title: 'Name', render: (_, p) => <><strong>{p.name}</strong>{(p.agency || !p.open) && <div className="pc-quiet">{p.open ? `Only ${p.agency}` : 'Account ended'}</div>}</> }, { title: 'Role', render: (_, p) => p.role ?? 'None' },
        { title: 'Compared with the role', render: (_, p) => (p.differs ? <div className="pc-wrap"><Status tone="warn">Different</Status>{p.differs.more.length > 0 && <div className="pc-quiet">Also: {p.differs.more.join('; ')}</div>}{p.differs.less.length > 0 && <div className="pc-quiet">Without: {p.differs.less.join('; ')}</div>}</div> : p.role ? 'The same' : '') },
        { title: 'Last used', render: (_, p) => (p.last_used ? formatDate(p.last_used) : 'Never') },
      ]} />
    </Section>
  </>;
}
function RoleDrawer({ value, keys, onClose }: { value: Role | null; keys: Record<string, string>; onClose: () => void }) {
  const [copy, setCopy] = useState(false); const [form] = Form.useForm(); const { save, busy, problem } = useSave(); const edits = !value || value.own || copy; const at = value?.own && !copy ? `${ROOT}/roles/${value.key}` : null;
  return <Drawer open size={640} className="ss-form-drawer" title={copy || !value ? 'New role' : value.name} onClose={onClose} extra={at && <Button danger disabled={busy || value!.people.length > 0} title={value!.people.length ? `${count(value!.people.length, 'Operator has', 'Operators have')} this role` : undefined} onClick={async () => { if (await save(at, 'DELETE', undefined, 'Role removed')) onClose(); }}>Remove</Button>}
    footer={<div className="ss-drawer-footer"><Button onClick={onClose}>{edits ? 'Cancel' : 'Close'}</Button>{edits ? <Button type="primary" loading={busy} onClick={() => form.submit()}>Save role</Button> : !value!.admin && <Button onClick={() => setCopy(true)}>Copy to a new role</Button>}</div>}>
    <Problem error={problem} />
    {edits ? <Form key={copy ? 'copy' : 'edit'} form={form} layout="vertical" initialValues={{ name: copy ? '' : value?.name, keys: value?.keys ?? [] }} onFinish={async (v: { name: string; keys: string[] }) => { if (await save(at ?? `${ROOT}/roles`, at ? 'PUT' : 'POST', v, 'Role saved')) onClose(); }}>
      <Form.Item name="name" label="Name" rules={need('Name')}><Input maxLength={60} /></Form.Item>
      <Form.Item name="keys" label="Permissions" required extra={at && value!.people.length > 0 ? 'Operators who have this role keep their permissions until you change each of them.' : undefined}><Checkbox.Group className="pc-modules" options={Object.entries(keys).map(([v, label]) => ({ value: v, label }))} /></Form.Item>
    </Form> : <Facts items={[['Permissions', value!.keys.length ? <ul key="k" className="pc-plain">{value!.keys.map((k) => <li key={k}>{keys[k]}</li>)}</ul> : 'None. Sees the pages without changing anything.'], value!.people.length > 0 && ['Operators', value!.people.join(', ')]]} />}
  </Drawer>;
}

function Risks({ t }: { t: Team }) {
  const [risk, setRisk] = useState<Risk | null>(null); const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm();
  return <><DataTable<Risk> rowKey="key" pagination={false} opens={null} dataSource={t.risks} cards={['State']} locale={{ emptyText: 'No risks' }} columns={[
    { title: 'Risk', render: (_, r) => <><strong>{r.title}</strong><div className="pc-quiet">{r.why}</div></> }, { title: 'State', width: '26%', render: (_, r) => (r.accepted ? <>Accepted until {formatDate(r.accepted.until)}<div className="pc-quiet">{r.accepted.by}: {r.accepted.reason}</div></> : <Status tone={r.tone}>Open</Status>) },
    { title: '', key: 'do', align: 'right', width: '14%', render: (_, r) => !r.accepted && r.tone !== 'bad' && r.user_id !== t.me && <Button size="small" aria-label={`Accept: ${r.title}`} onClick={() => { clear(); form.resetFields(); setRisk(r); }}>Accept</Button> },
  ]} />
    <Modal open={risk !== null} title="Accept for 90 days" okText="Accept" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setRisk(null)} destroyOnHidden><Problem error={problem} /><p>{risk?.title}</p>
      <Form form={form} layout="vertical" onFinish={async (v: { reason: string }) => { if (await save(`${ROOT}/risks/accept`, 'POST', { key: risk!.key, ...v }, 'Risk accepted')) setRisk(null); }}><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item></Form>
    </Modal></>;
}
