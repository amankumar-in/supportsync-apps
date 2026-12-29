// The first place of a member says, in this order: is anything wrong (the line of a person in danger stands over it, modules/crisis/CrisisMark.tsx), what is going on and what to do now,
// what is to be done, what happened last, and beside it what to know. Drawn from design/member-pages (Attio's and HubSpot's page of one person on a computer and a phone).
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, count, dueWords, formatClock, formatDate, zoned } from '../../lib/format';
import { taskHere, memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { useBeside } from '../../platform/Places';
import { Why } from '../../platform/Why';
import { Face } from '../../ui/Face';
import { Icon, type IconName } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { VisitPrepared } from '../ai/Drafts';
import { act } from '../cards/data';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { CareGaps } from '../quality/CareGaps';
import { useTaskActions } from '../tasks/TaskRowView';
import type { TaskRow } from '../tasks/taskUtils';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { StickyNotes } from './ChartNotes';
import { MemberNotice } from './MemberNotice';
import { useMoneyFacts } from './money-facts';
import { Enroll, saidOf, useTopics } from './NextBand';
import { OpenCase } from './OpenCase';
import { usePath } from './places';

interface Cards {
  today: string;
  stay: null | { id: string; type: string; facility: string | null; reason: string | null; admit: string | null; discharge: string | null; nights: number | null; learned: string | null; contact: { done: string | null; due: string | null }; screen: { done: string | null; due: string | null }; visit: { done: string | null; due: string | null } };
  latest: Array<{ kind: 'note' | 'attempt' | 'message' | 'paper'; id: string; at: string; method: string | null; type: string | null; by: string | null; words: string; title: string | null; to: string }>;
  visit: null | { id: string; start_at: string; all_day: boolean; name: string; where: string | null; staff_id: string | null };
  health: null | { conditions: string[] | null; medicines: { count: number; changed: string | null } | null; result: { name: string; value: string; flag: string; on: string | null } | null };
  contacts: Array<{ id: string; name: string; relationship: string | null; authorized: boolean; phone: string | null }>;
  team: Array<{ id: string; user_id: string | null; name: string | null; role: string | null; organization: string | null; phone: string | null }>;
}

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
/** "Yesterday", "Tomorrow" or the day. */
const when = (d: string, today: string) => { const n = dayjs(d.slice(0, 10)).diff(dayjs(today), 'day'); return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : n === 1 ? 'Tomorrow' : day(d.slice(0, 10)); };

interface Stop { key: string; title: string; short: string; note: string | null; state: 'done' | 'late' | 'now' | 'todo'; to?: string }
/** Where something stands, step by step, from left to right; on a phone one bar to a step with a short name. */
function Way({ label, stops }: { label: string; stops: Stop[] }) {
  return (
    <ol className="mo-way" aria-label={label}>
      {stops.map((s) => {
        const inside = <><i aria-hidden>{s.state === 'done' && <Icon name="check" size={16} />}</i><b className="mo-way-long">{s.title}</b><b className="mo-way-short">{s.short}</b>{s.note && <small>{s.note}</small>}<span className="ss-sr-only">{{ done: 'done', late: 'late', now: 'next', todo: 'to do' }[s.state]}</span></>;
        return <li key={s.key} className={`is-${s.state}`} aria-current={s.state === 'now' || s.state === 'late' ? 'step' : undefined}>{s.to ? <Link to={s.to}>{inside}</Link> : <span>{inside}</span>}</li>;
      })}
    </ol>
  );
}

/** The card on top of the page: what is going on, the steps of it, and the one button that carries it on. */
function Now({ title, said, way, label, action, next }: { title: string; said?: ReactNode; way: Stop[]; label: string; action?: ReactNode; /** The step that the button is for, said beside it on a phone. */ next?: Stop }) {
  const phone = useSize() === 'phone';
  return (
    <section className="pg-panel mo-now" aria-label={title}>
      <header><div className="mo-now-words"><h2>{title}</h2>{said && !phone && <p>{said}</p>}</div>{!phone && action}</header>
      {way.length > 0 && <Way label={label} stops={way} />}
      {phone && (action || said) && <div className="mo-now-next"><div>{next ? <><b>{next.title}</b>{next.note && <span className={next.state === 'late' ? 'is-late' : undefined}>{next.note}</span>}</> : <span>{said}</span>}</div>{action}</div>}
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

const SHORT: Record<string, string> = { reached: 'Reached', covered: 'Covered', enrolled: 'Enrolled', assessed: 'Assessed', planned: 'Planned', monthly: 'Monthly' };
/** Without a stay: the next step of the case, over the way through the program. */
function StepNow({ d }: { d: Overview }) {
  const { can } = useMeta(); const id = d.member.id; const ep = d.episode!; const s = d.lead; const topics = useTopics(s?.link); const [enrolling, setEnrolling] = useState(false); const path = usePath(id);
  const current = path.find((p) => p.state !== 'done')?.key;
  const stops: Stop[] = path.map((p) => ({ key: p.key, title: String(p.title), short: SHORT[p.key] ?? String(p.title), to: p.to, note: typeof p.note === 'string' ? p.note : null, state: p.state === 'done' ? 'done' : p.key === current ? 'now' : 'todo' }));
  const tries = ep.stage === 'outreach' ? `Tries: ${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}${ep.outreach_period ? `, until ${day(ep.outreach_period.ends)}` : ''}.` : null;
  if (!s) return ep.stage === 'closed' ? <Now label="Steps of the program" title="The case is closed" way={[]} /> : <Now label="Steps of the program" title="Nothing waits for you here" said={ep.next_contact_due ? `Next contact by ${day(ep.next_contact_due)}.` : 'The case is up to date.'} way={stops} />;
  const address = s.link?.startsWith('#') ? (s.link === '#plan-forms' ? memberAddress(id, 'authorization', 'case-forms') : s.link === '#authorization' ? memberAddress(id, 'authorization') : memberAddress(id, 'story', 'case-details')) : s.link ? taskHere(id, s.link) : null;
  const action = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" onClick={() => setEnrolling(true)}>Confirm enrollment</Button> : address && s.action && <span className="mo-acts">{s.also && <Link to={s.also.link}><Button>{s.also.action}</Button></Link>}<Link to={address}><Button type="primary">{topics && topics.done > 0 ? 'Continue' : s.action}</Button></Link></span>;
  return <><Now label="Steps of the program" title={s.title} said={<>{topics ? `${topics.done} of ${topics.total} parts done. ` : ''}{saidOf(s, d.today)}{tries && ` ${tries}`}{s.rule && <Why rule={s.rule} />}</>} way={stops} next={stops.length > 4 ? stops.find((x) => x.state === 'now') : undefined} action={action} />{enrolling && <Enroll episode={ep} onClose={() => setEnrolling(false)} />}</>;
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
/** What the app wrote into a task, or somebody did: its first line, without the number of a record. */
const firstLine = (t: TaskRow) => String(t.description ?? '').split('\n')[0]!.replace(/^[A-Z]{2,5}-\d+\.\s*/, '').replace(/<[^>]+>/g, '').trim();
/** The open tasks of the member, everybody's or one's own, each with the circle that finishes it. */
function ToDo({ member }: { member: RecordRow }) {
  const { can, meta, personName } = useMeta(); const id = String(member.id); const navigate = useNavigate(); const today = agencyToday(); const phone = useSize() === 'phone';
  const [mine, setMine] = useState(false); const actions = useTaskActions((task) => void navigate(taskHere(id, `/tasks?task=${task}`)));
  const open = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 100 }, can('task.view'));
  if (!can('task.view') || !open.data) return null;
  const safety = (t: TaskRow) => t.source === 'Safety check';
  const all = [...((open.data.records as unknown as TaskRow[]) ?? [])].sort((a, b) => Number(safety(b)) - Number(safety(a))); const own = all.filter((t) => t.assignee_id === meta.user.id); const rows = mine ? own : all; const shown = rows.slice(0, FEW);
  return (
    <section className="pg-panel mo-todo" aria-label="To do">
      <header><h2>To do</h2>
        <div className="mo-seg" role="group" aria-label="Whose tasks"><button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>Everyone {open.data.total}</button><button type="button" aria-pressed={mine} onClick={() => setMine(true)}>Mine {own.length}</button></div>
        {can('task.create') && !phone && <Link to="?add=task" className="mo-add"><Button icon={<Icon name="plus" />}>Task</Button></Link>}
      </header>
      {!rows.length ? <p className="mo-none">{mine ? 'Nothing here is yours.' : 'No tasks.'}</p> : (
        <ul className="mo-rows">
          {shown.map((t) => {
            const late = safety(t) || Boolean(t.due_date && t.due_date < today); const date = safety(t) ? 'Now' : t.due_date ? when(t.due_date, today) : null; const note = firstLine(t);
            const tick = t.source === 'workflow' || can('task.complete');
            return (
              <li key={t.id}>
                {tick ? <button type="button" className="mo-tick" aria-label={`Complete ${t.subject}`} onClick={() => void actions.complete(t)} /> : <span className="mo-tick is-off" aria-hidden />}
                <Link to={taskHere(id, `/tasks?task=${t.id}`)} className="mo-words"><b>{t.subject}</b>{phone ? date && <small className={late ? 'is-late' : undefined}>{late && !safety(t) ? `Late since ${date.replace(/^Yesterday$/, 'yesterday')}` : date}</small> : note && <small>{note}</small>}</Link>
                <span title={t.assignee_id ? personName(t.assignee_id) : 'Unassigned'}>{t.assignee_id ? <><Face name={personName(t.assignee_id)} size="small" /><span className="ss-sr-only">{personName(t.assignee_id)}</span></> : <span className="ss-sr-only">Unassigned</span>}</span>
                {!phone && <span className={late ? 'mo-date is-late' : 'mo-date'}>{date}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {open.data.total > shown.length && <Link to={memberAddress(id, 'tasks')} className="mo-more">All {open.data.total} tasks</Link>}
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
    if (x.method === 'phone') return `${who(x.by)} called ${first}`;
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
  const { boot, personName, meta } = useMeta(); const v = cards.visit; const phone = useSize() === 'phone'; if (!v) return null;
  const at = zoned(v.start_at); const on = at.format('YYYY-MM-DD'); const soon = when(on, cards.today);
  const map = Boolean(v.where) && Boolean(boot?.agency_settings.map_links);
  return (
    <section className="pg-panel mo-visit" aria-label="Next visit">
      <span className="mo-day" aria-hidden><small>{at.format('MMM')}</small><b>{at.format('D')}</b></span>
      <Link to={`/calendar?date=${on}&event=${encodeURIComponent(v.id)}`} className="mo-words"><h2>{v.name}</h2><small>{soon === day(on) ? at.format('dddd, MMM D') : soon}{v.all_day ? '' : `, ${formatClock(v.start_at)}`}{v.staff_id && v.staff_id !== meta.user.id ? `, ${personName(v.staff_id)}` : ''}</small>{v.where && <small>{v.where}</small>}</Link>
      {phone && map && <a className="mo-round" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.where!)}`} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${v.where}`}><Icon name="place" size={20} /></a>}
    </section>
  );
}

const joined = (words: string[]) => words.map((w, i) => (i && !/^[A-Z]{2}/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(', ');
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
        {h.result && <div><dt>{h.result.name}{h.result.on ? `, ${day(h.result.on)}` : ''}</dt><dd>{h.result.value} <span className="mo-warn">{option('lab_flag', h.result.flag)?.label}</span></dd></div>}
      </dl>
    </section>
  );
}

function Coverage({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const d = useCase(id).data; const money = useMoneyFacts(member);
  const fact = (k: string) => money.find(([x]) => x === k)?.[1]; const c = d?.coverage; const a = d?.authorizations.service; const approved = a && ['approved', 'partial'].includes(a.status) ? a : null;
  const plan = c?.payer ?? fact('Health plan'); if (!plan && !approved) return null;
  const left = approved?.units_authorized ? Math.max(0, approved.units_authorized - (approved.units_used ?? 0)) : null;
  return (
    <section className="pg-panel mo-fact" aria-label="Coverage">
      <header><h2><Link to={memberAddress(id, 'coverage')}>{plan && plan !== 'None on file' ? plan : 'Coverage'}</Link></h2></header>
      <dl>
        <div><dt>Coverage</dt><dd className={c ? (c.active === true ? 'mo-good' : 'mo-warn') : undefined}>{c ? (c.active === true ? 'Active' : c.active === false ? 'Not active' : 'Unclear') : plan === 'None on file' ? 'No plan on file' : 'Not checked'}</dd></div>
        {fact('Plan member ID') && <div><dt>Plan member ID</dt><dd>{fact('Plan member ID')}</dd></div>}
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
  const id = String(member.id); const danger = useOpenCrisis(id); const phone = useSize() === 'phone'; const beside = useBeside(); const def = useMeta().object('member');
  const q = useCase(member.id);
  const cards = useQuery({ queryKey: ['case', id, 'cards'], queryFn: () => api<Cards>('/api/actions/get_member_overview', { json: { member_id: id } }) });
  if (q.isLoading || danger.isLoading || cards.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || cards.error || !q.data || !cards.data) return <Alert type="error" showIcon title="The case could not be loaded." action={<Button size="small" onClick={() => { void q.refetch(); void cards.refetch(); }}>Retry</Button>} />;
  const d = q.data; const c = cards.data; const ep = d.episode;
  const top = <>{ep && <CaseChoice cases={d.cases} value={ep.id} />}{c.stay ? <StayNow cards={c} /> : ep ? <StepNow d={d} /> : <NoCaseNow member={member} />}{ep && <VisitPrepared memberId={d.member.id} short />}</>;
  const work = <><ToDo member={member} />{def && <MemberNotice def={def} member={member} />}<Latest member={member} cards={c} /></>;
  const know = <><Health member={member} cards={c} /><Coverage member={member} /><People member={member} cards={c} />{beside}</>;
  const slips = <StickyNotes memberId={id} only="slip" />; const gaps = <CareGaps memberId={id} beside />;
  if (phone) return <div className="mo">{top}{slips}<NextVisit cards={c} />{work}{gaps}{know}</div>;
  return <div className="mo"><div className="mo-two"><div className="mo-work">{top}{work}</div><aside aria-label="What to know">{slips}<NextVisit cards={c} />{gaps}{know}</aside></div></div>;
}
