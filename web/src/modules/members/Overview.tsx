// The first place of a member answers one question: what do I need to know and do for this person now? The next step with its one button on the band, the way through the program with
// how far they are, what is coming, and what happened last. At its side the few facts of the day and the team. Precedents, looked at on Mobbin on 2026-12-28: Navan's trip page (the next
// thing large, the rest as rows under it), Zoho CRM's contact (facts and people beside the work).
import dayjs from 'dayjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, dayIn, dueWords, formatClock, formatDate, zoned } from '../../lib/format';
import { taskHere, memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { Why } from '../../platform/Why';
import { Band, Path, Ring, Rows, type PathStep, type RowItem } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Panel, Status } from '../../ui/Page';
import { VisitPrepared } from '../ai/Drafts';
import { act } from '../cards/data';
import { cGet, type ResponseView } from '../clinical/api';
import { pagesOf, stepsOf, topicState } from '../clinical/interview/steps';
import { Ask } from '../programs/Ask';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { useMoneyFacts } from './money-facts';
import { OpenCase } from './OpenCase';
import { usePath } from './places';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
const ICON: Record<string, IconName> = { closing: 'flag', enroll: 'ok', care_manager: 'person', coverage: 'shield', agreement: 'phone', consent: 'signature', service: 'note', contact: 'phone', reach: 'phone', authorization: 'seal' };
/** Parts of the page that a step of the server names with #, and where they stand. */
const partOf = (id: string, link: string) => (link === '#plan-forms' ? memberAddress(id, 'authorization', 'case-forms') : link === '#authorization' ? memberAddress(id, 'authorization') : memberAddress(id, 'story', 'case-details'));

/** How far a started comprehensive assessment is: topics answered of topics asked. */
function useTopics(link: string | null | undefined): { done: number; total: number; next: string | null } | null {
  const id = /^\/forms\/responses\/([0-9a-f-]{36})/.exec(link ?? '')?.[1];
  const v = useQuery({ queryKey: ['clinical', 'response', id, 'topics'], queryFn: () => cGet<ResponseView>(`/responses/${id}`), enabled: Boolean(id) }).data;
  if (!v?.evaluation || !v.definition || v.response.form_key !== 'ecm_comprehensive_assessment') return null;
  const steps = stepsOf(v.definition, v.evaluation); const pages = pagesOf(steps); const open = pages.filter((p) => !topicState(steps, p.key, v.evaluation!).full);
  return pages.length ? { done: pages.length - open.length, total: pages.length, next: open[0] ? (typeof open[0].title === 'string' ? open[0].title : (open[0].title as { en?: string }).en ?? null) : null } : null;
}

/** The step of the way that the next step belongs to is the one that is marked: the band and the way never point at two different things. */
const stepOf = (s: NonNullable<Overview['lead']>) => (/^\/forms\/|^\/plan-forms\/|tab=assessments/.test(s.link ?? '') || /\bassessment\b/i.test(s.title) ? 'assessed' : /^\/care-plans|tab=care-plan/.test(s.link ?? '') || /\bcare plan\b/i.test(s.title) ? 'planned' : /tab=(coverage|authorization)|^#authorization/.test(s.link ?? '') || s.key.startsWith('authorization') ? 'covered' : ({ enroll: 'enrolled', reach: 'reached', contact: 'monthly' } as Record<string, string>)[s.key]);
function inStep(path: PathStep[], lead: Overview['lead']): PathStep[] {
  const at = lead && stepOf(lead); if (!at || !path.some((p) => p.key === at && p.state !== 'done')) return path;
  return path.map((p) => (p.key === at ? { ...p, state: 'now' } : p.state === 'now' ? { ...p, state: 'todo' } : p));
}

/** The one thing to do now, from the server: a late task, else the step the records ask for. The assistant and the members list give the same answer. */
function Next({ d, onEnroll, busy }: { d: Overview; onEnroll: () => void; busy: boolean }) {
  const { can } = useMeta(); const s = d.lead; const topics = useTopics(s?.link); if (!s) return null;
  const button = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" loading={busy} onClick={onEnroll}>Confirm enrollment</Button> : s.link && s.action && <>{s.also && <Link to={s.also.link}><Button>{s.also.action}</Button></Link>}<Link to={s.link.startsWith('#') ? partOf(d.member.id, s.link) : taskHere(d.member.id, s.link)}><Button type="primary">{topics && topics.done > 0 ? 'Continue' : s.action}</Button></Link></>;
  const said = (() => {
    const lead = /^Urgent\. (?=Due )/.exec(s.detail ?? '')?.[0] ?? ''; const all = (s.detail ?? '').slice(lead.length); const m = /^Due (\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(all); const words = s.detail?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, day); const dated = /\b\d{4}\b/.test(s.detail ?? '');
    if (!m && (!s.due || dated || words?.startsWith('Due'))) return words; const w = dueWords(m ? dayjs(m[1]).format('YYYY-MM-DD') : s.due!, d.today); const rest = m ? all.slice(m[0].length).replace(/^, [^.]*overdue/, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, day) : words ? `. ${words}` : '.';
    return w.look === 'is-late' ? <>{lead}<span className="is-late">{w.words}</span>{rest}</> : `${lead}Due ${w.words === 'Today' ? 'today' : w.words}${rest}`;
  })();
  return <Band mark={topics ? <Ring on="band" done={topics.done} total={topics.total} label="Topics done" /> : <Icon name={s.tone === 'bad' ? 'late' : ICON[s.key] ?? 'clock'} size={24} />} title={s.title} actions={button}>{topics?.next ? `Next topic: ${topics.next}. ` : null}{said}{s.rule && <Why rule={s.rule} />}</Band>;
}

/** A member without a case still has a next step when work waits (a referral to decide, a task): the same one the members list shows. */
function NoCase({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id);
  const q = useQuery({ queryKey: ['records', 'task', 'next-step', [id]], queryFn: () => act<{ today: string; steps: Record<string, { title: string; tone: string; link: string | null; due: string | null } | null> }>('list_next_steps', { member_ids: [id] }) });
  const step = q.data?.steps[id]; const late = Boolean(step && (step.tone === 'bad' || (step.due && step.due < q.data!.today)));
  return (
    <div className="mb-stack">
      {step && <Band mark={<Icon name={late ? 'late' : 'clock'} size={24} />} title={step.title} actions={step.link ? <Link to={taskHere(id, step.link)}><Button type="primary">Open</Button></Link> : undefined}>{step.due ? late ? <span className="is-late">{dueWords(step.due, q.data!.today).words}</span> : `Due ${dueWords(step.due, q.data!.today).words.replace(/^To/, 'to')}` : undefined}</Band>}
      <Band calm mark={<Icon name="flag" size={24} />} title="No open case" actions={can('referral.view') || can('episode.create') ? <OpenCase member={member} /> : undefined}>A case opens when a referral for this member is accepted{can('episode.create') ? ', or you open one here' : ''}.</Band>
      <Coming member={member} today={agencyToday()} />
    </div>
  );
}

/** Visits, steps of the case and tasks by day: what is late, then today, then later. The task that leads the page is not said again. */
function Coming({ member, d, today }: { member: RecordRow; d?: Overview; today: string }) {
  const { personName, can, meta } = useMeta(); const id = String(member.id);
  const visits = useRecords('calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'start_at', op: 'gte', value: `${today}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], sort: [{ field: 'start_at', dir: 'asc' }], pageSize: 2 }, can('calendar_event.view')).data?.records ?? [];
  const open = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, can('task.view')); const total = open.data?.total ?? d?.tasks.total ?? 0;
  type Task = Overview['tasks']['rows'][number]; const rows = ((open.data?.records as Task[] | undefined) ?? d?.tasks.rows ?? []);
  const tasks = rows.filter((t, i, all) => d?.lead?.link !== `/tasks?task=${t.id}` && t.subject !== d?.lead?.title && !d?.holds.some((h) => h.task_id === t.id) && all.findIndex((x) => x.subject === t.subject) === i);
  const who = (u: string | null) => (u ? (u === meta.user.id ? 'You' : personName(u)) : 'Unassigned');
  const items: Array<RowItem & { on: string; first: number }> = [
    ...visits.map((v) => { const at = zoned(String(v.start_at)); return { key: `v-${String(v.id)}`, on: at.format('YYYY-MM-DD'), first: 1, day: at.format('YYYY-MM-DD'), title: String(v._labels?.appointment_type_id ?? v.title ?? 'Visit'), note: `${at.format('dddd')}, ${formatClock(String(v.start_at))}${v.staff_id ? `, ${who(String(v.staff_id))}` : ''}`, to: `/calendar?date=${at.format('YYYY-MM-DD')}&event=${encodeURIComponent(String(v.id))}` }; }),
    ...(d?.steps ?? []).map((s) => ({ key: `s-${s.title}`, on: s.due_date ?? '9', first: 2, icon: 'flag' as const, title: s.title, note: s.owner_id ? who(s.owner_id) : 'Step of the case', ...ends(s.due_date, today) })),
    ...tasks.map((t) => { const now = t.now ?? t.source === 'Safety check'; return { key: t.id, on: now ? '0' : t.due_date ?? '9', first: now ? 0 : 2, icon: 'tasks' as const, title: t.subject, note: who(t.assignee_id), to: taskHere(id, `/tasks?task=${t.id}`), ...(now ? { end: 'Now', late: true } : ends(t.due_date, today)) }; }),
  ].sort((x, y) => x.on.localeCompare(y.on) || x.first - y.first);
  return (
    <Panel title="Coming up" extra={<span className="mb-links">{can('calendar_event.create') && <Link to={`${memberAddress(id, 'visits')}&add=visit`}>Book visit</Link>}{can('task.create') && <Link to="?add=task">Add task</Link>}</span>}>
      {items.length ? <Rows items={items.slice(0, 5)} /> : <p className="mb-none">{d?.lead ? 'Nothing else is planned.' : 'Nothing is planned. Book visit or add a task.'}</p>}
      {total > 0 && <Link className="mb-all" to={memberAddress(id, 'tasks')}>{total === 1 ? 'Open the task list' : `All ${total} tasks`}</Link>}
    </Panel>
  );
}
const ends = (due: string | null, today: string) => { if (!due) return {}; const w = dueWords(due, today); return { end: w.words, late: w.look === 'is-late' }; };

export function CaseOverview({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const id = String(member.id); const path = usePath(id);
  const client = useQueryClient(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [enrolling, setEnrolling] = useState(false);
  const q = useCase(member.id);
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data; const ep = d.episode; if (!ep) return <NoCase member={member} />;
  const enroll = async (without_service?: boolean, on?: string) => {
    setBusy(true);
    try { const r = await act<{ enrolled_on: string }>('confirm_enrollment', { episode_id: ep.id, without_service, on }); void message.success(`Enrolled on ${formatDate(r.enrolled_on)}.`); await client.invalidateQueries(); }
    catch (e) {
      if (e instanceof ApiError && e.code === 'no_billable_service') modal.confirm({ title: 'No billable ECM service yet', content: 'Only outreach is signed for this case. Enroll the member anyway?', okText: 'Enroll anyway', onOk: () => enroll(true) });
      else void message.error(e instanceof Error ? e.message : 'Enrollment could not be confirmed.');
    } finally { setBusy(false); }
  };
  const suggested = ep.benefit_start_suggested ? String(ep.benefit_start_suggested).slice(0, 10) : null; const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : ''); const steps = inStep(path, d.lead); const done = path.filter((p) => p.state === 'done').length;
  const lately: RowItem[] = d.contacts.slice(0, 3).map((c) => ({ key: c.id, day: dayIn(c.date), past: true, title: c.kind === 'note' ? label('note_type', c.outcome) || 'Note' : label('outreach_method', c.method) || 'Contact', note: c.kind === 'note' ? `Note ${c.number ?? ''}`.trim() : label('outreach_outcome', c.outcome), to: c.kind === 'note' ? `/notes/${c.id}` : memberAddress(id, 'calls') }));
  return (
    <div className="mb-stack">
      <CaseChoice cases={d.cases} value={ep.id} />
      {d.lead ? <Next d={d} onEnroll={() => setEnrolling(true)} busy={busy} /> : ep.stage !== 'closed' && <Band calm mark={<Icon name="ok" size={24} />} title="Nothing is waiting for you here" actions={can('note.create') ? <Link to={`/notes/new?member=${id}&episode=${ep.id}`}><Button>Write note</Button></Link> : undefined}>{ep.next_contact_due ? `Next contact by ${day(ep.next_contact_due)}.` : 'The case is up to date.'}</Band>}
      {enrolling && <Ask title="Confirm enrollment" ok="Confirm enrollment" done="Saved" onClose={() => setEnrolling(false)} initial={{ on: suggested ?? agencyToday() }} run={(v) => enroll(undefined, v.on as string)}>
        <Form.Item name="on" label="Enrollment date" extra={suggested ? `Suggested: ${formatDate(suggested)}, the first signed service.` : undefined} rules={[{ required: true, message: 'Enrollment date is required.' }]}><DateInput what="Enrollment date" max="today" /></Form.Item>
      </Ask>}
      <VisitPrepared memberId={d.member.id} short />
      {path.length > 0 && <Panel title="The way through the program" extra={<Status tone="none">{done} of {path.length} done</Status>}><Path label="Steps of the program" items={steps} /></Panel>}
      <Coming member={member} d={d} today={d.today} />
      {lately.length > 0 && <Panel title="Last contacts" extra={<Link to={memberAddress(id, 'story', 'timeline')}>Everything that happened</Link>}><Rows items={lately} /></Panel>}
    </div>
  );
}

/** The few facts of the day, each once and each with the way to where it is kept. */
export function AtAGlance({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const id = String(member.id); const money = useMoneyFacts(member); const d = useCase(member.id).data; const ep = d?.episode; const label = (name: string, v: unknown) => (v ? option(name, v)?.label ?? String(v) : '');
  const last = [...(d?.contacts ?? [])].sort((x, y) => String(y.date).localeCompare(String(x.date)))[0]; const service = d?.authorizations.service; const lastOn = (last ? dayIn(last.date) : null) ?? ep?.last_contact_on ?? null;
  const late = (on: string | null | undefined) => Boolean(on && d && on < d.today); const at = (words: ReactNode, to: string, bad?: boolean) => <Link className={bad ? 'is-late' : undefined} to={to}>{words}</Link>;
  const facts: Array<false | [ReactNode, ReactNode]> = [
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
