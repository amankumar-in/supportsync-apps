// The first place of a member answers four questions in this order: is anything wrong (the line of a person in danger stands over it, modules/crisis/CrisisMark.tsx), what do I do now, what comes after
// that, and what do I need to know (docs/design-rules.md, section 15). Drawn after a client of Jobber and a contact of HubSpot on a computer, Attio and Shopify on a phone (Mobbin, 2026-12-28).
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, count, dayIn, dueWords, formatClock, formatDate, zoned } from '../../lib/format';
import { taskHere, memberAddress, type MemberPlace } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Dial } from '../../platform/Dial';
import { useBeside, useOpenPlaces } from '../../platform/Places';
import { Band, Path, Rows, type PathStep, type RowItem } from '../../ui/Cards';
import type { IconName } from '../../ui/Icon';
import { Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { VisitPrepared } from '../ai/Drafts';
import { act } from '../cards/data';
import { useOpenCrisis } from '../crisis/CrisisMark';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { MemberNotice } from './MemberNotice';
import { useMoneyFacts } from './money-facts';
import { NextBand } from './NextBand';
import { OpenCase } from './OpenCase';
import { useMemberPlaces, usePath } from './places';
import { allergyLine, medicineLine, useMemberChart, useSpeaks } from './Top';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
/** The step of the way that the next step belongs to: it leads the page and is not listed again under it. */
const stepOf = (s: NonNullable<Overview['lead']>) => (/^\/forms\/|^\/plan-forms\/|tab=assessments/.test(s.link ?? '') || /\bassessment\b/i.test(s.title) ? 'assessed' : /^\/care-plans|tab=care-plan/.test(s.link ?? '') || /\bcare plan\b/i.test(s.title) ? 'planned' : /tab=(coverage|authorization)|^#authorization/.test(s.link ?? '') || s.key.startsWith('authorization') ? 'covered' : ({ enroll: 'enrolled', reach: 'reached', contact: 'monthly' } as Record<string, string>)[s.key]);
/** The sign of a step is the sign of the place that opens. */
const SIGN: Record<string, IconName> = { reached: 'phone', covered: 'shield', enrolled: 'briefcase', assessed: 'assessment', planned: 'target', monthly: 'phone' };

/** The steps still to do, each with the way to it; all of them, with what is done, are one press away. */
function Steps({ id, path, lead }: { id: string; path: PathStep[]; lead: Overview['lead'] }) {
  const [all, setAll] = useState(false); const places = useMemberPlaces(id).data?.places; const at = lead ? stepOf(lead) : undefined; const left = path.filter((p) => p.state !== 'done'); const rest = left.filter((p) => p.key !== at); if (!path.length) return null;
  // What stands beside the place in the list says how far the step is ("Draft"), and the step says until when.
  const how = (p: PathStep) => { const word = p.key === 'assessed' ? places?.assessments?.words : p.key === 'planned' ? places?.['care-plan']?.words : null; const said = typeof p.note === 'string' ? p.note : null; return word && said && !said.includes(word) && !/^(Signed|Approved)/.test(said) ? `${word}, ${said.charAt(0).toLowerCase()}${said.slice(1)}` : said ?? word ?? undefined; };
  const title = all ? 'The way through the program' : !left.length ? 'All steps are done' : rest.length < left.length ? (!rest.length ? 'This is the last step' : left[0]!.key === at ? 'After that' : 'Other steps') : count(left.length, 'step left', 'steps left');
  return (
    <Panel title={title} extra={<Button type="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `See all ${count(path.length, 'step')}`}</Button>}>
      {all ? <Path label="Steps of the program" items={path} /> : rest.length > 0 && <Rows label={title} items={rest.map((p) => ({ key: p.key, icon: SIGN[p.key], title: p.title, note: how(p), to: p.to }))} />}
    </Panel>
  );
}
/** What is in the way, beside the steps. */
function AlsoToDo({ member }: { member: RecordRow }) { const def = useMeta().object('member'); return def ? <MemberNotice def={def} member={member} /> : null; }

/** On a phone the list of places is behind its name, so the page ends with what stands there, in words. */
function MoreAbout({ member, d }: { member: RecordRow; d?: Overview }) {
  const { can } = useMeta(); const id = String(member.id); const open = useOpenPlaces(); const chart = useMemberChart(member); const places = useMemberPlaces(id).data?.places ?? {}; const money = useMoneyFacts(member); const phone = useSize() === 'phone'; if (!phone) return null;
  const name = String(member.preferred_name || member.first_name || 'this person'); const allergies = allergyLine(chart, 2); const taken = chart?.medications.active.length ?? 0; const plan = money.find(([k]) => k === 'Health plan')?.[1];
  const late = (['notes', 'calls', 'tasks', 'visits', 'messages'] as MemberPlace[]).map((p) => (places[p]?.tone === 'late' ? `${places[p]!.words} in ${({ notes: 'notes', calls: 'calls', tasks: 'tasks', visits: 'visits', messages: 'messages' } as Record<string, string>)[p]}` : null)).filter(Boolean).join(', ');
  const rows: Array<RowItem | false> = [
    Boolean(chart) && { key: 'health', title: 'Health', note: [chart!.medications.active.length || chart!.medications.none ? (taken ? count(taken, 'medicine') : 'Takes no medicines') : 'Medicines not asked yet', allergies === 'None known' ? 'no known allergies' : allergies === 'Not asked yet' ? 'allergies not asked yet' : `allergies: ${allergies}`].join(', '), to: memberAddress(id, 'health') },
    { key: 'care', title: 'Care', note: late || 'Notes, calls, tasks, visits and messages', onClick: open },
    { key: 'money', title: 'Coverage and money', note: plan === 'None on file' || !plan ? 'No health plan on file' : [plan, can('authorization.view') && d?.authorizations.service?.end_date ? `authorized until ${day(d.authorizations.service.end_date)}` : null].filter(Boolean).join(', '), to: memberAddress(id, 'coverage') },
    { key: 'papers', title: 'Person and papers', note: 'Documents, family, case and history', onClick: open },
  ];
  return <Panel title={`More about ${name}`}><Rows label={`More about ${name}`} items={rows.filter((r): r is RowItem => Boolean(r))} /></Panel>;
}

/** A member without a case still has a next step when work waits (a referral to decide, a task): the same one the members list shows. */
function NoCase({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const crisis = Boolean(useOpenCrisis(id).data?.crisis);
  const q = useQuery({ queryKey: ['records', 'task', 'next-step', [id]], queryFn: () => act<{ today: string; steps: Record<string, { title: string; tone: string; link: string | null; due: string | null } | null> }>('list_next_steps', { member_ids: [id] }) });
  // What leads the page is known before anything shows, so that nothing moves under a finger.
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  const step = crisis ? null : q.data?.steps[id]; const late = Boolean(step && (step.tone === 'bad' || (step.due && step.due < q.data!.today)));
  return (
    <Layout member={member} crisis={crisis} lead={step && <Band over={step.due ? late ? <span className="is-late">{dueWords(step.due, q.data!.today).words}</span> : `Next, due ${dueWords(step.due, q.data!.today).words.replace(/^To/, 'to')}` : 'Next'} title={step.title.replace(/ on referral REF-\d+$/, '')} actions={step.link ? <Link to={taskHere(id, step.link)}><Button type="primary">{/task/.test(step.link) ? 'Open the task' : /referral/.test(step.link) ? 'Open the referral' : 'Go to it'}</Button></Link> : undefined} />}>
      <AlsoToDo member={member} />
      <Panel title="No open case"><p className="mb-none">A case opens when a referral is accepted.</p>{(can('referral.view') || can('episode.create')) && <div className="mb-acts"><OpenCase member={member} second /></div>}</Panel>
      {!crisis && <Coming member={member} today={agencyToday()} led={step?.title} />}
    </Layout>
  );
}

/** Visits, steps of the case and tasks by day: what is late, then today, then later. The task that leads the page is not said again. */
function Coming({ member, d, today, led }: { member: RecordRow; d?: Overview; today: string; /** The task that leads the page of a member without a case. */ led?: string }) {
  const { personName, can, meta } = useMeta(); const id = String(member.id);
  const visits = useRecords('calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'start_at', op: 'gte', value: `${today}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], sort: [{ field: 'start_at', dir: 'asc' }], pageSize: 2 }, can('calendar_event.view')).data?.records ?? [];
  const open = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, can('task.view')); const total = open.data?.total ?? d?.tasks.total ?? 0;
  type Task = Overview['tasks']['rows'][number]; const rows = ((open.data?.records as Task[] | undefined) ?? d?.tasks.rows ?? []);
  const tasks = rows.filter((t, i, all) => d?.lead?.link !== `/tasks?task=${t.id}` && t.subject !== (d?.lead?.title ?? led) && !d?.holds.some((h) => h.task_id === t.id) && all.findIndex((x) => x.subject === t.subject) === i);
  const who = (u: string | null) => (u ? (u === meta.user.id ? 'You' : personName(u)) : 'Unassigned');
  const items: Array<RowItem & { on: string; first: number }> = [
    ...visits.map((v) => { const at = zoned(String(v.start_at)); const on = at.format('YYYY-MM-DD'); return { key: `v-${String(v.id)}`, on, first: 1, icon: 'calendar' as const, title: String(v._labels?.appointment_type_id ?? v.title ?? 'Visit'), end: on === today ? 'Today' : day(on), note: `${at.format('dddd')}, ${formatClock(String(v.start_at))}${v.staff_id ? `, ${who(String(v.staff_id))}` : ''}`, to: `/calendar?date=${on}&event=${encodeURIComponent(String(v.id))}` }; }),
    ...(d?.steps ?? []).map((s) => ({ key: `s-${s.title}`, on: s.due_date ?? '9', first: 2, icon: 'flag' as const, title: s.title, note: s.owner_id ? who(s.owner_id) : 'Step of the case', ...ends(s.due_date, today) })),
    ...tasks.map((t) => { const now = t.now ?? t.source === 'Safety check'; return { key: t.id, on: now ? '0' : t.due_date ?? '9', first: now ? 0 : 2, icon: 'tasks' as const, title: t.subject, note: who(t.assignee_id), to: taskHere(id, `/tasks?task=${t.id}`), ...(now ? { end: 'Now', late: true } : ends(t.due_date, today)) }; }),
  ].sort((x, y) => x.on.localeCompare(y.on) || x.first - y.first); const shown = items.slice(0, 4);
  if (!items.length && open.isLoading) return null;
  return (
    <Panel title="Coming up" extra={total > shown.length + (d?.lead || led ? 1 : 0) && <Link to={memberAddress(id, 'tasks')}>All {total} tasks</Link>}>
      {shown.length ? <Rows lined label="Coming up" items={shown} /> : <p className="mb-none">Nothing is planned. {can('calendar_event.create') && <Link to={`${memberAddress(id, 'visits')}&add=visit`}>Book a visit</Link>}{can('task.create') && <> or <Link to="?add=task">add a task</Link></>}.</p>}
    </Panel>
  );
}
const ends = (due: string | null, today: string) => { if (!due) return {}; const w = dueWords(due, today); return { end: w.words, late: w.look === 'is-late' }; };


/** On a computer the work stands at the left and what to know beside it. On a phone what to know comes first in a crisis, and otherwise is behind the name and at the end of the page. */
function Layout({ member, d, crisis, lead, children }: { member: RecordRow; d?: Overview; crisis: boolean; lead?: ReactNode; children: ReactNode }) {
  const phone = useSize() === 'phone'; const beside = useBeside();
  return (
    <div className="mo">
      {lead}
      {phone && crisis && <ToKnow member={member} crisis />}
      <div className="mo-two"><div className="mo-work">{children}<MoreAbout member={member} d={d} /></div>{!phone && <aside aria-label="What to know"><ToKnow member={member} crisis={crisis} />{beside}</aside>}{phone && beside}</div>
    </div>
  );
}

export function CaseOverview({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const path = usePath(id); const danger = useOpenCrisis(id); const crisis = Boolean(danger.data?.crisis);
  const q = useCase(member.id);
  if (q.isLoading || danger.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data; const ep = d.episode; if (!ep) return <NoCase member={member} />;
  // For a person in danger nothing else leads: the next step waits among the steps, and what is planned waits altogether.
  const lead = crisis ? null : d.lead ? <NextBand d={d} step={d.lead} /> : ep.stage !== 'closed' && <Band title="Nothing waits for you here" actions={can('note.create') ? <Link to={`/notes/new?member=${id}&episode=${ep.id}`}><Button>Write note</Button></Link> : undefined}>{ep.next_contact_due ? `Next contact by ${day(ep.next_contact_due)}` : 'The case is up to date'}</Band>;
  return (
    <Layout member={member} d={d} crisis={crisis} lead={<><CaseChoice cases={d.cases} value={ep.id} />{lead}<VisitPrepared memberId={d.member.id} short /></>}>
      <Steps id={id} path={path} lead={crisis ? null : d.lead} />
      <AlsoToDo member={member} />
      {!crisis && <Coming member={member} d={d} today={d.today} />}
    </Layout>
  );
}

/** The few facts that change what somebody does next, each once and each with the way to where it is kept. In a crisis they are what to know before the call. */
function ToKnow({ member, crisis }: { member: RecordRow; crisis: boolean }) {
  const { option, personName } = useMeta(); const id = String(member.id); const phone = useSize() === 'phone'; const chart = useMemberChart(member); const speaks = useSpeaks(member); const money = useMoneyFacts(member); const d = useCase(member.id).data; const ep = d?.episode;
  const last = [...(d?.contacts ?? [])].sort((x, y) => String(y.date).localeCompare(String(x.date)))[0]; const on = (last ? dayIn(last.date) : null) ?? ep?.last_contact_on ?? null; const kind = last ? (last.kind === 'note' ? 'note' : (last.method && option('outreach_method', last.method)?.label.toLowerCase()) || 'contact') : null;
  const manager = ep?.care_manager_id ?? (member.care_manager_id ? String(member.care_manager_id) : null); const plan = money.find(([k]) => k === 'Health plan')?.[1]; const real = Boolean(chart?.allergies.list.length); const at = (words: ReactNode, place: MemberPlace, part?: string) => <Link to={memberAddress(id, place, part)}>{words}</Link>;
  const facts: Array<false | [string, ReactNode, boolean?]> = [
    !crisis && [ 'Phone', <Dial key="dial" of={member} id={id} none="Not on file" /> ], (crisis || (Boolean(speaks) && speaks !== 'English')) && ['Language', speaks ?? 'Not asked yet'],
    Boolean(chart) && ['Allergies', at(allergyLine(chart), 'health'), real], Boolean(chart) && ['Medicines', at(medicineLine(chart), 'medicines')],
    Boolean(d) && ['Last contact', on ? at(`${on === d!.today ? 'Today' : day(on)}${kind ? `, ${kind}` : ''}`, 'calls') : 'None yet'],
    ep?.stage === 'outreach' && !phone && ['Tries', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}${ep.outreach_period ? `, until ${day(ep.outreach_period.ends)}` : ''}`],
    !phone && Boolean(plan) && ['Health plan', at(plan, 'coverage')], !phone && Boolean(d) && ['Care manager', at(manager ? personName(manager) : 'Nobody yet', 'person', ep ? undefined : undefined)],
  ];
  return <Panel title={crisis ? 'Before you call' : 'At a glance'}><dl className="pg-facts">{facts.filter((x): x is [string, ReactNode, boolean?] => Boolean(x)).map(([k, v, bad]) => <div key={k}><dt>{k}</dt><dd className={bad ? 'is-late' : undefined}>{v}</dd></div>)}</dl></Panel>;
}
