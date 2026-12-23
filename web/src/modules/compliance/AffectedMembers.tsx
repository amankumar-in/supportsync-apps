// Members affected by a privacy incident: added by hand or found in the audit trail, then one notice for each.
import { MoreOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Dropdown, Form, Space, Tag } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { StepDialog, type Dialog } from './StepDialog';
import type { Affected, CaseDetail } from './types';

interface Found { member_id: string; number: string; name: string; times: number; last_at: string }

export function AffectedMembers({ detail, onDone }: { detail: CaseDetail; onDone: () => unknown }) {
  const { can, option } = useMeta(); const { message, modal } = App.useApp();
  const [dialog, setDialog] = useState<Dialog | null>(null); const [finding, setFinding] = useState(false);
  const r = detail.record; const base = `/api/compliance/privacy/${r.id}`;
  const open = !['notices', 'review', 'closed'].includes(String(r.stage));
  const notify = r.decision === 'breach' && r.stage !== 'closed';
  const guard = async (work: () => Promise<unknown>) => { try { await work(); await onDone(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } };
  const letter = async (a: Affected) => {
    const draft = await api<{ letter: string }>(`${base}/affected/${a.id}/letter`);
    setDialog({ label: 'Record notice', warning: a.safety_hold ? 'This member has a safety hold. Check the safe way to reach them before you send anything.' : 'Send the letter yourself, then save it here. SupportSync does not send it.', asks: [
      { key: 'letter', label: 'Letter', type: 'textarea', initial: draft.letter, rows: 14 }, { key: 'method', label: 'Method', type: 'picklist', picklist: 'compliance_method', required: true }, { key: 'sent_on', label: 'Date sent', type: 'date', required: true, initial: agencyToday() },
    ], run: async (v) => { await api(`${base}/affected/${a.id}/sent`, { json: v }); await onDone(); } });
  };
  const drop = (a: Affected) => modal.confirm({ title: 'Remove this member from the list?', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => guard(() => api(`${base}/affected/${a.id}`, { method: 'DELETE' })) });
  return (
    <>
      {open && <div className="cp-bar"><Space wrap>
        <Button icon={<PlusOutlined />} onClick={() => setDialog({ label: 'Add member', asks: [{ key: 'member_id', label: 'Member', type: 'lookup', ref: 'member', required: true }], run: async (v) => { await api(`${base}/affected`, { json: { member_ids: [v.member_id] } }); await onDone(); } })}>Add member</Button>
        {can('audit.view') && <Button icon={<SearchOutlined />} onClick={() => setFinding(true)}>Find in audit log</Button>}
      </Space></div>}
      <DataTable<Affected> rowKey="id" size="small" dataSource={detail.affected ?? []} opens={{ to: (a) => recordPath('member', a.member_id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No members' }} columns={[
        { title: 'Member', render: (_, a) => <><strong>{a.name}</strong> {a.safety_hold && <Tag color="red">Safety hold</Tag>}</> }, { title: 'Number', dataIndex: 'number' }, { title: 'Added from', dataIndex: 'found_by', render: (v: string) => (v === 'audit_trail' ? 'Audit log' : 'Added by hand') },
        ...(r.decision === 'breach' ? [{ title: 'Notice', render: (_: unknown, a: Affected) => (a.sent_on ? `${option('compliance_method', a.method)?.label ?? a.method}, ${formatDate(a.sent_on)}` : <Tag color="gold">Not sent</Tag>) }] : []),
        { title: '', width: 48, render: (_, a) => { const m = [...(notify && !a.sent_on ? [{ key: 'send', label: 'Record notice', onClick: () => void letter(a) }] : []), ...(open ? [{ key: 'drop', label: 'Remove', danger: true, onClick: () => drop(a) }] : [])]; return m.length ? <Dropdown trigger={['click']} menu={{ items: m }}><Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${a.number}`} /></Dropdown> : null; } },
      ]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} ai={{ place: 'compliance' }} />}
      {finding && <FindInAudit base={base} listed={new Set((detail.affected ?? []).map((a) => a.member_id))} subject={r.subject_user_id as string | null} from={(r.occurred_on ?? r.discovered_on) as string | null} onClose={() => setFinding(false)} onDone={onDone} />}
    </>
  );
}

function FindInAudit({ base, listed, subject, from, onClose, onDone }: { base: string; listed: Set<string>; subject: string | null; from: string | null; onClose: () => void; onDone: () => unknown }) {
  const [form] = Form.useForm(); const [found, setFound] = useState<Found[] | null>(null); const [picked, setPicked] = useState<React.Key[]>([]); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const work = async (fn: () => Promise<void>) => { setBusy(true); setProblem(null); try { await fn(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not search. Please try again.'); } finally { setBusy(false); } };
  return (
    <Drawer open title="Find members in audit log" size={760} onClose={onClose} className="ss-form-drawer" footer={<Space className="cp-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={!picked.length} loading={busy} onClick={() => void work(async () => { await api(`${base}/affected`, { json: { member_ids: picked, found_by: 'audit_trail' } }); await onDone(); onClose(); })}>Add {picked.length || ''} members</Button></Space>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ user_id: subject ?? undefined, from: from ?? undefined, to: agencyToday() }} onFinish={(v) => void work(async () => { const x = await api<{ found: Found[] }>(`${base}/find`, { json: v }); setFound(x.found); setPicked(x.found.filter((f) => !listed.has(f.member_id)).map((f) => f.member_id)); })}>
        <Form.Item name="user_id" label="Staff member" rules={[{ required: true, message: 'Staff member is required.' }]}><UserInput /></Form.Item>
        <div className="cp-two"><Form.Item name="from" label="From date" rules={[{ required: true, message: 'From date is required.' }]}><DateInput /></Form.Item><Form.Item name="to" label="To date" rules={[{ required: true, message: 'To date is required.' }]}><DateInput /></Form.Item></div>
        <Button htmlType="submit" icon={<SearchOutlined />} loading={busy}>Search</Button>
      </Form>
      {found && <DataTable<Found> className="ss-gap-top" rowKey="member_id" size="small" dataSource={found} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No members found' }}
        rowSelection={{ selectedRowKeys: picked, onChange: setPicked, getCheckboxProps: (f) => ({ disabled: listed.has(f.member_id) }) }}
        columns={[{ title: 'Member', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Times opened or changed', dataIndex: 'times' }, { title: 'Last', dataIndex: 'last_at', render: formatDateTime }]} />}
    </Drawer>
  );
}
