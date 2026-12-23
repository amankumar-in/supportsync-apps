// The way into a video visit and who else may come: the member's link and how it is sent, guests, colleagues, observers, an interpreter, the passcode
// and the lock. A link names nobody; a guest link works once. An observer enters only after the member's own yes.
// Precedents: Doxy.me invite, Zoom for Healthcare security menu. Requirements: TELE-003, 010, 018, 032, 033, 045.
import { App, Button, Dropdown, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { Ask, needed, neededText } from './Ask';
import { inviteStaff, makeGuestLink, sendInvite, setLock, setPasscode } from './api';
import type { Tools } from './tools';

type Which = 'guest' | 'staff' | 'interpreter' | 'passcode';
export function Invite({ v, refresh, run, busy, onLocked }: Tools & { onLocked?: (on: boolean) => void }) {
  const { message } = App.useApp(); const { option } = useMeta(); const [ask, setAsk] = useState<Which | null>(null); const [link, setLink] = useState<{ url: string; role: string } | null>(null);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => message.success('Link copied'), () => message.error('The browser did not allow copying. Select the link and copy it.'));
  const send = async (channel: 'sms' | 'email') => { const r = await run(() => sendInvite(v.id, channel)); if (!r) return; refresh(); if (r.heldUntil) void message.info(`Goes out ${formatDateTime(r.heldUntil)}. ${r.reasons.join(' ')}`); else if (r.sent) void message.success(channel === 'sms' ? 'Text sent' : 'Email sent'); else void message.warning(r.reasons.join(' ') || 'The link was not sent.'); };
  const f = v.settings.features; const language = v.member?.language ? option('language', v.member.language)?.label ?? '' : '';
  const more = [
    { key: 'staff', label: 'Invite colleague', icon: <Icon name="staff" />, onClick: () => setAsk('staff') }, ...(f.guests ? [{ key: 'guest', label: 'Invite guest', icon: <Icon name="addPerson" />, onClick: () => setAsk('guest') }] : []), { key: 'interpreter', label: 'Ask for an interpreter', icon: <Icon name="translate" />, onClick: () => setAsk('interpreter') },
    { type: 'divider' as const }, { key: 'passcode', label: v.hasPasscode ? 'Change passcode' : 'Set passcode', icon: <Icon name="shield" />, onClick: () => setAsk('passcode') },
    { key: 'lock', label: v.locked ? 'Unlock visit' : 'Lock visit', icon: <Icon name={v.locked ? 'unlock' : 'lock'} />, onClick: () => void run(() => setLock(v.id, !v.locked)).then((r) => { if (r) { onLocked?.(r.locked); refresh(); } }) },
  ];
  return (
    <div className="vv-stack">
      <div className="vv-link"><Input readOnly value={v.join.url} aria-label="Link for the member" onFocus={(e) => e.target.select()} /><Button icon={<Icon name="copy" />} onClick={() => copy(v.join.url)}>Copy</Button></div>
      <p className="vv-quiet">Works from {formatDateTime(v.join.window.opensAt)} to {formatDateTime(v.join.window.closesAt)}{v.hasPasscode ? '. A passcode is set.' : ''}{v.locked ? ' The visit is locked: nobody else can enter.' : ''}</p>
      {v.can.host && <div className="vv-row">{v.member && <Button icon={<Icon name="chat" />} disabled={busy} onClick={() => void send('sms')}>Text link</Button>}{v.member && <Button icon={<Icon name="mail" />} disabled={busy} onClick={() => void send('email')}>Email link</Button>}<Dropdown trigger={['click']} menu={{ items: more }}><Button icon={<Icon name="more" />} aria-label="More ways to invite" /></Dropdown></div>}
      {link && <div className="vv-stack"><b>Link for {link.role.toLowerCase()}</b><div className="vv-link"><Input readOnly value={link.url} aria-label={`Link for ${link.role}`} onFocus={(e) => e.target.select()} /><Button icon={<Icon name="copy" />} onClick={() => copy(link.url)}>Copy</Button></div><p className="vv-quiet">Works once, for 24 hours</p></div>}
      {v.observers.length > 0 && <ul className="vv-plain">{v.observers.map((o) => <li key={o.user_id}><b>{o.name}</b> {o.agreed ? 'may observe, the member agreed' : 'observes after the member agrees'}</li>)}</ul>}
      {ask === 'guest' && <Ask title="Invite guest" ok="Make link" onClose={() => setAsk(null)} onOk={async (x: { role?: string }) => { setLink(await makeGuestLink(v.id, x.role!)); refresh(); }}><p>The link works once, for 24 hours. A guest sees nothing from the record.</p><Form.Item name="role" label="Who is it?" rules={needed('Role')}><Choose label="Role" options={['Interpreter', 'Family member', 'Caregiver', 'Other provider', 'Supporter'].map((x) => ({ value: x, label: x }))} /></Form.Item></Ask>}
      {ask === 'staff' && (
        <Ask title="Invite colleague" ok="Send invitation" start={{ purpose: 'care' }} onClose={() => setAsk(null)} onOk={async (x: { user?: string; purpose?: 'care' | 'observe' }) => { const r = await inviteStaff(v.id, x.user!, x.purpose!); refresh(); void message.success(`${r.invited} was told`); }}>
          <Form.Item name="user" label="Colleague" rules={needed('Colleague')}><UserInput /></Form.Item>
          <Form.Item name="purpose" label="Why they join" rules={needed('Reason')}><Choose label="Why they join" options={[{ value: 'care', label: 'To take part', note: 'They join as one of the member’s staff.' }, { value: 'observe', label: 'To observe for supervision', note: 'The member is asked first. Everyone sees the name of the observer.' }]} /></Form.Item>
        </Ask>
      )}
      {ask === 'interpreter' && (v.settings.interpreter ? (
        <Ask title="Ask for an interpreter" ok="Send request" start={{ language }} onClose={() => setAsk(null)} onOk={async (x: { language?: string }) => { const r = await act<{ service: { name: string; phone?: string | null }; sent: boolean; link: string | null }>('ask_visit_interpreter', { visit_id: v.id, language: x.language }); if (r.link) setLink({ url: r.link, role: 'Interpreter' }); refresh(); if (r.sent) void message.success(`${r.service.name} was asked`); else void message.info(`Call ${r.service.name}${r.service.phone ? ` at ${r.service.phone}` : ''} and give them the link.`, 10); }}>
          <p>{v.settings.interpreter.name} gets the language, the time and a link that works once. The member is not named.</p>
          <Form.Item name="language" label="Language" rules={neededText('Language')}><Input maxLength={60} /></Form.Item>{v.settings.interpreter.instructions && <p className="vv-quiet">{v.settings.interpreter.instructions}</p>}
        </Ask>
      ) : (
        <Ask title="Ask for an interpreter" ok="Make link for an interpreter" okOff={!f.guests} onClose={() => setAsk(null)} onOk={async () => { setLink(await makeGuestLink(v.id, 'Interpreter')); refresh(); }}><p>Your agency has no interpreter service set up. You can call one yourself and give them a link that works once.</p>{!f.guests && <p>Guest links are turned off for your agency.</p>}</Ask>
      ))}
      {ask === 'passcode' && <Ask title={v.hasPasscode ? 'Change passcode' : 'Set passcode'} ok="Save passcode" onClose={() => setAsk(null)} third={v.hasPasscode ? <Button danger type="text" onClick={() => void run(() => setPasscode(v.id, null)).then((r) => { if (r) { setAsk(null); refresh(); } })}>Remove passcode</Button> : undefined} onOk={async (x: { code?: string }) => { await setPasscode(v.id, x.code!.trim()); refresh(); }}><p>Tell the member the passcode by phone, not together with the link.</p><Form.Item name="code" label="Passcode" rules={[...neededText('Passcode'), { pattern: /^\s*[A-Za-z0-9]{4,12}\s*$/, message: 'Use 4 to 12 letters or numbers.' }]}><Input maxLength={12} autoComplete="off" /></Form.Item></Ask>}
    </div>
  );
}
