// One outside record: confirm whose it is, then decide each entry beside what the chart has. Nothing goes into the chart without a
// person choosing it. Precedent: Epic Care Everywhere, Reconcile Outside Information.
import { historyItem } from '../../platform/FieldValue';
import { Stopped } from '../../platform/Stopped';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Descriptions, Drawer, Form, Input, Modal, Skeleton, Space, Typography, type MenuProps } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, download } from '../../lib/api';
import { belongsTo } from '../../lib/belongs';
import { count, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { memberAddress, type MemberPlace } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useSeen } from '../../lib/recent';
import { useWayBack } from '../../lib/way-back';
import type { FieldDef, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldInput } from '../../platform/FieldInput';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { Band, Finished, Rows } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Back, Columns, Facts, Fold, Head, MoreActions, Notice, Page, Panel, Status } from '../../ui/Page';
import { RecordSelect } from '../calendar/shared';
import { CalHost, useCalHost } from '../calendar/host';
import { line, Mark, Newest, Quiet } from '../clinical/chart/kit';
import { MemberFacts } from '../members/Head';
import type { Group, Item, PersonOn, RecordDetail, Suggestion } from './types';

const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.');
const STATES: Record<string, string> = { added: 'Added', updated: 'Updated', in_chart: 'Already in the chart', left_out: 'Left out' };
/** What a reviewer may correct before an entry is added. Where it came from and whose it is stay as received. */
const FIXED = ['member_id', 'source', 'sensitive', 'notes', 'document_id', 'entered_by', 'recorded_by'];
type Decision = { item_id: string; choice: 'add' | 'update' | 'leave_out' | 'reopen'; values?: Record<string, unknown>; fields?: string[]; reason?: string };
type Decide = (decisions: Decision[]) => Promise<boolean>;

export function OutsideRecordPage() { return <CalHost><Review /></CalHost>; }

function Review() {
  const { id } = useParams(); const { message } = App.useApp(); const { can, personName, option } = useMeta(); const [problems, setProblems] = useState<string[]>([]); const [open, setOpen] = useState<{ group: Group; item: Item } | null>(null); const [ask, setAsk] = useState<'finish' | 'undo' | 'discard' | null>(null); const [busy, setBusy] = useState<string | null>(null); const [finished, setFinished] = useState(false);
  const q = useQuery({ queryKey: ['outside-record', id], queryFn: () => api<RecordDetail>(`/api/health-exchange/records/${id}`) }); const d = q.data; const r = d?.record; useSeen('outside_record', r?.id);
  const back = useWayBack(belongsTo(r, can, 'outside_record') ?? { to: '/clinical/outside-records', label: 'Outside records' });
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!d || !r) return <Stopped error={q.error ?? undefined} kind={q.error ? undefined : 'missing'} onRetry={() => void q.refetch()} to={{ path: '/clinical/outside-records', label: 'Outside records' }} />;
  const live = d.can_edit && ['unmatched', 'review'].includes(String(r.status)); const waiting = d.groups.filter((g) => g.object).flatMap((g) => g.items).filter((i) => i.state === 'open'); const used = d.groups.flatMap((g) => g.items).filter((i) => ['added', 'updated'].includes(i.state));
  const decide: Decide = async (decisions) => {
    setBusy(decisions.length === 1 ? decisions[0]!.item_id : 'all'); setProblems([]);
    try { const done = await api<{ changed: number; problems: Array<{ message: string }> }>(`/api/health-exchange/records/${id}/decide`, { json: { decisions } }); setProblems(done.problems.map((p) => p.message)); await q.refetch(); return done.problems.length === 0; } catch (e) { setProblems([text(e)]); return false; } finally { setBusy(null); }
  };
  const finish = async () => { if (waiting.length) { setAsk('finish'); return; } setBusy('finish'); try { await api(`/api/health-exchange/records/${id}/finish`, { json: {} }); setFinished(true); await q.refetch(); } catch (e) { setProblems([text(e)]); } finally { setBusy(null); } };
  const original = () => { void download(`/api/health-exchange/records/${id}/original`).catch((e) => message.error(text(e))); };
  const menu: MenuProps['items'] = [historyItem('outside_record', id!), ...(can('feature.print') ? [{ key: 'original', label: 'Download original', onClick: original }] : []), ...(live && d.member && !used.length ? [{ key: 'undo', label: 'Change member', onClick: () => setAsk('undo') }] : []), ...(live && !used.length ? [{ type: 'divider' as const }, { key: 'discard', label: 'Discard', danger: true, onClick: () => setAsk('discard') }] : [])];
  const warnings = (r.warnings as string[] | null) ?? []; const person = r.person as PersonOn | null; const lines = (all: string[]) => (all.length === 1 ? all[0] : <ul className="hx-lines">{all.map((x) => <li key={x}>{x}</li>)}</ul>);
  const name = d.member?.name ?? 'the member'; const place = (at: MemberPlace) => memberAddress(d.member!.id, at);
  if (finished && !live && d.member) return (
    <Page cards parts>
      <Back {...back} />
      <Finished title="The record is reviewed" next={<Link to={place('health')}><Button type="primary">Open the health record</Button></Link>} back={<Link to={memberAddress(d.member.id, 'health', 'outside-records')}>Records from other places</Link>}
        others={[...(can('medication.view') ? [{ key: 'm', icon: 'pill' as const, title: 'Go through the medicines', note: 'Compare them with what this record says', to: place('medicines') }] : []), ...(can('note.create') ? [{ key: 'n', icon: 'note' as const, title: 'Write a note about it', to: `/notes/new?member=${d.member.id}` }] : [])]}>
        {used.length === 0 ? 'Nothing was taken over.' : `${count(used.length, 'entry', 'entries')} went into the record of ${name}.`}
      </Finished>
    </Page>
  );
  return (
    <Page cards parts>
      <Head title={r.title === 'Health record' ? 'Outside record' : String(r.title)} tab={`Outside record ${String(r.number ?? '')}`} back={back} status={<Mark list="outside_record_status" value={r.status} />} about={<span className="pg-who">{d.member ? <><Link to={recordPath('member', d.member.id)}>{d.member.name}</Link><MemberFacts id={d.member.id} /></> : null}<span>{String(r.number ?? '')}</span></span>} actions={<MoreActions items={menu ?? []} />} />
      <Notice of={[problems.length > 0 && { tone: 'bad', title: lines(problems) }, warnings.length > 0 && { tone: 'warn', title: lines(warnings) }, d.hidden > 0 && { tone: 'info', title: `${d.hidden} restricted ${d.hidden === 1 ? 'entry is' : 'entries are'} hidden for your role` }]} />
      {live && d.member ? <Band calm mark={<Icon name={waiting.length ? 'assessment' : 'check'} size={24} />} title={waiting.length ? `${count(waiting.length, 'entry', 'entries')} to decide` : d.groups.length ? 'Every entry has an answer' : 'Read the original record'} actions={<Button type={waiting.length ? 'default' : 'primary'} loading={busy === 'finish'} onClick={() => void finish()}>Finish review</Button>}>{waiting.length ? `Add what is missing in the record of ${name}, and leave out the rest.` : d.groups.length ? 'Finish the review to close this record.' : 'Its entries could not be read. Download it, then finish the review.'}</Band>
        : !['unmatched', 'review'].includes(String(r.status)) && d.member && <Band calm mark={<Icon name="ok" size={24} className={r.status === 'reviewed' ? 'is-good' : undefined} />} title={option('outside_record_status', r.status)?.label ?? 'Done'} actions={<Link to={place('health')}><Button>Open the health record</Button></Link>}>{r.reviewed_by ? `${personName(r.reviewed_by as string)}, ${formatDateTime(r.reviewed_at)}` : r.discard_reason ? String(r.discard_reason) : undefined}</Band>}
      <Columns side={<>
        <Panel title="Person on the record"><Facts items={([
          ['Name', person ? [person.first_name, person.last_name].filter(Boolean).join(' ') : 'No name on the record'], ['Date of birth', formatDate(person?.date_of_birth)], ...(person?.ids ?? []).map((i): [string, string] => [i.kind === 'medi_cal' ? 'Medi-Cal ID' : i.kind === 'medicare' ? 'Medicare number' : 'ID number', i.value]),
          ['Phone', person?.phone ? formatPhone(person.phone) : ''], ['Address', person?.address ? [person.address.line1, person.address.city, person.address.state, person.address.zip].filter(Boolean).join(', ') : ''], ['Member', d.member ? `${d.member.name}, ${d.member.number.replace(/-/g, '\u2011')}` : ''], ['Match', d.member ? r.matched_how : ''],
        ] as Array<[string, unknown]>).filter(([, x]) => x).map(([k, x]): [string, string] => [k, String(x)])} /></Panel>
        <Panel title="Where it came from"><Facts items={([['From', r.sender], ['Author', r.author], ['Record date', formatDate(r.document_date)], ['Format', option('outside_record_format', r.format)?.label], ['Received', formatDateTime(r.received_at)], ['Connection', r.connection], ['Uploaded by', personName(r.received_by as string | null)], ['Reviewer', personName(r.owner_user_id as string | null)], ['Reviewed by', r.reviewed_by ? `${personName(r.reviewed_by as string)}, ${formatDateTime(r.reviewed_at)}` : ''], ['Reason discarded', r.discard_reason]] as Array<[string, unknown]>).filter(([, v]) => v).map(([k, v]): [string, string] => [k, String(v)])} /></Panel>
      </>}>
        {live && !d.member && <MatchMember id={r.id} suggestions={d.suggestions} person={person} />}
        {d.groups.map((g) => <GroupCard key={g.kind} group={g} live={live && Boolean(d.member)} matched={Boolean(d.member)} busy={busy} decide={decide} onOpen={(item) => setOpen({ group: g, item })} memberId={d.member?.id ?? null} />)}
        {!d.groups.length && <Panel title="Entries" extra={can('feature.print') && <span className="pg-line-do"><Button size="small" onClick={original}>Download original</Button></span>}><p className="mhl-none">No entries could be read from this file. Check the original before you finish the review.</p></Panel>}
      </Columns>
      {open && <EntryDrawer key={open.item.id} group={open.group} item={open.item} live={live && Boolean(d.member)} can={can} decide={decide} onClose={() => setOpen(null)} />}
      {ask && <ReasonDialog kind={ask} id={r.id} left={waiting.length} onClose={() => setAsk(null)} onDone={() => { if (ask === 'finish') setFinished(true); setAsk(null); void q.refetch(); }} />}
    </Page>
  );
}

function MatchMember({ id, suggestions, person }: { id: string; suggestions: Suggestion[]; person: PersonOn | null }) {
  const { message, modal } = App.useApp(); const [other, setOther] = useState<string | null>(null); const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  const onIt = person ? `${person.first_name} ${person.last_name}, ${person.date_of_birth ? formatDate(person.date_of_birth) : 'no date of birth'}` : 'no name';
  const choose = (memberId: string, who: string) => modal.confirm({ title: `Is this record about ${who}?`, content: `The record names ${onIt}. It is filed in this member’s documents.`, okText: 'Confirm member', onOk: async () => { setBusy(true); try { await api(`/api/health-exchange/records/${id}/member`, { json: { member_id: memberId } }); void message.success('Member confirmed'); } catch (e) { void message.error(text(e)); } finally { setBusy(false); } } });
  return (
    <Panel title="Whose record is this?">
      <p className="l-quiet hx-first">Nothing goes into a health record before the member is confirmed.</p>
      {suggestions.length > 0 ? <Rows label="Possible members" items={suggestions.map((s, i) => ({ key: s.id, face: s.name, title: s.name, note: <>{line(`Born ${formatDate(s.date_of_birth) || 'not known'}`, s.number.replace(/-/g, '\u2011'), s.city)}{s.reasons.length > 0 && <span className="mhl-beside">{s.reasons.join(', ')}</span>}</>, actions: <span className="pg-line-do"><Button type={i === 0 ? 'primary' : 'default'} data-saves disabled={busy} onClick={() => choose(s.id, s.name)}>Confirm</Button></span> }))} /> : <p className="mhl-none">No member looks like this person</p>}
      <div className="hx-other pg-line-do"><RecordSelect purpose="filing" object="member" value={other} onChange={(v: string | null) => setOther(v)} onLabel={(_i, n) => setName(n)} placeholder="Search for another member" />{other && <Button data-saves disabled={busy} onClick={() => choose(other, name)}>Confirm</Button>}</div>
    </Panel>
  );
}

const SIGN: Record<string, IconName> = { problem: 'heart', medication: 'pill', allergy: 'warning', result: 'flask', vital: 'vitals', immunization: 'vaccine', goal: 'target', team: 'group', visit: 'calendar', appointment: 'calendar', stay: 'swap', procedure: 'firstAid' };
/** One kind of entry: what the record says, what the chart has beside it, and what becomes of each. The entries that wait stand first. */
function GroupCard({ group: g, live, matched, busy, decide, onOpen, memberId }: { group: Group; live: boolean; matched: boolean; busy: string | null; decide: Decide; onOpen: (i: Item) => void; memberId: string | null }) {
  const { object, can, option } = useMeta(); const host = useCalHost(); const def = g.object ? object(g.object) : undefined; const fresh = g.items.filter((i) => i.state === 'open' && i.standing === 'new' && !i.data.cancelled); const same = g.items.filter((i) => i.state === 'open' && i.standing === 'same');
  const labelOf = (key: string) => def?.fields.find((f) => f.key === key)?.label ?? key;
  const said = (key: string, v: unknown) => { const f = def?.fields.find((x) => x.key === key); return v === null || v === undefined || v === '' ? 'empty' : f?.type === 'picklist' ? option(f.picklist, v)?.label ?? String(v) : f?.type === 'date' ? formatDate(v) : f?.type === 'datetime' ? formatDateTime(v) : String(v); };
  if (g.kind === 'text') return <Panel title={g.label}>{g.items.map((i) => <Fold key={i.id} title={i.name} summary={i.detail.slice(0, 80)}><p className="mhl-text">{i.detail}</p></Fold>)}</Panel>;
  const actions = (i: Item): ReactNode => {
    if (i.state !== 'open') return <><Status tone={['added', 'updated'].includes(i.state) ? 'good' : 'none'}>{STATES[i.state]}</Status>{live && ['left_out', 'in_chart'].includes(i.state) && <Button type="link" onClick={() => void decide([{ item_id: i.id, choice: 'reopen' }])}>Undo</Button>}</>;
    if (g.kind === 'appointment') return matched && memberId && can('calendar_event.create') && !i.data.cancelled ? <Button onClick={() => { const start = String(i.data.starts_at); host.newEntry({ kind: 'appointment', member_id: memberId, title: i.name, start_at: start, end_at: new Date(new Date(start).getTime() + (Number(i.data.minutes) || 60) * 60_000).toISOString() }); }}>Add to calendar</Button> : null;
    if (!live || !g.object) return null; const b = { loading: busy === i.id, disabled: Boolean(busy) };
    return <Space size={8} className="pg-line-do"><Button {...b} loading={false} className="mhl-leave" onClick={() => void decide([{ item_id: i.id, choice: 'leave_out' }])}>Leave out</Button>{i.standing === 'same' ? <Status tone="none">Same as the chart</Status> : i.standing === 'different' ? g.can_update && <Button {...b} className="mhl-take" onClick={() => onOpen(i)}>Update chart</Button> : g.can_add && !i.data.cancelled && <Button {...b} className="mhl-take" onClick={() => (g.kind === 'goal' ? onOpen(i) : void decide([{ item_id: i.id, choice: 'add' }]))}>Add</Button>}</Space>;
  };
  const rows = [...g.items].sort((a, b) => Number(b.state === 'open') - Number(a.state === 'open'));
  return (
    <Panel title={g.label} count={g.items.length} extra={live && g.object && <span className="mhl-buttons">{same.length > 0 && <Quiet onClick={() => void decide(same.map((i) => ({ item_id: i.id, choice: g.can_add ? 'add' : 'leave_out' })))}>Clear {same.length} already in the chart</Quiet>}{g.can_add && g.kind !== 'goal' && fresh.length > 1 && <Quiet onClick={() => void decide(fresh.map((i) => ({ item_id: i.id, choice: 'add' })))}>Add all {fresh.length} new</Quiet>}</span>}>
      <div className="mhl-decide"><Newest label={g.label} first={12} items={rows.map((i) => ({
        key: i.id, icon: SIGN[g.kind] ?? 'file', tone: i.state === 'open' ? 'coral' : 'none', title: <span className="mhl-name">{i.name}{i.restricted && <Status tone="none">Restricted</Status>}{Boolean(i.data.cancelled) && <Status tone="bad">Canceled</Status>}</span>,
        note: <>{line(i.detail, i.date && g.kind !== 'stay' ? (g.kind === 'appointment' ? formatDateTime(i.data.starts_at) : formatDate(i.date)) : null)}{matched && g.object && <span className="mhl-beside">{i.match ? i.standing === 'different' && i.state === 'open' ? <span className="mhl-pair"><i>In the chart</i><i>On this record</i>{i.differences.map((x) => <Fragment key={x.field}><span>{labelOf(x.field)}<b>{said(x.field, x.ours)}</b></span><span>{labelOf(x.field)}<b>{said(x.field, x.theirs)}</b></span></Fragment>)}</span> : <>In the chart: {[i.match.name, i.match.detail].filter(Boolean).join(', ')}</> : i.order ? `Answers order ${i.order.number}` : i.state === 'open' ? 'Not in the chart' : null}</span>}</>,
        onClick: g.object ? () => onOpen(i) : undefined, actions: matched ? actions(i) : undefined,
      }))} /></div>
      {g.only_here.length > 0 && <div className="mhl-more"><b>In the chart, not on this record</b><ul className="hx-lines">{g.only_here.map((x) => <li key={x.id}>{x.name}</li>)}</ul></div>}
    </Panel>
  );
}

/** One entry in full: what the record says, what differs, and corrections before it is added. */
function EntryDrawer({ group: g, item: i, live, can, decide, onClose }: { group: Group; item: Item; live: boolean; can: (p: string) => boolean; decide: Decide; onClose: () => void }) {
  const { object, option } = useMeta(); const def = object(g.object ?? ''); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [take, setTake] = useState<string[]>(i.differences.map((x) => x.field)); const [asNew, setAsNew] = useState(false); if (!def) return null;
  const compare = i.standing === 'different' && !asNew; const editable = live && i.state === 'open' && g.can_add && !compare && i.standing !== 'same' && !i.order && !i.data.cancelled; const fields = def.fields.filter((f) => !FIXED.includes(f.key) && !f.readOnly && (f.key in i.data || (g.kind === 'goal' && f.key === 'domain')));
  const show = (f: FieldDef | undefined, key: string, value: unknown) => (value === null || value === undefined || value === '' ? <span className="hx-quiet">Empty</span> : f ? (f.type === 'picklist' ? option(f.picklist, value)?.label ?? String(value) : <FieldValue field={f} record={{ [key]: value } as unknown as RecordRow} />) : String(value));
  const run = async (d: Omit<Decision, 'item_id'>) => { setBusy(true); await decide([{ item_id: i.id, ...d }]); setBusy(false); onClose(); };
  const add = async () => { const v = await form.validateFields().catch(() => null) as Record<string, unknown> | null; if (!v) return; await run({ choice: 'add', values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined ? null : x])) }); };
  return (
    <Drawer open title={i.name} size="large" rootClassName="ss-form-drawer" onClose={onClose} destroyOnHidden footer={live && i.state === 'open' ? <Space className="l-end ss-full"><Button onClick={() => void run({ choice: 'leave_out' })} disabled={busy}>Leave out</Button>{compare && g.can_add && <Button disabled={busy} onClick={() => setAsNew(true)}>Add as a separate entry</Button>}{compare && g.can_update && <Button type="primary" loading={busy} disabled={!take.length} onClick={() => void run({ choice: 'update', fields: take })}>Update chart</Button>}{(editable || (i.order && g.can_add && i.standing !== 'same')) && <Button type="primary" loading={busy} onClick={() => void (i.order ? run({ choice: 'add' }) : add())}>{i.order ? `Add to order ${i.order.number}` : 'Add to chart'}</Button>}</Space> : null}>
      {compare && <><Typography.Title level={5}>Differences</Typography.Title><DataTable rowKey="field" size="small" pagination={false} opens={null} dataSource={i.differences} columns={[...(live && i.state === 'open' && g.can_update ? [{ title: '', width: 40, render: (_: unknown, x: Item['differences'][number]) => <Checkbox aria-label={def.fields.find((f) => f.key === x.field)?.label ?? x.field} checked={take.includes(x.field)} onChange={(e) => setTake((t) => (e.target.checked ? [...t, x.field] : t.filter((k) => k !== x.field)))} /> }] : []), { title: 'Field', render: (_, x) => <strong>{def.fields.find((f) => f.key === x.field)?.label ?? x.field}</strong> }, { title: 'Chart', render: (_, x) => show(def.fields.find((f) => f.key === x.field), x.field, x.ours) }, { title: 'This record', render: (_, x) => show(def.fields.find((f) => f.key === x.field), x.field, x.theirs) }]} /></>}
      {editable ? <Form form={form} layout="vertical" requiredMark="optional" className="cp-two ss-gap-top" initialValues={Object.fromEntries(fields.filter((f) => i.data[f.key] !== undefined).map((f) => [f.key, i.data[f.key]]))}>{fields.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} valuePropName={f.type === 'boolean' ? 'checked' : 'value'} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : []}><FieldInput field={f} /></Form.Item>)}</Form>
        : <Descriptions className="ss-gap-top" size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2 }} title={compare ? 'Also on this record' : undefined} items={fields.filter((f) => !(compare && i.differences.some((x) => x.field === f.key)) && i.data[f.key] !== null && i.data[f.key] !== '').map((f) => ({ key: f.key, label: f.label, children: show(f, f.key, i.data[f.key]) }))} />}
      {i.match && <p>{can(`${def.key}.view`) && <Link to={recordPath(def.key, i.match.id)}>Open the chart entry</Link>}</p>}
      {i.target_id && !i.match && <p><Link to={i.order ? `/orders/${i.target_id}` : recordPath(def.key, i.target_id)}>Open the chart entry</Link></p>}
      {i.state !== 'open' && <Typography.Text type="secondary">{STATES[i.state]}{i.decided_by ? ` by ${i.decided_by}, ${formatDateTime(i.decided_at)}` : ''}{i.reason ? `. ${i.reason}` : ''}</Typography.Text>}
    </Drawer>
  );
}

const ASKS = { finish: { title: 'Finish review', ok: 'Finish review', path: 'finish', done: 'Review finished', danger: false }, undo: { title: 'Change member', ok: 'Remove member', path: 'undo-member', done: 'Member removed from the record', danger: false }, discard: { title: 'Discard record', ok: 'Discard', path: 'discard', done: 'Record discarded', danger: true } };
function ReasonDialog({ kind, id, left, onClose, onDone }: { kind: keyof typeof ASKS; id: string; left: number; onClose: () => void; onDone: () => void }) {
  const a = ASKS[kind]; const [form] = Form.useForm<{ reason: string }>(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { reason: string }) => { setBusy(true); setProblem(null); try { await api(`/api/health-exchange/records/${id}/${a.path}`, { json: { reason: v.reason.trim() } }); void message.success(a.done); onDone(); } catch (e) { setProblem(text(e)); } finally { setBusy(false); } };
  return <Modal open title={a.title} okText={a.ok} okButtonProps={{ loading: busy, danger: a.danger }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v) => void save(v)}>{problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}{kind === 'finish' && <p>{left === 1 ? '1 entry has' : `${left} entries have`} no decision and will be left out of the chart.</p>}{kind === 'undo' && <p>The record is removed from this member’s documents until it’s matched to the right member.</p>}<Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} autoFocus /></Form.Item></Form></Modal>;
}
