// Forms that somebody sent in from the agency's website. Each one waits here until a person on staff finds the member it is about, or sets it aside. Precedents: Phreesia and
// IntakeQ (match to patient), and the unfiled faxes of a document system.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Modal, Radio } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Narrow } from '../../../platform/Views';
import { RecordForm } from '../../../platform/RecordForm';
import { Facts, Notice, Section } from '../../../ui/Page';
import { RecordSelect } from '../../calendar/shared';
import { errorText } from '../api';
import { languageName, asLang, type PrintPayload } from '../forms-eval';
import { Loadable } from '../shared';

type State = 'new' | 'filed' | 'discarded';
export interface Entry { id: string; form_id: string; form_name: string; language: string; first_name: string; last_name: string; date_of_birth: string; phone: string | null; email: string | null; sent_by: string | null; relation: string | null; status: State; member_id: string | null; response_id: string | null; reason: string | null; received_at: string; decided_at: string | null; decider?: string | null }
interface Detail { entry: Entry; page: PrintPayload; left_out: number; signature: boolean; matches: Array<{ id: string; name: string; subtitle?: string | null }> }
const act = <T,>(name: string, input: unknown) => api<T>(`/api/actions/${name}`, { json: input });
const nameOf = (e: Entry) => `${e.last_name}, ${e.first_name}`;

export const useReceived = (status: State, enabled: boolean) => useQuery({ queryKey: ['clinical', 'received', status], queryFn: () => api<{ entries: Entry[]; waiting: number; used: boolean }>(`/api/forms/received?status=${status}`), enabled });

export function Received() {
  const [params, setParams] = useSearchParams(); const [status, setStatus] = useState<State>('new'); const q = useReceived(status, true); const navigate = useNavigate();
  const open = params.get('entry'); const show = (id: string | null) => setParams((p) => { if (id) p.set('entry', id); else p.delete('entry'); return p; }, { replace: true });
  return (
    <>
      <div className="ss-list-toolbar"><Narrow label="Status" value={status} onChange={setStatus} options={[{ value: 'new', label: 'To match' }, { value: 'filed', label: 'Filed' }, { value: 'discarded', label: 'Discarded' }]} /></div>
      <Loadable query={q}>
        {(d) => <DataTable<Entry> rowKey="id" dataSource={d.entries} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: status === 'new' ? 'No forms to match' : status === 'filed' ? 'No filed forms' : 'No discarded forms' }} cards={['Form', 'Received']}
          opens={{ run: (e) => (e.status === 'filed' && e.response_id ? void navigate(`/forms/responses/${e.response_id}`) : show(e.id)) }}
          columns={[
            { title: 'Name', key: 'n', render: (_, e) => <b>{nameOf(e)}</b> }, { title: 'Date of birth', key: 'b', render: (_, e) => formatDate(e.date_of_birth) }, { title: 'Form', dataIndex: 'form_name' }, { title: 'Received', key: 'r', render: (_, e) => formatDateTime(e.received_at) },
            ...(status === 'new' ? [] : [{ title: status === 'filed' ? 'Filed by' : 'Discarded by', key: 'd', render: (_: unknown, e: Entry) => e.decider ?? '' }]), ...(status === 'discarded' ? [{ title: 'Reason', key: 'w', render: (_: unknown, e: Entry) => e.reason ?? '' }] : []),
          ]} />}
      </Loadable>
      <EntryDrawer key={open ?? ''} id={open} onClose={() => show(null)} />
    </>
  );
}

function EntryDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const navigate = useNavigate();
  const q = useQuery({ queryKey: ['clinical', 'received-one', id], queryFn: () => api<Detail>(`/api/forms/received/${id}`), enabled: Boolean(id) });
  const [picked, setPicked] = useState<string | null>(null); const [searching, setSearching] = useState(false); const [adding, setAdding] = useState(false); const [discarding, setDiscarding] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const d = q.data; const e = d?.entry; const waiting = e?.status === 'new';
  const chosen = picked ?? (d?.matches.length === 1 && !searching ? d.matches[0]!.id : null);
  const done = () => { void client.invalidateQueries({ queryKey: ['clinical'] }); onClose(); };
  const file = async (member: string) => {
    setBusy(true); setProblem(null);
    try { const r = await act<{ response_id: string; complete: boolean }>('file_public_form', { entry_id: id, member_id: member }); message.success(r.complete ? 'Form filed' : 'Form filed. Some questions still need an answer.'); done(); void navigate(`/forms/responses/${r.response_id}`); }
    catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };
  const back = async () => { setBusy(true); try { await act('discard_public_form', { entry_id: id, bring_back: true }); message.success('Form moved to To match'); done(); } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); } };
  return (
    <Drawer open={Boolean(id)} onClose={onClose} size={720} title={e ? e.form_name : 'Form'} footer={d && (waiting ? <div className="ss-drawer-footer"><Button onClick={() => setDiscarding(true)}>Discard</Button><Button type="primary" disabled={!chosen} loading={busy} onClick={() => void file(chosen!)}>File to member</Button></div>
      : e?.status === 'discarded' ? <div className="ss-drawer-footer"><Button loading={busy} onClick={() => void back()}>Restore</Button></div> : null)}>
      <Loadable query={q}>
        {(x) => <>
          <Notice of={[problem && { tone: 'bad', title: problem }, x.left_out > 0 && { tone: 'info', title: `${x.left_out} restricted ${x.left_out === 1 ? 'answer is' : 'answers are'} hidden from your role` }, waiting && x.signature && { tone: 'info', title: 'This form needs a signature. It is requested after you file it.' }]} />
          <Facts items={[['Name', nameOf(x.entry)], ['Date of birth', formatDate(x.entry.date_of_birth)], ...(x.entry.phone ? [['Phone', formatPhone(x.entry.phone)] as [string, string]] : []), ...(x.entry.email ? [['Email', x.entry.email] as [string, string]] : []), ...(x.entry.sent_by ? [['Filled in by', [x.entry.sent_by, x.entry.relation].filter(Boolean).join(', ')] as [string, string]] : []), ['Received', formatDateTime(x.entry.received_at)], ...(x.entry.language !== 'en' ? [['Language', languageName(asLang(x.entry.language))] as [string, string]] : []), ...(x.entry.reason ? [['Reason discarded', x.entry.reason] as [string, string]] : [])]} />
          {waiting && <Section title="Member" extra={can('member.create') && <Button onClick={() => setAdding(true)}>Add member</Button>}>
            {x.matches.length > 0 && <Radio.Group aria-label="Member" className="ss-full" value={chosen ?? undefined} onChange={(v) => { setPicked(v.target.value as string); setSearching(false); }}>
              {x.matches.map((m) => <Radio key={m.id} value={m.id} className="cl-match">{m.name}{m.subtitle && <small>{m.subtitle}</small>}</Radio>)}
            </Radio.Group>}
            {x.matches.length === 0 && <p>No member matches this name and date of birth.</p>}
            <RecordSelect object="member" purpose="filing" ariaLabel="Search members" placeholder="Search members" value={searching ? picked : null} onChange={(v: string | null) => { setPicked(v); setSearching(Boolean(v)); }} />
          </Section>}
          <Section title="Answers">
            {x.page.pages.flatMap((p) => p.sections).map((s, i) => <dl key={i} className="cl-got-rows">{s.rows.filter((r) => !['heading', 'instructions', 'image', 'divider', 'signature', 'initials', 'pdf', 'video'].includes(r.kind)).map((r) => <div key={r.key}><dt>{r.label}</dt><dd>{r.value || 'Not answered'}</dd></div>)}</dl>)}
          </Section>
        </>}
      </Loadable>
      {adding && e && <RecordForm object="member" open onClose={() => setAdding(false)} defaults={{ first_name: e.first_name, last_name: e.last_name, date_of_birth: e.date_of_birth, phone: e.phone ?? undefined, email: e.email ?? undefined }} onSaved={(r) => { setAdding(false); void file(r.id); }} />}
      {discarding && <DiscardDialog id={id!} onClose={() => setDiscarding(false)} onDone={() => { setDiscarding(false); message.success('Form discarded'); done(); }} />}
    </Drawer>
  );
}

function DiscardDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm<{ reason: string }>(); const [busy, setBusy] = useState(false);
  const save = async (v: { reason: string }) => { setBusy(true); try { await act('discard_public_form', { entry_id: id, reason: v.reason }); onDone(); } catch (e) { form.setFields([{ name: 'reason', errors: [errorText(e)] }]); } finally { setBusy(false); } };
  return (
    <Modal open title="Discard form" okText="Discard" okButtonProps={{ danger: true }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} /></Form.Item></Form>
    </Modal>
  );
}
