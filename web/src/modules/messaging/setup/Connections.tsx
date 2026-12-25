// Whether texting and email are connected, what is missing, and where the provider sends what comes in.
import { App, Button, Input } from 'antd';
import { formatDateTime, formatPhone } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Facts, Fold, Folds, Notice, Section, Status } from '../../../ui/Page';
import { useState } from 'react';
import { act } from '../../cards/data';
import { type Connection, errorText } from '../data';
import { PrivateInboxes } from './PrivateInboxes';
import type { SettingsData } from './data';
import { Mailboxes } from './Mailboxes';

const NEEDED: Record<string, string> = { TWILIO_ACCOUNT_SID: 'Texting provider account', TWILIO_AUTH_TOKEN: 'Texting provider key', TWILIO_FROM: 'The agency’s texting number', ZEPTOMAIL_TOKEN: 'Email provider key', ZEPTOMAIL_API_URL: 'Email provider address for your region', MAIL_FROM: 'The address email is sent from' };

function Address({ text }: { text: string }) {
  const { message } = App.useApp();
  return <div className="msg-address"><Input readOnly value={text} aria-label="Address to copy" /><Button icon={<Icon name="copy" />} aria-label="Copy" onClick={() => void navigator.clipboard.writeText(text).then(() => message.success('Copied'))} /></div>;
}
/** What was connected and is not any more: named, with the way back. */
function Lost({ data, onSaved }: { data: SettingsData; onSaved: () => Promise<unknown> }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState<string | null>(null);
  const check = async (channel: string) => { setBusy(channel); try { const r = await act<{ connected: boolean; message: string }>('reconnect_channel', { channel }); if (r.connected) message.success(r.message); else message.warning(r.message, 8); await onSaved(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); } };
  return <Notice of={data.dropped.map((d) => ({ tone: 'bad' as const, title: `${d.name} lost its connection on ${formatDateTime(d.since)}`, why: d.why ?? undefined, action: <Button size="small" loading={busy === d.channel} onClick={() => void check(d.channel)}>Reconnect</Button> }))} />;
}
function One({ c, data }: { c: Connection; data: SettingsData }) {
  const sms = c.channel === 'sms'; const from = c.from ? (sms && c.from.startsWith('+') ? formatPhone(c.from) : c.from) : 'Not set'; const s = data.settings;
  return (
    <Section title={sms ? 'Texting' : 'Email'} extra={<Status tone={c.connected ? 'good' : c.mode === 'simulator' ? 'warn' : 'bad'}>{c.connected ? 'Connected' : c.mode === 'simulator' ? 'Test only' : 'Not connected'}</Status>}>
      <Facts items={[['Sends from', c.connected ? from : sms ? (data.numbers.length ? data.numbers.map((n) => formatPhone(n.address)).join(', ') : 'Not set') : (s.inboundEmail ?? 'Not set')]]} />
      <Folds><Fold title="Webhook addresses" summary={sms ? 'Incoming texts, delivery reports' : 'Delivery reports, incoming email'}>
        <Facts items={sms ? [['Incoming texts', <Address key="in" text={data.webhooks.smsInbound} />], ['Delivery reports', <Address key="st" text={data.webhooks.smsStatus} />]] : [['Delivery, bounce and complaint reports', <Address key="st" text={data.webhooks.emailReports} />], ['Report check', data.webhooks.emailReportsSigned ? 'On' : 'Off: reports are refused until ZEPTOMAIL_WEBHOOK_KEY is set'], ['Incoming email', <Address key="in" text={data.webhooks.emailInbound} />], ['Incoming email check', data.webhooks.emailSigned ? 'On' : 'Off: incoming email is refused until RESEND_WEBHOOK_SECRET is set']]} />
      </Fold></Folds>
    </Section>
  );
}
const OUTBOX: Array<[string, string]> = [['delivered', 'Delivered'], ['sent', 'Sent'], ['simulated', 'Simulated'], ['queued', 'Queued'], ['blocked', 'Blocked'], ['failed', 'Not delivered']];
/** One line for the whole page about what is not connected; what is missing for each is folded away. */
function NotConnected({ data }: { data: SettingsData }) {
  const off = data.connections.filter((c) => !c.connected && c.missing.length); const practice = data.connections.filter((c) => c.mode === 'simulator' && !c.missing.length);
  const tests = off.filter((c) => c.mode === 'simulator'); const dead = off.filter((c) => c.mode !== 'simulator');
  const stuck = off.some((c) => c.mode !== 'simulator');
  const words = (c: Connection) => (c.channel === 'sms' ? 'Texts' : 'Emails');
  return <Notice of={[...practice.map((c) => ({ tone: 'info' as const, title: c.message })), { tone: stuck ? 'warn' : 'info',
    // The same words as on Integrations: a channel in the simulator is "Test only", not "Not connected".
    title: tests.length ? `${tests.map((c, i) => (i ? words(c).toLowerCase() : words(c))).join(' and ')} are test only: they are simulated and reach no one` : dead.length ? `${[...dead.map((c, i) => (i ? words(c).toLowerCase() : words(c))), 'mailboxes'].join(', ')} and phone lines are not connected` : 'Mailboxes and phone lines are not connected',
    why: `${tests.length ? `${dead.length ? `${dead.map(words).join(' and ')}, mailboxes` : 'Mailboxes'} and phone lines are not connected. ` : ''}SupportSync sets up the connections.${off.length ? ' Until then, nothing is sent.' : ''}`,
    details: <>{off.map((c) => <p key={c.channel}>{words(c)} also need a signed agreement with the provider that covers health information{c.channel === 'sms' ? ', and a number registered for business texting' : ''}. Missing: {c.missing.map((k) => NEEDED[k] ?? k).join(', ')} ({c.missing.join(', ')}).</p>)}<p>Until then nothing arrives automatically. A saved email, a fax PDF, or a voicemail recording can be added by hand.</p></> }]} />;
}
export function Connections({ data, onSaved }: { data: SettingsData; onSaved: () => Promise<unknown> }) {
  return <><Lost data={data} onSaved={onSaved} /><NotConnected data={data} />{data.connections.map((c) => <One key={c.channel} c={c} data={data} />)}
    <Mailboxes />
    <PrivateInboxes />
    <Section title={data.connections.some((c) => c.connected) ? 'Last 7 days' : 'Last 7 days, simulated'}><Facts items={[...OUTBOX.map(([k, label]) => [label, String(data.outbox.find((o) => o.status === k)?.count ?? 0)] as [string, string]), ['Browser notifications', data.push.configured ? 'On' : 'Not set up']]} /></Section></>;
}
