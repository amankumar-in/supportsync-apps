// The mobile number for a person's own text alerts (COMM-248): entered here, confirmed with a code. Precedent: PagerDuty's contact methods.
import { App, Button, Card, Input, Space } from 'antd';
import { useState } from 'react';
import { formatPhone } from '../../lib/format';
import { Notice, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from './data';

export interface TextPrefs { phone: string | null; waiting: string | null; optedOut: boolean; connected: boolean }
export function TextAlerts({ text, loading, onChanged }: { text?: TextPrefs; loading: boolean; onChanged: () => Promise<unknown> }) {
  const { message } = App.useApp(); const [phone, setPhone] = useState(''); const [code, setCode] = useState(''); const [again, setAgain] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const run = async (what: () => Promise<unknown>, done: string) => { setBusy(true); setProblem(null); try { await what(); void message.success(done); setCode(''); setAgain(false); await onChanged(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const send = (to: string) => run(() => act('send_alert_phone_code', { phone: to }), 'Code sent');
  const waiting = text?.waiting && !again ? text.waiting : null;
  return (
    <Card title="Text alerts" loading={loading}>
      <Notice of={[problem && { tone: 'bad', title: problem }, text && !text.connected && { tone: 'info', title: 'Texting is not connected', why: 'You can add your mobile after an administrator connects it.' }, text?.optedOut && { tone: 'warn', title: 'This number opted out of texts', why: 'Text START from it to the agency’s number.' }]} />
      {waiting ? (
        <Space wrap><span>Enter the code sent to {formatPhone(waiting)}</span><Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Code" className="msg-form-select" onPressEnter={() => void run(() => act('confirm_alert_phone', { code }), 'Mobile confirmed')} />
          <Button loading={busy} disabled={code.length !== 6} onClick={() => void run(() => act('confirm_alert_phone', { code }), 'Mobile confirmed')}>Confirm</Button><Button type="text" disabled={busy} onClick={() => void send(waiting)}>Send again</Button><Button type="text" onClick={() => { setAgain(true); setProblem(null); }}>Change number</Button></Space>
      ) : text?.phone && !again ? <Space wrap><strong>{formatPhone(text.phone)}</strong><Status tone="good">Confirmed</Status><Button type="text" onClick={() => setAgain(true)}>Change number</Button><Button type="text" danger loading={busy} onClick={() => void run(() => act('remove_alert_phone', {}), 'Mobile removed')}>Remove</Button></Space>
        : <Space wrap><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="(805) 555-0100" aria-label="Your mobile number" className="msg-form-select" disabled={!text?.connected} /><Button loading={busy} disabled={!text?.connected || phone.replace(/\D/g, '').length < 10} onClick={() => void send(phone)}>Send code</Button>{again && <Button type="text" onClick={() => setAgain(false)}>Cancel</Button>}</Space>}
      <p className="msg-quiet ss-gap-top">A text only says that an alert is waiting. You get at most one in 10 minutes. Message and data rates may apply.</p>
    </Card>
  );
}
