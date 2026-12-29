// Pop-ups for calendar reminders and arrivals while the app is open, from the same list as the bell.
// Precedent: Outlook's reminder window (Open, Snooze, Dismiss).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Dropdown, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { closeAsked } from '../ui/antd';
import { whole } from '../ui/whole';
import { act } from '../modules/cards/data';

interface Item { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
const SHOWN = ['reminder', 'arrival'];
/** Older than this, it stays in the list only: nobody wants yesterday's reminders popping up in the morning. */
const FRESH = 15 * 60_000;
const GROUP = 'reminders';

/** Two short tones. Browsers allow sound only after the person has used the page; until then this does nothing. */
function chime() {
  try {
    const audio = new AudioContext();
    if (audio.state === 'suspended') { void audio.close(); return; }
    [660, 880].forEach((hz, i) => {
      const tone = audio.createOscillator(); const level = audio.createGain(); const at = audio.currentTime + i * 0.18;
      tone.frequency.value = hz; level.gain.setValueAtTime(0.0001, at); level.gain.exponentialRampToValueAtTime(0.12, at + 0.02); level.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      tone.connect(level).connect(audio.destination); tone.start(at); tone.stop(at + 0.32);
    });
    window.setTimeout(() => void audio.close(), 900);
  } catch { /* No sound in this browser. */ }
}

export function useCalendarAlerts(items: Item[] | undefined): void {
  const { notification, message } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const seen = useRef(new Set<string>()); const shown = useRef<string[]>([]);
  // These are for staff only. When the staff frame goes (a page handed to a member, signing out, the member website), everything that
  // is open goes with it; back in the frame what is due is shown again.
  useEffect(() => () => { notification.destroy(); message.destroy(); closeAsked(); seen.current.clear(); shown.current = []; }, [notification, message]);
  useEffect(() => {
    const at = Date.now();
    // Everything that is due now and not read. One line stands above the page, never one for each (the review found five): a single reminder by its words, several as their number with the list behind it.
    const due = (items ?? []).filter((n) => SHOWN.includes(n.kind) && !n.read_at && at - new Date(n.created_at).getTime() < FRESH);
    const fresh = due.filter((n) => !seen.current.has(n.id)); for (const n of fresh) seen.current.add(n.id);
    const refresh = () => void client.invalidateQueries({ queryKey: ['notifications'] });
    const readAll = (ids: string[]) => void api('/api/notifications/read', { json: { ids } }).then(refresh).catch(() => undefined);
    // Somebody in danger is said by the bell (shell/SosBell.tsx); the sound stays here.
    const all = (items ?? []).filter((n) => n.kind === 'crisis' && !n.read_at); const rung = all.some((n) => !seen.current.has(n.id)); for (const n of all) seen.current.add(n.id);
    for (const id of shown.current) if (due.length !== 1 || due[0]!.id !== id) notification.destroy(id);
    shown.current = [];
    if (due.length > 1) {
      const ids = due.map((n) => n.id);
      notification.open({
        key: GROUP, title: `${due.length} reminders`, description: whole(due[0]!.title), duration: 0, onClose: () => readAll(ids),
        actions: <Button size="small" onClick={() => { notification.destroy(GROUP); navigate('/notifications'); }}>Show all</Button>,
      });
    } else notification.destroy(GROUP);
    if (due.length === 1 && fresh.length) {
      const n = due[0]!; shown.current = [n.id];
      const close = () => notification.destroy(n.id);
      const read = () => { close(); readAll([n.id]); };
      const snooze = (minutes: number) => { close(); void act('snooze_calendar_reminder', { notification_id: n.id, minutes }).then(refresh).catch(() => notification.error({ title: 'Couldn’t snooze the reminder' })); };
      notification.open({
        key: n.id, title: whole(n.title), description: whole(n.body), duration: 0, onClose: read,
        actions: (
          <Space>
            {n.kind === 'reminder' && <ConfigProvider theme={{ components: { Dropdown: { zIndexPopup: 2100 } } }}><Dropdown trigger={['click']} menu={{ onClick: ({ key }) => snooze(Number(key)), items: [5, 10, 15, 30, 60].map((m) => ({ key: String(m), label: m === 60 ? '1 hour' : `${m} minutes` })) }}><Button size="small">Snooze</Button></Dropdown></ConfigProvider>}
            {n.link && <Button size="small" onClick={() => { read(); navigate(n.link!); }}>Open</Button>}
          </Space>
        ),
      });
    } else if (due.length === 1) shown.current = [due[0]!.id];
    if (rung || fresh.some((n) => n.kind === 'arrival')) chime();
  }, [items, notification, client, navigate]);
}
