// Calling a member through the agency's phone line: the staff member's phone rings first, and pressing 1 rings the member.
// Precedents: click-to-call in Spruce Health and Doximity Dialer. Requirement TELE-047.
import { App, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatPhone } from '../../lib/format';
import { act } from '../cards/data';
import { Ask, neededText } from './Ask';
import { clock, isConsentStop, type VisitView } from './api';
import type { Tools } from './tools';

const RESULT: Record<string, string> = { ringing: 'Ringing your phone', connecting: 'Calling the member', completed: 'Answered', busy: 'Busy', no_answer: 'No answer', failed: 'Did not connect', not_placed: 'Not placed', simulated: 'Simulated: nobody was called' };

export function LineCall({ v, set, onConsent, primary }: Pick<Tools, 'v' | 'set'> & { onConsent?: (again: () => Promise<void>) => void; primary?: boolean }) {
  const [open, setOpen] = useState(false); const { message } = App.useApp(); const line = v.line;
  if (!line || line.mode === 'off' || !v.can.host || !v.member) return null;
  const call = async (my_phone: string, ask_consent = false) => { const next = await act<VisitView & { simulated: boolean }>('place_phone_call', { visit_id: v.id, my_phone, ...(ask_consent ? { ask_consent } : {}) }); set(next); void message.success(next.simulated ? 'Simulated: nobody was called' : 'Answer your phone and press 1'); };
  return (
    <>
      <Button type={primary ? 'primary' : 'default'} onClick={() => setOpen(true)}>{line.calls.length ? 'Call again' : 'Call member'}</Button>
      {open && (
        <Ask title="Call member" ok="Ring my phone" start={{ my_phone: line.myPhone }} onClose={() => setOpen(false)}
          onOk={async (x: { my_phone?: string }) => { const phone = x.my_phone ?? ''; try { await call(phone); } catch (e) { if (onConsent && isConsentStop(e)) { window.setTimeout(() => onConsent(() => call(phone, true)), 0); return; } throw e; } }}>
          <p>Your phone rings first. Press 1 to call the member, who sees {formatPhone(line.number ?? '')}.</p>
          <Form.Item name="my_phone" label="Your phone number" rules={neededText('Your phone number')}><Input inputMode="tel" autoComplete="tel" maxLength={40} /></Form.Item>
        </Ask>
      )}
    </>
  );
}
/** The calls of this visit, newest last. */
export function LineCalls({ v }: { v: VisitView }) {
  const calls = v.line?.calls ?? []; if (!calls.length) return null;
  return <ul className="vv-heard">{calls.map((c) => <li key={c.at}><b>{RESULT[c.status] ?? c.status}{c.seconds ? `, ${clock(c.seconds)}` : ''}</b><small>{formatDateTime(c.at)} by {c.by}</small></li>)}</ul>;
}
