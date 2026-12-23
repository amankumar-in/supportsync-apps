// Case overview (research CM-S06): the member's case as one story, in the order staff act on it. First the one next step, then where the
// case stands, what comes next, what holds it back and the last contacts; then coverage, authorizations, consent and the team, each a
// quiet line that opens in place. The actions of the record (note, contact, referral, closing) are in its head (Head.tsx).
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Facts, Fold, Folds, Lead, Nothing, Section, Stages, Status, type Tone } from '../../ui/Page';
import { BenefitCard } from '../benefits/BenefitCard';
import { act } from '../cards/data';
import { FormHoldsCard } from '../planforms/FormHoldsCard';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import { CareGaps } from '../quality/CareGaps';
import { AuthorizationCard } from './AuthorizationCard';
import { useCase, type Overview } from './case';
import '../../styles/day.css';
import '../../styles/members.css';

const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');

/** The one thing to do now: late work, then moving the case on, then what the next stage waits for. */
function NextStep({ d, memberId, onEnroll, busy }: { d: Overview; memberId: string; onEnroll: () => void; busy: boolean }) {
  const { can, personName } = useMeta(); const ep = d.episode!;
  const late = d.tasks.rows.filter((t) => t.due_date && t.due_date < d.today); const needs = d.next?.needs ?? [];
  if (ep.stage === 'closing') return <Lead icon="flag" tone="warn" title="Finish closing the case" actions={<Link to={`/closing/${ep.id}`}><Button type="primary">Continue closing</Button></Link>} />;
  if (late[0]) return <Lead icon="late" tone="bad" title={late[0].subject} actions={<Link to={`/tasks?task=${late[0].id}`}><Button type="primary">Open task</Button></Link>}>Due {day(late[0].due_date!)}{late[0].assignee_id ? `, ${personName(late[0].assignee_id)}` : ', not assigned'}.{late.length > 1 && ` ${late.length - 1} more late.`}</Lead>;
  if (d.next?.stage === 'enrolled' && !needs.length) return <Lead icon="ok" tone="good" title="Ready to enroll" actions={can('episode.edit') && <Button type="primary" loading={busy} onClick={onEnroll}>Confirm enrollment</Button>}>Everything needed for enrollment is on file.</Lead>;
  if (d.next && needs.length) {
    const plan = !needs.some((n) => /assessment/.test(n)) && needs.some((n) => /care plan/.test(n)); const assess = needs.some((n) => /assessment/.test(n));
    const go = assess ? { to: `/o/member/${memberId}?tab=care&sub=chart-assessments`, label: 'Open assessments' } : plan ? { to: `/care-plans/start?member=${memberId}`, label: 'Start care plan' } : null;
    return <Lead icon="clock" tone="warn" title={`Still needed: ${list(needs)}`} actions={go && <Link to={go.to}><Button type="primary">{go.label}</Button></Link>}>Required before the case is {d.next.stage}.</Lead>;
  }
  return null;
}

export function CaseOverview({ member }: { member: RecordRow }) {
  const { personName, option, can } = useMeta();
  const client = useQueryClient(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [adding, setAdding] = useState(false);
  const q = useCase(member.id);
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const ep = d.episode;
  if (!ep) return <Nothing title="No open case" action={<Link to="/referrals"><Button>Referral inbox</Button></Link>} />;
  const refresh = () => client.invalidateQueries({ queryKey: ['case', member.id] });
  const enroll = async () => {
    setBusy(true);
    try { const r = await act<{ enrolled_on: string }>('confirm_enrollment', { episode_id: ep.id }); void message.success(`Enrolled on ${formatDate(r.enrolled_on)}.`); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Enrollment could not be confirmed.'); } finally { setBusy(false); }
  };
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  const due = (v: string | null) => v && <span className={v < d.today ? 'dy-late' : undefined}>{formatDate(v)}</span>;
  const steps = d.steps.filter((s) => !d.tasks.rows.some((t) => t.subject === s.title));
  const at = d.stages.findIndex((s) => s.state === 'current'); const { service, outreach } = d.authorizations; const { ascmi } = d.consent;
  const authTone = (status: string): Tone => (['approved', 'partial'].includes(status) ? 'good' : status === 'denied' ? 'bad' : 'warn');
  const team: Array<[ReactNode, string]> = [
    [ep.care_manager_id ? personName(ep.care_manager_id) : 'Unassigned', 'Lead care manager'], [ep.backup_care_manager_id ? personName(ep.backup_care_manager_id) : 'Unassigned', 'Backup'],
    ...(ep.supervisor_id ? [[personName(ep.supervisor_id), 'Supervisor'] as [ReactNode, string]] : []),
    ...d.team.map((t) => [t.user_id ? personName(t.user_id) : t.name, [label('care_team_role', t.role), t.organization, t.phone].filter(Boolean).join(', ')] as [ReactNode, string]),
  ];
  const named = team.filter(([n]) => n && n !== 'Unassigned').map(([n]) => String(n));
  return (
    <div className="cs">
      <NextStep d={d} memberId={member.id} onEnroll={() => void enroll()} busy={busy} />
      <Stages label="Case stage" at={at < 0 ? d.stages.length : at} items={d.stages.map((s) => ({ key: s.key, label: s.label }))} />
      <Facts items={[
        ['Case', <Link key="ep" to={`/o/episode/${ep.id}`}>{ep.number}</Link>],
        ep.engagement_status && ['Engagement', label('engagement_status', ep.engagement_status)],
        ep.stage === 'outreach' && ['Outreach attempts', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}`],
        Boolean(ep.enrolled_on) && ['enrolled', 'closing', 'closed'].includes(ep.stage) && ['Enrolled', formatDate(ep.enrolled_on)],
        ['Last contact', ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None'],
        ep.next_contact_due && ['Next contact due', due(ep.next_contact_due)],
        ep.assessment_done ? ['Assessment done', formatDate(ep.assessment_done)] : ep.assessment_due && ['Assessment due', due(ep.assessment_due)],
        ep.care_plan_done ? ['Care plan done', formatDate(ep.care_plan_done)] : ep.care_plan_due && ['Care plan due', due(ep.care_plan_due)],
      ]} />
      <Section title="Upcoming" extra={can('task.create') && <Button type="link" size="small" onClick={() => setAdding(true)}>Add task</Button>}>
        {steps.length + d.tasks.rows.length === 0 ? <p className="dy-none">No open tasks</p> : (
          <ul className="dy-list">
            {steps.map((s) => <li key={s.title} className="dy-line dy-task"><span className="dy-what"><span>{s.title}</span><small>Workflow step{s.owner_id ? `, ${personName(s.owner_id)}` : ''}</small></span><span className="dy-end">{s.due_date && <span className="dy-date">{day(s.due_date)}</span>}</span></li>)}
            {d.tasks.rows.map((t) => <li key={t.id} className="dy-line dy-task"><span className="dy-what"><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link><small>{t.assignee_id ? personName(t.assignee_id) : 'Unassigned'}</small></span><span className="dy-end">{!t.due_date ? <span className="dy-date">No due date</span> : t.due_date < d.today ? <Status tone="bad">Due {day(t.due_date)}</Status> : <span className="dy-date">{t.due_date === d.today ? 'Today' : day(t.due_date)}</span>}</span></li>)}
          </ul>
        )}
        {d.tasks.total > 3 && <Link className="dy-more" to={`/tasks?view=all&member=${member.id}`}>All {d.tasks.total} tasks</Link>}
      </Section>
      {d.holds.length > 0 && (
        <Section title="Holds" count={d.holds.length}>
          <ul className="dy-list">{d.holds.map((h) => <li key={h.reason} className="dy-line dy-task"><span className="dy-what cs-wrap"><span>{h.reason}</span><small>{h.kind}</small></span><span className="dy-end">{h.link && <Link to={h.link}><Button size="small">Open</Button></Link>}</span></li>)}</ul>
        </Section>
      )}
      <Section title="Recent contacts">
        {d.contacts.length === 0 ? <p className="dy-none">No contacts yet</p> : (
          <ul className="dy-list">{d.contacts.map((c) => {
            const how = c.method ? label(c.kind === 'note' ? 'contact_method' : 'outreach_method', c.method) : '';
            return <li key={c.id} className="dy-line dy-task"><span className="dy-what">{c.kind === 'note' ? <Link to={`/notes/${c.id}`}>{label('note_type', c.outcome) || 'Note'}</Link> : <span>Outreach attempt: {label('outreach_outcome', c.outcome)}</span>}<small>{[how, c.by ? personName(c.by) : ''].filter(Boolean).join(', ')}</small></span><span className="dy-end"><span className="dy-date">{c.kind === 'attempt' ? formatDateTime(c.date) : day(c.date)}</span></span></li>;
          })}</ul>
        )}
      </Section>
      <CareGaps memberId={String(member.id)} />
      <Folds>
        <Fold title="Coverage" summary={d.coverage ? `${d.coverage.payer ?? 'Coverage'}, ${d.coverage.active ? 'active' : 'not active'}, checked ${formatDate(d.coverage.run_at)}` : 'Not checked'}>
          {d.coverage && <p><Status tone={d.coverage.active ? 'good' : 'bad'}>{d.coverage.active ? 'Active' : 'Not active'}</Status> Checked {formatDate(d.coverage.run_at)}{d.coverage.payer ? ` with ${d.coverage.payer}` : ''}</p>}
          <Link to={`/o/member/${member.id}?tab=coverage`}>Open coverage</Link>
        </Fold>
        <Fold title="Authorizations" summary={service ? `${label('auth_status', service.status)}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}${service.end_date ? `, ends ${formatDate(service.end_date)}` : ''}` : 'No ECM services authorization'}>
          {service && <p><Link to={`/o/authorization/${service.id}`}>ECM services</Link> <Status tone={authTone(service.status)}>{label('auth_status', service.status)}</Status> {service.start_date ? `${formatDate(service.start_date)} to ${formatDate(service.end_date)}` : 'No dates'}{service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}{service.plan_reference ? `, ${service.plan_reference}` : ''}</p>}
          {outreach && <p><Link to={`/o/authorization/${outreach.id}`}>Outreach</Link> <Status tone={authTone(outreach.status)}>{label('auth_status', outreach.status)}</Status> Until {formatDate(outreach.end_date)}{outreach.plan_reference ? `, ${outreach.plan_reference}` : ''}</p>}
          {!service && !outreach && <p>No authorization on file.</p>}
        </Fold>
        <Fold title="Consent" summary={`${ascmi ? `ASCMI ${label('consent_status', ascmi.status).toLowerCase()}` : 'No ASCMI consent on file'}, ${d.consent.releases} ${d.consent.releases === 1 ? 'release' : 'releases'} of information`}>
          {ascmi && <p>ASCMI <Status tone={['active', 'expiring'].includes(ascmi.status) ? 'good' : ascmi.status === 'declined' ? 'warn' : 'none'}>{label('consent_status', ascmi.status)}</Status>{ascmi.signed_on ? ` Signed ${formatDate(ascmi.signed_on)}` : ''}{ascmi.expires_on ? `, expires ${formatDate(ascmi.expires_on)}` : ''}</p>}
          <Link to={`/o/member/${member.id}?tab=documents&sub=chart-consents`}>Open consents</Link>
        </Fold>
        <Fold title="Care team" summary={named.length ? named.join(', ') : 'Nobody assigned'}><Facts items={team.map(([name, role]) => [role || 'Care team', name])} /></Fold>
      </Folds>
      <BenefitCard memberId={member.id} />
      {can('authorization.view') && <AuthorizationCard memberId={member.id} onChanged={() => void refresh()} />}
      {can('plan_form.view') && <PlanFormsCard subject={{ memberId: member.id, episodeId: ep.id }} />}
      {can('plan_form.view') && <FormHoldsCard episodeId={String(ep.id)} />}
      {adding && <RecordForm object="task" open defaults={{ member_id: member.id, episode_id: ep.id, status: 'open' }} title="New task" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void refresh(); }} />}
    </div>
  );
}
