// Signs the person out after 30 minutes without using the app, with a two-minute warning first.
// The server enforces the same limit (api/src/auth/sessions.ts); this makes it visible and keeps
// the screen from showing records after the session has ended.
import { Button, Modal, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { API_URL } from '../config';
import { IDLE_MINUTES, lastActivity, markActivity, signInUrl, WARN_BEFORE_SECONDS, watchActivity } from './activity';
import { api } from './api';

/** The words and the two ways out. Staff pages use these; the member website passes its own, in the member's language. */
export interface IdleWords { title: string; stay: string; text: (time: string) => ReactNode; soon: string; last: string }
const STAFF: IdleWords = {
  title: 'Are you still there?', stay: 'Stay signed in',
  text: (time) => <>For privacy, you will be signed out in <strong className="ss-num">{time}</strong> because the app has not been used for a while. Anything not saved yet may be lost.</>,
  soon: 'You will be signed out in two minutes unless you choose Stay signed in.', last: 'Thirty seconds left before you are signed out.',
};

const toStaffSignIn = () => location.assign(signInUrl('session_idle'));
export function IdleGuard({ words = STAFF, keep = () => api('/api/session'), ended = toStaffSignIn }: { words?: IdleWords; keep?: () => Promise<unknown>; ended?: () => void }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    watchActivity();
    markActivity();
    const tick = () => {
      const remaining = Math.round((lastActivity() + IDLE_MINUTES * 60_000 - Date.now()) / 1000);
      if (remaining <= 0) {
        // End the session on the server too, then leave the page so no record stays on screen.
        void fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).finally(ended);
        return;
      }
      setLeft(remaining <= WARN_BEFORE_SECONDS ? remaining : null);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer for the life of the page; where to go afterwards never changes.
  }, []);
  const stay = () => { markActivity(); setLeft(null); void keep().catch(() => undefined); };
  const minutes = left !== null ? Math.floor(left / 60) : 0;
  const seconds = left !== null ? left % 60 : 0;
  return (
    <Modal open={left !== null} closable={false} mask={{ closable: false }} keyboard={false} title={words.title} footer={<Button type="primary" onClick={stay} autoFocus>{words.stay}</Button>} destroyOnHidden>
      <Typography.Paragraph>{words.text(`${minutes}:${String(seconds).padStart(2, '0')}`)}</Typography.Paragraph>
      {/* Screen readers hear this twice: when the warning opens and when 30 seconds are left, not every second. */}
      <span className="ss-sr-only" role="status" aria-live="assertive">{left === null ? '' : left > 30 ? words.soon : words.last}</span>
    </Modal>
  );
}
