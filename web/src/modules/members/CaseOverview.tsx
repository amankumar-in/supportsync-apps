// What stands of a member's case beside and behind the Overview (./Overview.tsx): the care team, and where the case stands with every date and where it comes from.
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, count, formatDate, formatPhone } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Rows } from '../../ui/Cards';
import { Facts, Fold, Folds, MoreActions, Panel, Stages, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { AssignDialog, ChangeRequestDialog } from './AssignDialog';
import { ConferenceDialog } from './ConferenceDialog';
import { useCase } from './case';
import '../../styles/day.css';
import '../../styles/members.css';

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

/** Who works on the case, beside every tab of the person. */
export function CareTeam({ member }: { member: RecordRow }) {
  const { meta: { user }, personName, option, can } = useMeta(); const client = useQueryClient(); const d = useCase(member.id).data; const ep = d?.episode;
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
  const me = (name: ReactNode) => name === user.name;
  return (
    <>
      <Panel title="Care team" extra={<MoreActions label="Care team actions" items={[
        ...(can('episode.edit') ? [{ key: 'assign', label: 'Change care manager', onClick: () => setAssigning('assign') }] : []),
        { key: 'request', label: 'Member asked for a change', onClick: () => setAssigning('request') },
        ...(can('note.create') && can('task.create') && ep.stage !== 'closed' ? [{ key: 'conference', label: 'Record case conference', onClick: () => setConferring(true) }] : []),
      ]} />}>
        <Rows items={people.map(([name, role], i) => (name === 'Unassigned'
          ? { key: `${i}`, icon: 'person' as const, tone: 'none' as const, title: `No ${role.toLowerCase()}`, note: 'Not assigned yet', actions: can('episode.edit') && <Button onClick={() => setAssigning('assign')}>Assign</Button> }
          : { key: `${i}`, face: String(name), title: me(name) ? 'You' : name, note: role || 'Care team' }))} />
      </Panel>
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
            <Link to={memberAddress(String(member.id), 'documents')}>Open documents</Link>
          </Fold>
        )}
        <Fold title="Consent" summary={`${ascmi ? `ASCMI ${label('consent_status', ascmi.status).toLowerCase()}` : 'No ASCMI consent on file'}, ${d.consent.releases} ${d.consent.releases === 1 ? 'release' : 'releases'} of information`}>
          {ascmi && <p>ASCMI <Status tone={['active', 'expiring'].includes(ascmi.status) ? 'good' : ascmi.status === 'declined' ? 'warn' : 'none'}>{label('consent_status', ascmi.status)}</Status>{ascmi.signed_on ? ` Signed ${formatDate(ascmi.signed_on)}` : ''}{ascmi.expires_on ? `, expires ${formatDate(ascmi.expires_on)}` : ''}</p>}
          <Link to={memberAddress(String(member.id), 'documents', 'chart-consents')}>Open consents</Link>
        </Fold>
        {ep.ecm && can('note.view') && <CoreServicesFold episodeId={String(ep.id)} today={d.today} />}
      </Folds>
    </div>
  );
}
