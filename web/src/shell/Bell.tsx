// The bell: what waits for this person, newest first, with several notices about one record as one entry. Precedents: Slack's Activity, Notion's Inbox.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { fromNow } from '../lib/format';
import { useUnread } from '../lib/live';
import { playTone } from '../lib/tone';
import { usePreference } from '../lib/preference';
import { Choose } from '../ui/Choose';
import { Drop } from '../ui/Drop';
import { Icon } from '../ui/Icon';
import { useCalendarAlerts } from './CalendarAlerts';
import { noticeTitle } from '../lib/ai-notice';
import { usePrivacy } from '../lib/privacy';
import { AiJobs } from './AiJobs';

export interface BellItem { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; member?: string; more?: Array<{ id: string; title: string; created_at: string; read_at: string | null }> }
const FILTERS = [{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'mentions', label: 'Mentions' }, { value: 'assigned', label: 'Assigned' }, { value: 'approvals', label: 'Approvals' }, { value: 'system', label: 'System' }];

export function Bell() {
  const client = useQueryClient(); const navigate = useNavigate(); const [open, setOpen] = useState(false); const [filter, setFilter] = useState('all'); const [sound] = usePreference<boolean>('notice_sound'); const [privacy] = usePrivacy();
  const all = useQuery({ queryKey: ['notifications', 'all'], queryFn: () => api<{ items: BellItem[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 });
  const some = useQuery({ queryKey: ['notifications', filter], enabled: open && filter !== 'all', queryFn: () => api<{ items: BellItem[]; unread: number }>(`/api/notifications?filter=${filter}`) });
  useCalendarAlerts(all.data?.items); const live = useUnread(); const unread = live ?? all.data?.unread ?? 0; const { data, isLoading } = filter === 'all' ? all : some;
  const newest = all.data?.items[0]?.created_at ?? null; const heard = useRef<string | null>(null);
  useEffect(() => { if (heard.current && newest && newest > heard.current && sound) playTone(); if (newest) heard.current = newest; }, [newest, sound]);
  const refresh = () => client.invalidateQueries({ queryKey: ['notifications'] });
  const read = async (ids?: string[]) => { await api('/api/notifications/read', { json: ids ? { ids } : {} }); void refresh(); };
  const openItem = (n: BellItem) => { const ids = [n, ...(n.more ?? [])].filter((x) => !x.read_at).map((x) => x.id); if (ids.length) void read(ids); if (n.link) { setOpen(false); void navigate(n.link); } };
  const content = (
    <div className="ss-notifications">
      <div className="bl-head"><Choose view label="Show" value={filter} onChange={setFilter} options={FILTERS} />{unread > 0 && <Button type="link" size="small" onClick={() => void read()}>Mark all read</Button>}</div>
      {isLoading ? <Skeleton active /> : !data?.items.length ? <p className="ss-quiet">No notifications</p> : (
        <ul className="bl-list">{data.items.map((n) => {
          const fresh = !n.read_at || n.more?.some((m) => !m.read_at);
          return (
            <li key={n.id} className={fresh ? 'is-new' : undefined}>
              <button type="button" onClick={() => openItem(n)}><b>{noticeTitle(n, privacy)}</b>{n.body && <span>{n.body}</span>}<small>{fromNow(n.created_at)}{fresh && <span className="ss-sr-only">, unread</span>}</small></button>
              {(n.more?.length ?? 0) > 0 && <details><summary>{n.more!.length} earlier</summary><ul>{n.more!.map((m) => <li key={m.id}>{m.title}, {fromNow(m.created_at)}</li>)}</ul></details>}
            </li>
          );
        })}</ul>
      )}
      <div className="bl-foot"><Link to="/notifications" onClick={() => setOpen(false)}>All notifications</Link></div>
    </div>
  );
  return (
    <><AiJobs items={all.data?.items} /><Drop end title="Notifications" open={open} onOpen={setOpen} content={content}>
      <Button type="text" icon={<Badge dot={unread > 0} offset={[-2, 2]} className="ss-new-dot"><Icon name="bell" size={20} /></Badge>} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} className="fr-named"><span className="fr-tool-word">Notifications</span></Button>
    </Drop></>
  );
}
