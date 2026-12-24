// Signs a member out of the member website after 30 minutes without using it, with a two-minute warning first. The screen of staff locks instead (shell/ScreenLock.tsx).
// The server enforces the same limit (api/src/auth/sessions.ts); this makes it visible and keeps
// the screen from showing records after the session has ended.
import { Button, Modal, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { API_URL } from '../config';
import { keepTyped } from './typed';
import { IDLE_MINUTES, lastActivity, markActivity, WARN_BEFORE_SECONDS, watchActivity } from './activity';

/** The words and the two ways out. In the member's language. */
export interface IdleWords { title: string; stay: string; text: (time: string) => ReactNode; soon: string; last: string }
export function IdleGuard({ words, keep, ended }: { words: IdleWords; keep: () => Promise<unknown>; ended: () => void }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    watchActivity();
    markActivity();
    const tick = () => {
      const remaining = Math.round((lastActivity() + IDLE_MINUTES * 60_000 - Date.now()) / 1000);
      if (remaining <= 0) {
        // End the session on the server too, then leave the page so no record stays on screen.
        void Promise.allSettled([keepTyped(), fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' })]).then(ended);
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
