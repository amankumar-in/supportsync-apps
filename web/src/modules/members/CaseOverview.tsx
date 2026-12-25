// Case overview (research CM-S06): the member's case as one story, in the order staff act on it. First the one next step, then where the
// case stands, what comes next, what holds it back and the last contacts; then coverage, authorizations, consent and the team, each a
// quiet line that opens in place. The actions of the record (note, contact, referral, closing) are in its head (Head.tsx).
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Choose } from '../../ui/Choose';
import { api, ApiError } from '../../lib/api';
import { agencyToday, count, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { DateInput } from '../../platform/FieldInput';
import { Ask } from '../programs/Ask';
import type { IconName } from '../../ui/Icon';
import { Facts, Fold, Folds, Lead, Nothing, Section, Stages, Status, type Tone } from '../../ui/Page';
import { BenefitCard } from '../benefits/BenefitCard';
import { act } from '../cards/data';
import { FormHoldsCard } from '../planforms/FormHoldsCard';
import { AssignDialog, ChangeRequestDialog } from './AssignDialog';
import { ConferenceDialog } from './ConferenceDialog';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import { CaseWork } from '../programs/case/CaseWork';
import { CareGaps } from '../quality/CareGaps';
import { AuthorizationCard } from './AuthorizationCard';
import { useCase, useHolds, type Overview } from './case';
import '../../styles/day.css';
import '../../styles/members.css';
import { Why } from '../../platform/Why';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');

const ICON: Record<string, IconName> = { closing: 'flag', enroll: 'ok', care_manager: 'person', coverage: 'shield', agreement: 'phone', consent: 'signature', service: 'note', contact: 'phone' };

/** The one thing to do now, from the server: a late task, else the step the records ask for. The assistant gives the same answer. */
function NextStep({ d, onEnroll, busy }: { d: Overview; onEnroll: () => void; busy: boolean }) {
  const { can } = useMeta(); const s = d.lead;
  if (!s) return null;
  const button = s.key === 'enroll' ? can('episode.edit') && <Button type="primary" loading={busy} onClick={onEnroll}>Confirm enrollment</Button> : s.link?.startsWith('#') ? <Button type="primary" onClick={() => document.querySelector(s.link!)?.scrollIntoView({ behavior: 'smooth' })}>{s.action}</Button> : s.link && s.action && <Link to={s.link}><Button type="primary">{s.action}</Button></Link>;
  return <Lead icon={s.tone === 'bad' ? 'late' : ICON[s.key] ?? 'clock'} tone={s.tone} title={s.title} actions={button}>{s.detail?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, day)}{s.rule && <Why rule={s.rule} />}</Lead>;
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
  const client = useQueryClient(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [enrolling, setEnrolling] = useState(false); const [conferring, setConferring] = useState(false);
  const [adding, setAdding] = useState(false); const [assigning, setAssigning] = useState<'assign' | 'request' | null>(null);
  const q = useCase(member.id); const [, setParams] = useSearchParams();
  const holds = useHolds(member);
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
  const inOutreach = async () => {
    try { await api(`/api/o/episode/${ep.id}`, { method: 'PATCH', json: { engagement_status: 'outreach_initiated', engagement_status_date: agencyToday() } }); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The status could not be saved.'); }
  };
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  // A fact stands once: the task that leads the page is not listed again.
  // What the next step or a hold already names is not listed a second time.
  const tasks = d.tasks.rows.filter((t) => d.lead?.link !== `/tasks?task=${t.id}` && !holds.some((h) => h.task_id === t.id));
  const due = (v: string | null) => v && <span className={v < d.today ? 'dy-late' : undefined}>{formatDate(v)}</span>;
  const steps = d.steps;
  const at = d.stages.findIndex((s) => s.state === 'current'); const { service, outreach } = d.authorizations; const { ascmi } = d.consent;
  const authTone = (status: string): Tone => (['approved', 'partial'].includes(status) ? 'good' : status === 'denied' ? 'bad' : 'warn');
  const team: Array<[ReactNode, string]> = [
    [ep.care_manager_id ? personName(ep.care_manager_id) : 'Unassigned', 'Lead care manager'], [ep.backup_care_manager_id ? personName(ep.backup_care_manager_id) : 'Unassigned', 'Backup'],
    ...(ep.supervisor_id ? [[personName(ep.supervisor_id), 'Supervisor'] as [ReactNode, string]] : []),
    ...d.team.map((t) => [t.user_id ? personName(t.user_id) : t.name, [label('care_team_role', t.role), t.organization, t.phone ? formatPhone(t.phone) : null].filter(Boolean).join(', ')] as [ReactNode, string]),
  ];
  // One person once, with everything they are on this case.
  const people = team.reduce<Array<[ReactNode, string]>>((all, [n, role]) => { const same = n === 'Unassigned' ? undefined : all.find(([m]) => m === n); if (same) same[1] = [same[1], role].filter(Boolean).join(', '); else all.push([n, role]); return all; }, []);
  const named = people.filter(([n]) => n && n !== 'Unassigned').map(([n]) => String(n));
  return (
    <div className="cs">
      {d.cases.length > 1 && <div className="ss-gap-bottom"><Choose label="Case" value={ep.id} onChange={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', 'case'); n.set('case', id); return n; }, { replace: true })} options={d.cases.map((c) => ({ value: c.id, label: `${c.program ?? c.number}, ${label('episode_stage', c.stage)}` }))} /></div>}
      <NextStep d={d} onEnroll={() => setEnrolling(true)} busy={busy} />
      {enrolling && <Ask title="Confirm enrollment" ok="Confirm enrollment" done="Saved" onClose={() => setEnrolling(false)} initial={{ on: suggested ?? agencyToday() }} run={(v) => enroll(undefined, v.on as string)}>
        <Form.Item name="on" label="Enrollment date" extra={suggested ? `Suggested: ${formatDate(suggested)}, the first signed service.` : undefined} rules={[{ required: true, message: 'Enrollment date is required.' }]}><DateInput what="Enrollment date" max="today" /></Form.Item>
      </Ask>}
      <Stages label="Case stage" at={at < 0 ? d.stages.length : at} items={d.stages.map((s) => ({ key: s.key, label: s.label }))} />
      <Facts items={[
        ['Case', <Link key="ep" to={`/o/episode/${ep.id}?record=1`}>{ep.number}</Link>],
        (ep.engagement_status || ep.outreach_attempts > 0) && ['Engagement', <span key="eng">{label('engagement_status', ep.engagement_status || 'pending')}{ep.stage === 'outreach' && ep.outreach_attempts > 0 && (!ep.engagement_status || ep.engagement_status === 'pending') && can('episode.edit') && <Button type="link" size="small" onClick={() => void inOutreach()}>Set to Currently in outreach</Button>}</span>],
        ep.stage === 'outreach' && ['Outreach attempts', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}`],
        ep.outreach_period && ['Outreach period', <>{ep.outreach_period.days} days, until {formatDate(ep.outreach_period.ends)}{!ep.outreach_period.confirmed && <small className="cs-source">The plan has not confirmed this length</small>}</>],
        Boolean(ep.enrolled_on) && ['enrolled', 'closing', 'closed'].includes(ep.stage) && ['Enrolled', formatDate(ep.enrolled_on)],
        ['Last contact', ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None'],
        Boolean(suggested) && ep.stage === 'outreach' && ['Suggested benefit start', <>{formatDate(suggested)}<small className="cs-source">{ep.billable_status === 'yes' ? 'Billing counts this service.' : ep.billable_status === 'no' ? 'Billing does not count this service.' : 'Billable status not known.'}</small></>],
        ep.next_contact_due && ['Next contact due', <>{due(ep.next_contact_due)}{ep.clock_sources?.next_contact_due?.text && <small className="cs-source">{ep.clock_sources.next_contact_due.text}</small>}</>],
        ep.assessment_done ? ['Assessment done', formatDate(ep.assessment_done)] : ep.assessment_due && ['Assessment due', <>{due(ep.assessment_due)}{ep.clock_sources?.assessment_due?.text && <small className="cs-source">{ep.clock_sources.assessment_due.text}</small>}</>],
        ep.care_plan_done ? ['Care plan done', formatDate(ep.care_plan_done)] : ep.care_plan_due && ['Care plan due', <>{due(ep.care_plan_due)}{ep.clock_sources?.care_plan_due?.text && <small className="cs-source">{ep.clock_sources.care_plan_due.text}</small>}</>],
      ]} />
      <Section title="Open tasks" extra={can('task.create') && <Button type="link" size="small" onClick={() => setAdding(true)}>Add task</Button>}>
        {steps.length + tasks.length === 0 ? <p className="dy-none">{d.tasks.rows.length ? 'No other open tasks' : 'No open tasks'}</p> : (
          <ul className="dy-list">
            {steps.map((s) => <li key={s.title} className="dy-line dy-task"><span className="dy-what"><span>{s.title}</span><small>Workflow step{s.owner_id ? `, ${personName(s.owner_id)}` : ''}</small></span><span className="dy-end">{s.due_date && <span className="dy-date">{day(s.due_date)}</span>}</span></li>)}
            {tasks.map((t) => <li key={t.id} className="dy-line dy-task"><span className="dy-what"><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link><small>{t.assignee_id ? personName(t.assignee_id) : 'Unassigned'}</small></span><span className="dy-end">{!t.due_date ? <span className="dy-date">No due date</span> : t.due_date < d.today ? <Status tone="bad">Due {day(t.due_date)}</Status> : <span className="dy-date">{t.due_date === d.today ? 'Today' : day(t.due_date)}</span>}</span></li>)}
          </ul>
        )}
        {d.tasks.total > 3 && <Link className="dy-more" to={`/tasks?view=all&member=${member.id}`}>All {d.tasks.total} tasks</Link>}
      </Section>
      {holds.length > 0 && (
        <Section title="Holds" count={holds.length}>
          <ul className="dy-list">{holds.map((h) => <li key={h.reason} className="dy-line dy-task"><span className="dy-what cs-wrap">{h.link ? <Link to={h.link}>{h.reason}</Link> : <span>{h.reason}</span>}<small>{[h.kind, h.owner].filter(Boolean).join(' · ')}</small></span></li>)}</ul>
        </Section>
      )}
      <CaseWork episodeId={ep.id} />
      <Section title="Recent contacts" extra={can('note.create') && can('task.create') && ep.stage !== 'closed' && <Button type="link" size="small" onClick={() => setConferring(true)}>Record case conference</Button>}>
        {d.contacts.length === 0 ? <p className="dy-none">No contacts yet</p> : (
          <ul className="dy-list">{d.contacts.map((c) => {
            const how = c.method ? label('outreach_method', c.method) : '';
            return <li key={c.id} className="dy-line dy-task"><span className="dy-what">{c.kind === 'note' ? <Link to={`/notes/${c.id}`}>{label('note_type', c.outcome) || 'Note'}</Link> : <span>Outreach attempt: {label('outreach_outcome', c.outcome)}</span>}<small>{[how, c.by ? personName(c.by) : ''].filter(Boolean).join(', ')}</small></span><span className="dy-end"><span className="dy-date">{c.kind === 'attempt' ? formatDateTime(c.date) : day(c.date)}</span></span></li>;
          })}</ul>
        )}
      </Section>
      {conferring && <ConferenceDialog episodeId={ep.id} memberId={member.id} onClose={(changed) => { setConferring(false); if (changed) void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
      <CareGaps memberId={String(member.id)} />
      <Folds>
        {(!can('authorization.view') || (!service && !outreach)) && (
        <Fold title="Authorizations" summary={service ? `${label('auth_status', service.status)}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}${service.end_date ? `, ends ${formatDate(service.end_date)}${daysTo(service.end_date)}` : ''}` : 'No ECM services authorization'}>
          {service && <p><Link to={`/o/authorization/${service.id}`}>ECM services</Link> <Status tone={authTone(service.status)}>{label('auth_status', service.status)}</Status> {service.start_date ? `${formatDate(service.start_date)} to ${formatDate(service.end_date)}` : 'No dates'}{service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}{service.plan_reference ? `, ${service.plan_reference}` : ''}</p>}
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
        <Fold title="Care team" summary={named.length ? named.join(', ') : 'No one assigned'}>
          <Facts items={people.map(([name, role]) => [role || 'Care team', name])} />
          <div className="cs-team-actions">{can('episode.edit') && <Button size="small" onClick={() => setAssigning('assign')}>Change care manager</Button>}<Button size="small" type="link" onClick={() => setAssigning('request')}>Member asked for a change</Button></div>
        </Fold>
      </Folds>
      <BenefitCard memberId={member.id} />
      {can('authorization.view') && <AuthorizationCard memberId={member.id} onChanged={() => void refresh()} />}
      {can('plan_form.view') && <div id="plan-forms" className="cs-anchor"><PlanFormsCard subject={{ memberId: member.id, episodeId: ep.id }} /></div>}
      {can('plan_form.view') && <FormHoldsCard episodeId={String(ep.id)} />}
      {assigning === 'assign' && <AssignDialog episodeId={String(ep.id)} member={d.member.name} onClose={() => setAssigning(null)} />}
      {assigning === 'request' && <ChangeRequestDialog episodeId={String(ep.id)} onClose={() => setAssigning(null)} />}
      {adding && <RecordForm object="task" open defaults={{ member_id: member.id, episode_id: ep.id, status: 'open' }} title="New task" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void refresh(); }} />}
    </div>
  );
}
