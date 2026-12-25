// What waits for a care manager, clinician or intake coordinator, as one list (research appendix A, CM-S01 and CM-100; requirements TASK-221 to TASK-232).
// Precedent: Linear's My issues and Things' Today: one list in the order of time (Late, Today, This week, Later), the kind of work as a quiet word and a filter,
// never a page per kind. A line opens in place with what CM-S01 names (open the person, complete, log a contact, write a note, wait with a reason).
import { useUndo } from '../lib/undo';
import { isSafety } from '../modules/tasks/taskUtils';
import { draftPlace, PROPOSED, useDrafts } from '../modules/ai/Drafts';
import { Spark } from '../modules/assistant/Panel';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Segmented, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Icon, type IconName } from '../ui/Icon';
import { useSize } from '../ui/size';
import { Count, Panel } from '../ui/Page';
import { Face } from '../ui/Face';
import { act as ask } from '../modules/cards/data';
import { count } from '../modules/eligibility/shared';
import { TaskWait } from '../modules/tasks/TaskWait';
import { QUEUE_LINKS } from '../modules/billing/queue-links';
import '../styles/home.css';
import { zoned } from '../lib/format';
import { hideName, initials, usePrivacy } from '../lib/privacy';
import { bundle, isBundle } from './work-bundles';

type Row = Record<string, string | null | boolean | number>;
interface Work {
  today: string; monthStart: string; weekStart: string; caseload: number; backup: number; led_ids: string[]; backup_ids: string[];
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

/** The groups that show: all of them, or only the first `room` lines in the order of time. */
function pick<P extends { g: { key: When }; own: unknown[]; ready: unknown[]; grouped: B[] }, B>(parts: P[], room: number | null, shownOf: (p: P) => B[], cutOwn: boolean) {
  const most: Partial<Record<When, { own: number; ready: number }>> = {}; const sections: Array<P & { few: B[] }> = []; let left = room ?? 0;
  for (const p of parts) {
    if (room === null) { if (p.own.length || p.ready.length || p.grouped.length) sections.push({ ...p, few: shownOf(p) }); continue; }
    // In Late the dated lines come first and have the room first; a line that stands for a list has no day and follows.
    if (p.g.key === 'late' && cutOwn) {
      // Late never takes a phone's last line while something else waits too.
      const keep = parts.some((x) => x !== p && (x.own.length || x.ready.length || x.grouped.length)) ? 1 : 0; const few = shownOf(p).slice(0, left - keep); left -= few.length; const own = Math.min(left - keep, p.own.length); left -= own; most[p.g.key] = { own, ready: 0 }; if (own || few.length) sections.push({ ...p, few }); continue; }
    /* at a desk a line that stands for a list is never left out */ const own = cutOwn ? Math.min(left, p.own.length) : p.own.length; left = Math.max(0, left - own); const ready = Math.min(left, p.ready.length); left -= ready; const few = p.grouped.slice(0, left); left -= few.length;
    most[p.g.key] = { own, ready }; if (own || ready || few.length) sections.push({ ...p, few });
  }
  return { sections, most };
}

/** The person's week beside today's schedule: a line for each day with a visit. */
export function MyWeek() {
  const work = useMyWork(); const [privacy] = usePrivacy(); const w = work.data; if (!w) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  // Days without a visit are left out, so the list says what is coming and no more.
  // From today on: five working days, and a weekend day only when something is booked on it.
  const days: Array<dayjs.Dayjs> = [];
  for (let n = 0, working = 0; n < 9 && working < 5; n += 1) { const d = dayjs(w.today).add(n, 'day'); if (d.day() % 6) { working += 1; days.push(d); } else if (w.week.some((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD'))) days.push(d); }
  if (!days.some((d) => w.week.some((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD')))) return <p className="dy-none">Nothing booked</p>;
  return (
    <ul className="hm-lines">
      {days.map((d) => {
        const list = w.week.filter((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') === d.format('YYYY-MM-DD')); const day = d.format('YYYY-MM-DD'); if (!list.length) return null;
        return (
          <li key={day} className={day === w.today ? 'mw-day is-today' : 'mw-day'}>
            <Link to={`/calendar?date=${day}`}>{d.format('ddd D')}</Link>
            <span>{list.slice(0, 3).map((e) => `${zoned(String(e.start_at)).format('h:mm')} ${e.last_name ? (privacy ? initials(e.first_name, e.last_name) : String(e.last_name)) : String(e.title ?? '')}`).join(', ')}{list.length > 3 && ` and ${list.length - 3} more`}</span>
          </li>
        );
      })}
    </ul>
  );
}

type When = 'late' | 'today' | 'open' | 'week' | 'later';
const WHEN: Array<{ key: When; label: string }> = [{ key: 'late', label: 'Late' }, { key: 'today', label: 'Today' }, /* queues and work without a day */ { key: 'open', label: 'Open work' }, { key: 'week', label: 'This week' }, { key: 'later', label: 'Later' }];
/** What a line says about its kind, after the person. A task says nothing: it is the usual. */
const WORD: Record<Key, string | null> = { tasks: null, clocks: 'Deadline', acknowledge: 'New assignment', responses: 'Member response', noContact: null, consents: null, authorizations: null, proxies: 'Representative access', missed: 'Missed visit', gaps: 'Care gap' };
type Kind = 'all' | 'tasks' | 'deadlines' | 'contact' | 'ending' | 'other';
const KIND: Record<Key, Kind> = { tasks: 'tasks', clocks: 'deadlines', acknowledge: 'other', responses: 'other', noContact: 'contact', missed: 'contact', consents: 'ending', authorizations: 'ending', proxies: 'ending', gaps: 'other' };
const KINDS: Array<{ key: Kind; label: string }> = [{ key: 'all', label: 'All' }, { key: 'tasks', label: 'Tasks' }, { key: 'deadlines', label: 'Deadlines' }, { key: 'contact', label: 'Contact' }, { key: 'ending', label: 'Ending soon' }, { key: 'other', label: 'Other' }];
interface Line { key: string; label: string; count: number; late: number; to: string }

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

/** How many lines of the list are late: Home says it once, in its first sentence. */
/** Whether one piece of work is late: the one rule of the list under “Late” and of the number in the greeting. */
const LATE_BY: Partial<Record<Key, string>> = { tasks: 'due_date', clocks: 'due_date', acknowledge: 'acknowledge_by', consents: 'expires_on', authorizations: 'end_date', proxies: 'expires_on' };
const isLate = (key: Key, r: Row, today: string) => {
  const before = (field: string) => Boolean(r[field]) && String(r[field]) < today;
  if (key === 'noContact') return Number(r.contact_overdue_days) > 0 || !r.last_contact_on || (r.stage === 'outreach' && before('next_attempt_on'));
  return Boolean(LATE_BY[key]) && before(LATE_BY[key]!);
};

/** What is late, by what it is: the greeting says each part, so that it is never read as the number of late tasks alone. */
export function useLate(): { total: number; words: string; short: string } | null {
  const work = useMyWork(); const { lines } = useLines(); const unread = useUnread(); const w = work.data; if (!w || unread.failed || unread.loading) return null;
  const late = (key: Key) => (w.sections[key] ?? []).filter((r) => !isSafety(r) && isLate(key, r, w.today)).length;
  const tasks = late('tasks'); const deadlines = late('clocks'); const contacts = late('noContact');
  const other = late('acknowledge') + late('consents') + late('authorizations') + late('proxies') + lines.reduce((n, l) => n + Math.min(l.late, l.count), 0);
  const parts: Array<[number, string, string]> = [[tasks, 'task', 'tasks'], [contacts, 'contact', 'contacts'], [deadlines, 'deadline', 'deadlines'], [other, 'other', 'others']];
  const some = parts.filter(([n]) => n > 0); const total = tasks + deadlines + contacts + other;
  const said = some.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  const words = total === 0 ? 'Nothing is late.'
    : some.length > 1 ? `${total} things are late: ${said.slice(0, -1).join(', ')} and ${said.at(-1)}.`
      : some[0]![1] === 'other' ? (total === 1 ? '1 thing is late.' : `${total} things are late.`) : `${said[0]} ${total === 1 ? 'is' : 'are'} late.`;
  // The phone's short form calls them by the same word.
  const short = some.length === 1 && some[0]![1] !== 'other' ? `${said[0]} ${total === 1 ? 'is' : 'are'} late` : `${total} ${total === 1 ? 'thing is' : 'things are'} late`;
  return { total, words, short };
}

/** Whether the list has nothing at all to say, so that Home says it in its first sentence and shows no empty part. */
export function useNothingWaiting(): boolean {
  const work = useMyWork(); const { lines } = useLines(); const unread = useUnread(); const gaps = useGaps(); const drafts = useDrafts(); const { can } = useMeta();
  if (!work.data || unread.failed || unread.loading || (can('member.view') && !gaps.data)) return false;
  return !lines.length && !gaps.data?.gaps.length && !drafts.data?.drafts.length && Object.values(work.data.sections).every((rows) => !rows.length);
}

/** The kinds of record whose tasks carry a number, by its first letters (api/src/objects/compliance.ts). */
const NUMBERED: Record<string, string> = { GRV: 'grievance', IR: 'incident report', PI: 'privacy incident', RR: 'records request', CA: 'corrective action', CAP: 'corrective action plan', AU: 'chart audit', POL: 'policy', LH: 'legal hold', AR: 'access review' };

/** A record's number is not part of the sentence: it stands on the second line. Where the number was the only noun, the kind of record takes its place. */
const apart = (title: string) => {
  const found = /\s+([A-Z]{1,4})-\d{3,}\b/.exec(title); if (!found) return { words: title, number: null };
  const noun = NUMBERED[found[1]!];
  return { words: title.replace(found[0], noun && !title.toLowerCase().includes(noun.split(' ').at(-1)!) ? ` ${noun}` : ''), number: found[0].trim() };
};

/** The sign of a line that has no face, by what it is about. */
const signOf = (i: Item): IconName => (({ records_request: 'file', privacy_incident: 'shield', grievance: 'chat', compliance_duty: 'flag' } as Record<string, IconName>)[String(i.row.kind)] ?? (i.section === 'clocks' ? 'late' : 'tasks'));
const signAt = (to: string): IconName => (to.startsWith('/billing') ? 'billing' : to.startsWith('/compliance') ? 'shield' : to.startsWith('/notes') ? 'note' : 'list');

const REST: Record<When, string> = { late: 'late', today: 'today', open: 'open', week: 'this week', later: 'later' };

export function MyWork() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [privacy] = usePrivacy(); const drafts = useDrafts().data?.drafts ?? [];
  const { option, can } = useMeta();
  /** How to reach this member, as far as it is recorded. */
  const reach = (r: Row) => [r.spoken_language && r.spoken_language !== 'english' ? option('language', String(r.spoken_language))?.label : null, r.interpreter_needed ? 'interpreter' : null,
    r.preferred_contact ? `best by ${option('contact_method', String(r.preferred_contact))?.label.toLowerCase()}` : null, r.best_time ? String(r.best_time) : null].filter(Boolean).join(', ');
  const [params] = useSearchParams(); const only = WHEN.find((g) => g.key === params.get('waiting')); const onlyLate = only?.key === 'late'; const everything = Boolean(only) || params.get('waiting') === 'all'; const phone = useSize() === 'phone';
  // Whoever pressed the late count lands on the list of exactly those.
  const place = useRef<HTMLDivElement>(null); const landed = useRef(false);
  useEffect(() => { if (only && !landed.current && place.current) { landed.current = true; place.current.scrollIntoView({ block: 'start' }); } });
  const [openKey, setOpenKey] = useState<string | null>(null); const [bundleKey, setBundleKey] = useState<string | null>(null); const [more, setMore] = useState<When[]>([]); const [kind, setKind] = useState<Kind>('all');
  const gaps = useGaps(); const late = useLate();
  // Work that has a list of its own somewhere (notes to sign, approvals) is one line here with its number, never a second list on this page.
  const { lines, loading } = useLines(); const unread = useUnread(); const { failed } = unread;
  const work = useMyWork(); const undo = useUndo();
  // Until the counts are in, a shorter list would read as the whole of it.
  if (work.isPending || loading) return <Panel title="Waiting for you"><Skeleton active paragraph={{ rows: 8 }} title={false} /></Panel>;
  if (work.error || !work.data) return <Panel title="Waiting for you"><Alert type="error" showIcon title="Your work could not be loaded." action={<Button size="small" onClick={() => void work.refetch()}>Retry</Button>} /></Panel>;
  const w = work.data;
  const today = w.today; const monthEnd = dayjs(w.monthStart).endOf('month').format('YYYY-MM-DD'); const weekEnd = dayjs(today).add(7, 'day').format('YYYY-MM-DD');
  const items = (key: Key): Item[] => (key === 'gaps' ? gaps.data?.gaps ?? [] : (w.sections[key] ?? []).filter((r) => !isSafety(r))).map((r) => {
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
  const whenOf = (i: Item): When => (isLate(i.section, i.row, today) ? 'late' : i.when ? (i.when === today ? 'today' : i.when <= weekEnd ? 'week' : 'later') : i.section === 'gaps' ? 'later' : 'open');
  const refresh = () => void work.refetch();

  const complete = async (i: Item) => {
    const before = String(i.row.status ?? 'open'); const put = (status: string) => api(`/api/o/task/${String(i.row.id)}`, { method: 'PATCH', json: { status } });
    try { await put('done'); undo('Completed.', () => put(before).then(refresh), 'Open again'); setOpenKey(null); refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not complete.'); }
  };
  const memberOf = (i: Item) => (i.row.member_id ? String(i.row.member_id) : null);
  const caseLink = (i: Item) => (i.section === 'acknowledge' ? `/o/referral/${String(i.row.id)}` : memberOf(i) ? `/o/member/${memberOf(i)}` : i.row.episode_id ? `/o/episode/${String(i.row.episode_id)}` : null);
  const shown = all.filter((i) => kind === 'all' || KIND[i.section] === kind); const kinds = KINDS.filter((k) => k.key === 'all' || all.some((i) => KIND[i.section] === k.key) || (k.key === 'other' && lines.length > 0));
  const chosen = kinds.find((k) => k.key === kind);
  const fitted = !phone || kinds.length <= 5 ? kinds : kinds.slice(0, 4).includes(chosen!) ? kinds.slice(0, 4) : [...kinds.slice(0, 3), chosen!];
  const FIRST: Record<When, number> = { late: 8, today: 8, open: 8, week: 5, later: 3 };
  const MOST = 5;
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
  const item = (i: Item, g: When) => (
              <div key={i.key} className={openKey === i.key ? 'mw-item is-open' : 'mw-item'}>
                <button type="button" aria-expanded={openKey === i.key} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
                  {i.who ? <Face name={i.who} size="small" /> : <span className="mw-sign"><Icon name={signOf(i)} size={16} /></span>}
                  <span className="dy-what"><span>{apart(privacy ? hideName(i.title, i.row.first_name, i.row.last_name, i.row.named, i.row.legal_first) : i.title).words}</span><small>{[i.title.includes(i.who ?? '\n') ? null : i.who, apart(i.title).number, i.sub ?? WORD[i.section]].filter(Boolean).join(' · ')}</small></span>
                  <span className="dy-date">{date(i, g)}</span>
                  <Icon name={openKey === i.key ? 'up' : 'down'} size={12} />
                </button>
                {openKey === i.key && details(i)}
              </div>
  );
  /** Each member once, however many pieces of the work are theirs. */
  const names = (list: Item[]) => { const all = [...new Set(list.map((i) => i.who))]; return all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : ''); };
  const date = (i: Item, g: When) => (i.tag ? i.tag : !i.when ? null : g === 'today' ? 'Today' : dayjs(i.when).format(g === 'week' ? 'ddd, MMM D' : 'MMM D'));
  const inLists = lines.reduce((n, l) => n + l.count, 0); const total = all.length + inLists + drafts.length;
  // Home names the few most pressing lines; the whole list is one press away, at an address of its own.
  const parts = WHEN.filter((g) => !only || g.key === only.key).map((g) => {
    const rows = shown.filter((i) => whenOf(i) === g.key); const own = kind === 'all' || kind === 'other' || only ? lines.flatMap((l) => { const late = Math.min(l.late, l.count); const n = g.key === 'late' ? late : g.key === 'open' ? l.count - late : 0; return n > 0 ? [{ ...l, n }] : []; }) : [];
    const ready = g.key === 'open' && (kind === 'all' || kind === 'other') ? drafts : [];
    if (g.key === 'late') rows.sort((a, b) => (a.when ?? '9999').localeCompare(b.when ?? '9999'));
    return { g, rows, own, ready, grouped: bundle(rows) };
  });
  // A phone shows five lines in all; where one more would be the last, it is shown too.
  const lineCount = parts.reduce((n, p) => n + p.own.length + p.ready.length + p.grouped.length, 0);
  const { sections, most } = pick(parts, everything ? null : phone && lineCount === MOST + 1 ? MOST + 1 : MOST, (p) => (only || more.includes(p.g.key) ? p.grouped : p.grouped.slice(0, FIRST[p.g.key])), phone);
  // A group that would leave out one line shows it instead of counting it.
  // At a desk a group never leaves out just one line: it shows it while that makes five at most, else it leaves out two.
  const shownSections = sections.map((x) => (phone || x.grouped.length - x.few.length !== 1 ? x
    : { ...x, few: (most[x.g.key]?.own ?? 0) + (most[x.g.key]?.ready ?? 0) + x.grouped.length <= MOST ? x.grouped : x.few.slice(0, -1) }));
  const cut = parts.reduce((n, p) => n + p.own.length + p.ready.length + p.grouped.length, 0) > MOST;
  // Nothing to say is said once, under the greeting.
  if (total === 0 && !failed && !unread.loading) return null;
  return (
    <div ref={place} className="mw-place">
    <Panel
      title={only ? only.label : 'Waiting for you'} count={failed ? undefined : (only ? parts.reduce((n, p) => n + p.rows.length + p.own.reduce((m, l) => m + l.n, 0) + p.ready.length, 0) : kind === 'all' ? total : shown.length + (kind === 'other' ? inLists : 0)) || undefined} flush
      extra={!only && kinds.length > 2 ? (
        // A phone shows whole words only: what does not fit stands under “…”.
        <>
          <Segmented size="small" value={kind} onChange={(v) => setKind(v as Kind)} options={fitted.map((k) => ({ value: k.key, label: k.label }))} aria-label="Kind of work" />
          {kinds.length > fitted.length && <Dropdown trigger={['click']} menu={{ items: kinds.filter((k) => !fitted.includes(k)).map((k) => ({ key: k.key, label: k.label })), onClick: ({ key }) => setKind(key as Kind) }}><Button type="text" shape="circle" icon={<Icon name="more" />} aria-label="More kinds of work" /></Dropdown>}
        </>
      ) : undefined}
    >
      {/* first, so that nobody reads the list as the whole of it */}
      {onlyLate && late && <p className="hm-kinds">{late.words}</p>}
      {failed && <div className="mw-pad"><Alert type="error" showIcon title="Some of your lists could not be loaded." action={<Button size="small" onClick={unread.retry}>Try again</Button>} /></div>}
      {shownSections.map(({ g, rows, own, ready, grouped, few }) => {
        return (
          <section key={g.key} aria-label={g.label} className={`mw-group is-${g.key}`}>
            {!only && <h3>{g.label}<Count n={rows.length + own.reduce((n, l) => n + l.n, 0) + ready.length} tone={g.key === 'late' ? 'late' : undefined} /></h3>}
            {g.key !== 'late' && (everything ? own : own.slice(0, most[g.key]!.own)).map((l) => <Link key={l.key} to={l.to} className="mw-line"><span className="mw-sign"><Icon name={signAt(l.to)} size={16} /></span><span className="dy-what"><span>{l.label}</span></span><span className="dy-date">{l.n}</span><Icon name="right" size={12} /></Link>)}
            {(everything ? ready : ready.slice(0, most[g.key]!.ready)).map((d) => <Link key={d.id} to={draftPlace(d)} className="mw-line"><span className="mw-sign ai-spark"><Spark /></span><span className="dy-what"><span>Check the {((t) => t.charAt(0).toLowerCase() + t.slice(1))(privacy && d.member ? hideName(d.title, d.member) : d.title)}</span><small>{[d.member && !privacy ? d.member : null, PROPOSED].filter(Boolean).join(' · ')}</small></span><Icon name="right" size={12} /></Link>)}
            {few.map((l) => {
              if (!isBundle(l)) return item(l, g.key);
              const at = `${g.key}:${l.key}`; const open = bundleKey === at; const late = l.items.filter((i) => whenOf(i) === 'late').length;
              return (
                <div key={l.key} className={open ? 'mw-item mw-bundle is-open' : 'mw-item mw-bundle'}>
                  <button type="button" aria-expanded={open} onClick={() => setBundleKey(open ? null : at)}>
                    {l.member ? <Face name={l.member} size="small" /> : <span className="mw-sign"><Icon name={l.members ? 'members' : signOf(l.items[0]!)} size={16} /></span>}
                    <span className="dy-what"><span>{l.member ?? (privacy ? hideName(l.title, ...l.items.flatMap((i) => [i.row.first_name, i.row.last_name, i.row.named, i.row.legal_first])) : l.title)}</span><small>{l.member ? `${privacy ? hideName(l.title, l.items[0]!.row.first_name, l.items[0]!.row.last_name, l.items[0]!.row.named, l.items[0]!.row.legal_first) : l.title} and ${l.items.length - 1} more` : <>{l.members ? `${l.members} members` : null}<span className="mw-names">{l.members ? ': ' : ''}{names(l.items)}</span></>}</small></span>
                    {/* where every member's piece is late, the heading says so and the count of members is enough */}
                    <span className="dy-date">{(() => { const first = l.items.map((i) => i.when).filter(Boolean).sort()[0]; return first ? date({ ...l.items[0]!, when: first, tag: null }, g.key) : date(l.items[0]!, g.key) ?? (late > 1 ? `${late} late` : null); })()}</span>
                    <Icon name={open ? 'up' : 'down'} size={12} />
                  </button>
                  {open && <div className="mw-pieces">{l.items.map((i) => item(i, g.key))}</div>}
                </div>
              );
            })}
            {g.key === 'late' && (everything ? own : own.slice(0, most[g.key]!.own)).map((l) => <Link key={l.key} to={l.to} className="mw-line"><span className="mw-sign"><Icon name={signAt(l.to)} size={16} /></span><span className="dy-what"><span>{l.label}</span></span><span className="dy-date">{l.n}</span><Icon name="right" size={12} /></Link>)}
            {/* a shortened group says how many it leaves out, and opens them */}
            {!everything && !phone && (() => {
              const listed = few.reduce((n, l) => n + (isBundle(l) ? l.items.length : 1), 0) + (everything ? ready.length : Math.min(ready.length, most[g.key]!.ready));
              const hidden = rows.length + ready.length - listed;
              return hidden > 0 && kind === 'all' ? <Link className="mw-rest" to={`/?waiting=${g.key}`}>{hidden} more {REST[g.key]}</Link> : null;
            })()}
            {everything && few.length < grouped.length && <button type="button" className="mw-more" onClick={() => setMore([...more, g.key])}>Show {grouped.length - few.length} more</button>}
          </section>
        );
      })}
      {total === 0 && !failed && <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 2 }} /></div>}
      {total > 0 && shown.length === 0 && !(kind === 'other' && lines.length) && <p className="dy-none mw-pad">Nothing of this kind</p>}
      {everything ? (
        <p className="mw-all"><Link to="/">{only ? 'Everything waiting' : 'Only the most pressing'}</Link>{can('task.view') && <> · <Link to="/tasks">All tasks</Link></>}</p>
      ) : (cut && total > 0 ? <p className="mw-all"><Link to="/?waiting=all">{failed ? 'All that loaded' : `All ${total}`}</Link></p> : total > 0 && can('task.view') && <p className="mw-all"><Link to="/tasks">All tasks</Link></p>)}
    </Panel>
    </div>
  );
}
