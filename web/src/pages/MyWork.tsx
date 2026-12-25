// What waits for a care manager, clinician or intake coordinator, as one list (research appendix A, CM-S01 and CM-100; requirements TASK-221 to TASK-232).
// Precedent: Linear's My issues and Things' Today: one list in the order of time (Late, Today, This week, Later), the kind of work as a quiet word and a filter,
// never a page per kind. A line opens in place with what CM-S01 names (open the person, complete, log a contact, write a note, wait with a reason).
import { draftPlace, PROPOSED, useDrafts } from '../modules/ai/Drafts';
import { Spark } from '../modules/assistant/Panel';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Segmented, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Count, Nothing, Panel } from '../ui/Page';
import { Face } from '../ui/Face';
import { act as ask } from '../modules/cards/data';
import { count } from '../modules/eligibility/shared';
import { TaskWait } from '../modules/tasks/TaskWait';
import { QUEUE_LINKS } from '../modules/billing/queue-links';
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
interface Item { key: string; section: Key; title: string; who: string | null; sub?: string; when: string | null; tone: 'bad' | 'warn' | null; tag: string | null; row: Row }

/** The kinds of work, in the order they stand inside one day. `word` is what a line says about itself, `filter` the group of the filter it belongs to. */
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
  return privacy ? `${first.charAt(0)}. ${last.charAt(0)}.` : `${first} ${last}`.trim();
};

export const useMyWork = () => useQuery({ queryKey: ['home', 'my-work'], queryFn: () => api<Work>('/api/home/my-work'), refetchInterval: 60_000 });

/** The person's week beside today's schedule: a line for each day with a visit. */
export function MyWeek() {
  const work = useMyWork(); const w = work.data; if (!w) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  // Days without a visit are left out, so the list says what is coming and no more.
  if (!w.week.length) return <p className="dy-none">Nothing booked this week</p>;
  return (
    <ul className="hm-lines">
      {Array.from({ length: 7 }, (_, n) => dayjs(w.weekStart).add(n, 'day')).map((d) => {
        const list = w.week.filter((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD')); const day = d.format('YYYY-MM-DD'); if (!list.length) return null;
        return (
          <li key={day} className={day === w.today ? 'mw-day is-today' : 'mw-day'}>
            <Link to={`/calendar?date=${day}`}>{d.format('ddd D')}</Link>
            <span>{list.slice(0, 3).map((e) => `${zoned(String(e.start_at)).format('h:mm')} ${String(e.last_name ?? '') || String(e.title ?? '')}`).join(', ')}{list.length > 3 && ` and ${list.length - 3} more`}</span>
          </li>
        );
      })}
    </ul>
  );
}

type When = 'late' | 'today' | 'week' | 'later';
const WHEN: Array<{ key: When; label: string }> = [{ key: 'late', label: 'Late' }, { key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'later', label: 'Later' }];
/** What a line says about its kind, after the person. A task says nothing: it is the usual. */
const WORD: Record<Key, string | null> = { tasks: null, clocks: 'Deadline', acknowledge: 'New assignment', responses: 'Member response', noContact: null, consents: null, authorizations: null, proxies: 'Representative access', missed: 'Missed visit', gaps: 'Care gap' };
type Kind = 'all' | 'tasks' | 'deadlines' | 'contact' | 'ending' | 'other';
const KIND: Record<Key, Kind> = { tasks: 'tasks', clocks: 'deadlines', acknowledge: 'other', responses: 'other', noContact: 'contact', missed: 'contact', consents: 'ending', authorizations: 'ending', proxies: 'ending', gaps: 'other' };
const KINDS: Array<{ key: Kind; label: string }> = [{ key: 'all', label: 'All' }, { key: 'tasks', label: 'Tasks' }, { key: 'deadlines', label: 'Deadlines' }, { key: 'contact', label: 'Contact' }, { key: 'ending', label: 'Ending soon' }, { key: 'other', label: 'Other' }];
interface Line { key: string; label: string; count: number; late: number; to: string }

/** Kinds of work that have a list of their own, one line each. A biller's are the billing work queues; a queue's late items are the ones past their day. */
function useLines(): Line[] {
  const { meta, can } = useMeta(); const biller = (meta.role.based_on ?? meta.role.key) === 'billing_specialist' && (can('claim.view') || can('service_line.view'));
  const waiting = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => ask<{ lines: Line[] }>('get_waiting_work', {}), refetchInterval: 120_000 });
  const queues = useQuery({ queryKey: ['home', 'billing-queues'], queryFn: () => api<{ queues: Array<{ key: string; label: string; count: number; overdue: number }> }>('/api/billing/work-queues'), enabled: biller, refetchInterval: 120_000 });
  const billing = (queues.data?.queues ?? []).map((q) => ({ key: `q:${q.key}`, label: q.label, count: q.count, late: q.overdue, to: QUEUE_LINKS[q.key] ?? '/billing' }));
  return [...(waiting.data?.lines ?? []), ...billing].filter((l) => l.count > 0);
}

/** How many lines of the list are late: Home says it once, in its first sentence. */
export function useLate(): number | null {
  const work = useMyWork(); const lines = useLines(); const w = work.data; if (!w) return null;
  const t = w.today; const late = (r: Row, date: string) => Boolean(r[date]) && String(r[date]) < t;
  return w.sections.tasks.filter((r) => late(r, 'due_date')).length + w.sections.clocks.filter((r) => late(r, 'due_date')).length + w.sections.acknowledge.filter((r) => late(r, 'acknowledge_by')).length + w.sections.noContact.filter((r) => Number(r.contact_overdue_days) > 0 || !r.last_contact_on).length + lines.reduce((n, l) => n + Math.min(l.late, l.count), 0);
}

export function MyWork() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [privacy] = usePrivacy(); const drafts = useDrafts().data?.drafts ?? [];
  const { option, can } = useMeta();
  /** How to reach this member, as far as it is recorded. */
  const reach = (r: Row) => [r.spoken_language && r.spoken_language !== 'english' ? option('language', String(r.spoken_language))?.label : null, r.interpreter_needed ? 'interpreter' : null,
    r.preferred_contact ? `best by ${option('contact_method', String(r.preferred_contact))?.label.toLowerCase()}` : null, r.best_time ? String(r.best_time) : null].filter(Boolean).join(', ');
  const [openKey, setOpenKey] = useState<string | null>(null); const [more, setMore] = useState<When[]>([]); const [kind, setKind] = useState<Kind>('all');
  // Care gaps are worked out from the whole chart, so they are asked for by themselves and less often than the rest.
  const gaps = useQuery({ queryKey: ['home', 'care-gaps'], queryFn: () => act<{ gaps: Row[] }>('list_caseload_care_gaps', {}), enabled: can('member.view'), staleTime: 15 * 60_000 });
  // Work that has a list of its own somewhere (notes to sign, approvals) is one line here with its number, never a second list on this page.
  const lines = useLines();
  const work = useMyWork();
  if (work.isPending) return <Panel title="Waiting for you"><Skeleton active paragraph={{ rows: 8 }} title={false} /></Panel>;
  if (work.error || !work.data) return <Panel title="Waiting for you"><Alert type="error" showIcon title="Your work could not be loaded." action={<Button size="small" onClick={() => void work.refetch()}>Retry</Button>} /></Panel>;
  const w = work.data;
  const today = w.today; const monthEnd = dayjs(w.monthStart).endOf('month').format('YYYY-MM-DD'); const weekEnd = dayjs(today).add(7, 'day').format('YYYY-MM-DD');
  const items = (key: Key): Item[] => (key === 'gaps' ? gaps.data?.gaps ?? [] : w.sections[key] ?? []).map((r) => {
    const who = name(r, privacy);
    switch (key) {
      case 'tasks': return { key: `t:${r.id}`, section: key, title: String(r.subject), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : null, tag: null, row: r };
      case 'clocks': return { key: `c:${r.id}`, section: key, title: String(r.title), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : 'warn', tag: r.confirmed ? LABELS[String(r.label)] ?? String(r.label ?? '') : 'Not confirmed', row: r };
      case 'acknowledge': return { key: `a:${r.id}`, section: key, title: `Acknowledge ${r.origin === 'plan_assignment_file' ? 'plan assignment' : 'referral'} ${String(r.number)}`, who: privacy ? who : `${String(r.first_name ?? '')} ${String(r.last_name ?? '')}`.trim(), when: r.acknowledge_by ? String(r.acknowledge_by) : null, tone: r.acknowledge_by && String(r.acknowledge_by) < today ? 'bad' : null, tag: null, row: r };
      case 'responses': return { key: `r:${r.id}`, section: key, title: `Verify ${String(r.title)}`, who, when: null, tone: null, tag: null, row: r };
      case 'noContact': {
        // Why the case is listed, in the order of the server's rule: the contact its acuity asks for is late, nobody reached the member yet, an outreach attempt is due, or the month has no signed contact.
        const days = Number(r.contact_overdue_days); const last = r.last_contact_on ? dayjs(String(r.last_contact_on)).format('MMM D') : null;
        // A member who was reached this month and has no signed note of it does not need a contact: the work is the note. Somebody never reached says so once, at the end of the line.
        const sign = !(days > 0) && Boolean(last) && r.stage !== 'outreach';
        const why = days > 0 ? (last ? `Last contact ${last}` : undefined) : !last ? undefined : r.stage === 'outreach' ? `Last reached ${last}` : `Reached ${last}, the note is not signed`;
        return { key: `n:${r.episode_id}`, section: key, title: sign ? (who ? `Sign the contact note for ${who}` : 'Sign the contact note') : who ? `${r.stage === 'outreach' ? 'Reach' : 'Contact'} ${who}` : 'Contact the member', who, sub: why, when: days > 0 || !last ? null : r.stage === 'outreach' ? (r.next_attempt_on ? String(r.next_attempt_on) : null) : monthEnd, tone: days > 0 || !last ? 'bad' : null, tag: days > 0 ? `${count(days, 'day')} late` : !last ? 'Not reached yet' : null, row: r };
      }
      case 'proxies': return { key: `p:${r.id}`, section: key, title: 'Review representative access', who, sub: 'Access ends', when: String(r.expires_on), tone: 'warn', tag: null, row: r };
      case 'missed': return { key: `m:${r.id}`, section: key, title: `Rebook the ${String(r.title ?? 'appointment').toLowerCase()}`, who, sub: `Missed on ${dayjs(String(r.day)).format('MMM D')}`, when: null, tone: null, tag: null, row: r };
      case 'gaps': return { key: `g:${r.member_id}:${r.measure}`, section: key, title: `Close the care gap: ${String(r.measure)}`, who, when: null, tone: null, tag: null, row: r };
      case 'consents': return { key: `s:${r.id}`, section: key, title: 'Renew consent', who, when: String(r.expires_on), tone: 'warn', tag: null, row: r };
      default: return { key: `u:${r.id}`, section: key, title: `Renew authorization ${String(r.number ?? '')}`.trim(), who, when: String(r.end_date), tone: null, tag: null, row: r };
    }
  });
  // Contact due: who was never reached stands first, then the longest overdue.
  const worst = (i: Item) => (i.row.last_contact_on ? Number(i.row.contact_overdue_days ?? 0) : Number.MAX_SAFE_INTEGER);
  const all = SECTIONS.flatMap((s) => (s.key === 'noContact' ? items(s.key).sort((a, b) => worst(b) - worst(a)) : items(s.key)));
  const whenOf = (i: Item): When => (i.when ? (i.when < today ? 'late' : i.when === today ? 'today' : i.when <= weekEnd ? 'week' : 'later') : i.tone === 'bad' ? 'late' : i.section === 'gaps' ? 'later' : 'today');
  const refresh = () => void work.refetch();

  const complete = async (i: Item) => {
    try { await api(`/api/o/task/${String(i.row.id)}`, { method: 'PATCH', json: { status: 'done' } }); void message.success('Completed'); setOpenKey(null); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not complete.'); }
  };
  const memberOf = (i: Item) => (i.row.member_id ? String(i.row.member_id) : null);
  const caseLink = (i: Item) => (i.section === 'acknowledge' ? `/o/referral/${String(i.row.id)}` : memberOf(i) ? `/o/member/${memberOf(i)}` : i.row.episode_id ? `/o/episode/${String(i.row.episode_id)}` : null);
  const shown = all.filter((i) => kind === 'all' || KIND[i.section] === kind); const kinds = KINDS.filter((k) => k.key === 'all' || all.some((i) => KIND[i.section] === k.key) || (k.key === 'other' && lines.length > 0));
  const FIRST: Record<When, number> = { late: 8, today: 8, week: 5, later: 3 };
  const details = (i: Item) => (
    <div className="mw-details">
      {i.section === 'noContact' && <span>{[i.row.attempts_by_method ? `Attempts: ${String(i.row.attempts_by_method)}` : 'No attempts yet', i.row.engagement_status ? option('engagement_status', String(i.row.engagement_status))?.label : null, i.row.next_attempt_on ? `next attempt ${dayjs(String(i.row.next_attempt_on)).format('MMM D')}` : null, reach(i.row)].filter(Boolean).join(' · ')}</span>}
      {i.section === 'clocks' && <span>{String(i.row.clock ?? '')}{i.row.confirmed ? '' : '. Not confirmed.'}</span>}
      <div className="mw-do">
        {i.section === 'tasks' && <Button icon={<Icon name="check" />} onClick={() => void complete(i)}>Complete</Button>}
        {i.section === 'clocks' && i.row.task_id && <Button onClick={() => navigate(`/tasks?task=${String(i.row.task_id)}`)}>Open step</Button>}
        {memberOf(i) && <Button icon={<Icon name="phone" />} onClick={() => navigate(`/o/member/${memberOf(i)}?contact=1`)}>Log contact</Button>}
        {memberOf(i) && <Button icon={<Icon name="note" />} onClick={() => navigate(`/notes/new?member=${memberOf(i)}`)}>Write note</Button>}
        {caseLink(i) && <Button onClick={() => navigate(caseLink(i)!)}>{i.section === 'acknowledge' ? 'Open referral' : `Open ${i.who && !privacy ? i.who : 'member'}`}</Button>}
        {i.section === 'tasks' && <TaskWait taskId={String(i.row.id)} overdue={String(i.row.due_date ?? '') < today} onDone={() => { setOpenKey(null); refresh(); }} />}
      </div>
    </div>
  );
  const date = (i: Item, g: When) => (i.tag ? i.tag : !i.when ? null : g === 'today' ? 'Today' : dayjs(i.when).format(g === 'week' ? 'ddd, MMM D' : 'MMM D'));
  const total = all.length + lines.length + drafts.length;
  return (
    <Panel
      title="Waiting for you" count={total || undefined} flush
      extra={kinds.length > 2 ? <Segmented size="small" value={kind} onChange={(v) => setKind(v as Kind)} options={kinds.map((k) => ({ value: k.key, label: k.label }))} aria-label="Kind of work" /> : undefined}
    >
      {WHEN.map((g) => {
        const rows = shown.filter((i) => whenOf(i) === g.key); const own = kind === 'all' || kind === 'other' ? lines.filter((l) => (l.late > 0 ? 'late' : 'today') === g.key) : [];
        const ready = g.key === 'today' && (kind === 'all' || kind === 'other') ? drafts : [];
        if (!rows.length && !own.length && !ready.length) return null;
        const few = more.includes(g.key) ? rows : rows.slice(0, FIRST[g.key]);
        return (
          <section key={g.key} aria-label={g.label} className={`mw-group is-${g.key}`}>
            <h3>{g.label}<Count n={rows.length + own.length + ready.length} tone={g.key === 'late' ? 'late' : undefined} /></h3>
            {own.map((l) => <Link key={l.key} to={l.to} className="mw-line"><span className="mw-sign"><Icon name="tasks" size={16} /></span><span className="dy-what"><span>{l.label}</span>{l.late > 0 && l.late < l.count && <small>{l.late} late</small>}</span><span className="dy-date">{l.count}</span><Icon name="right" size={12} /></Link>)}
            {ready.map((d) => <Link key={d.id} to={draftPlace(d)} className="mw-line"><span className="mw-sign ai-spark"><Spark /></span><span className="dy-what"><span>Check the {d.title.charAt(0).toLowerCase() + d.title.slice(1)}</span><small>{[d.member && !privacy ? d.member : null, PROPOSED].filter(Boolean).join(' · ')}</small></span><span className="dy-date">Today</span><Icon name="right" size={12} /></Link>)}
            {few.map((i) => (
              <div key={i.key} className={openKey === i.key ? 'mw-item is-open' : 'mw-item'}>
                <button type="button" aria-expanded={openKey === i.key} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
                  {i.who ? <Face name={i.who} size="small" /> : <span className="mw-sign"><Icon name="tasks" size={16} /></span>}
                  <span className="dy-what"><span>{privacy ? hideName(i.title, i.row.first_name, i.row.last_name) : i.title}</span><small>{[i.title.includes(i.who ?? '\n') ? null : i.who, i.sub ?? WORD[i.section]].filter(Boolean).join(' · ')}</small></span>
                  <span className="dy-date">{date(i, g.key)}</span>
                  <Icon name={openKey === i.key ? 'up' : 'down'} size={12} />
                </button>
                {openKey === i.key && details(i)}
              </div>
            ))}
            {few.length < rows.length && <button type="button" className="mw-more" onClick={() => setMore([...more, g.key])}>Show {rows.length - few.length} more</button>}
          </section>
        );
      })}
      {total === 0 && <Nothing title="Nothing is waiting for you">{can('member.view') ? 'Tasks, deadlines and members to contact show here as they come up.' : 'Tasks and deadlines show here as they come up.'}</Nothing>}
      {total > 0 && shown.length === 0 && !(kind === 'other' && lines.length) && <p className="dy-none mw-pad">Nothing of this kind</p>}
      {can('task.view') && <p className="mw-all"><Link to="/tasks">All tasks</Link></p>}
    </Panel>
  );
}
