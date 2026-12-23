// The buttons beside the warning that restricted information matters for an order: open that one entry in a medical emergency, or ask the privacy
// officer. Precedent: the break-the-glass step inside Epic's medication warning. What is shown is never kept in the page's store.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { act } from '../cards/data';
import '../../styles/security.css';

interface State { emergency: boolean; minutes: number; facility: string; can_open: boolean; waiting: boolean; refused: { note: string | null } | null }
interface Entry { kind: string; name: string; amount: string | null; directions: string | null; status: string; since: string | null; prescriber: string | null }
interface Shown { closes_at: string; entries: Entry[] }
const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function RestrictedMatch({ id }: { id: string }) {
  const { message } = App.useApp(); const [form] = Form.useForm();
  const q = useQuery({ queryKey: ['restricted-match', id], queryFn: () => act<State>('get_restricted_match', { match_id: id }) });
  const [dialog, setDialog] = useState<'emergency' | 'ask' | null>(null); const [shown, setShown] = useState<Shown | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const s = q.data; if (q.isError) return <span className="ss-quiet">The ways to open it could not be loaded.</span>; if (!s) return null;
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); setDialog(null); await q.refetch(); } catch (e) { if (dialog) setError(text(e)); else void message.error(text(e)); } finally { setBusy(false); } };
  const show = () => run(async () => { setShown(await act<Shown>('show_restricted_match', { match_id: id })); });
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    await run(async () => { if (dialog === 'emergency') setShown(await act<Shown>('open_restricted_match', { match_id: id, ...v })); else { await act('request_restricted_match', { match_id: id, ...v }); void message.success('Request sent to the privacy officer'); } });
  };
  const start = (what: 'emergency' | 'ask') => { setError(null); setDialog(what); };
  return (
    <>
      {s.can_open ? <Button size="small" loading={busy} onClick={() => void show()}>Show restricted information</Button> : (
        <Space wrap>
          {s.waiting && <span>Waiting for the privacy officer</span>}{s.refused && !s.waiting && <span>Request refused{s.refused.note ? `: ${s.refused.note}` : ''}</span>}
          {!s.waiting && <Button size="small" onClick={() => start('ask')}>Ask the privacy officer</Button>}
          {s.emergency && <Button size="small" danger onClick={() => start('emergency')}>Medical emergency</Button>}
        </Space>
      )}
      {dialog && <Modal open title={dialog === 'emergency' ? 'Medical emergency' : 'Ask the privacy officer'} okText={dialog === 'emergency' ? 'Open the entry' : 'Send request'} okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={() => setDialog(null)} width={520} destroyOnHidden>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <Form form={form} layout="vertical" initialValues={{ affiliation: s.facility }}>
          {dialog === 'emergency' ? <>
            <Form.Item name="nature" label="Nature of the emergency" rules={[{ required: true, min: 10, message: 'Describe the emergency in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
            <Form.Item name="no_consent" label="Why the member’s written consent cannot be obtained" rules={[{ required: true, min: 5, message: 'Say why the member’s written consent cannot be obtained.' }]}><Input maxLength={500} /></Form.Item>
            <Form.Item name="affiliation" label="Your health care facility" rules={[{ required: true, whitespace: true, message: 'Your health care facility is required.' }]}><Input maxLength={200} /></Form.Item>
            <Alert type="warning" showIcon title={`The privacy officer is told now. Only the entry that matters for this order opens, for ${s.minutes} minutes.`} />
          </> : <Form.Item name="need" label="Reason" rules={[{ required: true, min: 10, message: 'Describe the need in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>}
        </Form>
      </Modal>}
      {shown && <Modal open title="Restricted information" okText="Close" onOk={() => setShown(null)} onCancel={() => setShown(null)} cancelButtonProps={{ hidden: true }} width={520} destroyOnHidden>
        {shown.entries.length === 0 && <p>This entry is no longer on the chart.</p>}
        {shown.entries.map((e, i) => (
          <dl key={i} className="sec-facts">
            <dt>Medication</dt><dd><strong>{e.name}</strong></dd>{e.amount && <><dt>Dose</dt><dd>{e.amount}</dd></>}{e.directions && <><dt>Directions</dt><dd>{e.directions}</dd></>}
            <dt>From</dt><dd>{[e.kind, e.prescriber, e.since && formatDate(e.since)].filter(Boolean).join(', ')}</dd>
          </dl>
        ))}
        <p className="ss-quiet">Open to you until {formatDateTime(shown.closes_at)}, or until the order is saved.</p>
      </Modal>}
    </>
  );
}
