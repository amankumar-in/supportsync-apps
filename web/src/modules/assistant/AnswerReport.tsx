import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';

interface Report { id: string; kind: 'wrong' | 'gap'; status: 'open' | 'answered'; reply: string | null; cited: Array<{ source_id: string; page: number | null }> }
const ABOUT = /\/documents\/guidance\/|not yet researched|not recorded|guidance library/i;
const citedIn = (text: string) => [...text.matchAll(/\]\(\/documents\/guidance\/([0-9a-f-]{36})(?:\?page=(\d+))?\)/g)].map((m) => `${m[1]}:${m[2] ?? ''}`);
const same = (a: string[], r: Report) => { const b = r.cited.map((c) => `${c.source_id}:${c.page ?? ''}`); return a.every((x) => b.includes(x)) && b.every((x) => a.includes(x)); };

/** Under an answer about a rule: say that it is wrong or that something is missing, and read what SupportSync answered. */
export function AnswerReport({ conversation, text }: { conversation: string; text: string }) {
  const [asking, setAsking] = useState<Report['kind'] | null>(null); const [busy, setBusy] = useState(false); const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient();
  const about = ABOUT.test(text);
  const { data } = useQuery({ queryKey: ['assistant-reports', conversation], queryFn: () => api<{ reports: Report[] }>(`/api/assistant/reports?conversation_id=${conversation}`), enabled: about });
  if (!about) return null;
  const mine = (data?.reports ?? []).filter((r) => same(citedIn(text), r));
  const send = async (v: { note?: string }) => {
    setBusy(true);
    try { await api('/api/assistant/reports', { json: { conversation_id: conversation, kind: asking, answer: text, note: v.note ?? '' } }); await client.invalidateQueries({ queryKey: ['assistant-reports', conversation] }); setAsking(null); void message.success('Report sent'); }
    catch (e) { void message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="as-report">
      {mine.map((r) => <p key={r.id} className="as-opened">{r.kind === 'wrong' ? 'Reported as wrong' : 'Gap reported'}: {r.status === 'answered' ? r.reply : 'waiting for SupportSync'}</p>)}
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
