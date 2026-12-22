// Pop-ups for calendar reminders and arrivals while the app is open, from the same list as the bell.
// Precedent: Outlook's reminder window (Open, Snooze, Dismiss).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Dropdown, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { act } from '../modules/cards/data';

interface Item { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
const SHOWN = ['reminder', 'arrival'];
/** Older than this, it stays in the list only: nobody wants yesterday's reminders popping up in the morning. */
const FRESH = 15 * 60_000;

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
  const { notification } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const at = Date.now();
    const fresh = (items ?? []).filter((n) => SHOWN.includes(n.kind) && !n.read_at && !seen.current.has(n.id) && at - new Date(n.created_at).getTime() < FRESH);
    for (const n of fresh) {
      seen.current.add(n.id);
      const close = () => notification.destroy(n.id);
      const refresh = () => void client.invalidateQueries({ queryKey: ['notifications'] });
      const read = () => { close(); void api('/api/notifications/read', { json: { ids: [n.id] } }).then(refresh).catch(() => undefined); };
      const snooze = (minutes: number) => { close(); void act('snooze_calendar_reminder', { notification_id: n.id, minutes }).then(refresh).catch(() => notification.error({ title: 'Reminder not snoozed' })); };
      notification.open({
        key: n.id, title: n.title, description: n.body, duration: 0, placement: 'bottomRight', onClose: read,
        actions: (
          <Space>
            {n.kind === 'reminder' && <ConfigProvider theme={{ components: { Dropdown: { zIndexPopup: 2100 } } }}><Dropdown trigger={['click']} menu={{ onClick: ({ key }) => snooze(Number(key)), items: [5, 10, 15, 30, 60].map((m) => ({ key: String(m), label: m === 60 ? '1 hour' : `${m} minutes` })) }}><Button size="small">Snooze</Button></Dropdown></ConfigProvider>}
            {n.link && <Button size="small" type="primary" onClick={() => { read(); navigate(n.link!); }}>Open</Button>}
          </Space>
        ),
      });
    }
    if (fresh.some((n) => n.kind === 'arrival')) chime();
  }, [items, notification, client, navigate]);
}
