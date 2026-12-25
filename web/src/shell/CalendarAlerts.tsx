// Pop-ups for calendar reminders and arrivals while the app is open, from the same list as the bell.
// Precedent: Outlook's reminder window (Open, Snooze, Dismiss).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Dropdown, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { act } from '../modules/cards/data';

interface Item { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
const SHOWN = ['reminder', 'arrival', 'crisis'];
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
  const seen = useRef(new Set<string>()); const danger = useRef<string[]>([]);
  useEffect(() => {
    const at = Date.now();
    // Somebody closed it for everyone, or it was read on another device: the line goes by itself.
    if (danger.current.length && items) { danger.current = danger.current.filter((id) => !items.find((n) => n.id === id)?.read_at); if (!danger.current.length) notification.destroy('crisis'); }
    const fresh = (items ?? []).filter((n) => SHOWN.includes(n.kind) && !n.read_at && !seen.current.has(n.id) && at - new Date(n.created_at).getTime() < FRESH);
    for (const n of fresh) {
      seen.current.add(n.id);
      // Several of these stand as one line, or they would fill a phone. The tasks name each person.
      const crisis = n.kind === 'crisis'; if (crisis) danger.current = [...danger.current, n.id]; const ids = crisis ? danger.current : [n.id]; const key = crisis ? 'crisis' : n.id; const link = ids.length > 1 ? '/tasks' : n.link;
      const close = () => { notification.destroy(key); if (crisis) danger.current = []; };
      const refresh = () => void client.invalidateQueries({ queryKey: ['notifications'] });
      const read = () => { close(); void api('/api/notifications/read', { json: { ids } }).then(refresh).catch(() => undefined); };
      const snooze = (minutes: number) => { close(); void act('snooze_calendar_reminder', { notification_id: n.id, minutes }).then(refresh).catch(() => notification.error({ title: 'Couldn’t snooze the reminder' })); };
      notification.open({
        ...(crisis ? { type: 'error' as const } : {}), key, title: n.title, description: ids.length > 1 ? 'Open your urgent tasks to see who it is and how to reach them.' : n.body, duration: 0, onClose: read,
        actions: (
          <Space>
            {n.kind === 'reminder' && <ConfigProvider theme={{ components: { Dropdown: { zIndexPopup: 2100 } } }}><Dropdown trigger={['click']} menu={{ onClick: ({ key }) => snooze(Number(key)), items: [5, 10, 15, 30, 60].map((m) => ({ key: String(m), label: m === 60 ? '1 hour' : `${m} minutes` })) }}><Button size="small">Snooze</Button></Dropdown></ConfigProvider>}
            {link && <Button size="small" onClick={() => { read(); navigate(link); }}>Open</Button>}
          </Space>
        ),
      });
    }
    if (fresh.some((n) => n.kind === 'arrival' || n.kind === 'crisis')) chime();
  }, [items, notification, client, navigate]);
}
