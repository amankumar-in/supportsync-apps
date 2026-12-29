// What the person sees of AI writing that goes on while they are elsewhere (api ai/long-job): the small sign that it runs, with the way back, and a
// floating message when it ends, which leaves by itself because the bell keeps it. Precedent: Google Drive's upload chip at the foot of the page and
// the passing message of Linear and Gmail (Mobbin).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, notification, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { noticeTitle } from '../lib/ai-notice';
import { api } from '../lib/api';
import { initialsOf, usePrivacy } from '../lib/privacy';
import { act } from '../modules/cards/data';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';
import type { BellItem } from './Bell';
import '../styles/careplan.css';

interface Running { what: string; link: string }
/** Older than this, a notice waits in the bell and pops up no more. */
const FRESH = 2 * 60_000;

function useRunning(): Running[] {
  return useQuery({ queryKey: ['ai-jobs'], queryFn: () => act<{ jobs: Running[] }>('list_ai_jobs', {}), refetchInterval: (q) => (q.state.data?.jobs.length ? 4000 : 60_000), retry: false }).data?.jobs ?? [];
}

/** The sign that the AI is writing: a line of the menu on a computer, above the person’s own name; on a phone it floats above the bottom bar. */
export function AiGoing({ line, onGo }: { line?: boolean; onGo?: () => void }) {
  const jobs = useRunning(); const { pathname } = useLocation();
  // Where the writing shows, it speaks for itself.
  const away = jobs.filter((j) => j.link.split('?')[0] !== pathname); const first = away[0];
  if (!first) return null;
  const words = away.length > 1 ? `AI is writing ${away.length} things` : 'AI is writing';
  return <Link className={line ? 'ai-going is-line' : 'ai-going'} title={words} to={first.link} onClick={onGo}><span className="ai-going-ring" aria-hidden><Icon name="ai" size={16} /></span><span>{words}</span></Link>;
}

/** The messages that writing ended, and on a phone the floating sign. Stands once, beside the bell. */
export function AiJobs({ items }: { items?: BellItem[] }) {
  const client = useQueryClient(); const navigate = useNavigate(); const { pathname } = useLocation(); const phone = useSize() === 'phone'; const [privacy] = usePrivacy();
  const [toast, holder] = notification.useNotification({ placement: 'bottomRight', bottom: phone ? 96 : 24, maxCount: 3 });
  const jobs = useRunning();
  const had = useRef(0);
  // The bell is asked at once when writing starts or ends: old messages go, new ones come.
  useEffect(() => { if (jobs.length !== had.current) void client.invalidateQueries({ queryKey: ['notifications'] }); had.current = jobs.length; }, [jobs.length, client]);
  const seen = useRef(new Set<string>()); const open = useRef(new Set<string>());
  useEffect(() => {
    if (!items) return;
    const read = (id: string) => void api('/api/notifications/read', { json: { ids: [id] } }).then(() => client.invalidateQueries({ queryKey: ['notifications'] })).catch(() => undefined);
    const fresh = items.filter((n) => (n.kind === 'ai_ready' || n.kind === 'ai_failed') && !n.read_at);
    for (const id of open.current) if (!fresh.some((n) => n.id === id)) { toast.destroy(id); open.current.delete(id); }
    for (const n of fresh) {
      if (seen.current.has(n.id) || Date.now() - new Date(n.created_at).getTime() >= FRESH) continue;
      seen.current.add(n.id);
      // Whoever stands on that page already sees it.
      if (n.kind === 'ai_ready' && n.link?.split('?')[0] === pathname) { read(n.id); continue; }
      const failed = n.kind === 'ai_failed';
      // A care plan that is ready says whose, with their face, and its one button leads there (design/member-pages ready_message_*).
      const plan = !failed && n.member && n.link?.startsWith('/care-plans/') && !n.title.endsWith('nothing to suggest') ? (privacy ? initialsOf(n.member) : n.member) : null;
      // The plain link opens what had arrived; only “Try again” carries the word that asks once more.
      const go = (to: string) => { toast.destroy(n.id); read(n.id); void navigate(to); };
      open.current.add(n.id);
      if (plan) toast.open({ key: n.id, className: 'pr-ready', duration: 20, pauseOnHover: true,
        title: <span className="pr-ready-line"><Face name={plan} /><span><strong>{plan}’s</strong> care plan is ready</span><Button onClick={() => go(n.link!)}>{phone || privacy ? 'Open' : `Open ${plan.split(' ')[0]}’s plan`}</Button></span> });
      else toast.open({ key: n.id, type: failed ? 'warning' : 'success', title: noticeTitle(n, privacy), description: n.body, duration: failed ? 20 : 10, pauseOnHover: true,
        actions: n.link && <Space><Button size="small" onClick={() => go(n.link!.replace(/&again=.*$/, ''))}>Open</Button>{failed && <Button size="small" onClick={() => go(n.link!)}>Try again</Button>}</Space> });
    }
  }, [items, pathname, privacy, phone, toast, client, navigate]);
  return <>{holder}{phone && <AiGoing />}</>;
}
