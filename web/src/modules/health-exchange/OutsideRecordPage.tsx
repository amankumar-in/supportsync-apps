// One outside record: confirm whose it is, then decide each entry beside what the chart has. Nothing goes into the chart without a
// person choosing it. Precedent: Epic Care Everywhere, Reconcile Outside Information.
import { historyItem } from '../../platform/FieldValue';
import { Stopped } from '../../platform/Stopped';
import { DownOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Col, Descriptions, Drawer, Dropdown, Form, Input, Modal, Row, Skeleton, Space, Tag, Typography, type MenuProps } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RecordBack } from '../../platform/RecordBack';
import { api, ApiError, download } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { setPageTitle } from '../../lib/title';
import type { FieldDef, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldInput } from '../../platform/FieldInput';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { RecordSelect } from '../calendar/shared';
import { CalHost, useCalHost } from '../calendar/host';
import { Side, StatusTag } from '../foster/CaseFrame';
import type { Group, Item, PersonOn, RecordDetail, Suggestion } from './types';

const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.');
const STATES: Record<string, [string, string | undefined]> = { added: ['Added', 'green'], updated: ['Updated', 'green'], in_chart: ['Already in the chart', undefined], left_out: ['Left out', undefined] };
/** What a reviewer may correct before an entry is added. Where it came from and whose it is stay as received. */
const FIXED = ['member_id', 'source', 'sensitive', 'notes', 'document_id', 'entered_by', 'recorded_by'];
type Decision = { item_id: string; choice: 'add' | 'update' | 'leave_out' | 'reopen'; values?: Record<string, unknown>; fields?: string[]; reason?: string };
type Decide = (decisions: Decision[]) => Promise<boolean>;

export function OutsideRecordPage() { return <CalHost><Review /></CalHost>; }

function Review() {
  const { id } = useParams();const { message } = App.useApp(); const { can, personName } = useMeta(); const [problems, setProblems] = useState<string[]>([]); const [open, setOpen] = useState<{ group: Group; item: Item } | null>(null); const [ask, setAsk] = useState<'finish' | 'undo' | 'discard' | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['outside-record', id], queryFn: () => api<RecordDetail>(`/api/health-exchange/records/${id}`) }); const d = q.data; const r = d?.record; const number = String(r?.number ?? '');
  useEffect(() => { setPageTitle(`Outside record ${number}`.trim()); }, [number]);
  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (!d || !r) return <Stopped error={q.error ?? undefined} kind={q.error ? undefined : 'missing'} onRetry={() => void q.refetch()} to={{ path: '/clinical/outside-records', label: 'Outside records' }} />;
  const live = d.can_edit && ['unmatched', 'review'].includes(String(r.status)); const waiting = d.groups.filter((g) => g.object).flatMap((g) => g.items).filter((i) => i.state === 'open'); const used = d.groups.some((g) => g.items.some((i) => ['added', 'updated'].includes(i.state)));
  const decide: Decide = async (decisions) => {
    setBusy(decisions.length === 1 ? decisions[0]!.item_id : 'all'); setProblems([]);
    try { const done = await api<{ changed: number; problems: Array<{ message: string }> }>(`/api/health-exchange/records/${id}/decide`, { json: { decisions } }); setProblems(done.problems.map((p) => p.message)); await q.refetch(); return done.problems.length === 0; } catch (e) { setProblems([text(e)]); return false; } finally { setBusy(null); }
  };
  const finish = async () => { if (waiting.length) { setAsk('finish'); return; } setBusy('finish'); try { await api(`/api/health-exchange/records/${id}/finish`, { json: {} }); void message.success('Review finished'); } catch (e) { setProblems([text(e)]); } finally { setBusy(null); } };
  const menu: MenuProps['items'] = [historyItem('outside_record', id!), ...(can('feature.print') ? [{ key: 'original', label: 'Download original', onClick: () => { void download(`/api/health-exchange/records/${id}/original`).catch((e) => message.error(text(e))); } }] : []), ...(live && d.member && !used ? [{ key: 'undo', label: 'Change member', onClick: () => setAsk('undo') }] : []), ...(live && !used ? [{ key: 'discard', label: 'Discard', danger: true, onClick: () => setAsk('discard') }] : [])];
  const warnings = (r.warnings as string[] | null) ?? []; const person = r.person as PersonOn | null;
  return (
    <div className="ss-page ss-record">
      <header className="ss-record-head">
        <div className="ss-record-title"><RecordBack object="outside_record" record={r} to="/clinical/outside-records" label="Outside records" /><div><Typography.Title level={1} className="ss-page-title">{d.member ? `Outside record for ${d.member.name}` : String(r.title)} <StatusTag list="outside_record_status" value={r.status} /></Typography.Title><Typography.Text type="secondary" className="ss-record-kind">{d.member ? `${String(r.title)} ${number}` : `Outside record ${number}`}</Typography.Text></div></div>
        <div className="ss-record-actions"><Dropdown trigger={['click']} menu={{ items: menu }}><Button>More <DownOutlined /></Button></Dropdown>{live && d.member && <Button type="primary" loading={busy === 'finish'} onClick={() => void finish()}>Finish review</Button>}</div>
      </header>
      {problems.length > 0 && <Alert type="error" showIcon closable={{ onClose: () => setProblems([]) }} className="ss-gap-bottom" title={problems.length === 1 ? problems[0] : <ul className="hx-lines">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
      {warnings.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={warnings.length === 1 ? warnings[0] : <ul className="hx-lines">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>} />}
      {d.hidden > 0 && <Alert type="info" showIcon className="ss-gap-bottom" title={`${d.hidden} restricted ${d.hidden === 1 ? 'entry is' : 'entries are'} hidden for your role`} />}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={17}>
          {live && !d.member && <MatchMember id={r.id} suggestions={d.suggestions} person={person} />}
          {d.groups.map((g) => <GroupCard key={g.kind} group={g} live={live && Boolean(d.member)} matched={Boolean(d.member)} busy={busy} decide={decide} onOpen={(item) => setOpen({ group: g, item })} memberId={d.member?.id ?? null} />)}
          {!d.groups.length && <Card className="ss-record-card"><Typography.Text type="secondary">No entries could be read. Download the original to read it.</Typography.Text></Card>}
        </Col>
        <Col xs={24} xl={7}>
          <Card className="ss-record-card" title="Person on the record"><dl className="cp-side l-grid l-g12 l-m0">
            {person ? <><Side label="Name">{[person.first_name, person.last_name].filter(Boolean).join(' ')}</Side><Side label="Date of birth">{formatDate(person.date_of_birth)}</Side>{person.ids.map((i) => <Side key={i.value} label={i.kind === 'medi_cal' ? 'Medi-Cal ID' : i.kind === 'medicare' ? 'Medicare number' : 'ID number'}>{i.value}</Side>)}<Side label="Phone">{person.phone ? formatPhone(person.phone) : ''}</Side><Side label="Address">{person.address ? [person.address.line1, person.address.city, person.address.state, person.address.zip].filter(Boolean).join(', ') : ''}</Side></> : <Side label="Name">No name on the record</Side>}
            {d.member && <Side label="Member"><Link to={recordPath('member', d.member.id)}>{d.member.name}</Link> {d.member.number}</Side>}<Side label="Match">{String(r.matched_how ?? '')}</Side>
          </dl></Card>
          <Card className="ss-record-card ss-gap-top" title="Record"><dl className="cp-side l-grid l-g12 l-m0"><Side label="From">{String(r.sender ?? '')}</Side><Side label="Author">{String(r.author ?? '')}</Side><Side label="Record date">{formatDate(r.document_date)}</Side><Side label="Format"><StatusTag list="outside_record_format" value={r.format} /></Side><Side label="Received">{formatDateTime(r.received_at)}</Side><Side label="Connection">{String(r.connection ?? '')}</Side><Side label="Uploaded by">{personName(r.received_by as string | null)}</Side><Side label="Reviewer">{personName(r.owner_user_id as string | null)}</Side><Side label="Reviewed by">{r.reviewed_by ? `${personName(r.reviewed_by as string)}, ${formatDateTime(r.reviewed_at)}` : ''}</Side><Side label="Reason discarded">{String(r.discard_reason ?? '')}</Side></dl></Card>
        </Col>
      </Row>
      {open && <EntryDrawer key={open.item.id} group={open.group} item={open.item} live={live && Boolean(d.member)} can={can} decide={decide} onClose={() => setOpen(null)} />}
      {ask && <ReasonDialog kind={ask} id={r.id} left={waiting.length} onClose={() => setAsk(null)} />}
    </div>
  );
}

function MatchMember({ id, suggestions, person }: { id: string; suggestions: Suggestion[]; person: PersonOn | null }) {
  const { message, modal } = App.useApp(); const [other, setOther] = useState<string | null>(null); const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  const onIt = person ? `${person.first_name} ${person.last_name}, ${person.date_of_birth ? formatDate(person.date_of_birth) : 'no date of birth'}` : 'no name';
  const choose = (memberId: string, who: string) => modal.confirm({ title: `Is this record about ${who}?`, content: `The record names ${onIt}. It is filed in this member’s documents.`, okText: 'Confirm member', onOk: async () => { setBusy(true); try { await api(`/api/health-exchange/records/${id}/member`, { json: { member_id: memberId } }); void message.success('Member confirmed'); } catch (e) { void message.error(text(e)); } finally { setBusy(false); } } });
  return (
    <Card className="ss-record-card ss-gap-bottom" title="Confirm member">
      <DataTable<Suggestion> rowKey="id" size="small" dataSource={suggestions} opens={null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No similar members' }} columns={[{ title: 'Possible member', render: (_, s) => <strong>{s.name}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Date of birth', render: (_, s) => formatDate(s.date_of_birth) }, { title: 'City', dataIndex: 'city' }, { title: 'Match', render: (_, s) => <span className="cp-record">{s.reasons.join(', ')}</span> }, { title: '', render: (_, s) => <Button data-saves size="small" disabled={busy} onClick={() => choose(s.id, s.name)}>Confirm</Button> }]} />
      <div className="hx-other"><RecordSelect purpose="filing" object="member" value={other} onChange={(v: string | null) => setOther(v)} onLabel={(_i, n) => setName(n)} placeholder="Search for another member" /><Button data-saves disabled={!other || busy} onClick={() => choose(other!, name)}>Confirm</Button></div>
    </Card>
  );
}

function GroupCard({ group: g, live, matched, busy, decide, onOpen, memberId }: { group: Group; live: boolean; matched: boolean; busy: string | null; decide: Decide; onOpen: (i: Item) => void; memberId: string | null }) {
  const { object, can } = useMeta(); const host = useCalHost(); const def = g.object ? object(g.object) : undefined; const fresh = g.items.filter((i) => i.state === 'open' && i.standing === 'new' && !i.data.cancelled); const same = g.items.filter((i) => i.state === 'open' && i.standing === 'same');
  const labelOf = (key: string) => def?.fields.find((f) => f.key === key)?.label ?? key;
  if (g.kind === 'text') return <Card className="ss-record-card ss-gap-bottom" title={g.label}>{g.items.map((i) => <section key={i.id} className="cp-part"><Typography.Title level={5}>{i.name}</Typography.Title><Typography.Paragraph className="hx-text" ellipsis={{ rows: 6, expandable: 'collapsible', symbol: (more) => (more ? 'Show less' : 'Show more') }}>{i.detail}</Typography.Paragraph></section>)}</Card>;
  const actions = (i: Item) => {
    if (i.state !== 'open') { const [label, color] = STATES[i.state]!; return <Space size={4}><Tag color={color}>{label}</Tag>{live && ['left_out', 'in_chart'].includes(i.state) && <Button type="link" size="small" onClick={() => void decide([{ item_id: i.id, choice: 'reopen' }])}>Undo</Button>}</Space>; }
    if (g.kind === 'appointment') return matched && memberId && can('calendar_event.create') && !i.data.cancelled ? <Button size="small" onClick={() => { const start = String(i.data.starts_at); host.newEntry({ kind: 'appointment', member_id: memberId, title: i.name, start_at: start, end_at: new Date(new Date(start).getTime() + (Number(i.data.minutes) || 60) * 60_000).toISOString() }); }}>Add to calendar</Button> : null;
    if (!live || !g.object) return null; const b = { size: 'small' as const, loading: busy === i.id, disabled: Boolean(busy) };
    return <Space size={4}>{i.standing === 'same' ? <Tag>Same as the chart</Tag> : i.standing === 'different' ? g.can_update && <Button {...b} onClick={() => onOpen(i)}>Compare</Button> : g.can_add && !i.data.cancelled && <Button {...b} onClick={() => (g.kind === 'goal' ? onOpen(i) : void decide([{ item_id: i.id, choice: 'add' }]))}>Add</Button>}<Button {...b} loading={false} type="text" onClick={() => void decide([{ item_id: i.id, choice: 'leave_out' }])}>Leave out</Button></Space>;
  };
  return (
    <Card className="ss-record-card ss-gap-bottom" title={g.label} extra={live && g.object && <Space size={4}>{same.length > 0 && <Button size="small" type="text" disabled={Boolean(busy)} onClick={() => void decide(same.map((i) => ({ item_id: i.id, choice: g.can_add ? 'add' : 'leave_out' })))}>Clear {same.length} already in the chart</Button>}{g.can_add && g.kind !== 'goal' && fresh.length > 1 && <Button size="small" loading={busy === 'all'} disabled={Boolean(busy)} onClick={() => void decide(fresh.map((i) => ({ item_id: i.id, choice: 'add' })))}>Add all {fresh.length} new</Button>}</Space>}>
      <DataTable<Item> rowKey="id" size="small" dataSource={g.items} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} opens={{ run: onOpen, when: () => Boolean(g.object) }} columns={[
        { title: 'On this record', width: '44%', render: (_, i) => <div className="hx-cell"><strong>{i.name}</strong>{i.restricted && <Tag color="red" className="hx-tag">Restricted</Tag>}{Boolean(i.data.cancelled) && <Tag color="red" className="hx-tag">Canceled</Tag>}<div className="hx-quiet">{[i.detail, i.date && g.kind !== 'stay' ? (g.kind === 'appointment' ? formatDateTime(i.data.starts_at) : formatDate(i.date)) : null].filter(Boolean).join(' · ')}</div></div> },
        ...(g.object && matched ? [{ title: 'In the chart', width: '32%', render: (_: unknown, i: Item) => (i.match ? <div className="hx-cell"><strong>{i.match.name}</strong><div className="hx-quiet">{i.match.detail}</div>{i.standing === 'different' && i.state === 'open' && <div className="hx-diff">Differs: {i.differences.map((x) => labelOf(x.field).toLowerCase()).join(', ')}</div>}</div> : i.order ? <Link to={`/orders/${i.order.id}`}>Order {i.order.number}</Link> : <span className="hx-quiet">{i.state === 'open' ? 'Not in the chart' : ''}</span>) }] : []),
        ...(matched ? [{ title: '', align: 'right' as const, render: (_: unknown, i: Item) => actions(i) }] : []),
      ]} />
      {g.only_here.length > 0 && <p className="hx-only"><strong>In the chart, not on this record:</strong> {g.only_here.map((x) => x.name).join(', ')}</p>}
    </Card>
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
      {i.state !== 'open' && <Typography.Text type="secondary">{STATES[i.state]![0]}{i.decided_by ? ` by ${i.decided_by}, ${formatDateTime(i.decided_at)}` : ''}{i.reason ? `. ${i.reason}` : ''}</Typography.Text>}
    </Drawer>
  );
}

const ASKS = { finish: { title: 'Finish review', ok: 'Finish review', path: 'finish', done: 'Review finished', danger: false }, undo: { title: 'Change member', ok: 'Remove member', path: 'undo-member', done: 'Member removed from the record', danger: false }, discard: { title: 'Discard record', ok: 'Discard', path: 'discard', done: 'Record discarded', danger: true } };
function ReasonDialog({ kind, id, left, onClose }: { kind: keyof typeof ASKS; id: string; left: number; onClose: () => void }) {
  const a = ASKS[kind]; const [form] = Form.useForm<{ reason: string }>(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { reason: string }) => { setBusy(true); setProblem(null); try { await api(`/api/health-exchange/records/${id}/${a.path}`, { json: { reason: v.reason.trim() } }); void message.success(a.done); onClose(); } catch (e) { setProblem(text(e)); } finally { setBusy(false); } };
  return <Modal open title={a.title} okText={a.ok} okButtonProps={{ loading: busy, danger: a.danger }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Form form={form} layout="vertical" onFinish={(v) => void save(v)}>{problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}{kind === 'finish' && <p>{left === 1 ? '1 entry has' : `${left} entries have`} no decision and will be left out of the chart.</p>}{kind === 'undo' && <p>The record is removed from this member’s documents until it’s matched to the right member.</p>}<Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} autoFocus /></Form.Item></Form></Modal>;
}
