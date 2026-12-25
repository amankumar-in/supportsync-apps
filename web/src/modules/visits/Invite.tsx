// The way into a video visit and who else may come: the member's link and how it is sent, guests, colleagues, observers, an interpreter, the passcode
// and the lock. A link names nobody; a guest link works once. An observer enters only after the member's own yes.
// Precedents: Doxy.me invite, Zoom for Healthcare security menu. Requirements: TELE-003, 010, 018, 032, 033, 045.
import { App, Button, Dropdown, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { Ask, needed, neededText } from './Ask';
import { callGuest, inviteStaff, makeGuestLink, sendInvite, setLock, setPasscode } from './api';
import type { Tools } from './tools';

type Which = 'guest' | 'call' | 'staff' | 'interpreter' | 'passcode';
const ROLES = ['Interpreter', 'Family member', 'Caregiver', 'Other provider', 'Supporter'].map((x) => ({ value: x, label: x }));
/** Sends the member their link, and says what became of it: sent, held until contact hours, or why it may not go. */
function useSendLink({ v, refresh, run }: Pick<Tools, 'v' | 'refresh' | 'run'>, onMissed?: (list: Array<{ name: string; reasons: string[] }>) => void) {
  const { message } = App.useApp();
  return async (channel: 'sms' | 'email') => { const r = await run(() => sendInvite(v.id, channel)); if (!r) return; refresh(); if (r.missed) { onMissed?.(r.missed); void (r.sent ? message.success : message.warning)(`Sent to ${r.reached} of ${r.of} members`); } else if (r.heldUntil) void message.info(`Sends ${formatDateTime(r.heldUntil)}. ${r.reasons[0] ?? ''}`); else if (r.sent) void message.success(channel === 'sms' ? 'Text sent' : 'Email sent'); else void message.warning(r.reasons[0] ?? 'The link was not sent.'); };
}
/** For the prompt about a member who is late. */
export function SendLinkAgain(p: Pick<Tools, 'v' | 'refresh' | 'run' | 'busy'>) {
  const send = useSendLink(p);
  return <Dropdown trigger={['click']} menu={{ items: [{ key: 'sms', label: 'By text', icon: <Icon name="chat" />, onClick: () => void send('sms') }, { key: 'email', label: 'By email', icon: <Icon name="mail" />, onClick: () => void send('email') }] }}><Button data-saves disabled={p.busy}>Send link again</Button></Dropdown>;
}
export function Invite({ v, refresh, run, busy, onLocked }: Tools & { onLocked?: (on: boolean) => void }) {
  const { message } = App.useApp(); const { option } = useMeta(); const [ask, setAsk] = useState<Which | null>(null); const [link, setLink] = useState<{ url: string; role: string } | null>(null);
  const [missed, setMissed] = useState<Array<{ name: string; reasons: string[] }>>([]);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => message.success('Link copied'), () => message.error('The browser did not allow copying. Select the link and copy it.'));
  const send = useSendLink({ v, refresh, run }, setMissed);
  const f = v.settings.features; const language = v.member?.language ? option('language', v.member.language)?.label ?? '' : '';
  const more = [
    { key: 'staff', label: 'Invite colleague', icon: <Icon name="staff" />, onClick: () => setAsk('staff') }, ...(f.guests ? [{ key: 'guest', label: 'Invite guest', icon: <Icon name="addPerson" />, onClick: () => setAsk('guest') }, ...(v.media.callGuests && v.status === 'open' ? [{ key: 'call', label: 'Call guest', icon: <Icon name="phone" />, onClick: () => setAsk('call') }] : [])] : []), { key: 'interpreter', label: 'Request interpreter', icon: <Icon name="translate" />, onClick: () => setAsk('interpreter') },
    { type: 'divider' as const }, { key: 'passcode', label: v.hasPasscode ? 'Change passcode' : 'Set passcode', icon: <Icon name="shield" />, onClick: () => setAsk('passcode') },
    { key: 'lock', label: v.locked ? 'Unlock visit' : 'Lock visit', icon: <Icon name={v.locked ? 'unlock' : 'lock'} />, onClick: () => void run(() => setLock(v.id, !v.locked)).then((r) => { if (r) { onLocked?.(r.locked); refresh(); } }) },
  ];
  return (
    <div className="vv-stack">
      <div className="vv-link"><Input readOnly value={v.join.url} aria-label="Member link" onFocus={(e) => e.target.select()} /><Button icon={<Icon name="copy" />} onClick={() => copy(v.join.url)}>Copy</Button></div>
      <p className="vv-quiet">Valid from {formatDateTime(v.join.window.opensAt)} to {formatDateTime(v.join.window.closesAt)}{v.hasPasscode ? '. A passcode is set.' : ''}{v.locked ? ' The visit is locked: no one else can enter.' : ''}</p>
      {v.can.host && <div className="vv-row">{(v.member || v.group) && <Button icon={<Icon name="chat" />} disabled={busy} onClick={() => void send('sms')}>{v.group ? 'Text everyone' : 'Text link'}</Button>}{(v.member || v.group) && <Button icon={<Icon name="mail" />} disabled={busy} onClick={() => void send('email')}>{v.group ? 'Email everyone' : 'Email link'}</Button>}<Dropdown trigger={['click']} menu={{ items: more }}><Button icon={<Icon name="more" />} aria-label="Other invitations" /></Dropdown></div>}
      {missed.length > 0 && <div className="vv-stack"><b>Link not sent to</b><ul className="vv-plain">{missed.map((m) => <li key={m.name}><b>{m.name}</b><small>{m.reasons[0]}</small></li>)}</ul></div>}
      {link && <div className="vv-stack"><b>Link for {link.role.toLowerCase()}</b><div className="vv-link"><Input readOnly value={link.url} aria-label={`Link for ${link.role}`} onFocus={(e) => e.target.select()} /><Button icon={<Icon name="copy" />} onClick={() => copy(link.url)}>Copy</Button></div><p className="vv-quiet">Single use, expires in 24 hours</p></div>}
      {v.observers.length > 0 && <ul className="vv-plain">{v.observers.map((o) => <li key={o.user_id}><b>{o.name}</b> {o.agreed ? 'may observe, the member agreed' : 'observes after the member agrees'}</li>)}</ul>}
      {ask === 'guest' && <Ask title="Invite guest" ok="Create link" onClose={() => setAsk(null)} onOk={async (x: { role?: string; helper?: string }) => { setLink(await makeGuestLink(v.id, x.role!, x.helper)); refresh(); }}><p>Single use, expires in 24 hours. Guests can’t see the record.</p><Form.Item name="role" label="Role" rules={needed('Role')}><Choose label="Role" options={ROLES} /></Form.Item>{v.member?.id && <Form.Item name="helper" label="Helper on file"><LookupInput object="member_contact" filters={[{ field: 'member_id', op: 'eq', value: v.member.id }]} placeholder="Not on file" /></Form.Item>}</Ask>}
      {ask === 'call' && (
        <Ask title="Call guest" ok="Call" onClose={() => setAsk(null)} onOk={async (x: { role?: string; phone?: string }) => { const r = await callGuest(v.id, x.role!, x.phone!.trim()); refresh(); void (r.called ? message.success('Calling. They join when they press 1.') : message.info('Simulated: nobody was called.')); }}>
          <p>The call comes from the agency’s number. Guests join with audio only.</p>
          <Form.Item name="role" label="Role" rules={needed('Role')}><Choose label="Role" options={ROLES} /></Form.Item>
          <Form.Item name="phone" label="Phone number" rules={neededText('Phone number')}><Input type="tel" autoComplete="off" maxLength={40} /></Form.Item>
        </Ask>
      )}
      {ask === 'staff' && (
        <Ask title="Invite colleague" ok="Send invitation" start={{ purpose: 'care' }} onClose={() => setAsk(null)} onOk={async (x: { user?: string; purpose?: 'care' | 'observe' }) => { const r = await inviteStaff(v.id, x.user!, x.purpose!); refresh(); void message.success(`${r.invited} was told`); }}>
          <Form.Item name="user" label="Colleague" rules={needed('Colleague')}><UserInput /></Form.Item>
          <Form.Item name="purpose" label="Joining as" rules={needed('Reason')}><Choose label="Joining as" options={[{ value: 'care', label: 'Participant', note: 'Joins as staff for this member.' }, { value: 'observe', label: 'Supervision observer', note: 'The member must agree first. Everyone sees the observer’s name.' }]} /></Form.Item>
        </Ask>
      )}
      {ask === 'interpreter' && (v.settings.interpreter ? (
        <Ask title="Request interpreter" ok="Send request" start={{ language }} onClose={() => setAsk(null)} onOk={async (x: { language?: string }) => { const r = await act<{ service: { name: string; phone?: string | null }; sent: boolean; link: string | null }>('ask_visit_interpreter', { visit_id: v.id, language: x.language }); if (r.link) setLink({ url: r.link, role: 'Interpreter' }); refresh(); if (r.sent) void message.success(`${r.service.name} was asked`); else void message.info(`Call ${r.service.name}${r.service.phone ? ` at ${r.service.phone}` : ''} and give them the link.`, 10); }}>
          <p>{v.settings.interpreter.name} gets the language, the time and a link that works once. The member is not named.</p>
          <Form.Item name="language" label="Language" rules={neededText('Language')}><Input maxLength={60} /></Form.Item>{v.settings.interpreter.instructions && <p className="vv-quiet">{v.settings.interpreter.instructions}</p>}
        </Ask>
      ) : (
        <Ask title="Request interpreter" ok="Create interpreter link" okOff={!f.guests} onClose={() => setAsk(null)} onOk={async () => { setLink(await makeGuestLink(v.id, 'Interpreter')); refresh(); }}><p>No interpreter service is set up. Call one and share a single-use link.</p>{!f.guests && <p>Guest links are turned off for your agency.</p>}</Ask>
      ))}
      {ask === 'passcode' && <Ask title={v.hasPasscode ? 'Change passcode' : 'Set passcode'} ok="Save passcode" onClose={() => setAsk(null)} third={v.hasPasscode ? <Button danger type="text" onClick={() => void run(() => setPasscode(v.id, null)).then((r) => { if (r) { setAsk(null); refresh(); } })}>Remove passcode</Button> : undefined} onOk={async (x: { code?: string }) => { await setPasscode(v.id, x.code!.trim()); refresh(); }}><p>Tell the member the passcode by phone, not together with the link.</p><Form.Item name="code" label="Passcode" rules={[...neededText('Passcode'), { pattern: /^\s*[A-Za-z0-9]{4,12}\s*$/, message: 'Use 4 to 12 letters or numbers.' }]}><Input maxLength={12} autoComplete="off" /></Form.Item></Ask>}
    </div>
  );
}
