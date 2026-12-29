// Pop-ups for calendar reminders and arrivals while the app is open, from the same list as the bell.
// Precedent: Outlook's reminder window (Open, Snooze, Dismiss).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Dropdown, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { hideName, usePrivacy } from '../lib/privacy';
import { useShownHere } from '../lib/said-here';
import { closeAsked } from '../ui/antd';
import { act } from '../modules/cards/data';
import { useMyCrises } from '../modules/crisis/CrisisMark';

interface Item { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
const SHOWN = ['reminder', 'arrival'];
/** Older than this, it stays in the list only: nobody wants yesterday's reminders popping up in the morning. */
const FRESH = 15 * 60_000;
const GROUP = 'reminders'; const DANGER = 'danger';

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
  const crises = useMyCrises().data?.crises; const shownHere = useShownHere(); const [privacy] = usePrivacy();
  const seen = useRef(new Set<string>()); const shown = useRef<string[]>([]); const danger = useRef('');
  // These are for staff only. When the staff frame goes (a page handed to a member, signing out, the member website), everything that
  // is open goes with it; back in the frame the danger line and what is due are shown again.
  useEffect(() => () => { notification.destroy(); message.destroy(); closeAsked(); seen.current.clear(); shown.current = []; danger.current = ''; }, [notification, message]);
  useEffect(() => {
    const at = Date.now();
    // Everything that is due now and not read. One line stands above the page, never one for each (the review found five): a single reminder by its words, several as their number with the list behind it.
    const due = (items ?? []).filter((n) => SHOWN.includes(n.kind) && !n.read_at && at - new Date(n.created_at).getTime() < FRESH);
    const fresh = due.filter((n) => !seen.current.has(n.id)); for (const n of fresh) seen.current.add(n.id);
    const refresh = () => void client.invalidateQueries({ queryKey: ['notifications'] });
    const readAll = (ids: string[]) => void api('/api/notifications/read', { json: { ids } }).then(refresh).catch(() => undefined);
    // Somebody may be in danger: a red line of its own above the reminders, however old, until it is opened or a person closed it for everyone. Several people stand as one line.
    // It names them for whoever may see the task, and stays away while the page itself shows them with the buttons.
    const taskOf = (n: Item) => /[?&]task=([\w-]+)/.exec(n.link ?? '')?.[1] ?? n.id; const said = shownHere.split(',');
    const all = (items ?? []).filter((n) => n.kind === 'crisis' && !n.read_at); const rung = all.some((n) => !seen.current.has(n.id)); for (const n of all) seen.current.add(n.id);
    const open = all.filter((n) => !said.includes(taskOf(n))); const tasks = [...new Set(open.map(taskOf))];
    // Two tasks about one person name that person once. People are told apart by who they are, never by their words: two with one name, or with the same initials, stay two.
    const found = tasks.map((id) => crises?.find((c) => c.task_id === id)); const people = [...new Map(found.flatMap((c) => (c ? [[c.person ?? c.task_id, c] as const] : []))).values()];
    const names = people.flatMap((c) => (c.who ? [privacy ? hideName(c.who, c.first_name, c.last_name) : c.who] : [])); const known = found.every(Boolean) && names.length === people.length;
    const title = names.length && known ? `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]} may be in danger` : open[0]?.title; const key = `${open.map((n) => n.id).join()}|${title}`;
    if (!open.length) notification.destroy(DANGER);
    else if (danger.current !== key) {
      const read = () => { notification.destroy(DANGER); readAll(open.map((n) => n.id)); }; const link = tasks.length > 1 ? '/tasks' : open[0]!.link;
      notification.open({
        key: DANGER, type: 'error', title, description: tasks.length > 1 ? 'Open your urgent tasks to see how to reach them.' : open[0]!.body, duration: 0, onClose: read,
        actions: link && <Button size="small" onClick={() => { read(); navigate(link); }}>Open</Button>,
      });
    }
    danger.current = open.length ? key : '';
    // What the AI wrote while the person was elsewhere (api ai/long-job): one toast each, with one press to where it stands.
    for (const n of (items ?? []).filter((x) => (x.kind === 'ai_ready' || x.kind === 'ai_failed') && !x.read_at && at - new Date(x.created_at).getTime() < FRESH && !seen.current.has(x.id))) {
      seen.current.add(n.id);
      // Whoever stands on that page already sees it.
      if (n.kind === 'ai_ready' && n.link?.split('?')[0] === window.location.pathname) { readAll([n.id]); continue; }
      const failed = n.kind === 'ai_failed'; const close = () => { notification.destroy(n.id); readAll([n.id]); };
      // The plain link opens what had arrived; only “Try again” carries the word that asks once more.
      const open = (to: string) => { close(); navigate(to); };
      notification.open({ key: n.id, type: failed ? 'warning' : 'success', title: n.title, description: n.body, duration: 0, onClose: () => readAll([n.id]),
        actions: n.link && <Space><Button size="small" onClick={() => open(n.link!.replace(/&again=.*$/, ''))}>Open</Button>{failed && <Button size="small" onClick={() => open(n.link!)}>Try again</Button>}</Space> });
    }
    for (const id of shown.current) if (due.length !== 1 || due[0]!.id !== id) notification.destroy(id);
    shown.current = [];
    if (due.length > 1) {
      const ids = due.map((n) => n.id);
      notification.open({
        key: GROUP, title: `${due.length} reminders`, description: due[0]!.title, duration: 0, onClose: () => readAll(ids),
        actions: <Button size="small" onClick={() => { notification.destroy(GROUP); navigate('/notifications'); }}>Show all</Button>,
      });
    } else notification.destroy(GROUP);
    if (due.length === 1 && fresh.length) {
      const n = due[0]!; shown.current = [n.id];
      const close = () => notification.destroy(n.id);
      const read = () => { close(); readAll([n.id]); };
      const snooze = (minutes: number) => { close(); void act('snooze_calendar_reminder', { notification_id: n.id, minutes }).then(refresh).catch(() => notification.error({ title: 'Couldn’t snooze the reminder' })); };
      notification.open({
        key: n.id, title: n.title, description: n.body, duration: 0, onClose: read,
        actions: (
          <Space>
            {n.kind === 'reminder' && <ConfigProvider theme={{ components: { Dropdown: { zIndexPopup: 2100 } } }}><Dropdown trigger={['click']} menu={{ onClick: ({ key }) => snooze(Number(key)), items: [5, 10, 15, 30, 60].map((m) => ({ key: String(m), label: m === 60 ? '1 hour' : `${m} minutes` })) }}><Button size="small">Snooze</Button></Dropdown></ConfigProvider>}
            {n.link && <Button size="small" onClick={() => { read(); navigate(n.link!); }}>Open</Button>}
          </Space>
        ),
      });
    } else if (due.length === 1) shown.current = [due[0]!.id];
    if (rung || fresh.some((n) => n.kind === 'arrival')) chime();
  }, [items, crises, shownHere, privacy, notification, client, navigate]);
}
