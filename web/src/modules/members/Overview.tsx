// The first place of a member answers one question: what do I need to know and do for this person now? The next step with its one button on the band, the way through the program with
// how far they are, what is coming, and what happened last. At its side the few facts of the day and the team. Precedents, looked at on Mobbin on 2026-12-28: Navan's trip page (the next
// thing large, the rest as rows under it), Zoho CRM's contact (facts and people beside the work).
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, dayIn, dueWords, formatClock, formatDate, zoned } from '../../lib/format';
import { taskHere, memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Band, Nones, Path, Rows, type PathStep, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Panel, Status } from '../../ui/Page';
import { VisitPrepared } from '../ai/Drafts';
import { act } from '../cards/data';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { MemberNotice } from './MemberNotice';
import { useMoneyFacts } from './money-facts';
import { NextBand } from './NextBand';
import { OpenCase } from './OpenCase';
import { usePath } from './places';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
/** The step of the way that the next step belongs to is the one that is marked: the band and the way never point at two different things. */
const stepOf = (s: NonNullable<Overview['lead']>) => (/^\/forms\/|^\/plan-forms\/|tab=assessments/.test(s.link ?? '') || /\bassessment\b/i.test(s.title) ? 'assessed' : /^\/care-plans|tab=care-plan/.test(s.link ?? '') || /\bcare plan\b/i.test(s.title) ? 'planned' : /tab=(coverage|authorization)|^#authorization/.test(s.link ?? '') || s.key.startsWith('authorization') ? 'covered' : ({ enroll: 'enrolled', reach: 'reached', contact: 'monthly' } as Record<string, string>)[s.key]);
function inStep(path: PathStep[], lead: Overview['lead']): PathStep[] {
  const at = lead && stepOf(lead); if (!at || !path.some((p) => p.key === at && p.state !== 'done')) return path;
  return path.map((p) => (p.key === at ? { ...p, state: 'now' } : p.state === 'now' ? { ...p, state: 'todo' } : p));
}

/** A member without a case still has a next step when work waits (a referral to decide, a task): the same one the members list shows. */
/** What is in the way, on a phone: under the next step. */
function Waits({ member }: { member: RecordRow }) { const def = useMeta().object('member'); return def ? <MemberNotice def={def} member={member} inPage /> : null; }
function NoCase({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id);
  const q = useQuery({ queryKey: ['records', 'task', 'next-step', [id]], queryFn: () => act<{ today: string; steps: Record<string, { title: string; tone: string; link: string | null; due: string | null } | null> }>('list_next_steps', { member_ids: [id] }) });
  // What leads the page is known before anything shows, so that nothing moves under a finger.
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  const step = q.data?.steps[id]; const late = Boolean(step && (step.tone === 'bad' || (step.due && step.due < q.data!.today)));
  return (
    <div className="mb-stack">
      {step && <Band calm mark={<Icon name={late ? 'late' : 'clock'} size={24} />} title={step.title} actions={step.link ? <Link to={taskHere(id, step.link)}><Button type="primary">Open</Button></Link> : undefined}>{step.due ? late ? <span className="is-late">{dueWords(step.due, q.data!.today).words}</span> : `Due ${dueWords(step.due, q.data!.today).words.replace(/^To/, 'to')}` : undefined}</Band>}
      <Waits member={member} />
      <Coming member={member} today={agencyToday()} led={step?.title} before={[{ key: 'case', icon: 'flag', title: 'No open case', note: `A case opens when a referral for this member is accepted${can('episode.create') ? ', or you open one here' : ''}.`, action: can('referral.view') || can('episode.create') ? <OpenCase member={member} second={Boolean(step)} /> : undefined }]} />
    </div>
  );
}

/** Visits, steps of the case and tasks by day: what is late, then today, then later. The task that leads the page is not said again. */
function Coming({ member, d, today, led, before }: { member: RecordRow; d?: Overview; today: string; /** The task that leads the page of a member without a case. */ led?: string; /** What else is not there yet: with nothing planned either, all of it is said in one card. */ before?: Parameters<typeof Nones>[0]['items'] }) {
  const { personName, can, meta } = useMeta(); const id = String(member.id);
  const visits = useRecords('calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'start_at', op: 'gte', value: `${today}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], sort: [{ field: 'start_at', dir: 'asc' }], pageSize: 2 }, can('calendar_event.view')).data?.records ?? [];
  const open = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, can('task.view')); const total = open.data?.total ?? d?.tasks.total ?? 0;
  type Task = Overview['tasks']['rows'][number]; const rows = ((open.data?.records as Task[] | undefined) ?? d?.tasks.rows ?? []);
  const tasks = rows.filter((t, i, all) => d?.lead?.link !== `/tasks?task=${t.id}` && t.subject !== (d?.lead?.title ?? led) && !d?.holds.some((h) => h.task_id === t.id) && all.findIndex((x) => x.subject === t.subject) === i);
  const who = (u: string | null) => (u ? (u === meta.user.id ? 'You' : personName(u)) : 'Unassigned');
  const items: Array<RowItem & { on: string; first: number }> = [
    ...visits.map((v) => { const at = zoned(String(v.start_at)); return { key: `v-${String(v.id)}`, on: at.format('YYYY-MM-DD'), first: 1, day: at.format('YYYY-MM-DD'), title: String(v._labels?.appointment_type_id ?? v.title ?? 'Visit'), note: `${at.format('dddd')}, ${formatClock(String(v.start_at))}${v.staff_id ? `, ${who(String(v.staff_id))}` : ''}`, to: `/calendar?date=${at.format('YYYY-MM-DD')}&event=${encodeURIComponent(String(v.id))}` }; }),
    ...(d?.steps ?? []).map((s) => ({ key: `s-${s.title}`, on: s.due_date ?? '9', first: 2, icon: 'flag' as const, title: s.title, note: s.owner_id ? who(s.owner_id) : 'Step of the case', ...ends(s.due_date, today) })),
    ...tasks.map((t) => { const now = t.now ?? t.source === 'Safety check'; return { key: t.id, on: now ? '0' : t.due_date ?? '9', first: now ? 0 : 2, icon: 'tasks' as const, title: t.subject, note: who(t.assignee_id), to: taskHere(id, `/tasks?task=${t.id}`), ...(now ? { end: 'Now', late: true } : ends(t.due_date, today)) }; }),
  ].sort((x, y) => x.on.localeCompare(y.on) || x.first - y.first);
  const none = d?.lead || led ? 'Nothing else is planned' : 'Nothing is planned'; const book = can('calendar_event.create') && <Link to={`${memberAddress(id, 'visits')}&add=visit`}>{items.length ? 'Book visit' : <Button>Book visit</Button>}</Link>; const add = can('task.create') && <Link to="?add=task">{items.length ? 'Add task' : <Button>Add task</Button>}</Link>;
  if (!items.length && total <= (d?.lead || led ? 1 : 0)) return open.isLoading ? null : <Nones items={[...(before ?? []), { key: 'coming', icon: 'calendar', title: none, note: 'Visits and tasks stand here by day.', action: book || add ? <>{book}{add}</> : undefined }]} />;
  return (
    <>
    {before && <Nones items={before} />}
    <Panel title="Coming up" extra={<span className="mb-links">{book}{add}</span>}>
      {items.length ? <Rows items={items.slice(0, 5)} /> : <p className="mb-none">{none}.</p>}
      {total > 0 && <Link className="mb-all" to={memberAddress(id, 'tasks')}>{total === 1 ? 'Open the task list' : `All ${total} tasks`}</Link>}
    </Panel>
    </>
  );
}
const ends = (due: string | null, today: string) => { if (!due) return {}; const w = dueWords(due, today); return { end: w.words, late: w.look === 'is-late' }; };

export function CaseOverview({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const id = String(member.id); const path = usePath(id);
  const q = useCase(member.id);
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data; const ep = d.episode; if (!ep) return <NoCase member={member} />;
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : ''); const steps = inStep(path, d.lead); const done = path.filter((p) => p.state === 'done').length;
  const lately: RowItem[] = d.contacts.slice(0, 3).map((c) => ({ key: c.id, day: dayIn(c.date), past: true, title: c.kind === 'note' ? label('note_type', c.outcome) || 'Note' : label('outreach_method', c.method) || 'Contact', note: c.kind === 'note' ? `Note ${c.number ?? ''}`.trim() : label('outreach_outcome', c.outcome), to: c.kind === 'note' ? `/notes/${c.id}` : memberAddress(id, 'calls') }));
  return (
    <div className="mb-stack">
      <CaseChoice cases={d.cases} value={ep.id} />
      {d.lead ? <NextBand calm d={d} step={d.lead} /> : ep.stage !== 'closed' && <Band calm mark={<Icon name="ok" size={24} />} title="Nothing is waiting for you here" actions={can('note.create') ? <Link to={`/notes/new?member=${id}&episode=${ep.id}`}><Button>Write note</Button></Link> : undefined}>{ep.next_contact_due ? `Next contact by ${day(ep.next_contact_due)}.` : 'The case is up to date.'}</Band>}
      <Waits member={member} />
      <VisitPrepared memberId={d.member.id} short />
      {path.length > 0 && <Panel title="The way through the program" extra={<Status tone="none">{done} of {path.length} done</Status>}><Path label="Steps of the program" items={steps} /></Panel>}
      <Coming member={member} d={d} today={d.today} />
      {lately.length > 0 && <Panel title="Last contacts" extra={<Link to={memberAddress(id, 'story', 'timeline')}>Everything that happened</Link>}><Rows items={lately} /></Panel>}
    </div>
  );
}

/** The few facts of the day, each once and each with the way to where it is kept. */
export function AtAGlance({ member }: { member: RecordRow }) {
  const { option, can, personName } = useMeta(); const id = String(member.id); const money = useMoneyFacts(member); const d = useCase(member.id).data; const ep = d?.episode; const label = (name: string, v: unknown) => (v ? option(name, v)?.label ?? String(v) : '');
  const last = [...(d?.contacts ?? [])].sort((x, y) => String(y.date).localeCompare(String(x.date)))[0]; const service = d?.authorizations.service; const lastOn = (last ? dayIn(last.date) : null) ?? ep?.last_contact_on ?? null;
  const late = (on: string | null | undefined) => Boolean(on && d && on < d.today); const at = (words: ReactNode, to: string, bad?: boolean) => <Link className={bad ? 'is-late' : undefined} to={to}>{words}</Link>;
  const facts: Array<false | [ReactNode, ReactNode]> = [
    // With a case the care team stands under these facts and says it.
    Boolean(d) && !ep && Boolean(member.care_manager_id) && ['Care manager', personName(String(member.care_manager_id))],
    Boolean(d) && ['Last contact', lastOn ? at(`${lastOn === d!.today ? 'Today' : day(lastOn)}${last ? `, ${(last.kind === 'note' ? 'note' : label('outreach_method', last.method) || 'contact').toLowerCase()}` : ''}`, memberAddress(id, 'calls')) : 'None yet'],
    ep?.stage === 'outreach' && ['Tries', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}${ep.outreach_period ? `, until ${day(ep.outreach_period.ends)}` : ''}`],
    Boolean(ep?.next_contact_due) && ['Contact due', at(day(ep!.next_contact_due!), memberAddress(id, 'calls'), late(ep!.next_contact_due))],
    ...money.map(([k, v]): [ReactNode, ReactNode] => [k, at(v, memberAddress(id, k === 'Owes' ? 'charges' : 'coverage'))]),
    can('authorization.view') && Boolean(service) && ['Authorized', at(service!.end_date && ['approved', 'partial'].includes(service!.status) ? `Until ${day(service!.end_date)}` : label('auth_status', service!.status), memberAddress(id, 'authorization'))],
    Boolean(service?.units_authorized) && ['Units used', `${service!.units_used ?? 0} of ${service!.units_authorized}`],
    Boolean(member.cin) && !member._masked?.includes('cin') && ['Medi-Cal ID', String(member.cin)],
    Boolean(member.city) && !member._masked?.includes('city') && member.confidential_address !== true && ['Lives in', at(String(member.city), memberAddress(id, 'person'))],
    Boolean(member.number) && ['Member number', String(member.number)],
  ];
  const shown = facts.filter((x): x is [ReactNode, ReactNode] => Boolean(x)); if (!shown.length) return null;
  return <Panel title="At a glance" extra={<Link to={memberAddress(id, 'person')}>All details</Link>}><dl className="pg-facts">{shown.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Panel>;
}
