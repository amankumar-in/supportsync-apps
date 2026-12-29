// What the agency asked SupportSync for, as one thread per request. Precedent: a Zendesk request seen by the customer.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Modal, Radio, Space } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { formatDate, formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Notice, Status, type Tone } from '../../../ui/Page';

export type RequestState = 'open' | 'planned' | 'done' | 'declined' | 'withdrawn';
export interface SetupRequest { id: string; number: number; area: string; page: string | null; rule: string | null; title: string; state: RequestState; planned_on: string | null; thread: Array<{ side: 'agency' | 'supportsync'; name: string; at: string; text: string; state?: RequestState }>; asked_by_name: string; asked_at: string; updated_at: string; closed_at: string | null; agency?: string }
const TONE: Record<RequestState, Tone> = { open: 'warn', planned: 'info', done: 'good', declined: 'none', withdrawn: 'none' };
const STATE: Record<RequestState, string> = { open: 'Open', planned: 'Planned', done: 'Done', declined: 'Declined', withdrawn: 'Withdrawn' };
export const REQUEST_AREAS: Record<string, string> = { setup: 'Help with a setting', missing: 'Something is missing', rule: 'A protected rule', package: 'Package or modules' };
export const RequestStatus = ({ r }: { r: SetupRequest }) => <Status tone={TONE[r.state]}>{STATE[r.state]}{r.state === 'planned' && r.planned_on ? ` for ${formatDate(r.planned_on)}` : ''}</Status>;
export const Thread = ({ r }: { r: SetupRequest }) => <ol className="st-thread">{r.thread.map((l, i) => <li key={i} className={l.side === 'supportsync' ? 'is-theirs' : undefined}><header><strong>{l.name}</strong>{l.side === 'supportsync' && ' · SupportSync'} <small>{formatDateTime(l.at)}</small>{l.state && <Status tone={TONE[l.state]}>{STATE[l.state]}</Status>}</header><p>{l.text}</p></li>)}</ol>;

export function AskSupportSync({ area = 'setup', title, page, rule, onClose, onSent }: { area?: string; title?: string; page?: string; rule?: string; onClose: () => void; onSent: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const send = async (v: { area: string; title: string; text: string }) => { setBusy(true); setProblem(null); try { await act('ask_setup_change', { ...v, page: page ?? null, rule: rule ?? null }); onSent(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not send.'); } finally { setBusy(false); } };
  return <Modal open title="Ask SupportSync" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form form={form} layout="vertical" preserve={false} initialValues={{ area: REQUEST_AREAS[area] ? area : 'setup', title }} onFinish={(v) => void send(v)}>
      {!rule && <Form.Item name="area" label="About"><Radio.Group className="l-grid l-g8" options={Object.entries(REQUEST_AREAS).filter(([k]) => k !== 'rule').map(([value, label]) => ({ value, label }))} /></Form.Item>}{rule && <Form.Item name="area" hidden><Input /></Form.Item>}
      <Form.Item name="title" label="Subject" rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="text" label="What you need" extra="Leave out member names." rules={[{ required: true, whitespace: true, message: 'What you need is required.' }]}><Input.TextArea maxLength={4000} autoSize={{ minRows: 4 }} /></Form.Item>
    </Form>
  </Modal>;
}

export function SetupRequests() {
  const [params, setParams] = useSearchParams(); const ask = params.get('ask'); const [picked, setPicked] = useState<string | null>(null); const [sent, setSent] = useState(false);
  const q = useQuery({ queryKey: ['setup-requests'], queryFn: () => act<{ may_ask: boolean; requests: SetupRequest[] }>('list_setup_requests') }); const asking = (v: string | null) => setParams((p) => { if (v) p.set('ask', v); else p.delete('ask'); return p; }, { replace: true }); const open = q.data?.requests.find((r) => r.id === picked);
  return <>
    <Notice of={[q.error && { tone: 'bad', title: q.error.message }, sent && { tone: 'info', title: 'Request sent', why: 'You get a notification when SupportSync answers.' }]} />
    {q.data?.may_ask && <div className="ss-list-toolbar"><Button type="primary" onClick={() => asking('setup')}>Ask SupportSync</Button></div>}
    <DataTable<SetupRequest> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.requests ?? []} opens={{ run: (r) => setPicked(r.id) }} cards={['Status', 'Asked by']} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No requests' }} columns={[
      { title: 'Subject', key: 'title', render: (_, r) => <strong>{r.title}</strong> }, { title: 'About', key: 'area', render: (_, r) => REQUEST_AREAS[r.area] ?? r.area }, { title: 'Status', key: 'state', render: (_, r) => <RequestStatus r={r} /> }, { title: 'Asked by', dataIndex: 'asked_by_name' }, { title: 'Last answer', key: 'at', render: (_, r) => formatDateTime(r.updated_at) },
    ]} />
    {ask && q.data?.may_ask && <AskSupportSync area={ask} onClose={() => asking(null)} onSent={() => { asking(null); setSent(true); void q.refetch(); }} />}
    {open && <Panel key={open.id} r={open} mayWrite={q.data!.may_ask} onClose={() => setPicked(null)} onSaved={() => q.refetch()} />}
  </>;
}
function Panel({ r, mayWrite, onClose, onSaved }: { r: SetupRequest; mayWrite: boolean; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const send = async (withdraw: boolean) => { setBusy(true); setProblem(null); try { await act('answer_setup_request', { request_id: r.id, text: text.trim(), withdraw }); setText(''); await onSaved(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not send.'); } finally { setBusy(false); } };
  return <Drawer open size={560} className="ss-form-drawer" title={r.title} onClose={onClose} footer={mayWrite && <Space className="l-end ss-full">{!r.closed_at && <Button disabled={busy} onClick={() => void send(true)}>Withdraw</Button>}<Button type="primary" loading={busy} disabled={!text.trim()} onClick={() => void send(false)}>{r.closed_at ? 'Send and open again' : 'Send'}</Button></Space>}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} /><p><RequestStatus r={r} /></p><Thread r={r} />
    {mayWrite && <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message to SupportSync" autoSize={{ minRows: 3 }} maxLength={4000} />}
  </Drawer>;
}
