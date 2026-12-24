// Whether texting and email are connected, what is missing, and where the provider sends what comes in.
import { App, Button, Input } from 'antd';
import { formatPhone } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Facts, Fold, Folds, Notice, Section, Status } from '../../../ui/Page';
import type { Connection } from '../data';
import type { SettingsData } from './data';
import { Mailboxes } from './Mailboxes';

const NEEDED: Record<string, string> = { TWILIO_ACCOUNT_SID: 'Texting provider account', TWILIO_AUTH_TOKEN: 'Texting provider key', TWILIO_FROM: 'The agency’s texting number', ZEPTOMAIL_TOKEN: 'Email provider key', ZEPTOMAIL_API_URL: 'Email provider address for your region', MAIL_FROM: 'The address email is sent from' };

function Address({ text }: { text: string }) {
  const { message } = App.useApp();
  return <div className="msg-address"><Input readOnly value={text} aria-label="Address to copy" /><Button icon={<Icon name="copy" />} aria-label="Copy" onClick={() => void navigator.clipboard.writeText(text).then(() => message.success('Copied'))} /></div>;
}
function One({ c, data }: { c: Connection; data: SettingsData }) {
  const sms = c.channel === 'sms'; const from = c.from ? (sms && c.from.startsWith('+') ? formatPhone(c.from) : c.from) : 'Not set'; const s = data.settings;
  return (
    <Section title={sms ? 'Texting' : 'Email'} extra={<Status tone={c.connected ? 'good' : c.mode === 'simulator' ? 'warn' : 'bad'}>{c.connected ? 'Connected' : c.mode === 'simulator' ? 'Practice mode' : 'Not connected'}</Status>}>
      <Facts items={[['Sends from', c.connected ? from : sms ? (data.numbers.length ? data.numbers.map((n) => formatPhone(n.address)).join(', ') : 'Not set') : (s.inboundEmail ?? 'Not set')]]} />
      <Folds><Fold title="Addresses for the provider" summary={sms ? 'Incoming texts, delivery reports' : 'Delivery reports, incoming email'}>
        <Facts items={sms ? [['Incoming texts', <Address key="in" text={data.webhooks.smsInbound} />], ['Delivery reports', <Address key="st" text={data.webhooks.smsStatus} />]] : [['Delivery, bounce and complaint reports', <Address key="st" text={data.webhooks.emailReports} />], ['Report check', data.webhooks.emailReportsSigned ? 'On' : 'Off: reports are refused until ZEPTOMAIL_WEBHOOK_KEY is set'], ['Incoming email', <Address key="in" text={data.webhooks.emailInbound} />], ['Incoming email check', data.webhooks.emailSigned ? 'On' : 'Off: incoming email is refused until RESEND_WEBHOOK_SECRET is set']]} />
      </Fold></Folds>
    </Section>
  );
}
const OUTBOX: Array<[string, string]> = [['delivered', 'Delivered'], ['sent', 'Sent'], ['queued', 'Waiting'], ['blocked', 'Not sent'], ['failed', 'Not delivered']];
/** One line for the whole page about what is not connected; what is missing for each is folded away. */
function NotConnected({ data }: { data: SettingsData }) {
  const off = data.connections.filter((c) => !c.connected);
  const stuck = off.some((c) => c.mode !== 'simulator');
  const words = (c: Connection) => (c.channel === 'sms' ? 'Texts' : 'Emails');
  return <Notice of={[{ tone: stuck ? 'warn' : 'info',
    title: off.length ? `${off.map(words).join(' and ')} ${stuck ? 'cannot be sent' : 'are only simulated'}. Mailboxes and lines are not connected.` : 'Mailboxes and lines are not connected',
    why: 'SupportSync sets up the connections.',
    details: <>{off.map((c) => <p key={c.channel}>{words(c)} also need a signed agreement with the provider that covers health information{c.channel === 'sms' ? ', and a number registered for business texting' : ''}. Missing: {c.missing.map((k) => NEEDED[k] ?? k).join(', ')} ({c.missing.join(', ')}).</p>)}<p>Until then nothing arrives automatically. A saved email, a fax PDF, or a voicemail recording can be added by hand.</p></> }]} />;
}
export function Connections({ data }: { data: SettingsData }) {
  return <><NotConnected data={data} />{data.connections.map((c) => <One key={c.channel} c={c} data={data} />)}
    <Mailboxes />
    <Section title="Last 7 days"><Facts items={[...OUTBOX.map(([k, label]) => [label, String(data.outbox.find((o) => o.status === k)?.count ?? 0)] as [string, string]), ['Browser notifications', data.push.configured ? 'On' : 'Not set up']]} /></Section></>;
}
