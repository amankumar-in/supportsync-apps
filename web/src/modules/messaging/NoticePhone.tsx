// The staff member's own mobile number for notifications: typed, then confirmed with a code. Precedent: Google Calendar's text notifications.
import { App, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatPhone } from '../../lib/format';
import { Notice, Status } from '../../ui/Page';

export function NoticePhone({ text, onChanged }: { text: { connected: boolean; phone: string | null; waiting: boolean }; onChanged: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<{ number: string; code: string }>(); const [sent, setSent] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const run = async (field: 'number' | 'code', work: () => Promise<void>) => {
    setBusy(true); setProblem(null);
    try { await work(); } catch (e) { const own = e instanceof ApiError ? e.fields.find((f) => f.path === field) : undefined; if (own) form.setFields([{ name: field, errors: [own.message] }]); else setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const ask = (v: { number: string }) => run('number', async () => { await act('send_notice_code', { number: v.number }); setSent(v.number); });
  const confirm = (v: { code: string }) => run('code', async () => { await act('confirm_notice_code', { code: v.code }); setSent(null); void message.success('Mobile number confirmed'); onChanged(); });
  if (!text.connected && !text.phone) return <p className="ss-quiet">Texting is not connected</p>;
  if (text.phone) return <div className="msg-inline"><span>{formatPhone(text.phone)}</span><Status tone="good">Confirmed</Status><Button size="small" loading={busy} onClick={() => void run('number', async () => { await act('remove_notice_phone', {}); onChanged(); })}>Remove</Button></div>;
  return (
    <Form form={form} layout="vertical" className="notice-phone" onFinish={(v) => void (sent ? confirm(v) : ask(v))}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {sent
        ? <><Form.Item name="code" label={`Code sent to ${formatPhone(sent)}`} rules={[{ required: true, message: 'Code is required.' }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus /></Form.Item><div className="msg-inline"><Button onClick={() => { setSent(null); setProblem(null); }}>Change number</Button><Button htmlType="submit" type="primary" loading={busy}>Confirm number</Button></div></>
        : <><Form.Item name="number" label="Mobile number" extra="At most one text in ten minutes. Message and data rates may apply." rules={[{ required: true, whitespace: true, message: 'Mobile number is required.' }]}><Input inputMode="tel" autoComplete="tel" maxLength={30} placeholder="(805) 555-0100" /></Form.Item><Button htmlType="submit" loading={busy}>Send code</Button></>}
    </Form>
  );
}
