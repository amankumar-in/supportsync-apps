// Whether texting and email are connected, what is missing, and where the provider sends what comes in.
import { App, Button, Input } from 'antd';
import { formatPhone } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Facts, Fold, Folds, Notice, Section, Status } from '../../../ui/Page';
import type { Connection } from '../data';
import type { SettingsData } from './data';
import { Mailboxes } from './Mailboxes';

const NEEDED: Record<string, string> = { TWILIO_ACCOUNT_SID: 'Texting provider account', TWILIO_AUTH_TOKEN: 'Texting provider key', TWILIO_FROM: 'The agency’s texting number', RESEND_API_KEY: 'Email provider key', MAIL_FROM: 'The address email is sent from' };

function Address({ text }: { text: string }) {
  const { message } = App.useApp();
  return <div className="msg-address"><Input readOnly value={text} aria-label="Address to copy" /><Button icon={<Icon name="copy" />} aria-label="Copy" onClick={() => void navigator.clipboard.writeText(text).then(() => message.success('Copied'))} /></div>;
}
function One({ c, data }: { c: Connection; data: SettingsData }) {
  const sms = c.channel === 'sms'; const from = c.from ? (sms && c.from.startsWith('+') ? formatPhone(c.from) : c.from) : 'Not set'; const s = data.settings;
  return (
    <Section title={sms ? 'Texting' : 'Email'} extra={<Status tone={c.connected ? 'good' : c.mode === 'simulator' ? 'warn' : 'bad'}>{c.connected ? 'Connected' : c.mode === 'simulator' ? 'Practice mode' : 'Not connected'}</Status>}>
      <Notice of={[!c.connected && { tone: c.mode === 'simulator' ? 'info' : 'warn', title: c.mode === 'simulator' ? `Nothing leaves: ${sms ? 'texts' : 'emails'} are only simulated` : `${sms ? 'Texts' : 'Emails'} cannot be sent`,
        why: `Real sending also needs a signed agreement with the provider that covers health information${sms ? ', and a number registered for business texting' : ''}. SupportSync sets up the connection.`, details: <>Missing: {c.missing.map((k) => NEEDED[k] ?? k).join(', ')} ({c.missing.join(', ')})</> }]} />
      <Facts items={[['Sends from', c.connected ? from : sms ? (data.numbers.length ? data.numbers.map((n) => formatPhone(n.address)).join(', ') : 'Not set') : (s.inboundEmail ?? 'Not set')]]} />
      <Folds><Fold title="Addresses for the provider" summary={sms ? 'Incoming texts, delivery reports' : 'Incoming email'}>
        <Facts items={sms ? [['Incoming texts', <Address key="in" text={data.webhooks.smsInbound} />], ['Delivery reports', <Address key="st" text={data.webhooks.smsStatus} />]] : [['Incoming email', <Address key="in" text={data.webhooks.emailInbound} />], ['Signature check', data.webhooks.emailSigned ? 'On' : 'Off: incoming email is refused until RESEND_WEBHOOK_SECRET is set']]} />
      </Fold></Folds>
    </Section>
  );
}
const OUTBOX: Array<[string, string]> = [['delivered', 'Delivered'], ['sent', 'Sent'], ['queued', 'Waiting'], ['blocked', 'Not sent'], ['failed', 'Not delivered']];
export function Connections({ data }: { data: SettingsData }) {
  return <>{data.connections.map((c) => <One key={c.channel} c={c} data={data} />)}
    <Mailboxes />
    <Section title="Last 7 days"><Facts items={[...OUTBOX.map(([k, label]) => [label, String(data.outbox.find((o) => o.status === k)?.count ?? 0)] as [string, string]), ['Browser notifications', data.push.configured ? 'On' : 'Not set up']]} /></Section></>;
}
