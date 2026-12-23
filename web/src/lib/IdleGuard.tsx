// Signs the person out after 30 minutes without using the app, with a two-minute warning first.
// The server enforces the same limit (api/src/auth/sessions.ts); this makes it visible and keeps
// the screen from showing records after the session has ended.
import { Button, Modal, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { API_URL } from '../config';
import { IDLE_MINUTES, lastActivity, markActivity, signInUrl, WARN_BEFORE_SECONDS, watchActivity } from './activity';
import { api } from './api';

export function IdleGuard() {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    watchActivity();
    markActivity();
    const tick = () => {
      const remaining = Math.round((lastActivity() + IDLE_MINUTES * 60_000 - Date.now()) / 1000);
      if (remaining <= 0) {
        // End the session on the server too, then leave the page so no record stays on screen.
        void fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).finally(() => location.assign(signInUrl('session_idle')));
        return;
      }
      setLeft(remaining <= WARN_BEFORE_SECONDS ? remaining : null);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const stay = () => { markActivity(); setLeft(null); void api('/api/session').catch(() => undefined); };
  const minutes = left !== null ? Math.floor(left / 60) : 0;
  const seconds = left !== null ? left % 60 : 0;
  return (
    <Modal open={left !== null} closable={false} mask={{ closable: false }} keyboard={false} title="Are you still there?" footer={<Button type="primary" onClick={stay} autoFocus>Stay signed in</Button>} destroyOnHidden>
      <Typography.Paragraph>
        For privacy, you will be signed out in <strong className="ss-num">{minutes}:{String(seconds).padStart(2, '0')}</strong> because the app has not been used for a while. Anything not saved yet may be lost.
      </Typography.Paragraph>
      {/* Screen readers hear this twice: when the warning opens and when 30 seconds are left, not every second. */}
      <span className="ss-sr-only" role="status" aria-live="assertive">{left === null ? '' : left > 30 ? 'You will be signed out in two minutes unless you choose Stay signed in.' : 'Thirty seconds left before you are signed out.'}</span>
    </Modal>
  );
}
