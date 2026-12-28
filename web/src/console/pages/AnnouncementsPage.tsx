// Announcements to the staff of agencies: whom each one reaches, how staff see it, and who has not read it yet.
// Precedents: Intercom's news, Statuspage (who hears it stands beside what is said).
import { Button, Checkbox, Drawer, Form, Input, Modal, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { AnnouncementFull, AnnouncementLine, type StaffNotice } from '../../shell/Announcements';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { ListViews } from '../../ui/ListBar';
import { Facts, Fold, MoreActions, Notice, Page, Section, type Tone } from '../../ui/Page';
import { capi, errorText, useConsole, useOperator, useOptions, type ConsoleOption } from '../api';
import { ListCard, PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { ReasonModal } from '../ReasonModal';
import { useSave } from '../useSave';

const ROOT = '/api/console/announcements';
type Kind = StaffNotice['kind']; type State = 'draft' | 'waiting' | 'planned' | 'sent' | 'ended' | 'replaced' | 'down'; type Staff = 'admins' | 'billing' | 'supervisors';
const KIND: Record<Kind, string> = { news: 'News', action: 'Change that needs action', planned: 'Planned work' }; const STAFF: Record<Staff, string> = { admins: 'Administrators', billing: 'Billing', supervisors: 'Supervisors' };
const STATE: Record<State, [string, Tone]> = { draft: ['Draft', 'none'], waiting: ['Waits for approval', 'warn'], planned: ['Planned', 'info'], sent: ['Shown now', 'good'], ended: ['Ended', 'none'], replaced: ['Replaced', 'none'], down: ['Taken down', 'none'] };
interface Audience { to: 'all' | 'some' | 'named'; kinds: string[]; programs: string[]; plans: string[]; counties: string[]; packages: string[]; rings: string[]; agencies: string[] }
interface Line { id: string; version: number; kind: Kind; title: string; state: State; agencies: number; people: number; read: number; starts_on: string; ends_on: string; must_read: boolean; by: string; updated_at: string }
interface List { today: string; announcements: Line[]; choices: { agencies: ConsoleOption[]; counties: string[]; rings: string[] | null; only: string | null } }
interface Words { kind: Kind; title: string; text: string; link: string | null; link_label: string | null; act_by: string | null; must_read: boolean; email_admins: boolean; audience: Audience; staff: Staff[]; starts_on: string; ends_on: string; correction: string | null; change_ref: string | null }
interface One { announcement: Words & { id: string; version: number; state: State; agencies: string[]; people: number; made_by_name: string; sent_at: string | null; sent_by_name: string | null; approved_by_name: string | null; down_at: string | null; down_by_name: string | null; down_reason: string | null }; reads: Array<{ agency_id: string; name: string; kind: string; people: number; read: number; admins: number; admins_read: number }>; versions: Array<{ id: string; version: number; state: State; title: string; correction: string | null; sent_at: string | null; by: string }> }
interface Reach { agencies: Array<{ id: string; name: string; people: number }>; people: number; leaves: number; needs_approval: boolean }
const noticeOf = (w: Partial<Words>, sentAt: string | null = null): StaffNotice => ({ id: 'preview', kind: w.kind ?? 'news', title: w.title || 'Title', text: w.text || 'Text', link: w.link || null, link_label: w.link_label || null, act_by: w.act_by || null, must_read: Boolean(w.must_read), correction: w.correction || null, sent_at: sentAt, read: false });
const dayAfter = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function AnnouncementsPage() {
  const query = useConsole<List>(['announcements'], ROOT); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const [params, setParams] = useSearchParams(); const old = params.get('show') === 'ended'; const id = params.get('id'); const edit = params.get('edit'); const fresh = params.get('new') === '1';
  const go = (next: Record<string, string>) => setParams({ ...(old ? { show: 'ended' } : {}), ...next }, { replace: true });
  return (
    <Page cards sheet className="lk">
      <PageHead title="Announcements" actions={may && <Button type="primary" icon={<Icon name="plus" />} onClick={() => go({ new: '1' })}>New announcement</Button>} />
      <QueryState query={query}>{(d) => { const past = (a: Line) => a.state === 'ended' || a.state === 'down'; return <>
        <ListViews label="Announcements" items={[{ key: 'now', label: 'Current', on: !old, onPick: () => setParams({}, { replace: true }) }, { key: 'ended', label: 'Ended', on: old, onPick: () => setParams({ show: 'ended' }, { replace: true }) }]} />
        <ListCard><DataTable<Line> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['State', 'Reaches', 'Read', 'Shown']} dataSource={d.announcements.filter((a) => past(a) === old)} opens={{ run: (a) => go(a.state === 'draft' && may ? { edit: a.id } : { id: a.id }) }} locale={{ emptyText: old ? 'None has ended' : 'No announcements' }} columns={[
          { title: 'Announcement', render: (_, a) => <div className="pc-wrap"><strong>{a.title}</strong><div className="pc-quiet">{KIND[a.kind]}{a.version > 1 && `, version ${a.version}`}</div></div> },
          { title: 'State', render: (_, a) => <Status tone={STATE[a.state][1]}>{STATE[a.state][0]}</Status> },
          { title: 'Reaches', render: (_, a) => (a.agencies ? <>{count(a.agencies, 'agency', 'agencies')}<div className="pc-quiet">{count(a.people, 'person', 'people')}</div></> : 'Not sent') },
          { title: 'Read', render: (_, a) => (a.agencies ? a.read : '') }, { title: 'Shown', render: (_, a) => `${formatDate(a.starts_on)} to ${formatDate(a.ends_on)}` }, { title: 'By', render: (_, a) => <>{a.by}<div className="pc-quiet">{formatDate(a.updated_at)}</div></> },
        ]} /></ListCard>
        {fresh && may && <Editor d={d} from={null} start={{ title: params.get('title') ?? '', change_ref: params.get('change') }} onClose={() => go({})} />}
        {edit && may && <Draft key={edit} id={edit} d={d} onClose={() => go({})} />}
        {id && <Record key={id} id={id} may={may} onClose={() => go({})} onDraft={(x) => go({ edit: x })} onOpen={(x) => go({ id: x })} />}
      </>; }}</QueryState>
    </Page>
  );
}

function Draft({ id, d, onClose }: { id: string; d: List; onClose: () => void }) {
  // Read once: what is being typed must not change under the person's hands when the lists reload.
  const query = useQuery({ queryKey: ['announcement-draft', id], queryFn: () => capi<One>(`${ROOT}/${id}`), staleTime: Infinity, gcTime: 0, retry: false });
  if (query.data) return <Editor d={d} from={query.data} start={{}} onClose={onClose} />;
  return <Drawer open size={960} title="Announcement" onClose={onClose}><QueryState query={query}>{() => null}</QueryState></Drawer>;
}

type Values = Omit<Words, 'audience' | 'change_ref'> & Audience;
const NOBODY: Audience = { to: 'all', kinds: [], programs: [], plans: [], counties: [], packages: [], rings: [], agencies: [] };
function Editor({ d, from, start, onClose }: { d: List; from: One | null; start: { title?: string; change_ref?: string | null }; onClose: () => void }) {
  const a = from?.announcement; const only = d.choices.only; const [form] = Form.useForm<Values>(); const [id, setId] = useState<string | null>(a?.id ?? null); const [dirty, setDirty] = useState(false); const [leaving, setLeaving] = useState(false); const options = useOptions().data; const { save, busy, problem } = useSave();
  const [now, setNow] = useState<Values>(() => ({ ...NOBODY, ...(only ? { to: 'named' as const, agencies: [only] } : {}), ...(a ? { ...a.audience, kind: a.kind, title: a.title, text: a.text, link: a.link, link_label: a.link_label, act_by: a.act_by, must_read: a.must_read, email_admins: a.email_admins, staff: a.staff, starts_on: a.starts_on < d.today ? d.today : a.starts_on, ends_on: a.ends_on, correction: a.correction } : { kind: 'news' as const, title: (start.title ?? '').slice(0, 120), text: '', link: null, link_label: null, act_by: null, must_read: false, email_admins: false, staff: [], starts_on: d.today, ends_on: dayAfter(d.today, 14), correction: null }) }));
  const audience: Audience = { to: now.to, kinds: now.kinds, programs: now.programs, plans: now.plans, counties: now.counties, packages: now.packages, rings: now.rings, agencies: now.to === 'named' ? now.agencies : [] };
  const chosen = now.to === 'all' || (now.to === 'named' ? now.agencies.length > 0 : [now.kinds, now.programs, now.plans, now.counties, now.packages, now.rings].some((x) => x.length > 0)); const ask = JSON.stringify({ audience, staff: now.staff, id }); const [asked, setAsked] = useState(ask);
  useEffect(() => { const t = setTimeout(() => setAsked(ask), 300); return () => clearTimeout(t); }, [ask]);
  const reach = useQuery({ queryKey: ['announcement-reach', asked], queryFn: () => capi<Reach>(`${ROOT}/preview`, { method: 'POST', json: JSON.parse(asked) as object }), enabled: chosen, retry: false }); const r = chosen && asked === ask ? reach.data : undefined;
  const keep = async (done: string): Promise<string | null> => {
    const v = { ...now, ...(await form.validateFields()) }; const { to: _to, kinds: _k, programs: _p, plans: _pl, counties: _c, packages: _pa, rings: _r, agencies: _a, ...rest } = v;
    const saved = await save<{ id: string }>(ROOT, 'POST', { ...rest, act_by: v.kind === 'action' ? v.act_by : null, audience, id, change_ref: a?.change_ref ?? start.change_ref ?? null }, done); if (saved) { setId(saved.id); setDirty(false); } return saved?.id ?? null;
  };
  const draft = async () => { try { if (await keep('Draft saved')) onClose(); } catch { /* The form shows what is missing. */ } };
  const send = async () => { try { const saved = await keep(''); if (saved && await save(`${ROOT}/${saved}/send`, 'POST', {}, r?.needs_approval ? 'Sent for approval' : 'Announcement sent')) onClose(); } catch { /* The form shows what is missing. */ } };
  const many = (name: keyof Audience, label: string, list: ConsoleOption[]) => <Form.Item name={name} label={label}><Select mode="multiple" allowClear placeholder="Any" options={list} showSearch={searchBox(list.length)} maxTagCount="responsive" /></Form.Item>;
  return (
    <Drawer open size={960} title={a ? (a.version > 1 ? `Correction, version ${a.version}` : 'Draft') : 'New announcement'} onClose={() => (dirty ? setLeaving(true) : onClose())} footer={<div className="ss-drawer-footer"><Button onClick={() => (dirty ? setLeaving(true) : onClose())}>Cancel</Button><Button disabled={busy} onClick={() => void draft()}>Save draft</Button>
      <Button type="primary" loading={busy} disabled={!r?.agencies.length} onClick={() => void send()}>{!r?.agencies.length ? 'Send' : r.needs_approval ? 'Ask for approval' : `Send to ${count(r.agencies.length, 'agency', 'agencies')}`}</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={now} onValuesChange={(_, all) => { setDirty(true); setNow((was) => ({ ...was, ...all })); }}>
        {a && a.version > 1 && <Form.Item name="correction" label="What was corrected" rules={[{ required: true, whitespace: true, message: 'What was corrected is required.' }]}><Input maxLength={300} /></Form.Item>}
        <Form.Item name="kind" label="Kind"><Choose options={(Object.keys(KIND) as Kind[]).map((value) => ({ value, label: KIND[value] }))} /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="text" label="Text" rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea autoSize={{ minRows: 4, maxRows: 16 }} maxLength={3000} /></Form.Item>
        <div className="pc-two">
          {now.kind === 'action' && <Form.Item name="act_by" label="Act by" rules={[{ required: true, message: 'Act by is required.' }]}><DayInput /></Form.Item>}
          <Form.Item name="link" label="Link" extra="An app address, such as /calendar, or a web address" rules={now.kind === 'action' ? [{ required: true, whitespace: true, message: 'Link is required.' }] : []}><Input maxLength={500} /></Form.Item><Form.Item name="link_label" label="Words of the link"><Input maxLength={60} placeholder="Open" /></Form.Item>
        </div>
        <Section title="Who sees it">
          {only ? <p>{d.choices.agencies[0]?.label}</p> : <Form.Item name="to" label="Agencies"><Choose options={[{ value: 'all', label: 'All' }, { value: 'some', label: 'By kind or place' }, { value: 'named', label: 'Named' }]} /></Form.Item>}
          {now.to === 'some' && <div className="pc-two">{many('kinds', 'Kind of agency', options?.kinds ?? [])}{many('programs', 'Program', options?.programs ?? [])}{many('plans', 'Health plan', options?.plans ?? [])}{many('counties', 'County', d.choices.counties.map((c) => ({ value: c, label: c })))}{many('packages', 'Package', (options?.packages ?? []).filter((p) => p.active).map((p) => ({ value: p.key, label: p.name })))}{d.choices.rings && many('rings', 'Release ring', d.choices.rings.map((x) => ({ value: x, label: x })))}</div>}
          {now.to === 'named' && !only && <Form.Item name="agencies" label="Which agencies" rules={[{ required: true, message: 'Choose an agency.' }]}><Select mode="multiple" options={d.choices.agencies} showSearch={searchBox(d.choices.agencies.length)} placeholder="Select" /></Form.Item>}
          <Form.Item name="staff" label="People" extra={now.staff.length ? undefined : 'Everyone at these agencies'}><Checkbox.Group options={(Object.keys(STAFF) as Staff[]).map((value) => ({ value, label: `Only ${STAFF[value].toLowerCase()}` }))} /></Form.Item>
          <div role="status">{!chosen ? <span className="pc-quiet">Choose which agencies.</span> : reach.error ? <Problem error={errorText(reach.error)} /> : !r ? <span className="pc-quiet">Counting</span> : <Fold title={`Reaches ${count(r.agencies.length, 'agency', 'agencies')}, ${count(r.people, 'person', 'people')}`}>{r.agencies.length ? <ul className="pc-links">{r.agencies.map((x) => <li key={x.id}>{x.name}<div className="pc-quiet">{count(x.people, 'person', 'people')}</div></li>)}</ul> : 'No agency fits.'}</Fold>}{r && r.leaves > 0 && <p>No longer shown at {count(r.leaves, 'agency', 'agencies')} that see the earlier version.</p>}</div>
        </Section>
        <Section title="When and how">
          <div className="pc-two"><Form.Item name="starts_on" label="First day" rules={[{ required: true, message: 'First day is required.' }]}><DayInput /></Form.Item><Form.Item name="ends_on" label="Last day" rules={[{ required: true, message: 'Last day is required.' }]}><DayInput /></Form.Item></div>
          <Form.Item name="must_read" valuePropName="checked" noStyle><Checkbox>Everyone has to mark it as read</Checkbox></Form.Item><br />
          <Form.Item name="email_admins" valuePropName="checked" noStyle><Checkbox>Also email the administrators</Checkbox></Form.Item><div className="pc-quiet ss-gap-bottom">Agencies with made-up records get no email.</div>
        </Section>
      </Form>
      <Preview n={noticeOf(now)} />
      <Modal open={leaving} title="Leave without saving?" onCancel={() => setLeaving(false)} footer={<><Button onClick={() => setLeaving(false)}>Keep writing</Button><Button type="primary" danger onClick={onClose}>Leave</Button></>}>What you wrote is not kept.</Modal>
    </Drawer>
  );
}

/** The same parts that the agency app shows. Nothing in it can be pressed here. */
const Preview = ({ n }: { n: StaffNotice }) => <Section title="As staff see it"><div className="pc-said" inert><span className="pc-quiet">Above every page</span><AnnouncementLine n={n} /><span className="pc-quiet">In What’s new</span><AnnouncementFull n={n} /></div></Section>;

function Record({ id, may, onClose, onDraft, onOpen }: { id: string; may: boolean; onClose: () => void; onDraft: (id: string) => void; onOpen: (id: string) => void }) {
  const query = useConsole<One>(['announcements', id], `${ROOT}/${id}`, { retry: false }); const { save, busy, problem, clear } = useSave(); const [down, setDown] = useState(false); const a = query.data?.announcement; const live = a?.state === 'sent' || a?.state === 'planned';
  const correct = async () => { const r = await save<{ id: string }>(`${ROOT}/${id}/correct`, 'POST', {}, ''); if (r) onDraft(r.id); }; const remove = async () => { if (await save(`${ROOT}/${id}`, 'DELETE', undefined, 'Draft deleted')) onClose(); };
  return (
    <Drawer open size={960} title={a?.title ?? 'Announcement'} onClose={onClose} extra={may && a && <MoreActions items={[]}>{live && <><Button disabled={busy} onClick={() => { clear(); setDown(true); }}>Take down</Button><Button type="primary" loading={busy && !down} onClick={() => void correct()}>Write a correction</Button></>}{a.state === 'draft' && <><Button danger disabled={busy} onClick={() => void remove()}>Delete draft</Button><Button type="primary" onClick={() => onDraft(id)}>Edit</Button></>}</MoreActions>}>
      {!down && <Problem error={problem} />}
      <QueryState query={query}>{({ announcement: x, reads, versions }) => { const missing = reads.filter((r) => r.admins > 0 && r.admins_read < r.admins); return <>
        <Notice of={[x.state === 'waiting' && { tone: 'info', title: 'A second Operator has to approve it', action: <Link to="/console/approvals">Open Approvals</Link> }, x.state === 'down' && { tone: 'info', title: `Taken down by ${x.down_by_name}, ${formatDate(x.down_at)}`, why: x.down_reason }]} />
        <Facts items={[['State', <Status key="s" tone={STATE[x.state][1]}>{STATE[x.state][0]}</Status>], ['Kind', KIND[x.kind]], ['Shown', `${formatDate(x.starts_on)} to ${formatDate(x.ends_on)}`], ['People', x.staff.length ? x.staff.map((s) => STAFF[s]).join(', ') : 'Everyone'], x.sent_at && ['Sent', `${x.sent_by_name}, ${formatDateTime(x.sent_at)}`], x.approved_by_name && ['Approved by', x.approved_by_name], ['Email to administrators', x.email_admins ? 'Yes' : 'No']]} />
        {reads.length > 0 && <Section title="Who has read it">
          {missing.length > 0 && <p>At {count(missing.length, 'agency', 'agencies')}, not every administrator has read it.</p>}
          <DataTable rowKey="agency_id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={null} cards={['Everyone', 'Administrators']} dataSource={[...reads].sort((p, q) => Number(p.admins_read >= p.admins) - Number(q.admins_read >= q.admins) || p.name.localeCompare(q.name))} columns={[{ title: 'Agency', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Everyone', render: (_, r) => `${r.read} of ${r.people}` }, { title: 'Administrators', render: (_, r) => (!r.admins ? 'None are asked' : r.admins_read >= r.admins ? <Status tone="good">All have read it</Status> : <Status tone="warn">{r.admins_read} of {r.admins}</Status>) }]} />
        </Section>}
        <Preview n={noticeOf(x, x.sent_at)} />
        {versions.length > 1 && <Section title="Versions"><ul className="pc-links">{versions.map((v) => <li key={v.id} className="pc-link-row"><div>{v.id === id ? <strong>Version {v.version}</strong> : <Button type="link" size="small" onClick={() => (v.state === 'draft' && may ? onDraft(v.id) : onOpen(v.id))}>Version {v.version}</Button>}<div className="pc-quiet">{[v.correction, v.by, v.sent_at && formatDate(v.sent_at)].filter(Boolean).join(', ')}</div></div><Status tone={STATE[v.state][1]}>{STATE[v.state][0]}</Status></li>)}</ul></Section>}
      </>; }}</QueryState>
      {down && <ReasonModal title="Take down the announcement" act="Take down" danger busy={busy} error={problem} onClose={() => setDown(false)} onSend={(reason) => void save(`${ROOT}/${id}/down`, 'POST', { reason }, 'Announcement taken down').then((ok) => { if (ok) setDown(false); })} />}
    </Drawer>
  );
}
