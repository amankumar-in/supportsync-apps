// Find a person who works at an agency, see how their account stands, help them back in, and learn why they do not see something. Staff only, never members.
// Precedents: Okta's people search and Salesforce's "Why can this user see this?", asked the other way round.
import { Alert, App, Button, Drawer, Form, Input, Select, Space } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Facts, Notice, Page, Panel, Section } from '../../ui/Page';
import { capi, errorText, useConsole, useOperator } from '../api';
import { PageHead, Problem, ListCard, ListName, QueryState, Status } from '../bits';
import { useSave } from '../useSave';
import { CopyLink } from './NewAgencyPage';

type State = 'active' | 'invited' | 'off' | 'locked';
interface Person { agencyId: string; agency: string; userId: string; name: string; email: string; role: string; state: State; lockedUntil: string | null; lastSignIn: string | null; twoStep: boolean; invitation: { sentAt: string; expiresAt: string; expired: boolean } | null; operator: boolean }
interface Detail { person: Person; sessions: number; elsewhere: { any: boolean; names: string[] }; topics: Array<{ value: string; label: string; group: string }>; recovery: { waiting: boolean } | null }
interface Answer { code: string; title: string; why: string; who: string | null; to: { path: string; label: string } | null; next: string[] }

const STATE: Record<State, [string, 'good' | 'warn' | 'bad' | 'none']> = { active: ['Active', 'good'], invited: ['Invited', 'warn'], off: ['Turned off', 'none'], locked: ['Locked', 'bad'] };
const Standing = ({ p }: { p: Person }) => <Status tone={STATE[p.state][1]}>{p.state === 'invited' && p.invitation?.expired ? 'Invitation expired' : STATE[p.state][0]}</Status>;

export function PeoplePage() {
  const [form] = Form.useForm<{ text: string }>(); const [found, setFound] = useState<{ people: Person[]; more: boolean } | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [open, setOpen] = useState<Person | null>(null); const asked = useRef(0);
  // The words that were looked for stay on this page: they are in no address and no history of the browser.
  const find = async (text: string) => { const turn = ++asked.current; setBusy(true); setProblem(null); try { const r = await capi<{ people: Person[]; more: boolean }>('/api/console/people/search', { json: { text } }); if (turn === asked.current) setFound(r); } catch (e) { if (turn === asked.current) { setFound(null); setProblem(errorText(e)); } } finally { if (turn === asked.current) setBusy(false); } };
  return (
    <Page cards sheet className="lk">
      <PageHead title="Find a person" />
      <ListName name="Find a person" />
      <Panel><Form form={form} className="pc-find" onFinish={(v) => void find(v.text)}>
        <Form.Item name="text" rules={[{ required: true, whitespace: true, message: 'Name or email is required.' }]}><Input type="search" size="large" autoFocus allowClear autoComplete="off" spellCheck={false} maxLength={200} aria-label="Name or email of a staff member" placeholder="Staff name or whole email address" /></Form.Item>
        <Button type="primary" size="large" htmlType="submit" loading={busy}>Find</Button>
      </Form></Panel>
      <Problem error={problem} />
      {found && <>
        {found.more && <Notice of={[{ tone: 'info', title: `Only the first ${found.people.length} are shown`, why: 'Enter more of the name, or the email address.' }]} />}
        <ListCard><DataTable<Person> rowKey={(p) => p.agencyId + p.userId} pagination={false} scroll={{ x: 'max-content' }} cards={['State', 'Agency', 'Role']} dataSource={found.people} opens={{ run: setOpen }} locale={{ emptyText: 'No staff account found' }} columns={[
          { title: 'Name', render: (_, p) => <><strong>{p.name}</strong><div className="pc-quiet">{p.email}</div></> }, { title: 'Agency', dataIndex: 'agency' }, { title: 'Role', dataIndex: 'role' }, { title: 'State', render: (_, p) => <Standing p={p} /> },
          { title: 'Last sign-in', render: (_, p) => (p.lastSignIn ? formatDate(p.lastSignIn) : 'Never') }, { title: 'Two-step', render: (_, p) => (p.twoStep ? 'On' : 'Off') },
        ]} /></ListCard>
      </>}
      {open && <PersonPanel key={open.agencyId + open.userId} of={open} onChanged={() => { const text = form.getFieldValue('text') as string | undefined; if (text) void find(text); }} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function PersonPanel({ of, onChanged, onClose }: { of: Person; onChanged: () => void; onClose: () => void }) {
  const path = `/api/console/agencies/${of.agencyId}/people/${encodeURIComponent(of.userId)}`; const query = useConsole<Detail>(['person', of.agencyId, of.userId], path); const may = useOperator().data?.keys.includes('tenants.manage') ?? false; const { modal } = App.useApp(); const { save, busy, problem } = useSave(); const [invite, setInvite] = useState<{ url: string; code: string | null } | null>(null);
  const send = async () => { const r = await save<{ url: string; code: string | null }>(`/api/console/agencies/${of.agencyId}/invitations/${encodeURIComponent(of.userId)}`, 'POST', undefined, 'Invitation sent'); if (r) { setInvite(r); onChanged(); } };
  const unlock = async () => { if (await save(`${path}/unlock`, 'POST', undefined, 'Sign-in unlocked')) onChanged(); };
  const signOut = (others: string[]) => modal.confirm({ title: `Sign ${of.name} out everywhere?`, content: `${others.length ? `All their devices, also at ${others.join(', ')}.` : 'All their devices.'} What they have not saved is lost. They can sign in again at once.`, okText: 'Sign out everywhere', okButtonProps: { danger: true }, onOk: async () => { if (await save(`${path}/sign-out`, 'POST', undefined, 'Signed out everywhere')) onChanged(); } });
  return (
    <Drawer open size={640} title={of.name} onClose={onClose}>
      <QueryState query={query}>{(d) => { const p = d.person; const act = may && !p.operator; const elsewhere = d.elsewhere.any && !d.elsewhere.names.length; return <>
        <Problem error={problem} />
        <Facts items={[['Agency', <Link key="a" to={`/console/agencies/${p.agencyId}`}>{p.agency}</Link>], ['Email', p.email], ['Role', p.role], ['State', <Standing key="s" p={p} />], p.lockedUntil && ['Locked until', formatDateTime(p.lockedUntil)], p.invitation && [p.invitation.expired ? 'Invitation expired' : 'Invitation', `Sent ${formatDate(p.invitation.sentAt)}, ${p.invitation.expired ? 'ended' : 'valid until'} ${formatDate(p.invitation.expiresAt)}`], ['Last sign-in', p.lastSignIn ? formatDate(p.lastSignIn) : 'Never'], ['Signed in now', d.sessions ? `On ${count(d.sessions, 'device')}` : 'No'], ['Two-step', p.twoStep ? 'On' : 'Off']]} />
        <Space wrap className="ss-gap-top">
          {act && p.state === 'invited' && <Button data-saves loading={busy} onClick={() => void send()}>Send the invitation again</Button>}
          {act && p.state === 'locked' && <Button data-saves loading={busy} onClick={() => void unlock()}>Unlock sign-in</Button>}
          {act && d.sessions > 0 && !elsewhere && <Button data-saves loading={busy} onClick={() => signOut(d.elsewhere.names)}>Sign out everywhere</Button>}
          {may && d.recovery && <Link to={`/console/agencies/${p.agencyId}`}><Button>{d.recovery.waiting ? 'Open the recovery that waits' : 'Let the only administrator back in'}</Button></Link>}
        </Space>
        {act && d.sessions > 0 && elsewhere && <p className="pc-quiet">This person also works at another agency. Only an Operator for all agencies can sign them out.</p>}
        {p.operator && <p className="pc-quiet">This person is an Operator too. Their sign-in is managed under Operators.</p>}
        {invite && <div className="ss-gap-top"><CopyLink label="Invitation" url={invite.url} />{invite.code && <Alert type="info" showIcon className="ss-gap-top" title={<>Enrollment code: <strong className="ss-num">{invite.code}</strong></>} description="Read it to them by phone. It works once, for 72 hours, and is not shown again." />}</div>}
        <Section title="Why can’t they see it?"><Why path={path} topics={d.topics} /></Section>
        <p className="pc-quiet">Roles and access are changed by an administrator of the agency, under Staff.</p>
      </>; }}</QueryState>
    </Drawer>
  );
}

function Why({ path, topics }: { path: string; topics: Detail['topics'] }) {
  const [topic, setTopic] = useState<string>(); const query = useConsole<Answer>(['why', path, topic], `${path}/why?topic=${encodeURIComponent(topic ?? '')}`, { enabled: Boolean(topic), gcTime: 0 });
  const groups = [...new Set(topics.map((t) => t.group))].map((label) => ({ label, options: topics.filter((t) => t.group === label).map(({ value, label: name }) => ({ value, label: name })) })); const a = query.data;
  return <>
    <Form.Item label="Page or feature" layout="vertical"><Select aria-label="Page or feature" className="ss-full" placeholder="Choose what they are looking for" showSearch={searchBox(topics.length)} value={topic} onChange={setTopic} options={groups} /></Form.Item>
    {topic && <QueryState query={query}>{() => a && <div className="pc-why" role="status">
      <h3><Status tone={a.code === 'yes' ? 'good' : a.code === 'limit' ? 'warn' : 'bad'}>{a.title}</Status></h3><p>{a.why}</p>
      {(a.who || a.to) && <Facts items={[a.who && ['Who can change it', a.who], a.to && ['Where', <Link key="t" to={a.to.path}>{a.to.label}</Link>]]} />}
      {a.next.length > 0 && <ul>{a.next.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>}</QueryState>}
  </>;
}
