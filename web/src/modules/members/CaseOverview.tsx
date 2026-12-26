import dayjs from 'dayjs';
// The Overview of a person answers one question: what do I need to know and do for this person now? (Research CM-S06; Salesforce's record home and
// athenahealth's chart briefing: the next step, then the few facts of the day.) The next step with its one button, the next visit, the last contact and what is
// due as one strip, what is coming, the team. Each fact stands once: where the case stands is in the head, what is in the way stands under the head (InTheWay),
// what happened is the activity beside the page. Everything else of the case has its own part: the case's facts and dates under Case details (CaseFacts),
// authorizations and plan forms under Coverage and billing, care gaps under Care.
import { VisitPrepared } from '../ai/Drafts';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CaseChoice } from './CaseChoice';
import { api, ApiError } from '../../lib/api';
import { agencyToday, count, dueWords, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { DateInput } from '../../platform/FieldInput';
import { Ask } from '../programs/Ask';
import { Icon, type IconName } from '../../ui/Icon';
import { Facts, Fold, Folds, Lead, MoreActions, Nothing, Panel, Section, Stages, Status, type Tone } from '../../ui/Page';
import { Face } from '../../ui/Face';
import { useRecords } from '../../lib/records';
import { formatClock, zoned } from '../../lib/format';
import { act } from '../cards/data';
import { AssignDialog, ChangeRequestDialog } from './AssignDialog';
import { ConferenceDialog } from './ConferenceDialog';
import { useCase, type Overview } from './case';
import '../../styles/day.css';
import '../../styles/members.css';
import { Why } from '../../platform/Why';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');

const ICON: Record<string, IconName> = { closing: 'flag', enroll: 'ok', care_manager: 'person', coverage: 'shield', agreement: 'phone', consent: 'signature', service: 'note', contact: 'phone' };

/** Parts of the old Case tab that a step of the server names with #, and where they stand now. */
const PART: Record<string, string> = { '#plan-forms': 'case-forms', '#authorization': 'case-authorization' };

/** The one thing to do now, from the server: a late task, else the step the records ask for. The assistant gives the same answer. */
function NextStep({ d, onEnroll, busy }: { d: Overview; onEnroll: () => void; busy: boolean }) {
  const { can } = useMeta(); const s = d.lead;
  if (!s) return null;
  const button = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" loading={busy} onClick={onEnroll}>Confirm enrollment</Button> : s.link?.startsWith('#') ? <Link to={`/o/member/${d.member.id}?tab=${PART[s.link] ?? 'case-details'}`}><Button type="primary">{s.action}</Button></Link> : s.link && s.action && <>{s.also && <Link to={s.also.link}><Button>{s.also.action}</Button></Link>}<Link to={s.link}><Button type="primary">{s.action}</Button></Link></>;
  return <Lead icon={s.tone === 'bad' ? 'late' : ICON[s.key] ?? 'clock'} tone={s.tone} title={s.title} actions={button}>{(() => { const m = /^Due (\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(s.detail ?? ''); const words = s.detail?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, day); const dated = /\b\d{4}\b/.test(s.detail ?? ''); if (!m && (!s.due || dated)) return words; const w = dueWords(m ? dayjs(m[1]).format('YYYY-MM-DD') : s.due!, d.today); const rest = m ? s.detail!.slice(m[0].length).replace(/\b\d{4}-\d{2}-\d{2}\b/g, day) : words ? `. ${words}` : ''; return w.look === 'is-late' ? <><span className="is-late">{w.words}</span>{rest}</> : `Due ${w.words === 'Today' ? 'today' : w.words}${rest}`; })()}{s.rule && <Why rule={s.rule} />}</Lead>;
}

/** The seven core services of an ECM case this month: what a note carries, and what is still missing. */
function CoreServicesFold({ episodeId, today }: { episodeId: string; today: string }) {
  const q = useQuery({ queryKey: ['core-services', episodeId], queryFn: () => act<{ services: Array<{ value: string; label: string; note_on: string | null; note_id: string | null }> }>('get_core_services', { episode_id: episodeId }) });
  if (!q.data) return null;
  const rows = q.data.services; const month = today.slice(0, 7); const missing = rows.filter((s) => s.note_on?.slice(0, 7) !== month);
  return (
    <Fold title="ECM core services" summary={missing.length ? `${rows.length - missing.length} of ${rows.length} on a note this month` : 'All on a note this month'}>
      <ul className="dy-list">{rows.map((s) => <li key={s.value} className="dy-line dy-task"><span className="dy-what"><span>{s.label}</span><small>{s.note_id ? <Link to={`/notes/${s.note_id}`}>Note of {formatDate(s.note_on!)}</Link> : 'No note yet'}</small></span><span className="dy-end">{s.note_on?.slice(0, 7) !== month && <Status tone="warn">Missing this month</Status>}</span></li>)}</ul>
    </Fold>
  );
}

const DOC_STATE = { present: 'On file', declined: 'Declined', expired: 'Expired', missing: 'Missing' } as const;
/** Days left of an authorization that has not ended yet (ELIG-206). */
const daysTo = (end: string) => { const n = Math.round((Date.parse(end.slice(0, 10)) - Date.parse(agencyToday())) / 86_400_000); return n >= 0 ? ` (${count(n, 'day')} left)` : ''; };

/** A member without a case still has a next step when work waits (a referral to decide, a task): the same one the members list shows. */
function NoCase({ memberId }: { memberId: string }) {
  const q = useQuery({ queryKey: ['records', 'task', 'next-step', [memberId]], queryFn: () => act<{ today: string; steps: Record<string, { title: string; tone: string; link: string | null; due: string | null } | null> }>('list_next_steps', { member_ids: [memberId] }) });
  const step = q.data?.steps[memberId]; const late = Boolean(step && (step.tone === 'bad' || (step.due && step.due < q.data!.today)));
  return (
    <>
      {step && <Lead icon={late ? 'late' : 'clock'} tone={late ? 'bad' : undefined} title={step.title} actions={step.link ? <Link to={step.link}><Button type="primary">Open</Button></Link> : undefined}>{step.due ? `Due ${formatDate(step.due)}` : undefined}</Lead>}
      <Nothing title="No open case" action={<Link to="/referrals"><Button>Referral inbox</Button></Link>} />
    </>
  );
}

export function CaseOverview({ member }: { member: RecordRow }) {
  const { personName, option, can } = useMeta();
  const client = useQueryClient(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [enrolling, setEnrolling] = useState(false);
  const [adding, setAdding] = useState(false);
  const q = useCase(member.id);
  // The next visit stands with what is coming, and opens its own page.
  const soon = useRecords('calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'start_at', op: 'gte', value: `${agencyToday()}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], sort: [{ field: 'start_at', dir: 'asc' }], pageSize: 2 }, can('calendar_event.view')).data?.records ?? [];
  // The case's answer holds three tasks; when more are open, the page asks for them, so that Late or next is never short by the ones it leaves out.
  const open = useRecords('task', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 8 }, Boolean(q.data && q.data.tasks.total > q.data.tasks.rows.length));
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const ep = d.episode;
  if (!ep) return <NoCase memberId={String(member.id)} />;
  const refresh = () => client.invalidateQueries({ queryKey: ['case', member.id] });
  const enroll = async (without_service?: boolean, on?: string) => {
    setBusy(true);
    try { const r = await act<{ enrolled_on: string }>('confirm_enrollment', { episode_id: ep.id, without_service, on }); void message.success(`Enrolled on ${formatDate(r.enrolled_on)}.`); await client.invalidateQueries(); }
    catch (e) {
      if (e instanceof ApiError && e.code === 'no_billable_service') modal.confirm({ title: 'No billable ECM service yet', content: 'Only outreach is signed for this case. Enroll the member anyway?', okText: 'Enroll anyway', onOk: () => enroll(true) });
      else void message.error(e instanceof Error ? e.message : 'Enrollment could not be confirmed.');
    } finally { setBusy(false); }
  };
  const suggested = ep.benefit_start_suggested ? String(ep.benefit_start_suggested).slice(0, 10) : null;
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  // A fact stands once: the task that leads the page is not listed again.
  // Two open tasks with the same words are one line here (the earlier one), and the lead is never repeated.
  const rows = (open.data?.records as typeof d.tasks.rows | undefined) ?? d.tasks.rows;
  const tasks = rows.filter((t, i, all) => d.lead?.link !== `/tasks?task=${t.id}` && t.subject !== d.lead?.title && !d.holds.some((h) => h.task_id === t.id) && all.findIndex((x) => x.subject === t.subject) === i);
  // A workflow step that already has its task is that task: the server leaves it out.
  const steps = d.steps;
  const { service } = d.authorizations;
  const visitDay = (at: string) => (String(at).slice(0, 10) === d.today ? 'Today' : day(String(at)));
  const visit = soon[0]; const last = [...d.contacts].sort((x, y) => String(y.date).localeCompare(String(x.date)))[0];
  const to = (tab: string) => `/o/member/${member.id}?tab=${tab}`;
  // The few facts of the day. A date that is met leaves the strip; all of them stay under Case details.
  const now: Array<false | null | undefined | { key: string; label: string; value: ReactNode; note?: ReactNode; late?: boolean; soon?: boolean }> = [
    can('calendar_event.view') && { key: 'visit', label: 'Next visit', value: visit ? <Link to={`/calendar?date=${zoned(String(visit.start_at)).format('YYYY-MM-DD')}&event=${encodeURIComponent(String(visit.id))}`}>{visitDay(String(visit.start_at))}, {formatClock(String(visit.start_at))}</Link> : 'None booked', note: visit ? String(visit._labels?.appointment_type_id ?? visit.title ?? '') : undefined },
    { key: 'contact', label: 'Last contact', value: last ? visitDay(last.date) : ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None yet', note: last ? (last.kind === 'note' ? label('note_type', last.outcome) || 'Note' : [label('outreach_method', last.method) || 'Contact', label('outreach_outcome', last.outcome).toLowerCase()].filter(Boolean).join(', ')) : undefined },
    ep.stage === 'outreach' && { key: 'outreach', label: 'Outreach', value: `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''} ${ep.outreach_attempts === 1 && !ep.outreach_attempts_required ? 'attempt' : 'attempts'}`, note: ep.outreach_period ? `Until ${formatDate(ep.outreach_period.ends)}` : undefined },
    Boolean(ep.next_contact_due) && ep.next_contact_due !== null && { key: 'next', label: 'Contact due', value: formatDate(ep.next_contact_due), late: ep.next_contact_due < d.today },
    !ep.assessment_done && Boolean(ep.assessment_due) && ep.assessment_due !== null && { key: 'assessment', label: 'Assessment due', value: formatDate(ep.assessment_due), late: ep.assessment_due < d.today },
    !ep.care_plan_done && Boolean(ep.care_plan_due) && ep.care_plan_due !== null && { key: 'plan', label: 'Care plan due', value: formatDate(ep.care_plan_due), late: ep.care_plan_due < d.today },
    can('authorization.view') && ep.stage !== 'referral' && { key: 'auth', label: 'Authorization', value: <Link to={to('case-authorization')}>{!service ? 'None' : service.end_date && ['approved', 'partial'].includes(service.status) ? `Until ${formatDate(service.end_date)}` : label('auth_status', service.status)}</Link>, note: service?.units_authorized ? `${service.units_used ?? 0} of ${service.units_authorized} units used` : undefined, soon: Boolean(d.alerts?.some((a) => a.kind === 'authorization')) },
  ];
  const facts = now.filter((x): x is Exclude<typeof x, false | null | undefined> => Boolean(x));
  const coming = [...steps.map((s) => ({ key: `s-${s.title}`, what: <span>{s.title}</span>, who: s.owner_id ? personName(s.owner_id) : 'Workflow step', due: s.due_date, now: false })), ...tasks.map((t) => ({ key: t.id, what: <Link to={`/tasks?task=${t.id}`}>{t.subject}</Link>, who: t.assignee_id ? personName(t.assignee_id) : 'Unassigned', due: t.due_date, now: t.now ?? t.source === 'Safety check' }))]
    // By day: what is late, then today, then later; what has no day comes last.
    // A person who may be in danger comes before everything, also before what is late.
    .sort((x, y) => Number(y.now) - Number(x.now) || String(x.due ?? '9').localeCompare(String(y.due ?? '9')));
  return (
    <div className="ov">
      <CaseChoice cases={d.cases} value={ep.id} />
      {d.lead && <Panel tone="next"><NextStep d={d} onEnroll={() => setEnrolling(true)} busy={busy} /></Panel>}
      {enrolling && <Ask title="Confirm enrollment" ok="Confirm enrollment" done="Saved" onClose={() => setEnrolling(false)} initial={{ on: suggested ?? agencyToday() }} run={(v) => enroll(undefined, v.on as string)}>
        <Form.Item name="on" label="Enrollment date" extra={suggested ? `Suggested: ${formatDate(suggested)}, the first signed service.` : undefined} rules={[{ required: true, message: 'Enrollment date is required.' }]}><DateInput what="Enrollment date" max="today" /></Form.Item>
      </Ask>}
      <dl className="pg-panel ov-now">{facts.map((f) => <div key={f.key}><dt>{f.label}</dt><dd className={f.late ? 'is-late' : f.soon ? 'is-soon' : undefined}>{f.value}</dd>{f.note && <dd className="ov-note">{f.note}</dd>}</div>)}</dl>
      <VisitPrepared memberId={d.member.id} short />
      <Panel title={coming.slice(0, 3).some((r) => r.now || (r.due && r.due < d.today)) ? 'Late or next' : 'Next'} flush extra={can('task.create') && <Button type="link" size="small" onClick={() => setAdding(true)}>Add task</Button>}>
        {coming.length === 0 ? <p className="ov-none">{d.lead ? 'Nothing else is open' : 'No open tasks'}</p> : (
          <ul className="ov-rows">{coming.slice(0, 3).map((r) => <li key={r.key}><span className="ov-what">{r.what}<small>{r.who}</small></span>{r.now ? <span className="ov-date is-late">Now</span> : r.due && <span className={`ov-date ${dueWords(r.due, d.today).look}`}>{dueWords(r.due, d.today).words}</span>}</li>)}</ul>
        )}
        {d.tasks.total > 0 && <Link className={coming.length > 3 ? 'ov-all' : 'ov-all is-phone'} to={`/tasks?view=all&member=${member.id}`}>All {d.tasks.total} tasks</Link>}
      </Panel>
      {adding && <RecordForm object="task" open defaults={{ member_id: member.id, episode_id: ep.id, status: 'open' }} title="New task" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void refresh(); }} />}
    </div>
  );
}

/** Who works on the case, beside every tab of the person. */
export function CareTeam({ member }: { member: RecordRow }) {
  const { personName, option, can } = useMeta(); const client = useQueryClient(); const d = useCase(member.id).data; const ep = d?.episode;
  const [conferring, setConferring] = useState(false); const [assigning, setAssigning] = useState<'assign' | 'request' | null>(null);
  if (!d || !ep) return null;
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  const team: Array<[ReactNode, string]> = [
    [ep.care_manager_id ? personName(ep.care_manager_id) : 'Unassigned', 'Lead care manager'], [ep.backup_care_manager_id ? personName(ep.backup_care_manager_id) : 'Unassigned', 'Backup'],
    ...(ep.supervisor_id ? [[personName(ep.supervisor_id), 'Supervisor'] as [ReactNode, string]] : []),
    ...d.team.map((t) => [t.user_id ? personName(t.user_id) : t.name, [label('care_team_role', t.role), t.organization, t.phone ? formatPhone(t.phone) : null].filter(Boolean).join(', ')] as [ReactNode, string]),
  ];
  // One person once, with everything they are on this case.
  const people = team.reduce<Array<[ReactNode, string]>>((all, [n, role]) => { const same = n === 'Unassigned' ? undefined : all.find(([m]) => m === n); if (same) same[1] = [same[1], role].filter(Boolean).join(', '); else all.push([n, role]); return all; }, []);
  return (
    <>
      <Section title="Care team" extra={<MoreActions label="Care team actions" items={[
        ...(can('episode.edit') ? [{ key: 'assign', label: 'Change care manager', onClick: () => setAssigning('assign') }] : []),
        { key: 'request', label: 'Member asked for a change', onClick: () => setAssigning('request') },
        ...(can('note.create') && can('task.create') && ep.stage !== 'closed' ? [{ key: 'conference', label: 'Record case conference', onClick: () => setConferring(true) }] : []),
      ]} />}>
        <ul className="ov-team">{people.map(([name, role], i) => <li key={i}>{name !== 'Unassigned' ? <Face name={String(name)} /> : <span className="ov-seat"><Icon name="person" size={16} /></span>}<span className="ov-what"><span>{name === 'Unassigned' ? `No ${role.toLowerCase()}` : name}</span><small>{name === 'Unassigned' ? 'Not assigned' : role || 'Care team'}</small></span>{name === 'Unassigned' && can('episode.edit') && <Button size="small" onClick={() => setAssigning('assign')}>Assign</Button>}</li>)}</ul>
      </Section>
      {conferring && <ConferenceDialog episodeId={ep.id} memberId={member.id} onClose={(changed) => { setConferring(false); if (changed) void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
      {assigning === 'assign' && <AssignDialog episodeId={String(ep.id)} member={d.member.name} onClose={() => setAssigning(null)} />}
      {assigning === 'request' && <ChangeRequestDialog episodeId={String(ep.id)} onClose={() => setAssigning(null)} />}
    </>
  );
}

/** Where the case stands and its dates, with where each date comes from: the first part of Case details. */
export function CaseFacts({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const client = useQueryClient(); const { message } = App.useApp(); const d = useCase(member.id).data; const ep = d?.episode;
  if (!d || !ep) return null;
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  const due = (v: string | null) => v && <span className={v < d.today ? 'l-bad l-strong' : undefined}>{formatDate(v)}</span>;
  const suggested = ep.benefit_start_suggested ? String(ep.benefit_start_suggested).slice(0, 10) : null;
  const at = d.stages.findIndex((s) => s.state === 'current'); const { service, outreach } = d.authorizations; const { ascmi } = d.consent;
  const authTone = (status: string): Tone => (['approved', 'partial'].includes(status) ? 'good' : status === 'denied' ? 'bad' : 'warn');
  const inOutreach = async () => {
    try { await api(`/api/o/episode/${ep.id}`, { method: 'PATCH', json: { engagement_status: 'outreach_initiated', engagement_status_date: agencyToday() } }); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The status could not be saved.'); }
  };
  return (
    <div className="ov-facts">
      <Stages label="Case stage" at={at < 0 ? d.stages.length : at} items={d.stages.map((s) => ({ key: s.key, label: s.label }))} />
      <Facts items={[
        (ep.engagement_status || ep.outreach_attempts > 0) && ['Engagement', <span key="eng">{label('engagement_status', ep.engagement_status || 'pending')}{ep.stage === 'outreach' && ep.outreach_attempts > 0 && (!ep.engagement_status || ep.engagement_status === 'pending') && can('episode.edit') && <Button type="link" size="small" onClick={() => void inOutreach()}>Set to Currently in outreach</Button>}</span>],
        ep.stage === 'outreach' && ['Outreach attempts', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}`],
        ep.outreach_period && ['Outreach period', <>{ep.outreach_period.days} days, until {formatDate(ep.outreach_period.ends)}{!ep.outreach_period.confirmed && <small className="l-faint l-block l-small">The plan has not confirmed this length</small>}</>],
        Boolean(ep.enrolled_on) && ['enrolled', 'closing', 'closed'].includes(ep.stage) && ['Enrolled', formatDate(ep.enrolled_on)],
        ['Last contact', ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None'],
        Boolean(suggested) && ep.stage === 'outreach' && ['Suggested benefit start', <>{formatDate(suggested)}<small className="l-faint l-block l-small">{ep.billable_status === 'yes' ? 'Billing counts this service.' : ep.billable_status === 'no' ? 'Billing does not count this service.' : 'Billable status not known.'}</small></>],
        ep.next_contact_due && ['Next contact due', <>{due(ep.next_contact_due)}{ep.clock_sources?.next_contact_due?.text && <small className="l-faint l-block l-small">{ep.clock_sources.next_contact_due.text}</small>}</>],
        ep.assessment_done ? ['Assessment done', formatDate(ep.assessment_done)] : ep.assessment_due && ['Assessment due', <>{due(ep.assessment_due)}{ep.clock_sources?.assessment_due?.text && <small className="l-faint l-block l-small">{ep.clock_sources.assessment_due.text}</small>}</>],
        ep.care_plan_done ? ['Care plan done', formatDate(ep.care_plan_done)] : ep.care_plan_due && ['Care plan due', <>{due(ep.care_plan_due)}{ep.clock_sources?.care_plan_due?.text && <small className="l-faint l-block l-small">{ep.clock_sources.care_plan_due.text}</small>}</>],
      ]} />
      <Folds>
        {(service || outreach) && (
        <Fold title="Authorizations" summary={service ? `${label('auth_status', service.status)}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}${service.end_date ? `, ends ${formatDate(service.end_date)}${daysTo(service.end_date)}` : ''}` : 'No ECM services authorization'}>
          {service && <p><Link to={`/o/authorization/${service.id}`}>{ep.ecm ? 'ECM services' : 'Services'}</Link> <Status tone={authTone(service.status)}>{label('auth_status', service.status)}</Status> {service.start_date ? `${formatDate(service.start_date)} to ${formatDate(service.end_date)}` : 'No dates'}{service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}{service.plan_reference ? `, ${service.plan_reference}` : ''}</p>}
          {outreach && <p><Link to={`/o/authorization/${outreach.id}`}>Outreach</Link> <Status tone={authTone(outreach.status)}>{label('auth_status', outreach.status)}</Status> Until {formatDate(outreach.end_date)}{outreach.plan_reference ? `, ${outreach.plan_reference}` : ''}</p>}
          {!service && !outreach && <p>No authorization on file.</p>}
        </Fold>
        )}
        {(ep.key_dates?.length ?? 0) > 0 && (
          <Fold title="Key dates" summary={`${ep.key_dates!.at(-1)!.label} ${formatDate(ep.key_dates!.at(-1)!.on)}`}>
            <Facts items={ep.key_dates!.map((d) => [d.label, formatDate(d.on)])} />
          </Fold>
        )}
        {(ep.documents?.length ?? 0) > 0 && (
          <Fold title="Documents needed" summary={ep.documents!.every((x) => x.state === 'present' || x.state === 'declined') ? 'All answered' : `${ep.documents!.filter((x) => x.state === 'missing' || x.state === 'expired').length} missing or expired`}>
            {ep.documents!.map((x) => <p key={x.key}>{x.label} <Status tone={x.state === 'present' ? 'good' : x.state === 'declined' ? 'none' : 'warn'}>{DOC_STATE[x.state]}</Status>{x.on ? ` ${formatDate(x.on)}` : ''}</p>)}
            <Link to={`/o/member/${member.id}?tab=documents`}>Open documents</Link>
          </Fold>
        )}
        <Fold title="Consent" summary={`${ascmi ? `ASCMI ${label('consent_status', ascmi.status).toLowerCase()}` : 'No ASCMI consent on file'}, ${d.consent.releases} ${d.consent.releases === 1 ? 'release' : 'releases'} of information`}>
          {ascmi && <p>ASCMI <Status tone={['active', 'expiring'].includes(ascmi.status) ? 'good' : ascmi.status === 'declined' ? 'warn' : 'none'}>{label('consent_status', ascmi.status)}</Status>{ascmi.signed_on ? ` Signed ${formatDate(ascmi.signed_on)}` : ''}{ascmi.expires_on ? `, expires ${formatDate(ascmi.expires_on)}` : ''}</p>}
          <Link to={`/o/member/${member.id}?tab=documents&sub=chart-consents`}>Open consents</Link>
        </Fold>
        {ep.ecm && can('note.view') && <CoreServicesFold episodeId={String(ep.id)} today={d.today} />}
      </Folds>
    </div>
  );
}
