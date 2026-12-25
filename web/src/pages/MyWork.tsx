// My Work: the home screen for care managers, clinicians and intake coordinators (research appendix A, CM-S01 and
// CM-100; requirements TASK-221 to TASK-232; screen-precedents.md "Home: Care manager" and "Home: Intake coordinator").
// One prioritized list, each queue's count beside its name (Epic In Basket folders); a line opens in place with the actions
// CM-S01 names (open case, complete, log attempt, start note, snooze with reason, hand to backup), and the week as a strip.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Skeleton, Switch } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Count, Section, Status } from '../ui/Page';
import { count } from '../modules/eligibility/shared';
import { TaskWait } from '../modules/tasks/TaskWait';
import { isSafety } from '../modules/tasks/taskUtils';
import '../styles/home.css';
import { zoned } from '../lib/format';
import { hideName, usePrivacy } from '../lib/privacy';

type Row = Record<string, string | null | boolean | number>;
interface Work {
  today: string; monthStart: string; weekStart: string; caseload: number; backup: number;
  encounters: { members: number; average: number } | null;
  sections: { tasks: Row[]; clocks: Row[]; acknowledge: Row[]; responses: Row[]; noContact: Row[]; consents: Row[]; authorizations: Row[]; proxies: Row[]; missed: Row[]; gaps?: Row[] };
  week: Row[];
}
type Key = keyof Work['sections'];
interface Item { key: string; section: Key; title: string; who: string | null; when: string | null; tone: 'bad' | 'warn' | null; tag: string | null; row: Row }

const SECTIONS: Array<{ key: Key; label: string; empty: string }> = [
  { key: 'tasks', label: 'Due today and overdue', empty: 'No tasks' },
  { key: 'clocks', label: 'Deadlines at risk', empty: 'No deadlines at risk' },
  { key: 'acknowledge', label: 'Assignments to acknowledge', empty: 'No assignments' },
  { key: 'responses', label: 'Member responses to verify', empty: 'No member responses' },
  { key: 'noContact', label: 'Contact due', empty: 'No members' },
  { key: 'consents', label: 'Consents expiring', empty: 'No consents expiring' },
  { key: 'authorizations', label: 'Authorizations ending', empty: 'No authorizations ending' },
  { key: 'proxies', label: 'Representative access ending', empty: 'No representative access ending' },
  { key: 'missed', label: 'Missed appointments', empty: 'No missed appointments' },
  { key: 'gaps', label: 'Care gaps', empty: 'No care gaps' },
];
const LABELS: Record<string, string> = { LAW: 'Law', DHCS: 'DHCS', PLAN: 'Plan', AGENCY: 'Agency', NOT_CONFIRMED: 'Not confirmed' };
const name = (r: Row, privacy: boolean) => {
  const first = String(r.first_name ?? '').replace(/^ZZ[A-Z]+ /, '');
  const last = String(r.last_name ?? '');
  if (!first && !last) return null;
  return privacy ? `${first.charAt(0)}. ${last.charAt(0)}.` : `${last}, ${first}`;
};

const useMyWork = () => useQuery({ queryKey: ['home', 'my-work'], queryFn: () => api<Work>('/api/home/my-work'), refetchInterval: 60_000 });

/** The person's week beside today's schedule: a line for each day with a visit. */
export function MyWeek() {
  const work = useMyWork(); const w = work.data; if (!w) return null;
  // Days without a visit are left out, so the list says what is coming and no more.
  if (!w.week.length) return <p className="dy-none">No visits this week</p>;
  return (
    <ul className="hm-lines">
      {Array.from({ length: 7 }, (_, n) => dayjs(w.weekStart).add(n, 'day')).map((d) => {
        const list = w.week.filter((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD')); const day = d.format('YYYY-MM-DD'); if (!list.length) return null;
        return (
          <li key={day} className={day === w.today ? 'mw-day is-today' : 'mw-day'}>
            <Link to={`/calendar?date=${day}`}>{d.format('ddd D')}</Link>
            <span>{list.slice(0, 3).map((e) => `${zoned(String(e.start_at)).format('h:mm')} ${name(e, false)?.split(',')[0] ?? String(e.title ?? '')}`).join(', ')}{list.length > 3 && ` and ${list.length - 3} more`}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function MyWork() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [privacy, setPrivacy] = usePrivacy();
  const { option } = useMeta();
  /** How to reach this member, as far as it is recorded. */
  const reach = (r: Row) => [r.spoken_language && r.spoken_language !== 'english' ? option('language', String(r.spoken_language))?.label : null, r.interpreter_needed ? 'interpreter' : null,
    r.preferred_contact ? `best by ${option('contact_method', String(r.preferred_contact))?.label.toLowerCase()}` : null, r.best_time ? String(r.best_time) : null].filter(Boolean).join(', ');
  const [openKey, setOpenKey] = useState<string | null>(null); const [more, setMore] = useState<Key[]>([]);
  // Care gaps are worked out from the whole chart, so they are asked for by themselves and less often than the rest.
  const gaps = useQuery({ queryKey: ['home', 'care-gaps'], queryFn: () => act<{ gaps: Row[] }>('list_caseload_care_gaps', {}), staleTime: 15 * 60_000 });
  const work = useMyWork();
  if (work.isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (work.error || !work.data) return <Alert type="error" showIcon title="My Work could not be loaded." action={<Button size="small" onClick={() => void work.refetch()}>Retry</Button>} />;
  const w = work.data;
  // Somebody who may be in danger stands on top of Home (MyDanger), not in this list.
  const today = w.today;
  const items = (key: Key): Item[] => (key === 'gaps' ? gaps.data?.gaps ?? [] : (w.sections[key] ?? []).filter((r) => !isSafety(r))).map((r) => {
    const who = name(r, privacy);
    switch (key) {
      case 'tasks': return { key: `t:${r.id}`, section: key, title: String(r.subject), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : null, tag: String(r.due_date) < today ? 'Overdue' : 'Today', row: r };
      case 'clocks': return { key: `c:${r.id}`, section: key, title: String(r.title), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : 'warn', tag: r.confirmed ? LABELS[String(r.label)] ?? String(r.label ?? '') : 'Not confirmed', row: r };
      case 'acknowledge': return { key: `a:${r.id}`, section: key, title: `${String(r.number)}: ${r.origin === 'plan_assignment_file' ? 'plan assignment' : 'referral'}`, who, when: r.acknowledge_by ? String(r.acknowledge_by) : null, tone: r.acknowledge_by && String(r.acknowledge_by) < today ? 'bad' : null, tag: r.acknowledge_by ? 'Acknowledge by' : 'Received', row: r };
      case 'responses': return { key: `r:${r.id}`, section: key, title: String(r.title), who, when: String(r.responded_on), tone: null, tag: 'Unverified', row: r };
      case 'noContact': return { key: `n:${r.episode_id}`, section: key, title: r.last_contact_on ? `Last contact ${dayjs(String(r.last_contact_on)).format('MMM D')}` : 'No contact yet', who, when: null, tone: Number(r.contact_overdue_days) > 0 || !r.last_contact_on ? 'bad' : null, tag: r.next_attempt_on && String(r.next_attempt_on) <= today ? 'Attempt due' : Number(r.contact_overdue_days) > 0 ? `${count(Number(r.contact_overdue_days), 'day')} overdue` : null, row: r };
      case 'proxies': return { key: `p:${r.id}`, section: key, title: 'Representative access ends', who, when: String(r.expires_on), tone: 'warn', tag: null, row: r };
      case 'missed': return { key: `m:${r.id}`, section: key, title: `Missed ${String(r.title ?? 'appointment')}`, who, when: String(r.day), tone: null, tag: 'Missed', row: r };
      case 'gaps': return { key: `g:${r.member_id}:${r.measure}`, section: key, title: String(r.measure), who, when: null, tone: null, tag: null, row: r };
      case 'consents': return { key: `s:${r.id}`, section: key, title: 'Consent ends', who, when: String(r.expires_on), tone: 'warn', tag: null, row: r };
      default: return { key: `u:${r.id}`, section: key, title: `Authorization ${String(r.number ?? '')} ends`, who, when: String(r.end_date), tone: dayjs(String(r.end_date)).diff(dayjs(today), 'day') <= 7 ? 'bad' : dayjs(String(r.end_date)).diff(dayjs(today), 'day') <= 14 ? 'warn' : null, tag: null, row: r };
    }
  });
  const all = SECTIONS.flatMap((s) => items(s.key));
  const refresh = () => void work.refetch();

  const complete = async (i: Item) => {
    try { await api(`/api/o/task/${String(i.row.id)}`, { method: 'PATCH', json: { status: 'done' } }); void message.success('Completed'); setOpenKey(null); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not complete.'); }
  };
  const acknowledge = async (i: Item) => {
    try { await api(`/api/intake/referrals/${String(i.row.id)}/claim`, { method: 'POST' }); void message.success('Acknowledged'); setOpenKey(null); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not acknowledge.'); }
  };
  const memberOf = (i: Item) => (i.row.member_id ? String(i.row.member_id) : null);
  const caseLink = (i: Item) => (i.row.episode_id ? `/o/episode/${String(i.row.episode_id)}` : i.section === 'acknowledge' ? `/o/referral/${String(i.row.id)}` : memberOf(i) ? `/o/member/${memberOf(i)}` : null);

  // Contact due: who was never reached stands first, then the longest overdue.
  const worst = (i: Item) => (i.row.last_contact_on ? Number(i.row.contact_overdue_days ?? 0) : Number.MAX_SAFE_INTEGER);
  const groups = SECTIONS.map((g) => ({ ...g, items: g.key === 'noContact' ? items(g.key).sort((a, b) => worst(b) - worst(a)) : items(g.key) }));
  // A row about a member's state (last contact, a consent that ends) leads with the member; a task or deadline leads with the work, which names them.
  const byWork = (i: Item) => ['tasks', 'clocks', 'responses'].includes(i.section) || !i.who;
  // A long group shows its first rows; care gaps, which are many and never due today, start folded.
  const FIRST = 8; const shownOf = (g: { key: Key; items: Item[] }) => (more.includes(g.key) ? g.items : g.items.slice(0, g.key === 'gaps' ? 0 : FIRST));
  const details = (i: Item) => (
    <div className="mw-details">
      {i.who && <b>{i.who}</b>}
      {i.when && <span className={i.tone === 'bad' ? 'dy-late' : undefined}>{dayjs(i.when).format('dddd, MMMM D')}</span>}
      {i.section === 'noContact' && <span>{[i.row.attempts_by_method ? `Attempts: ${String(i.row.attempts_by_method)}` : 'No attempts yet', i.row.engagement_status ? option('engagement_status', String(i.row.engagement_status))?.label : null, i.row.next_attempt_on ? `next attempt ${dayjs(String(i.row.next_attempt_on)).format('MMM D')}` : null].filter(Boolean).join(' · ')}</span>}
      {i.section === 'clocks' && <span>{String(i.row.clock ?? '')}{i.row.confirmed ? '' : '. Not confirmed.'}</span>}
      <div className="mw-do">
        {i.section === 'acknowledge' && <Button type="primary" onClick={() => void acknowledge(i)}>Acknowledge</Button>}
        {caseLink(i) && <Button onClick={() => navigate(caseLink(i)!)}>{i.section === 'acknowledge' ? 'Open referral' : 'Open case'}</Button>}
        {i.section === 'tasks' && <Button icon={<Icon name="check" />} onClick={() => void complete(i)}>Complete</Button>}
        {i.section === 'clocks' && i.row.task_id && <Button onClick={() => navigate(`/tasks?task=${String(i.row.task_id)}`)}>Open step</Button>}
        {memberOf(i) && <Button icon={<Icon name="phone" />} onClick={() => navigate(`/o/member/${memberOf(i)}?group=case&contact=1`)}>Log outreach attempt</Button>}
        {memberOf(i) && <Button icon={<Icon name="note" />} onClick={() => navigate(`/notes/new?member=${memberOf(i)}`)}>New note</Button>}
        {i.section === 'tasks' && <TaskWait taskId={String(i.row.id)} overdue={String(i.row.due_date ?? '') < today} onDone={() => { setOpenKey(null); refresh(); }} />}
      </div>
    </div>
  );
  return (
    <>
      <Section
        title="My work" count={all.length} className="hm-figures"
        extra={<span className="mw-extra"><span>{w.caseload} {w.caseload === 1 ? 'case' : 'cases'}{w.backup > 0 ? `, ${w.backup} as backup` : ''}</span><Switch size="small" checked={privacy} onChange={setPrivacy} id="mw-privacy" /><label htmlFor="mw-privacy">Initials only</label></span>}
      >
        {groups.filter((g) => g.items.length > 0).map((g) => (
          <section key={g.key} aria-label={g.label} className="mw-group">
            <h3>{g.label}<Count n={g.items.length} tone={g.items.some((i) => i.tone === 'bad') ? 'late' : undefined} /></h3>
            {shownOf(g).map((i) => (
              <div key={i.key} className={openKey === i.key ? 'mw-item is-open' : 'mw-item'}>
                <button type="button" aria-expanded={openKey === i.key} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
                  {byWork(i)
                    ? <span className="dy-what"><span>{privacy ? hideName(i.title, i.row.first_name, i.row.last_name, i.row.legal_first) : i.title}</span>{i.who && <small>{i.who}</small>}</span>
                    : <span className="dy-what"><span>{i.who}</span><small>{[i.title, i.section === 'noContact' ? reach(i.row) : ''].filter(Boolean).join(' · ')}</small></span>}
                  {i.tag && !['Overdue', 'Today'].includes(i.tag) ? <Status tone={i.tag === 'Not confirmed' ? 'warn' : 'none'}>{i.tag}</Status> : <span />}
                  {i.when ? (i.tone === 'bad' ? <Status tone="bad">Due {dayjs(i.when).format('MMM D')}</Status> : <span className="dy-date">{i.when === today ? 'Today' : dayjs(i.when).format('MMM D')}</span>) : <span />}
                  <Icon name={openKey === i.key ? 'up' : 'down'} size={12} />
                </button>
                {openKey === i.key && details(i)}
              </div>
            ))}
            {shownOf(g).length < g.items.length && <Button type="link" onClick={() => setMore([...more, g.key])}>{g.key === 'gaps' ? `Show ${count(g.items.length, 'care gap')}` : `Show ${g.items.length - shownOf(g).length} more`}</Button>}
          </section>
        ))}
        {w.encounters && <p className="dy-none">ECM encounters this month: {w.encounters.average} on average across {count(w.encounters.members, 'member')}. The state expects an average of 3 or more.</p>}
        {all.length === 0 && <p className="dy-none">No work items</p>}
      </Section>
    </>
  );
}
