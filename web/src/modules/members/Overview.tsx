// The first place of a member says, in this order: is anything wrong (the line of a person in danger stands over it, modules/crisis/CrisisMark.tsx), what is going on and what to do now,
// what is to be done, what happened last, and beside it what to know. Drawn from design/member-pages (Attio's and HubSpot's page of one person on a computer and a phone).
import { useBootstrap } from '../calendar/api';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { conditionName } from '../../lib/condition-names';
import { agencyToday, count, dueWords, formatClock, formatDate, zoned } from '../../lib/format';
import { taskHere, memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { useBeside } from '../../platform/Places';
import { Why } from '../../platform/Why';
import { whole } from '../../ui/whole';
import { Face } from '../../ui/Face';
import { Icon, type IconName } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { VisitPrepared } from '../ai/Drafts';
import { act } from '../cards/data';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { CareGaps } from '../quality/CareGaps';
import { useTaskActions } from '../tasks/TaskRowView';
import { isSafety, oneCallPerDanger, type TaskRow } from '../tasks/taskUtils';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { StickyNotes } from './ChartNotes';
import { signOf, useMemberNotices } from './MemberNotice';
import { useMoneyFacts } from './money-facts';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';
import { Enroll, saidOf, useTopics } from './NextBand';
import { OpenCase } from './OpenCase';
import { usePath } from './places';

interface Cards {
  today: string;
  stay: null | { id: string; type: string; facility: string | null; reason: string | null; admit: string | null; discharge: string | null; nights: number | null; learned: string | null; contact: { done: string | null; due: string | null }; screen: { done: string | null; due: string | null }; visit: { done: string | null; due: string | null } };
  latest: Array<{ kind: 'note' | 'attempt' | 'message' | 'paper'; id: string; at: string; method: string | null; type: string | null; by: string | null; words: string; title: string | null; to: string }>;
  visit: null | { id: string; start_at: string; all_day: boolean; name: string; where: string | null; staff_id: string | null };
  health: null | { conditions: Array<{ name: string; code: string | null }> | null; medicines: { count: number; changed: string | null } | null; result: { name: string; value: string; flag: string; on: string | null } | null };
  contacts: Array<{ id: string; name: string; relationship: string | null; authorized: boolean; phone: string | null }>;
  team: Array<{ id: string; user_id: string | null; name: string | null; role: string | null; organization: string | null; phone: string | null }>;
}

/** The year is said only for a day that is more than six months away. */
const day = (d: string) => (Math.abs(dayjs(d.slice(0, 10)).diff(dayjs(agencyToday()), 'day')) > 183 ? formatDate(d) : formatDate(d).replace(/, \d{4}$/, ''));
/** "Yesterday", "Tomorrow" or the day. */
const when = (d: string, today: string) => { const n = dayjs(d.slice(0, 10)).diff(dayjs(today), 'day'); return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : n === 1 ? 'Tomorrow' : day(d.slice(0, 10)); };

interface Stop { key: string; title: string; short: string; note: string | null; state: 'done' | 'late' | 'now' | 'todo'; to?: string }
/** Where something stands, step by step, from left to right; on a phone one bar to a step, and one line in words under more than four. Once every step is done, one line says so. */
function Way({ label, stops }: { label: string; stops: Stop[] }) {
  const phone = useSize() === 'phone'; const done = stops.filter((s) => s.state === 'done').length;
  if (done === stops.length) return null;
  const at = stops.findIndex((s) => s.state !== 'done');
  return (
    <>
      <ol className="mo-way" aria-label={label}>
        {stops.map((s) => {
          const inside = <><i aria-hidden>{s.state === 'done' && <Icon name="check" size={16} />}</i><b className="mo-way-long">{s.title}</b><b className="mo-way-short">{s.short}</b>{s.note && <small>{s.note}</small>}<span className="ss-sr-only">{{ done: 'done', late: 'late', now: 'next', todo: 'to do' }[s.state]}</span></>;
          return <li key={s.key} className={`is-${s.state}`} aria-current={s.state === 'now' || s.state === 'late' ? 'step' : undefined}>{s.to ? <Link to={s.to}>{inside}</Link> : <span>{inside}</span>}</li>;
        })}
      </ol>
      {phone && stops.length > 4 && <p className="mo-way-line">Step {at + 1} of {stops.length}, {stops[at]!.title}</p>}
    </>
  );
}

/** The card on top of the page: what matters most now, the steps of the program, and the one button that carries it on. */
function Now({ title, said, short, way, label, action, next }: { title: string; said?: ReactNode; /** What a phone says beside the button. */ short?: ReactNode; way: Stop[]; label: string; action?: ReactNode; /** The step that the button is for, said beside it on a phone. */ next?: Stop }) {
  const phone = useSize() === 'phone';
  return (
    <section className="pg-panel mo-now" aria-label={title}>
      <header><div className="mo-now-words"><h2>{whole(title)}</h2>{said && !phone && <p>{whole(said)}</p>}</div>{!phone && action}</header>
      {way.length > 0 && <Way label={label} stops={way} />}
      {phone && (action || short || said) && <div className="mo-now-next"><div>{short ?? (next ? <><b>{next.title}</b>{next.note && <span className={next.state === 'late' ? 'is-late' : undefined}>{next.note}</span>}</> : <span>{said}</span>)}</div>{action}</div>}
    </section>
  );
}

/** A hospital or facility stay that is being followed up. */
function StayNow({ cards }: { cards: Cards }) {
  const { option, can } = useMeta(); const s = cards.stay!; const today = cards.today; const to = `/clinical/hospital-follow-ups/${s.id}`;
  const where = s.facility ?? 'the hospital'; const kind = option('transition_type', s.type)?.label ?? 'Transition';
  const home = ['hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'].includes(s.type);
  const title = !home ? `${kind}${s.facility ? ` at ${s.facility}` : ''}, ${day(s.discharge ?? s.admit ?? s.learned ?? today)}` : s.discharge ? `Home from ${where} since ${day(s.discharge)}` : `In ${where} since ${day(s.admit ?? today)}`;
  const due = s.visit.done ? null : s.visit.due ?? s.contact.due;
  const said = [home && s.nights ? `Stayed ${count(s.nights, 'day')}${s.reason ? ` for ${s.reason.charAt(0).toLowerCase()}${s.reason.slice(1).replace(/\.$/, '')}` : ''}.` : s.reason ? `${s.reason.replace(/\.$/, '')}.` : null, due ? `The follow-up is due by ${dayjs(due).format('dddd')}, ${day(due)}.` : null].filter(Boolean).join(' ');
  const stop = (key: string, name: string, short: string, done: string | null, by: string | null): Stop => ({ key, title: name, short, to, state: done ? 'done' : by && by < today ? 'late' : 'todo', note: done ? when(done, today) : by ? (by < today ? `Late since ${day(by)}` : `Due ${when(by, today).replace(/^(To)/, 'to')}`) : null });
  const stops: Stop[] = [stop('told', 'Hospital told us', 'Hospital', s.learned, null), stop('contact', 'First call', 'First call', s.contact.done, s.contact.due), ...(home ? [stop('screen', 'Risk screening', 'Screening', s.screen.done, s.screen.due), stop('visit', 'Follow-up visit', 'Visit', s.visit.done, s.visit.due)] : [])];
  const next = stops.find((x) => x.state !== 'done'); if (next && next.state === 'todo') next.state = 'now';
  const words: Record<string, string> = { contact: 'Log the first call', screen: 'Start risk screening', visit: 'Record the visit' };
  const phone = useSize() === 'phone';
  return <Now label="Steps after the stay" title={title} said={said} way={stops} next={next} action={can('transition_event.view') && <Link to={to}><Button type="primary">{next && words[next.key] ? (phone ? 'Start' : words[next.key]) : 'Open the stay'}</Button></Link>} />;
}

const SHORT: Record<string, string> = { reached: 'Agreed', covered: 'Authorized', enrolled: 'Enrolled', assessed: 'Assessment', planned: 'Care plan', monthly: 'Contact' };
const DATE = /[A-Z][a-z]{2} \d{1,2}(, \d{4})?/;
/** The way through the program, each step one or two words and one short day; a step that is past its day says since when. */
function useWay(memberId: string): { stops: Stop[] } {
  const path = usePath(memberId); const current = path.find((p) => p.state !== 'done')?.key;
  const stops = path.map((p): Stop => {
    const note = typeof p.note === 'string' ? p.note : ''; const on = DATE.exec(note)?.[0] ?? (/today/i.test(note) ? 'Today' : null); const late = p.state !== 'done' && note.startsWith('Was due ');
    const name = SHORT[p.key] ?? String(p.title);
    return { key: p.key, title: name, short: name, to: p.to, note: late ? `Late since ${on}` : on, state: p.state === 'done' ? 'done' : late ? 'late' : p.key === current ? 'now' : 'todo' };
  });
  return { stops };
}

/** A safety check or a task past its day: it matters more than the next step of the case. */
function TaskNow({ member, task }: { member: RecordRow; task: TaskRow }) {
  const { meta, personName } = useMeta(); const id = String(member.id); const way = useWay(id); const safety = task.source === 'Safety check';
  const since = safety ? 'Now' : `Late since ${when(task.due_date!, agencyToday()).replace(/^Yesterday$/, 'yesterday')}`;
  const who = task.assignee_id ? (task.assignee_id === meta.user.id ? 'The task is yours.' : `${personName(task.assignee_id)} has the task.`) : 'Nobody has the task.';
  return <Now label="Steps of the program" title={plainSubject(task.subject)} said={<><b className="is-late">{since}.</b> {who}</>}
    short={<><b className="is-late">{since}</b><span>{task.assignee_id ? personName(task.assignee_id) : 'Nobody has it'}</span></>} way={way.stops}
    action={<Link to={taskHere(id, `/tasks?task=${task.id}`)}><Button type="primary">Open task</Button></Link>} />;
}

/** Without a stay or a late task: the next step of the case, over the way through the program. */
function StepNow({ d }: { d: Overview }) {
  const { can } = useMeta(); const id = d.member.id; const ep = d.episode!; const s = d.lead; const topics = useTopics(s?.link); const [enrolling, setEnrolling] = useState(false); const way = useWay(id);
  const stops = way.stops;
  const tries = ep.stage === 'outreach' ? `Tries: ${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}${ep.outreach_period ? `, until ${day(ep.outreach_period.ends)}` : ''}.` : null;
  if (!s) return ep.stage === 'closed' ? <Now label="Steps of the program" title="The case is closed" way={[]} /> : <Now label="Steps of the program" title="Nothing waits for you here" said={ep.next_contact_due ? `Next contact by ${day(ep.next_contact_due)}.` : 'The case is up to date.'} way={stops} />;
  const address = s.link?.startsWith('#') ? (s.link === '#plan-forms' ? memberAddress(id, 'authorization', 'case-forms') : s.link === '#authorization' ? memberAddress(id, 'authorization') : memberAddress(id, 'story', 'case-details')) : s.link ? taskHere(id, s.link) : null;
  const action = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" onClick={() => setEnrolling(true)}>Confirm enrollment</Button> : address && s.action && <span className="mo-acts">{s.also && <Link to={s.also.link}><Button>{s.also.action}</Button></Link>}<Link to={address}><Button type="primary">{topics && topics.done > 0 ? 'Continue' : s.action}</Button></Link></span>;
  return <><Now label="Steps of the program" title={s.title} said={<>{topics ? `${topics.done} of ${topics.total} parts done. ` : ''}{saidOf(s, d.today)}{tries && ` ${tries}`}{s.rule && <Why rule={s.rule} />}</>} way={stops} action={action} />{enrolling && <Enroll episode={ep} onClose={() => setEnrolling(false)} />}</>;
}

/** A member without a case still has a next step when work waits (a referral to decide, a task): the same one the members list shows. */
function NoCaseNow({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const crisis = Boolean(useOpenCrisis(id).data?.crisis);
  const q = useQuery({ queryKey: ['records', 'task', 'next-step', [id]], queryFn: () => act<{ today: string; steps: Record<string, { title: string; tone: string; link: string | null; due: string | null } | null> }>('list_next_steps', { member_ids: [id] }) });
  const step = crisis ? null : q.data?.steps[id]; const may = can('referral.view') || can('episode.create');
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 3 }} />;
  const late = Boolean(step?.due && step.due < q.data!.today);
  return <Now label="Next step" title={step ? step.title.replace(/ on referral REF-\d+$/, '') : 'No open case'} said={step ? (step.due ? <span className={late ? 'is-late' : undefined}>{dueWords(step.due, q.data!.today).words}</span> : 'No open case.') : 'A case opens when a referral is accepted.'} way={[]} action={step?.link ? <span className="mo-acts">{may && <OpenCase member={member} second />}<Link to={taskHere(id, step.link)}><Button type="primary">{/task/.test(step.link) ? 'Open the task' : /referral/.test(step.link) ? 'Open the referral' : 'Go to it'}</Button></Link></span> : may && <OpenCase member={member} />} />;
}

const FEW = 5;
/** The number of a referral says nothing on the member's own page. */
const plainSubject = (s: string) => s.replace(/ (on )?referral REF-\d+/g, (_, on) => `${on ? ' on' : ''} the referral`);
/** A second line only where it adds a fact ("1 charge on hold"), never the sentence that explains a rule: that stands in the task. */
const factOf = (t: TaskRow) => { const line = String(t.description ?? '').split('\n')[0]!.replace(/^[A-Z]{2,5}-\d+\.\s*/, '').replace(/<[^>]+>/g, '').trim(); return line.length <= 48 && /\d/.test(line) && !/[.…]$/.test(line) ? line : null; };
/** The open tasks of the member, the latest first. */
function useOpenTasks(id: string) {
  const { can, meta } = useMeta();
  const q = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 100 }, can('task.view'));
  const safety = (t: TaskRow) => t.source === 'Safety check';
  const all = [...(((q.data?.records ?? []) as unknown as TaskRow[]))].sort((a, b) => Number(safety(b)) - Number(safety(a)));
  const one = oneCallPerDanger(all, meta.user.id);
  return { all: one, /** Every call of a danger, also the ones the one row stands for. */ calls: new Set(all.filter(isSafety).map((t) => t.id)), total: (q.data?.total ?? 0) - (all.length - one.length), loading: q.isLoading };
}

/** Everything to be done for the member in one list: the open tasks, each with the circle that finishes it, and what else stands in the way, each with the sign of the place that solves it. */
function ToDo({ member, tasks, total, first }: { member: RecordRow; tasks: TaskRow[]; total: number; /** The task that the top card already says. */ first?: string }) {
  const { can, meta, personName } = useMeta(); const id = String(member.id); const navigate = useNavigate(); const today = agencyToday(); const phone = useSize() === 'phone';
  const [mine, setMine] = useState(false); const [all, setAll] = useState(false); const actions = useTaskActions((task) => void navigate(taskHere(id, `/tasks?task=${task}`)));
  const notices = useMemberNotices(useMeta().object('member')!, member);
  const open = tasks.filter((t) => t.id !== first); const own = open.filter((t) => t.assignee_id === meta.user.id); const late = (t: TaskRow) => t.source === 'Safety check' || Boolean(t.due_date && t.due_date < today);
  // What has a task in this list is that task, and is not said a second time.
  const asTask = new Set(tasks.map((t) => String((t as { source_key?: unknown }).source_key))); const unsaid = notices.of.filter((x) => !x.task || !asTask.has(x.task)); const other = mine ? [] : unsaid;
  const rows = [
    ...(mine ? own : open).filter(late).map((t) => ({ task: t })), ...other.filter((x) => x.tone === 'bad').map((said) => ({ said })),
    ...(mine ? own : open).filter((t) => !late(t)).map((t) => ({ task: t })), ...other.filter((x) => x.tone !== 'bad').map((said) => ({ said })),
  ] as Array<{ task?: TaskRow; said?: (typeof other)[number] }>;
  const overdue = rows.filter((r) => (r.task ? late(r.task) : r.said!.tone === 'bad')).length; const shown = all ? rows : rows.slice(0, Math.max(FEW, overdue));
  const count = open.length + unsaid.length + Math.max(0, total - tasks.length);
  if (!can('task.view') && !unsaid.length) return <>{notices.windows}</>;
  return (
    <section className="pg-panel mo-todo" aria-label="To do">
      <header><h2>To do</h2>
        <div className="mo-seg" role="group" aria-label="Whose tasks"><button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>Everyone {count}</button><button type="button" aria-pressed={mine} onClick={() => setMine(true)}>Mine {own.length}</button></div>
        {can('task.create') && !phone && <Link to="?add=task" className="mo-add"><Button icon={<Icon name="plus" />}>Task</Button></Link>}
      </header>
      {!rows.length ? <p className="mo-none">{mine ? 'Nothing here is yours.' : first ? 'No other tasks.' : 'No tasks.'}</p> : (
        <ul className="mo-rows">
          {shown.map((r, i) => {
            if (r.said) {
              const x = r.said;
              return (
                <li key={`said-${i}`}>
                  <span className="mo-tick is-sign" aria-hidden><Icon name={signOf(x)} size={20} /></span>
                  {x.to ? <Link to={x.to} className="mo-words"><b>{x.title}</b>{x.why && <small>{x.why}</small>}</Link> : <span className="mo-words"><b>{x.title}</b>{x.why && <small>{x.why}</small>}</span>}
                  {!x.to && x.action}
                </li>
              );
            }
            const t = r.task!; const isLate = late(t); const safety = t.source === 'Safety check'; const date = safety ? 'Now' : t.due_date ? when(t.due_date, today) : null; const fact = factOf(t);
            const tick = t.source === 'workflow' || can('task.complete');
            return (
              <li key={t.id}>
                {tick ? <button type="button" className="mo-tick" aria-label={`Complete ${t.subject}`} onClick={() => void actions.complete(t)} /> : <span className="mo-tick is-off" aria-hidden />}
                <Link to={taskHere(id, `/tasks?task=${t.id}`)} className="mo-words"><b>{plainSubject(t.subject)}</b>{fact && <small>{fact}</small>}{phone && date && <small className={isLate ? 'is-late' : undefined}>{isLate && !safety ? `Late since ${date.replace(/^Yesterday$/, 'yesterday')}` : date}</small>}</Link>
                <span title={t.assignee_id ? personName(t.assignee_id) : 'Unassigned'}>{t.assignee_id ? <><Face name={personName(t.assignee_id)} size="small" /><span className="ss-sr-only">{personName(t.assignee_id)}</span></> : <span className="ss-sr-only">Unassigned</span>}</span>
                {!phone && <span className={isLate ? 'mo-date is-late' : 'mo-date'}>{date}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > shown.length || all ? <button type="button" className="mo-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</button> : total > tasks.length && <Link to={memberAddress(id, 'tasks')} className="mo-more">All {total} tasks</Link>}
      {notices.windows}
    </section>
  );
}

/** What happened last: a contact, a message or a paper. */
function Latest({ member, cards }: { member: RecordRow; cards: Cards }) {
  const { can, meta, personName, option } = useMeta(); const id = String(member.id); const phone = useSize() === 'phone'; const ep = useCase(id).data?.episode;
  const first = String(member.preferred_name || member.first_name || 'the member');
  const who = (u: string | null) => (u === meta.user.id ? 'You' : u ? personName(u) : 'Somebody');
  const titleOf = (x: Cards['latest'][number]) => {
    if (x.kind === 'paper') return x.title!;
    if (x.kind === 'message') return `Messages with ${first}`;
    if (x.kind === 'attempt') return `${who(x.by)} tried to reach ${first}`;
    if (x.method === 'phone' || x.type === 'phone_contact') return `${who(x.by)} called ${first}`;
    if (x.method === 'in_person') return `${who(x.by)} saw ${first}`;
    if (x.method === 'video') return `${who(x.by)} had a video call with ${first}`;
    return `${option('note_type', x.type)?.label ?? 'Note'} note`;
  };
  const sign: Record<string, IconName> = { note: 'note', attempt: 'phone', message: 'chat', paper: 'file' };
  const shown = phone ? cards.latest.slice(0, 1) : cards.latest;
  const add = can('note.create') && <Link to={`/notes/new?member=${id}${ep ? `&episode=${ep.id}` : ''}`} className="mo-add"><Button icon={<Icon name="plus" />}>Note</Button></Link>;
  if (!shown.length && !add) return null;
  return (
    <section className="pg-panel mo-latest" aria-label="Latest">
      <header><h2>Latest</h2>{!phone && add}</header>
      {!shown.length ? <p className="mo-none">Nothing yet.</p> : (
        <ol className="mo-events">
          {shown.map((x) => (
            <li key={`${x.kind}-${x.id}`}>
              <span className="mo-event-sign" aria-hidden><Icon name={x.method === 'phone' ? 'phone' : sign[x.kind]!} size={16} /></span>
              <Link to={x.to} className="mo-words"><span><b>{titleOf(x)}</b><time>{when(x.at, cards.today)}{!phone && x.at.length > 10 && x.kind !== 'paper' ? `, ${formatClock(x.at)}` : ''}</time></span>{(x.words || (x.kind === 'attempt' && x.type)) && <small>{x.words || option('outreach_outcome', x.type)?.label}</small>}</Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function NextVisit({ cards }: { cards: Cards }) {
  const { personName, meta } = useMeta(); const boot = useBootstrap().data; const v = cards.visit; const phone = useSize() === 'phone'; if (!v) return null;
  const at = zoned(v.start_at); const on = at.format('YYYY-MM-DD'); const soon = when(on, cards.today); const near = ['Today', 'Tomorrow', 'Yesterday'].includes(soon) ? soon : at.format('dddd');
  const second = v.where ?? (v.staff_id && v.staff_id !== meta.user.id ? `With ${personName(v.staff_id)}` : null);
  const map = Boolean(v.where) && Boolean(boot?.agency_settings.map_links);
  return (
    <section className="pg-panel mo-visit" aria-label="Next visit">
      <span className="mo-day" aria-hidden><small>{at.format('MMM')}</small><b>{at.format('D')}</b></span>
      <Link to={`/calendar?date=${on}&event=${encodeURIComponent(v.id)}`} className="mo-words"><h2>{v.name}</h2><small>{near}{v.all_day ? '' : `, ${formatClock(v.start_at)}`}</small>{second && <small>{second}</small>}</Link>
      {phone && map && <a className="mo-round" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.where!)}`} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${v.where}`}><Icon name="place" size={20} /></a>}
    </section>
  );
}

/** The plain names in one sentence, four at most: only the first word is capitalized. */
const joined = (list: Array<{ name: string; code: string | null }>) => {
  const words = [...new Set(list.map((d) => conditionName(d.name, d.code)))];
  return `${words.slice(0, 4).map((w, i) => (i && !/^[A-Z]{2}/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(', ')}${words.length > 4 ? ` and ${words.length - 4} more` : ''}`;
};
function Health({ member, cards }: { member: RecordRow; cards: Cards }) {
  const { option } = useMeta(); const h = cards.health; if (!h) return null;
  const conditions = h.conditions?.length ? joined(h.conditions) : null; const meds = h.medicines?.count ? h.medicines : null;
  if (!conditions && !meds && !h.result) return null;
  return (
    <section className="pg-panel mo-fact" aria-label="Health">
      <header><h2><Link to={memberAddress(String(member.id), 'health')}>Health</Link></h2></header>
      {conditions && <p className="mo-lead">{conditions}</p>}
      <dl>
        {meds && <div><dt>Medicines</dt><dd>{meds.count}{meds.changed ? `, one new ${day(meds.changed)}` : ''}</dd></div>}
        {h.result && <div><dt>{h.result.name.replace(/,? *\bfasting\b/i, '')}{h.result.on ? `, ${day(h.result.on)}` : ''}</dt><dd>{h.result.value} <span className="mo-warn">{option('lab_flag', h.result.flag)?.label}</span></dd></div>}
      </dl>
    </section>
  );
}

function Coverage({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const d = useCase(id).data; const money = useMoneyFacts(member);
  const fact = (k: string) => money.find(([x]) => x === k)?.[1]; const c = d?.coverage; const a = d?.authorizations.service; const approved = a && ['approved', 'partial'].includes(a.status) ? a : null;
  const plan = c?.payer ?? fact('Health plan');
  // The number stands under the plan's name, so it is that plan's number, not the one of whoever pays first.
  const history = useMemberHistory(member.id).data; const own = history?.coverage.find((x) => x.payer_name === plan && coverageIsCurrent(x, agencyToday()))?.member_number_text;
  const number = c?.payer ? (own && own !== member.cin ? own : undefined) : fact('Plan member ID');
  if (!plan && !approved) return null;
  const left = approved?.units_authorized ? Math.max(0, approved.units_authorized - (approved.units_used ?? 0)) : null;
  return (
    <section className="pg-panel mo-fact" aria-label="Coverage">
      <header><h2><Link to={memberAddress(id, 'coverage')}>{plan && plan !== 'None on file' ? plan : 'Coverage'}</Link></h2></header>
      <dl>
        <div><dt>Coverage</dt><dd className={c ? (c.active === true ? 'mo-good' : 'mo-warn') : undefined}>{c ? (c.active === true ? 'Active' : c.active === false ? 'Not active' : 'Unclear') : plan === 'None on file' ? 'No plan on file' : 'Not checked'}</dd></div>
        {number && <div><dt>Plan member ID</dt><dd>{number}</dd></div>}
        {approved?.end_date && can('authorization.view') && <div><dt>Approved until</dt><dd>{formatDate(approved.end_date)}</dd></div>}
        {left !== null && <div><dt>Units left</dt><dd>{left} of {approved!.units_authorized}</dd></div>}
        {fact('Owes') && <div><dt>Owes</dt><dd>{fact('Owes')}</dd></div>}
      </dl>
      {left !== null && <progress className="mo-bar" max={approved!.units_authorized!} value={left} aria-label="Units left" />}
    </section>
  );
}

function People({ member, cards }: { member: RecordRow; cards: Cards }) {
  const { option, personName, meta } = useMeta(); const id = String(member.id); const ep = useCase(id).data?.episode; const manager = ep?.care_manager_id ?? (member.care_manager_id ? String(member.care_manager_id) : null);
  const rows: Array<{ key: string; name: string; face: string; role: string; phone: string | null; to: string }> = [
    ...cards.contacts.map((c) => ({ key: c.id, name: c.name, face: c.name, role: [c.relationship ? option('relationship', c.relationship)?.label : null, c.authorized ? 'authorized contact' : null].filter(Boolean).join(', '), phone: c.phone, to: memberAddress(id, 'person') })),
    ...cards.team.filter((t) => !(t.user_id && t.user_id === manager)).map((t) => { const name = t.user_id ? personName(t.user_id) : t.name ?? t.organization ?? 'Care team'; return { key: t.id, name, face: name, role: [t.role ? option('care_team_role', t.role)?.label : null, t.name && t.organization ? t.organization : null].filter(Boolean).join(', '), phone: t.phone, to: memberAddress(id, 'person') }; }),
    ...(manager ? [{ key: 'manager', name: manager === meta.user.id ? 'You' : personName(manager), face: personName(manager), role: 'Lead care manager', phone: null, to: memberAddress(id, 'person') }] : ep && ep.stage !== 'closed' ? [{ key: 'manager', name: 'Nobody yet', face: '', role: 'Lead care manager', phone: null, to: memberAddress(id, 'person') }] : []),
  ];
  if (!rows.length) return null;
  return (
    <section className="pg-panel mo-fact mo-people" aria-label="People">
      <header><h2>People</h2></header>
      <ul>
        {rows.slice(0, 5).map((p) => <li key={p.key}><Face name={p.face} /><Link to={p.to} className="mo-words"><b>{p.name}</b><small>{p.role}</small></Link>{p.phone && <a className="mo-round" href={`tel:${p.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${p.name}`}><Icon name="phone" size={16} /></a>}</li>)}
      </ul>
      {rows.length > 5 && <Link to={memberAddress(id, 'person')} className="mo-more">All {rows.length} people</Link>}
    </section>
  );
}

export function CaseOverview({ member }: { member: RecordRow }) {
  const id = String(member.id); const danger = useOpenCrisis(id); const phone = useSize() === 'phone'; const beside = useBeside(); 
  const q = useCase(member.id); const tasks = useOpenTasks(id);
  const cards = useQuery({ queryKey: ['case', id, 'cards'], queryFn: () => api<Cards>('/api/actions/get_member_overview', { json: { member_id: id } }) });
  if (q.isLoading || danger.isLoading || cards.isLoading || tasks.loading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || cards.error || !q.data || !cards.data) return <Alert type="error" showIcon title="The case could not be loaded." action={<Button size="small" onClick={() => { void q.refetch(); void cards.refetch(); }}>Retry</Button>} />;
  const d = q.data; const c = cards.data; const ep = d.episode;
  // What matters most now: something that happened to the member, else the most urgent late thing, else the next step of the case. The task said on top is not said again in the list.
  const today = d.today;
  // While a danger is open the red card over the page is the only call to act: this card says the member's ordinary next step, or nothing.
  const open = Boolean(danger.data?.crisis); const ordinary = open ? tasks.all.filter((t) => !isSafety(t)) : tasks.all;
  const urgent = c.stay ? undefined : ordinary.find(isSafety) ?? ordinary.find((t) => t.due_date && t.due_date < today);
  const leads = c.stay ? undefined : /[?&]task=([0-9a-f-]+)/.exec(d.lead?.link ?? '')?.[1];
  // The next step of the case may itself be the call of the open danger: then this card says nothing.
  const said = open && !urgent && !c.stay && Boolean(leads && tasks.calls.has(leads));
  const first = urgent?.id ?? (said ? undefined : leads);
  const top = <>{ep && <CaseChoice cases={d.cases} value={ep.id} />}{c.stay ? <StayNow cards={c} /> : urgent ? <TaskNow member={member} task={urgent} /> : said ? null : ep ? <StepNow d={d} /> : <NoCaseNow member={member} />}{ep && <VisitPrepared memberId={d.member.id} short />}</>;
  const work = <><ToDo member={member} tasks={tasks.all} total={tasks.total} first={first} /><Latest member={member} cards={c} /></>;
  const know = <><Health member={member} cards={c} /><Coverage member={member} /><People member={member} cards={c} />{beside}</>;
  const slips = <StickyNotes memberId={id} only="slip" />; const gaps = <CareGaps memberId={id} beside />;
  if (phone) return <div className="mo">{top}{slips}<NextVisit cards={c} />{work}{gaps}{know}</div>;
  return <div className="mo"><div className="mo-two"><div className="mo-work">{top}{work}</div><aside aria-label="What to know">{slips}<NextVisit cards={c} />{gaps}{know}</aside></div></div>;
}
