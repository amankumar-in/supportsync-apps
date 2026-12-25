// Members affected by a privacy incident: added by hand or found in the audit log, then their notices. A letter is written once for everybody who
// can get the same one; a member who needs safe delivery gets their own. Precedent: the patient notification list of a breach in RLDatix.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api, ApiError, download } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { ListInput } from '../../platform/ListInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Section, Status } from '../../ui/Page';
import { MergeEditor } from '../documents/merge/MergeEditor';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import type { Affected, CaseDetail } from './types';

interface Found { member_id: string; number: string; name: string; times: number; last_at: string }
const FROM: Record<string, string> = { chosen: 'Added manually', audit_trail: 'Audit log', reported: 'Report', detected: 'Detected' };
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Try again.');

export function AffectedMembers({ detail, onDone }: { detail: CaseDetail; onDone: () => unknown }) {
  const { can, option } = useMeta(); const { message, modal } = App.useApp();
  const [adding, setAdding] = useState(false); const [finding, setFinding] = useState(false); const [telling, setTelling] = useState<Affected[] | null>(null); const [picked, setPicked] = useState<string[]>([]);
  const r = detail.record; const base = `/api/compliance/privacy/${r.id}`; const rows = detail.affected ?? []; const breach = r.decision === 'breach';
  const open = !['notices', 'review', 'closed'].includes(String(r.stage)); const notify = breach && r.stage !== 'closed'; const waiting = rows.filter((a) => !a.sent_on);
  const work = async (fn: () => Promise<unknown>) => { try { await fn(); await onDone(); } catch (e) { void message.error(said(e)); } };
  const drop = (a: Affected) => modal.confirm({ title: `Remove ${a.name} from this list?`, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => work(() => api(`${base}/affected/${a.id}`, { method: 'DELETE' })) });
  /** Everybody still waiting whose letter may go by mail, unless some are picked. */
  const send = () => { const chosen = picked.length ? waiting.filter((a) => picked.includes(a.id)) : waiting.filter((a) => !a.safe); setTelling(chosen.length ? chosen : waiting.slice(0, 1)); };
  const menu = [...(rows.length ? [{ key: 'list', label: 'Download list', icon: <Icon name="download" />, onClick: () => void download(`${base}/affected/report`, {}).catch((e: unknown) => message.error(said(e))) }] : [])];
  return (
    <Section title={breach ? 'Member notices' : 'Members affected'} extra={<div className="cp-extra">
      <MoreActions items={menu} />
      {open && can('audit.view') && <Button size="small" onClick={() => setFinding(true)}>Find in audit log</Button>}{(open || Boolean(r.decision)) && <Button size="small" onClick={() => setAdding(true)}>Add members</Button>}
      {notify && waiting.length > 0 && <Button size="small" type="primary" onClick={send}>Record {picked.length === 1 ? '1 notice' : picked.length ? `${picked.length} notices` : 'notices'}</Button>}
    </div>}>
      <DataTable<Affected> rowKey="id" dataSource={rows} opens={{ to: (a) => recordPath('member', a.member_id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No members listed yet' }} cards={breach ? ['Notice', 'Mail to'] : ['Mail to']}
        rowSelection={notify && waiting.length > 1 ? { selectedRowKeys: picked, preserveSelectedRowKeys: true, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (a) => ({ disabled: Boolean(a.sent_on) || Boolean(a.safe) }) } : undefined}
        columns={[
          { title: 'Member', render: (_, a) => <strong>{a.name}</strong> }, { title: 'Number', dataIndex: 'number' },
          ...(breach ? [{ title: 'Notice', render: (_: unknown, a: Affected) => (a.sent_on ? <span className="cp-due"><Status tone="good">{a.substitute ? 'Notified another way' : 'Sent'}</Status><span>{option('compliance_method', a.method)?.label ?? a.method}, {formatDate(a.sent_on)}</span>{a.document_id && <ProofLink id={a.document_id} label="Letter" />}</span> : <Status tone="warn">Not sent</Status>) }] : []),
          { title: 'Mail to', render: (_, a) => (a.safe ? <span className="cp-due"><Status tone="bad">Safe delivery only</Status><small>{a.safe}</small></span> : a.mail_to ?? <span className="cp-quiet">{a.mail_why}</span>) }, { title: 'Added from', dataIndex: 'found_by', render: (v: string, a) => (a.found_on ? <span className="cp-due">Found {formatDate(a.found_on)}<small>{a.found_why}</small></span> : FROM[v] ?? v) },
          { title: '', width: 48, render: (_, a) => { const m = [...(notify && !a.sent_on ? [{ key: 'send', label: 'Record notice', onClick: () => setTelling([a]) }] : []), ...(open ? [{ key: 'drop', label: 'Remove', danger: true, onClick: () => drop(a) }] : [])]; return m.length ? <Dropdown trigger={['click']} menu={{ items: m }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${a.number}`} /></Dropdown> : null; } },
        ]} />
      {adding && <AddMembers late={Boolean(r.decision)} base={base} listed={rows.map((a) => a.member_id)} onClose={() => setAdding(false)} onDone={onDone} />}
      {telling && <NoticePanel detail={detail} people={telling} onClose={() => setTelling(null)} onDone={async () => { setPicked([]); await onDone(); }} />}
      {finding && <FindInAudit base={base} listed={new Set(rows.map((a) => a.member_id))} subject={r.subject_user_id as string | null} ip={(r.rule_facts as { ip?: string } | null)?.ip ?? null} from={(r.occurred_on ?? r.discovered_on) as string | null} onClose={() => setFinding(false)} onDone={onDone} />}
    </Section>
  );
}

function AddMembers({ late, base, listed, onClose, onDone }: { late: boolean; base: string; listed: string[]; onClose: () => void; onDone: () => unknown }) {
  const [ids, setIds] = useState<string[] | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const fresh = (ids ?? []).filter((x) => !listed.includes(x));
  const [form] = Form.useForm<{ found_on?: string; found_why?: string }>();
  const save = async () => { const found = late ? await form.validateFields() : {}; setBusy(true); setProblem(null); try { await api(`${base}/affected`, { json: { member_ids: fresh, ...found } }); await onDone(); onClose(); } catch (e) { setProblem(said(e)); } finally { setBusy(false); } };
  return (
    <Modal open width={480} title="Add members" okText="Add members" okButtonProps={{ disabled: !fresh.length, loading: busy }} onOk={() => void save()} onCancel={onClose}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form layout="vertical" form={form}><Form.Item label="Members" htmlFor="cp-members"><ListInput id="cp-members" listOf="member" placeholder="Search members" value={ids} onChange={setIds} /></Form.Item>
        {late && <><Form.Item name="found_on" label="Day found" rules={[{ required: true, message: 'Day found is required.' }]}><DateInput /></Form.Item><Form.Item name="found_why" label="How they were found" extra="They cannot be removed afterwards." rules={[{ required: true, message: 'How they were found is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item></>}</Form>
    </Modal>
  );
}

const NAME = '[Member name]'; const NAME_FIELD = '{{member.name}}';
const FIELDS = [{ key: 'member', label: 'Member', fields: [{ path: 'member.name', label: 'Member name' }] }];
type Way = 'letter' | 'file' | 'other';
/** The notice of one member, or one letter for several. Only a named person sends it; what was sent is filed here with its proof. */
function NoticePanel({ detail, people, onClose, onDone }: { detail: CaseDetail; people: Affected[]; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { picklist } = useMeta(); const { message, modal } = App.useApp(); const r = detail.record; const base = `/api/compliance/privacy/${r.id}`; const one = people.length === 1 ? people[0]! : null;
  const draft = useQuery({ queryKey: ['compliance', 'letter', r.id], queryFn: () => api<{ letter: string }>(`${base}/letter`), staleTime: Infinity });
  const [form] = Form.useForm(); const [way, setWay] = useState<Way>('letter'); const [letter, setLetter] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dirty, setDirty] = useState(false); const method = Form.useWatch('method', form) as string | undefined;
  const text = letter ?? (draft.data?.letter ?? '').replaceAll(NAME, NAME_FIELD); const change = (x: string) => { setLetter(x); if (x !== text) setDirty(true); };
  const methods = (picklist('compliance_method')?.options ?? []).filter((o) => o.active !== false && (way === 'other' || !['phone_call', 'other', 'member_app', 'through_a_helper'].includes(o.value) || (Boolean(one?.safe) && o.value === 'through_a_helper')));
  const send = async (v: { method: string; sent_on: string; file?: ProofFile; safe_note?: string; agreed?: boolean }) => {
    setBusy(true); setProblem(null);
    try {
      const done = await api<{ recorded: number }>(`${base}/notices`, { json: { row_ids: people.map((a) => a.id), method: v.method, sent_on: v.sent_on, letter: way === 'letter' ? text.replaceAll(NAME_FIELD, NAME) : null, document_id: way === 'file' ? v.file?.id ?? null : null, safe_note: v.safe_note ?? null, agreed_to_email: v.agreed === true, substitute: way === 'other' } });
      void message.success(done.recorded === 1 ? 'Notice recorded' : `${done.recorded} notices recorded`); await onDone(); onClose();
    } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const action = people.length === 1 ? 'Record notice' : `Record ${people.length} notices`;
  return (
    <Drawer open title={one ? `Notice to ${one.name}` : `Notice to ${people.length} members`} size={960} onClose={close} className="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={way === 'letter' && !draft.data} onClick={() => form.submit()}>{action}</Button></div>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {one?.safe && <Alert type="error" showIcon title="Safe delivery only" description={`${one.safe}. Before you send the notice, agree with the member on a safe way to receive it.`} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ sent_on: agencyToday(), method: one?.safe ? undefined : 'mail' }} onValuesChange={() => setDirty(true)} onFinish={(v) => void send(v)}>
        <Form.Item label="Notice"><Choose<Way> label="Notice" value={way} onChange={(w) => { setWay(w); setDirty(true); }} options={[{ value: 'letter', label: 'Write letter' }, { value: 'file', label: 'Attach letter' }, { value: 'other', label: 'No address' }]} /></Form.Item>
        {way === 'letter' && (draft.isLoading ? <Skeleton active /> : draft.error ? <Alert type="error" showIcon title="The letter could not be loaded." action={<Button size="small" onClick={() => void draft.refetch()}>Try again</Button>} /> : <Form.Item label="Letter" required extra="Replace every part in square brackets. Print and send the letter yourself, then record it here."><MergeEditor label="Letter" value={text} onChange={change} groups={FIELDS} /></Form.Item>)}
        {way === 'file' && <Form.Item name="file" label="Letter" rules={[{ required: true, message: 'Letter is required.' }]}><FileField object="privacy_incident" record={r.id} /></Form.Item>}
        <div className="cp-two">
          <Form.Item name="method" label={way === 'other' ? 'Notification method' : 'Sent by'} rules={[{ required: true, message: 'Method is required.' }]}><Select placeholder="Select" showSearch={searchBox(methods.length)} options={methods.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="sent_on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput /></Form.Item>
        </div>
        {method === 'email' && <Form.Item name="agreed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Email is allowed only when the member agreed to it.'))) }]}><Checkbox>{one ? 'The member agreed to notices by email' : 'Each of these members agreed to notices by email'}</Checkbox></Form.Item>}
        {one?.safe && <Form.Item name="safe_note" label="Safe delivery method" rules={[{ required: true, whitespace: true, message: 'Safe delivery method is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

function FindInAudit({ base, listed, subject, ip, from, onClose, onDone }: { base: string; listed: Set<string>; subject: string | null; ip: string | null; from: string | null; onClose: () => void; onDone: () => unknown }) {
  const { meta } = useMeta(); const [form] = Form.useForm(); const [found, setFound] = useState<Found[] | null>(null); const [picked, setPicked] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const work = async (fn: () => Promise<void>) => { setBusy(true); setProblem(null); try { await fn(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not search. Try again.'); } finally { setBusy(false); } };
  const kinds = [{ value: 'member', label: 'Member' }, ...meta.objects.filter((o) => o.key !== 'member' && o.fields.some((f) => f.key === 'member_id' && f.ref === 'member')).map((o) => ({ value: o.key, label: o.label }))].sort((a, b) => a.label.localeCompare(b.label));
  return (
    <Drawer open title="Find in audit log" size={960} onClose={onClose} className="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={!picked.length} loading={busy} onClick={() => void work(async () => { await api(`${base}/affected`, { json: { member_ids: picked, found_by: 'audit_trail' } }); await onDone(); onClose(); })}>{picked.length === 1 ? 'Add 1 member' : picked.length ? `Add ${picked.length} members` : 'Add members'}</Button></div>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ user_id: subject ?? undefined, ip: ip ?? undefined, from: from ? String(from).slice(0, 10) : undefined, to: agencyToday() }} onFinish={(v) => void work(async () => { const x = await api<{ found: Found[] }>(`${base}/find`, { json: v }); setFound(x.found); setPicked(x.found.filter((f) => !listed.has(f.member_id)).map((f) => f.member_id)); })}>
        <div className="cp-two">
          <Form.Item name="user_id" label="Staff member"><UserInput /></Form.Item><Form.Item name="object" label="Record type"><Select allowClear placeholder="Any" showSearch={searchBox(kinds.length)} options={kinds} /></Form.Item>
          <Form.Item name="ip" label="Network address"><Input maxLength={80} /></Form.Item><span className="cp-gap" aria-hidden />
          <Form.Item name="from" label="From date" rules={[{ required: true, message: 'From date is required.' }]}><DateInput /></Form.Item><Form.Item name="to" label="To date" rules={[{ required: true, message: 'To date is required.' }]}><DateInput /></Form.Item>
        </div>
        <Button htmlType="submit" icon={<Icon name="search" />} loading={busy && !found}>Search</Button>
      </Form>
      {found && <DataTable<Found> className="ss-gap-top" rowKey="member_id" dataSource={found} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No members found' }}
        rowSelection={{ selectedRowKeys: picked, preserveSelectedRowKeys: true, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (f) => ({ disabled: listed.has(f.member_id) }) }}
        columns={[{ title: 'Member', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Times opened, changed or shared', dataIndex: 'times', align: 'right' }, { title: 'Last', dataIndex: 'last_at', render: formatDateTime }]} />}
    </Drawer>
  );
}
