// What waits for a care manager, clinician or intake coordinator, as one list (research appendix A, CM-S01 and CM-100; requirements TASK-221 to TASK-232).
// Precedent: Linear's My issues and Things' Today: one list in the order of time (Late, Today, This week, Later), the kind of work as a quiet word and a filter,
// never a page per kind. A line opens in place with what CM-S01 names (open the person, complete, log a contact, write a note, wait with a reason).
import { isSafety } from '../modules/tasks/taskUtils';
import { draftPlace, PROPOSED, useDrafts } from '../modules/ai/Drafts';
import { Spark } from '../modules/assistant/Panel';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Segmented, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Icon, type IconName } from '../ui/Icon';
import { Count, Panel } from '../ui/Page';
import { Face } from '../ui/Face';
import { act as ask } from '../modules/cards/data';
import { count } from '../modules/eligibility/shared';
import { WaitButtons } from '../modules/tasks/TaskWait';
import { QUEUE_LINKS } from '../modules/billing/queue-links';
import '../styles/home.css';
import { zoned } from '../lib/format';
import { hideName, initials, usePrivacy } from '../lib/privacy';
import { bundle, isBundle } from './work-bundles';

type Row = Record<string, string | null | boolean | number>;
interface Work {
  today: string; monthStart: string; weekStart: string; caseload: number; backup: number;
  encounters: { members: number; average: number } | null;
  sections: { tasks: Row[]; clocks: Row[]; acknowledge: Row[]; responses: Row[]; noContact: Row[]; contacts?: Row[]; consents: Row[]; authorizations: Row[]; proxies: Row[]; missed: Row[]; gaps?: Row[] };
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
  { key: 'contacts', label: 'Contact due', empty: 'No members' },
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

/** The groups that show: all of them, or only the first `room` lines in the order of time. */
function pick<P extends { g: { key: When }; own: unknown[]; ready: unknown[]; grouped: B[] }, B>(parts: P[], room: number | null, shownOf: (p: P) => B[]) {
  const most: Partial<Record<When, { own: number; ready: number }>> = {}; const sections: Array<P & { few: B[] }> = []; let left = room ?? 0;
  for (const p of parts) {
    if (room === null) { if (p.own.length || p.ready.length || p.grouped.length) sections.push({ ...p, few: shownOf(p) }); continue; }
    // What is due today is never pushed out by what is late: Today keeps up to three lines of its own.
    const lent = p.g.key === 'today' && left < 3 ? 3 - left : 0; left += lent;
    const own = Math.min(left, p.own.length); left -= own; const ready = Math.min(left, p.ready.length); left -= ready; const few = p.grouped.slice(0, left); left -= few.length; left = Math.max(0, left - lent);
    most[p.g.key] = { own, ready }; if (own || ready || few.length) sections.push({ ...p, few });
  }
  return { sections, most };
}

/** The person's week beside today's schedule: a line for each day with a visit. */
/** The whole list opened from a group's "more" link begins at that group: drawn after the groups, so that they are there. */
function StartAt() {
  const { hash } = useLocation();
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }); }, [hash]);
  return null;
}

export function MyWeek() {
  const work = useMyWork(); const [privacy] = usePrivacy(); const w = work.data; if (!w) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  // Days without a visit are left out, so the list says what is coming and no more.
  // From tomorrow on (today stands beside it, visit by visit): five working days, and a weekend day only when something is booked on it.
  const days: Array<dayjs.Dayjs> = [];
  for (let n = 1, working = 0; n < 10 && working < 5; n += 1) { const d = dayjs(w.today).add(n, 'day'); if (d.day() % 6) { working += 1; days.push(d); } else if (w.week.some((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD'))) days.push(d); }
  const on = (d: dayjs.Dayjs) => w.week.filter((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD'));
  // The days stand side by side as a strip, each with how many visits it holds (after the week strips of Cal.com and Calendly); who comes on each day is the line under it.
  return (
    <div className="hm-week">
      <ol className="hm-strip l-list">
        {days.map((d) => { const n = on(d).length; const day = d.format('YYYY-MM-DD'); return (
          <li key={day}><Link className={`hm-strip-day${n ? ' is-booked' : ''}`} to={`/calendar?date=${day}`} aria-label={`${d.format('dddd, MMMM D')}: ${count(n, 'visit')}`}><small>{d.format('ddd')}</small><b>{d.format('D')}</b><span className="hm-strip-dots" aria-hidden="true">{Array.from({ length: Math.min(n, 4) }, (_, i) => <i key={i} />)}</span></Link></li>
        ); })}
      </ol>
      <ul className="hm-lines l-list l-grid l-one">
        {days.map((d) => {
          const list = on(d); const day = d.format('YYYY-MM-DD'); if (!list.length) return null;
          return (
            <li key={day} className="hm-week-day">
              <strong>{d.format('ddd')}</strong>
              <span>{list.slice(0, 3).map((e) => `${zoned(String(e.start_at)).format('h:mm')} ${e.last_name ? (privacy ? initials(e.first_name, e.last_name) : String(e.last_name)) : String(e.title ?? '')}`).join(', ')}{list.length > 3 && ` and ${list.length - 3} more`}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type When = 'late' | 'today' | 'week' | 'later';
const WHEN: Array<{ key: When; label: string }> = [{ key: 'late', label: 'Late' }, { key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'later', label: 'Later' }];
/** What a line says about its kind, after the person. A task says nothing: it is the usual. */
const WORD: Record<Key, string | null> = { tasks: null, clocks: 'Deadline', acknowledge: 'New assignment', responses: 'Member response', noContact: null, contacts: null, consents: null, authorizations: null, proxies: 'Representative access', missed: 'Missed visit', gaps: 'Care gap' };
/** A line without a person carries the sign of its kind of work, so that a note, a message and a claim are told apart before they are read. */
const SIGN: Record<Key, IconName> = { tasks: 'tasks', clocks: 'clock', acknowledge: 'referrals', responses: 'reply', noContact: 'phone', contacts: 'phone', consents: 'signature', authorizations: 'shield', proxies: 'person', missed: 'calendar', gaps: 'vitals' };
const LINE_SIGN: Array<[RegExp, IconName]> = [[/^q:/, 'billing'], [/^claims/, 'billing'], [/^(rx|med)_/, 'pill'], [/^(notes|cosign|visits)$/, 'note'], [/^(orders_sign|sign)$/, 'signature'], [/^results$/, 'vitals'], [/^stays$/, 'visit'], [/^messages$/, 'chat'], [/^(booking|time_off)$/, 'calendar'], [/^(approvals|reviews)$/, 'check'], [/^filing$/, 'file'], [/^(funders|grants_ending|contracts|agreements)$/, 'bank'], [/^reports/, 'reports'], [/^(opportunities|new_leads)$/, 'partners'], [/^(emergency|restricted|tag_)/, 'lock'], [/privacy_incident/, 'shield'], [/records_request/, 'documents'], [/grievance/, 'hand'], [/incident_report/, 'warning']];
const lineSign = (key: string): IconName => LINE_SIGN.find(([test]) => test.test(key))?.[1] ?? 'list';
type Kind = 'all' | 'tasks' | 'deadlines' | 'contact' | 'ending' | 'other';
const KIND: Record<Key, Kind> = { tasks: 'tasks', clocks: 'deadlines', acknowledge: 'other', responses: 'other', noContact: 'contact', contacts: 'contact', missed: 'contact', consents: 'ending', authorizations: 'ending', proxies: 'ending', gaps: 'other' };
const KINDS: Array<{ key: Kind; label: string }> = [{ key: 'all', label: 'All' }, { key: 'tasks', label: 'Tasks' }, { key: 'deadlines', label: 'Deadlines' }, { key: 'contact', label: 'Contact' }, { key: 'ending', label: 'Ending soon' }, { key: 'other', label: 'Other' }];
interface Line { key: string; label: string; count: number; late: number; to: string; about?: string }

/** Kinds of work that have a list of their own, one line each. A biller's are the billing work queues; a queue's late items are the ones past their day. */
/** A list that could not be asked for is said to be missing, never read as empty. */
function useLines(): { lines: Line[]; failed: boolean; loading: boolean; retry: () => void } {
  const { meta, can } = useMeta(); const biller = (meta.role.based_on ?? meta.role.key) === 'billing_specialist' && (can('claim.view') || can('service_line.view'));
  const waiting = useQuery({ queryKey: ['home', 'waiting'], queryFn: () => ask<{ lines: Line[] }>('get_waiting_work', {}), refetchInterval: 120_000 });
  const queues = useQuery({ queryKey: ['home', 'billing-queues'], queryFn: () => api<{ queues: Array<{ key: string; label: string; count: number; overdue: number }> }>('/api/billing/work-queues'), enabled: biller, refetchInterval: 120_000 });
  const billing = (queues.data?.queues ?? []).map((q) => ({ key: `q:${q.key}`, label: q.label, count: q.count, late: q.overdue, to: QUEUE_LINKS[q.key] ?? '/billing' }));
  const retry = () => { void waiting.refetch(); if (biller) void queues.refetch(); };
  return { lines: [...(waiting.data?.lines ?? []), ...billing].filter((l) => l.count > 0), failed: Boolean(waiting.error || queues.error), loading: waiting.isLoading || queues.isLoading, retry };
}

const useGaps = () => {
  const { can } = useMeta();
  // Care gaps are worked out from the whole chart, so they are asked for by themselves and less often than the rest.
  return useQuery({ queryKey: ['home', 'care-gaps'], queryFn: () => act<{ gaps: Row[] }>('list_caseload_care_gaps', {}), enabled: can('member.view'), staleTime: 15 * 60_000 });
};

/** What the list is made of and could not be read, or is still being read. While either is so, Home gives no number and never says that nothing waits (R-408). */
export function useUnread(): { failed: boolean; loading: boolean; retry: () => void } {
  const lines = useLines(); const gaps = useGaps(); const drafts = useDrafts();
  return {
    failed: lines.failed || Boolean(gaps.error) || Boolean(drafts.error),
    loading: lines.loading || gaps.isLoading || drafts.isLoading,
    retry: () => { lines.retry(); if (gaps.error) void gaps.refetch(); if (drafts.error) void drafts.refetch(); },
  };
}

/** Every piece of work of the list with the day it belongs to: one source for the list, its counts and the first sentence of Home. */
function waitingOf(w: Work, gapRows: Row[], privacy: boolean) {
  const today = w.today; const monthEnd = dayjs(w.monthStart).endOf('month').format('YYYY-MM-DD'); const weekEnd = dayjs(today).add(7, 'day').format('YYYY-MM-DD');
  // An agency with our own assessment has one list of whom to contact, by the contact tier that was signed: it holds everybody of the other list, so only one of them stands here.
  const items = (key: Key): Item[] => (key === 'noContact' && w.sections.contacts ? [] : key === 'gaps' ? gapRows : (w.sections[key] ?? []).filter((r) => !isSafety(r))).map((r) => {
    const who = name(r, privacy);
    switch (key) {
      case 'tasks': return { key: `t:${r.id}`, section: key, title: String(r.subject), who, when: String(r.due_date), tone: String(r.due_date) < today ? 'bad' : null, tag: null, row: r };
      case 'clocks': return { key: `c:${r.id}`, section: key, title: String(r.title), who, when: String(r.due_date), sub: `Deadline · ${r.confirmed ? LABELS[String(r.label)] ?? String(r.label ?? '') : 'Not confirmed'}`, tone: String(r.due_date) < today ? 'bad' : 'warn', tag: null, row: r };
      case 'acknowledge': return { key: `a:${r.id}`, section: key, title: `Acknowledge ${r.origin === 'plan_assignment_file' ? 'plan assignment' : 'referral'} ${String(r.number)}`, who, when: r.acknowledge_by ? String(r.acknowledge_by) : null, tone: r.acknowledge_by && String(r.acknowledge_by) < today ? 'bad' : null, tag: null, row: r };
      case 'responses': return { key: `r:${r.id}`, section: key, title: `Verify ${String(r.title)}`, who, when: null, tone: null, tag: null, row: r };
      case 'noContact': {
        // Why the case is listed, in the order of the server's rule: the contact its acuity asks for is late, nobody reached the member yet, an outreach attempt is due, or the month has no signed contact.
        const days = Number(r.contact_overdue_days); const last = r.last_contact_on ? dayjs(String(r.last_contact_on)).format('MMM D') : null;
        // A member who was reached this month and has no signed note of it does not need a contact: the work is the note. Somebody never reached says so once, at the end of the line.
        const sign = !(days > 0) && Boolean(last) && r.stage !== 'outreach';
        const why = days > 0 ? (last ? `Last contact ${last}` : undefined) : !last ? undefined : r.stage === 'outreach' ? `Last reached ${last}` : `Reached ${last}, the note is not signed`;
        return { key: `n:${r.episode_id}`, section: key, title: sign ? (who ? `Sign the contact note for ${who}` : 'Sign the contact note') : who ? `${r.stage === 'outreach' ? 'Reach' : 'Contact'} ${who}` : 'Contact the member', who, sub: why, when: days > 0 || !last ? null : r.stage === 'outreach' ? (r.next_attempt_on ? String(r.next_attempt_on) : null) : monthEnd, tone: days > 0 || !last ? 'bad' : null, tag: days > 0 ? `${count(days, 'day')} late` : !last ? 'Not reached yet' : null, row: r };
      }
      case 'contacts': {
        const late = Number(r.days_late); const due = String(r.due_on); const enrolled = r.stage !== 'outreach'; const last = r.last_contact_on ? String(r.last_contact_on) : null;
        // Reached this month without a signed note of it: the work is the note, by the end of the month.
        const sign = enrolled && !late && due > today && Boolean(r.none_this_month) && last !== null && last >= w.monthStart;
        return { key: `n:${r.episode_id}`, section: key, title: sign ? (who ? `Sign the contact note for ${who}` : 'Sign the contact note') : who ? `${enrolled ? 'Contact' : 'Reach'} ${who}` : 'Contact the member', who,
          sub: sign ? `Reached ${dayjs(last).format('MMM D')}, the note is not signed` : String(r.why), when: enrolled && r.none_this_month && due > monthEnd ? monthEnd : due, tone: late > 0 ? 'bad' : null, tag: late > 0 ? `${count(late, 'day')} late` : null, row: r };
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
  /** How many lines these pieces are on the page: the same work of several members, or several pieces of one member, are one line. */
  return { all, whenOf, today };
}

/** How many lines of the list are late: Home says it once, in its first sentence. */
export function useLate(): number | null {
  const work = useMyWork(); const { lines } = useLines(); const unread = useUnread(); const gaps = useGaps(); const w = work.data; if (!w || unread.failed || unread.loading) return null;
  const { all, whenOf } = waitingOf(w, gaps.data?.gaps ?? [], false);
  // One unit everywhere: a piece of work. A line that stands for nine members counts nine, in the greeting, in the group and in a supervisor's table.
  return all.filter((i) => whenOf(i) === 'late').length + lines.reduce((n, l) => n + l.late, 0);
}

/** Of what is late, how many are tasks: the greeting says both, because a table of staff beside it counts only tasks. */
export function useLateTasks(): number {
  const work = useMyWork(); const gaps = useGaps(); const w = work.data; if (!w) return 0;
  const { all, whenOf } = waitingOf(w, gaps.data?.gaps ?? [], false);
  return all.filter((i) => i.section === 'tasks' && whenOf(i) === 'late').length;
}

/** Whether the list has nothing at all to say, so that Home says it in its first sentence and shows no empty part. */
export function useNothingWaiting(): boolean {
  const work = useMyWork(); const { lines } = useLines(); const unread = useUnread(); const gaps = useGaps(); const drafts = useDrafts(); const { can } = useMeta();
  if (!work.data || unread.failed || unread.loading || (can('member.view') && !gaps.data)) return false;
  return !lines.length && !gaps.data?.gaps.length && !drafts.data?.drafts.length && Object.values(work.data.sections).every((rows) => !rows.length);
}

/** How many lines Home's list has to show, so that what stands beside it is as long as the list. */
export function useWaitingLines(): number {
  const work = useMyWork(); const { lines } = useLines(); const gaps = useGaps(); const drafts = useDrafts(); const [privacy] = usePrivacy();
  return (work.data ? bundle(waitingOf(work.data, gaps.data?.gaps ?? [], privacy).all).length : 0) + lines.length + (drafts.data?.drafts.length ?? 0);
}

export function MyWork({ room = 5 }: { /** How many lines Home names: more of them beside a tall card. */ room?: number } = {}) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [privacy] = usePrivacy(); const drafts = useDrafts().data?.drafts ?? [];
  const { option, can } = useMeta();
  /** How to reach this member, as far as it is recorded. */
  const reach = (r: Row) => [r.spoken_language && r.spoken_language !== 'english' ? option('language', String(r.spoken_language))?.label : null, r.interpreter_needed ? 'interpreter' : null,
    r.preferred_contact ? `best by ${option('contact_method', String(r.preferred_contact))?.label.toLowerCase()}` : null, r.best_time ? String(r.best_time) : null].filter(Boolean).join(', ');
  const [params] = useSearchParams(); const everything = params.get('waiting') === 'all';
  const [openKey, setOpenKey] = useState<string | null>(null); const [bundleKey, setBundleKey] = useState<string | null>(null); const [more, setMore] = useState<When[]>([]); const [kind, setKind] = useState<Kind>('all');
  const gaps = useGaps();
  // Work that has a list of its own somewhere (notes to sign, approvals) is one line here with its number, never a second list on this page.
  const { lines, loading } = useLines(); const unread = useUnread(); const { failed } = unread;
  const work = useMyWork();
  // Until the counts are in, a shorter list would read as the whole of it.
  if (work.isPending || loading) return <Panel title="Waiting for you"><Skeleton active paragraph={{ rows: 8 }} title={false} /></Panel>;
  if (work.error || !work.data) return <Panel title="Waiting for you"><Alert type="error" showIcon title="Your work could not be loaded." action={<Button size="small" onClick={() => void work.refetch()}>Retry</Button>} /></Panel>;
  const w = work.data;
  const { all, whenOf, today } = waitingOf(w, gaps.data?.gaps ?? [], privacy); const piecesOf = (ls: Line[]) => ls.reduce((n, l) => n + l.count, 0);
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
  const caseLink = (i: Item) => (i.section === 'acknowledge' ? `/o/referral/${String(i.row.id)}` : memberOf(i) ? `/o/member/${memberOf(i)}` : i.row.episode_id ? `/o/episode/${String(i.row.episode_id)}` : null);
  const shown = all.filter((i) => kind === 'all' || KIND[i.section] === kind); const kinds = KINDS.filter((k) => k.key === 'all' || all.some((i) => KIND[i.section] === k.key) || (k.key === 'other' && lines.length > 0));
  const FIRST: Record<When, number> = { late: 8, today: 8, week: 5, later: 3 };
  /** The attempts so far and how to reach the member. A member who is enrolled and was reached before has no attempts to name. */
  const known = (i: Item) => {
    const r = i.section === 'contacts' ? w.sections.noContact.find((c) => c.episode_id === i.row.episode_id) : i.row;
    const tried = r && (i.section === 'noContact' || i.row.stage === 'outreach' || r.attempts_by_method) ? [r.attempts_by_method ? `Attempts: ${String(r.attempts_by_method)}` : 'No attempts yet', r.engagement_status ? option('engagement_status', String(r.engagement_status))?.label : null, r.next_attempt_on ? `next attempt ${dayjs(String(r.next_attempt_on)).format('MMM D')}` : null] : [];
    return [...tried, reach(i.row)].filter(Boolean).join(' · ');
  };
  /** A note of a contact that is about a goal starts from that goal. */
  const noteFor = (i: Item) => `/notes/new?member=${memberOf(i)}${i.row.goal_id ? `&episode=${String(i.row.episode_id)}&goal=${String(i.row.goal_id)}` : ''}`;
  const details = (i: Item) => (
    <div className="mw-details">
      {i.section === 'contacts' && i.row.goal && !privacy && <span>Goal: <b>{String(i.row.goal)}</b></span>}
      {(i.section === 'noContact' || i.section === 'contacts') && known(i) && <span>{known(i)}</span>}
      {i.section === 'clocks' && <span>{String(i.row.clock ?? '')}{i.row.confirmed ? '' : '. Not confirmed.'}</span>}
      <div className="mw-do">
        {i.section === 'acknowledge' && <Button type="primary" onClick={() => void acknowledge(i)}>Acknowledge</Button>}
        {i.section === 'tasks' && <Button icon={<Icon name="check" />} onClick={() => void complete(i)}>Complete</Button>}
        {i.section === 'clocks' && i.row.task_id && <Button onClick={() => navigate(`/tasks?task=${String(i.row.task_id)}`)}>Open step</Button>}
        {memberOf(i) && <Button icon={<Icon name="phone" />} onClick={() => navigate(`/o/member/${memberOf(i)}?contact=1`)}>Log contact</Button>}
        {memberOf(i) && <Button icon={<Icon name="note" />} onClick={() => navigate(noteFor(i))}>Write note</Button>}
        {caseLink(i) && <Button onClick={() => navigate(caseLink(i)!)}>{i.section === 'acknowledge' ? 'Open referral' : `Open ${i.who && !privacy ? i.who : 'member'}`}</Button>}
        {i.section === 'tasks' && <WaitButtons taskId={String(i.row.id)} overdue={String(i.row.due_date ?? '') < today} onDone={() => { setOpenKey(null); refresh(); }} />}
      </div>
    </div>
  );
  const item = (i: Item, g: When) => (
              <div key={i.key} className={openKey === i.key ? 'mw-item is-open' : 'mw-item'}>
                <button type="button" aria-expanded={openKey === i.key} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
                  {i.who ? <Face name={i.who} size="small" /> : <span className="mw-sign"><Icon name={SIGN[i.section]} size={16} /></span>}
                  <span className="dy-what"><span>{privacy ? hideName(i.title, i.row.first_name, i.row.last_name, i.row.legal_first) : i.title}</span><small>{[i.title.includes(i.who ?? '\n') ? null : i.who, i.sub ?? WORD[i.section]].filter(Boolean).join(' · ')}</small></span>
                  <span className="dy-date">{date(i, g)}</span>
                  <Icon name={openKey === i.key ? 'up' : 'down'} size={12} />
                </button>
                {openKey === i.key && details(i)}
              </div>
  );
  /** Each member once, however many pieces of the work are theirs. */
  const names = (list: Item[]) => { const all = [...new Set(list.map((i) => i.who))]; return all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : ''); };
  const date = (i: Item, g: When) => (i.tag ? i.tag : !i.when ? null : g === 'today' ? 'Today' : dayjs(i.when).format(g === 'week' ? 'ddd, MMM D' : 'MMM D'));
  // Every count on the page counts lines as they stand: a line that holds several pieces is one.
  const total = all.length + piecesOf(lines) + drafts.length;
  // Home names the few most pressing lines; the whole list is one press away, at an address of its own.
  const parts = WHEN.map((g) => {
    const rows = shown.filter((i) => whenOf(i) === g.key); const own = !everything || kind === 'all' || kind === 'other' ? lines.filter((l) => (l.late > 0 ? 'late' : 'today') === g.key) : [];
    const ready = g.key === 'today' && (!everything || kind === 'all' || kind === 'other') ? drafts : [];
    return { g, rows, own, ready, grouped: bundle(rows) };
  });
  const { sections, most } = pick(parts, everything ? null : room, (p) => (more.includes(p.g.key) ? p.grouped : p.grouped.slice(0, FIRST[p.g.key])));
  const cut = parts.reduce((n, p) => n + p.own.length + p.ready.length + p.grouped.length, 0) > room;
  // Nothing to say is said once, under the greeting.
  if (total === 0 && !failed && !unread.loading) return null;
  return (
    <Panel
      title="Waiting for you" count={failed ? undefined : (!everything || kind === 'all' ? total : shown.length + (kind === 'other' ? piecesOf(lines) + drafts.length : 0)) || undefined} flush
      extra={everything && kinds.length > 2 ? <Segmented size="small" value={kind} onChange={(v) => setKind(v as Kind)} options={kinds.map((k) => ({ value: k.key, label: k.label }))} aria-label="Kind of work" /> : undefined}
    >
      {/* first, so that nobody reads the list as the whole of it */}
      {failed && <div className="mw-pad"><Alert type="error" showIcon title="Some of your lists could not be loaded." action={<Button size="small" onClick={unread.retry}>Try again</Button>} /></div>}
      {sections.map(({ g, own, ready, grouped, few }) => {
        // The figure counts pieces of work, as the greeting does: a line for nine members counts nine. It is the group's whole number; where Home shows
        // only the first lines, a link under the last one says how many more there are and opens the whole list at this group.
        const inLine = (l: Line) => (g.key === 'late' ? l.late : l.count); const inRow = (l: (typeof grouped)[number]) => (isBundle(l) ? l.items.length : 1);
        const n = grouped.reduce((k, l) => k + inRow(l), 0) + own.reduce((k, l) => k + inLine(l), 0) + ready.length;
        const seen = everything ? n : own.slice(0, most[g.key]?.own ?? 0).reduce((k, l) => k + inLine(l), 0) + (most[g.key]?.ready ?? 0) + few.reduce((k, l) => k + inRow(l), 0);
        return (
          <section key={g.key} id={`waiting-${g.key}`} aria-label={g.label} className={`mw-group is-${g.key}`}>
            <h3>{g.label}<Count n={n} tone={g.key === 'late' ? 'late' : undefined} /></h3>
            {(everything ? own : own.slice(0, most[g.key]!.own)).map((l) => <Link key={l.key} to={l.to} className="mw-line"><span className="mw-sign"><Icon name={lineSign(l.key)} size={16} /></span><span className="dy-what"><span>{l.label}</span>{(l.key.startsWith('q:') || (l.late > 0 && l.late < l.count) || Boolean(l.about)) && <small>{[l.about && !privacy ? l.about : null, l.key.startsWith('q:') ? 'Whole agency' : null, l.late > 0 && l.late < l.count ? `${l.late} late` : null].filter(Boolean).join(' · ')}</small>}</span><span className="dy-date">{l.count}</span><Icon name="right" size={12} /></Link>)}
            {(everything ? ready : ready.slice(0, most[g.key]!.ready)).map((d) => <Link key={d.id} to={draftPlace(d)} className="mw-line"><span className="mw-sign ai-spark"><Spark /></span><span className="dy-what"><span>Check the {d.title.charAt(0).toLowerCase() + d.title.slice(1)}</span><small>{[d.member && !privacy ? d.member : null, PROPOSED].filter(Boolean).join(' · ')}</small></span><span className="dy-date">Today</span><Icon name="right" size={12} /></Link>)}
            {few.map((l) => {
              if (!isBundle(l)) return item(l, g.key);
              const at = `${g.key}:${l.key}`; const open = bundleKey === at; const late = l.items.filter((i) => whenOf(i) === 'late').length;
              return (
                <div key={l.key} className={open ? 'mw-item mw-bundle is-open' : 'mw-item mw-bundle'}>
                  <button type="button" aria-expanded={open} onClick={() => setBundleKey(open ? null : at)}>
                    {l.member ? <Face name={l.member} size="small" /> : <span className="mw-sign"><Icon name={SIGN[l.items[0]!.section]} size={16} /></span>}
                    <span className="dy-what"><span>{l.member ?? l.title}</span><small>{l.member ? `${privacy ? hideName(l.title, l.items[0]!.row.first_name, l.items[0]!.row.last_name) : l.title} and ${l.items.length - 1} more` : <>{l.members ? `${l.members} members` : null}<span className="mw-names">{l.members ? ': ' : ''}{names(l.items)}</span></>}</small></span>
                    <span className="dy-date">{late > 1 ? `${late} late` : date(l.items[0]!, g.key)}</span>
                    <Icon name={open ? 'up' : 'down'} size={12} />
                  </button>
                  {open && <div className="mw-pieces">{l.items.map((i) => item(i, g.key))}</div>}
                </div>
              );
            })}
            {/* The last group's rest is what the link at the end of the card opens. */}
            {seen < n && g.key !== sections[sections.length - 1]!.g.key && <Link to={`/?waiting=all#waiting-${g.key}`} className={g.key === 'late' ? 'mw-rest is-late' : 'mw-rest'}>{n - seen} more{g.key === 'late' ? ' late' : ''}</Link>}
            {everything && few.length < grouped.length && <button type="button" className="mw-more" onClick={() => setMore([...more, g.key])}>Show {grouped.length - few.length} more</button>}
          </section>
        );
      })}
      {everything && total > 0 && <StartAt />}
      {total === 0 && !failed && <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 2 }} /></div>}
      {total > 0 && shown.length === 0 && !((kind === 'other' || !everything) && lines.length) && <p className="dy-none mw-pad">Nothing of this kind</p>}
      {everything ? (
        <p className="mw-all"><Link to="/">Only the most pressing</Link>{can('task.view') && <> · <Link to="/tasks">All tasks</Link></>}</p>
      ) : (cut && total > 0 ? <p className="mw-all"><Link to="/?waiting=all">{failed ? 'All that loaded' : `All ${total}`}</Link></p> : total > 0 && can('task.view') && <p className="mw-all"><Link to="/tasks">All tasks</Link></p>)}
    </Panel>
  );
}
