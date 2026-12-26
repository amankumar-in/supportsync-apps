import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, zoned } from '../../lib/format';

interface Report { id: string; kind: 'wrong' | 'gap' | 'helpful'; status: 'open' | 'answered'; reply: string | null; mark: string | null }
const ABOUT = /\/documents\/guidance\/|not yet researched|not recorded|guidance library/i;
// The same sum as the server's, so that a report is shown under the answer it was made about.
const markOf = (answer: string): string => { let h = 2166136261; for (let i = 0; i < answer.length; i += 1) h = Math.imul(h ^ answer.charCodeAt(i), 16777619) >>> 0; return h.toString(16); };

/** Under an answer about a rule: say that it is wrong or that something is missing, and read what SupportSync answered. */
export function AnswerReport({ conversation, text }: { conversation: string; text: string }) {
  const [asking, setAsking] = useState<Report['kind'] | null>(null); const [busy, setBusy] = useState(false); const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient();
  const about = ABOUT.test(text);
  const { data } = useQuery({ queryKey: ['assistant-reports', conversation], queryFn: () => api<{ reports: Report[]; released: string | null }>(`/api/assistant/reports?conversation_id=${conversation}`), enabled: about });
  if (!about) return null;
  const mine = (data?.reports ?? []).filter((r) => r.mark === markOf(text));
  const helpful = async () => {
    try { await api('/api/assistant/reports', { json: { conversation_id: conversation, kind: 'helpful', answer: text } }); await client.invalidateQueries({ queryKey: ['assistant-reports', conversation] }); }
    catch (e) { void message.error((e as Error).message); }
  };
  const send = async (v: { note?: string }) => {
    setBusy(true);
    try { await api('/api/assistant/reports', { json: { conversation_id: conversation, kind: asking, answer: text, note: v.note ?? '' } }); await client.invalidateQueries({ queryKey: ['assistant-reports', conversation] }); setAsking(null); void message.success('Report sent'); }
    catch (e) { void message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="as-report">
      {data?.released && <p className="as-opened l-quiet l-small l-m0">Rules as of {formatDate(zoned(data.released))}</p>}
      {mine.filter((r) => r.kind !== 'helpful').map((r) => <p key={r.id} className="as-opened l-quiet l-small l-m0">{r.kind === 'wrong' ? 'Reported as wrong' : 'Gap reported'}: {r.status === 'answered' ? r.reply : 'waiting for SupportSync'}</p>)}
      <Button type="link" size="small" disabled={mine.some((r) => r.kind === 'helpful')} onClick={() => void helpful()}>{mine.some((r) => r.kind === 'helpful') ? 'Marked helpful' : 'Helpful'}</Button>
      <Button type="link" size="small" onClick={() => setAsking('wrong')}>Wrong</Button>
      <Button type="link" size="small" onClick={() => setAsking('gap')}>Report a gap</Button>
      <Modal open={Boolean(asking)} title={asking === 'wrong' ? 'Report a wrong answer' : 'Report a gap'} okText="Send report" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(null)} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void send(v)}>
          <Form.Item name="note" label={asking === 'wrong' ? 'What is wrong' : 'What is missing'} extra="SupportSync reads this. Leave out names and member details." rules={[{ required: true, whitespace: true, message: `${asking === 'wrong' ? 'What is wrong' : 'What is missing'} is required.` }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 3 }} /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
