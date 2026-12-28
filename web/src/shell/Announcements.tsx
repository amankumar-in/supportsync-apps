// What SupportSync tells the staff of an agency, as one line under the top bar until each person has read it, and in full on What's new. Precedents: GitHub's notice line, Intercom's news.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../lib/act';
import { ApiError, api } from '../lib/api';
import { formatDate } from '../lib/format';
import { Icon } from '../ui/Icon';
import { Section, Status } from '../ui/Page';

export interface StaffNotice { id: string; kind: 'news' | 'action' | 'planned'; title: string; text: string; link: string | null; link_label: string | null; act_by: string | null; must_read: boolean; correction: string | null; sent_at: string | null; read: boolean }
const KEY = ['announcements']; const SHORT = 180;
/** Read again now and then, not every few seconds: nothing here is urgent. A failure shows nothing, because the page behind it matters more. */
export const useAnnouncements = () => useQuery({ queryKey: KEY, queryFn: () => act<{ announcements: StaffNotice[] }>('list_announcements'), refetchInterval: 5 * 60_000, retry: false });
const stop = (s: string) => s.replace(/[.\s]*$/, '.');
function Go({ n, short }: { n: StaffNotice; short?: boolean }) {
  if (!n.link) return null; const label = n.link_label ?? 'Open'; const said = short && label.length > 24 ? 'Open' : label; const name = said === label ? undefined : label;
  return n.link.startsWith('/') ? <Link to={n.link} aria-label={name}>{said}</Link> : <a href={n.link} target="_blank" rel="noopener noreferrer" aria-label={name}>{said}</a>;
}

/** The line itself; the console shows the same one as its preview. */
export function AnnouncementLine({ n, busy, more = 0, onRead }: { n: StaffNotice; busy?: boolean; /** How many others wait behind it. */ more?: number; onRead?: () => void }) {
  const text = n.text.replace(/\s+/g, ' '); const long = text.length > SHORT;
  return (
    <section className="tk-run is-news" role="status" aria-label={n.title}>
      <Icon name={n.kind === 'action' ? 'warning' : 'flag'} />
      <button type="button" className="tk-run-words" onClick={(e) => e.currentTarget.classList.toggle('is-all')}><b>{stop(n.title)}</b>{n.correction && ` Corrected: ${stop(n.correction)}`} {long ? `${text.slice(0, SHORT).replace(/\s+\S*$/, '')}…` : text}{n.act_by && ` Act by ${formatDate(n.act_by)}.`}</button>
      <span className="tk-run-do">{more > 0 && <Link to="/whats-new">{more} more</Link>}{long ? <Link to="/whats-new">Read all</Link> : <Go n={n} short />}
        {n.must_read ? <Button size="small" loading={busy} onClick={onRead}>Mark as read</Button> : <Button size="small" className="tk-run-hide" disabled={busy} onClick={onRead}><span>Dismiss</span><Icon name="close" /></Button>}</span>
    </section>
  );
}
function useRead() {
  const client = useQueryClient(); const { message } = App.useApp(); const [busy, setBusy] = useState<string | null>(null);
  const read = async (id: string) => { setBusy(id); try { await api(`/api/announcements/${id}/read`, { json: {} }); await client.invalidateQueries({ queryKey: KEY }); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved. Try again.'); } finally { setBusy(null); } };
  return { busy, read };
}
export function Announcements() {
  const query = useAnnouncements(); const { busy, read } = useRead();
  // One line at a time, what has to be read first: a page never starts with a pile of them.
  const open = (query.data?.announcements ?? []).filter((n) => !n.read); const n = open.find((x) => x.must_read) ?? open[0]; if (!n) return null;
  return <AnnouncementLine key={n.id} n={n} more={open.length - 1} busy={busy === n.id} onRead={() => void read(n.id)} />;
}

/** All of it, as it stands on What's new. */
export function AnnouncementFull({ n, busy, onRead }: { n: StaffNotice; busy?: boolean; onRead?: () => void }) {
  return (
    <Section title={n.title} extra={!n.read && <Status tone="info">New</Status>}>
      {n.correction && <p><b>Corrected:</b> {n.correction}</p>}{n.text.split(/\n+/).filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}{n.act_by && <p><b>Act by {formatDate(n.act_by)}</b></p>}
      <p><Go n={n} />{n.sent_at && <> <Typography.Text type="secondary">{formatDate(n.sent_at)}</Typography.Text></>}</p>{!n.read && n.must_read && <Button loading={busy} onClick={onRead}>Mark as read</Button>}
    </Section>
  );
}
export function AllAnnouncements() { const query = useAnnouncements(); const { busy, read } = useRead(); return <>{(query.data?.announcements ?? []).map((n) => <AnnouncementFull key={n.id} n={n} busy={busy === n.id} onRead={() => void read(n.id)} />)}</>; }
