// What stands of a member's case beside and behind the Overview (./Overview.tsx): the care team, and where the case stands with every date and where it comes from.
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { agencyToday, count, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Rows } from '../../ui/Cards';
import { Face } from '../../ui/Face';
import { Facts, Panel, Stages, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { Term } from '../help/PlaceHelp';
import { AssignDialog, ChangeRequestDialog } from './AssignDialog';
import { ConferenceDialog } from './ConferenceDialog';
import { useCase } from './case';
import '../../styles/members.css';
import '../../styles/member-papers.css';

/** The seven core services of an ECM case this month: what a note carries, and what is still missing. */
function CoreServices({ episodeId, today }: { episodeId: string; today: string }) {
  const q = useQuery({ queryKey: ['core-services', episodeId], queryFn: () => act<{ services: Array<{ value: string; label: string; note_on: string | null; note_id: string | null }> }>('get_core_services', { episode_id: episodeId }) });
  if (!q.data) return null; const rows = q.data.services; const month = today.slice(0, 7); const done = (s: (typeof rows)[number]) => s.note_on?.slice(0, 7) === month;
  return (
    <Panel title="The core services of ECM this month" extra={<Status tone={rows.every(done) ? 'good' : 'warn'}>{rows.filter(done).length} of {rows.length} on a note</Status>}>
      <Rows items={rows.map((s) => ({ key: s.value, icon: done(s) ? 'ok' : 'note', tone: done(s) ? 'good' : 'warn', title: s.label, note: s.note_id && `Note of ${formatDate(s.note_on!)}`, to: s.note_id ? `/notes/${s.note_id}` : undefined, end: done(s) ? undefined : <Status tone="warn">Missing this month</Status> }))} />
    </Panel>
  );
}

const DOC_STATE = { present: 'On file', declined: 'Declined', expired: 'Expired', missing: 'Missing' } as const;
/** Days left of an authorization that has not ended yet (ELIG-206). */
const daysTo = (end: string) => { const n = Math.round((Date.parse(end.slice(0, 10)) - Date.parse(agencyToday())) / 86_400_000); return n >= 0 ? ` (${count(n, 'day')} left)` : ''; };

/** Who works on the case: a face, a name and what they are on it, two to a row. */
export function CareTeam({ member }: { member: RecordRow }) {
  const { meta: { user }, personName, option, can } = useMeta(); const client = useQueryClient(); const d = useCase(member.id).data; const ep = d?.episode;
  const [conferring, setConferring] = useState(false); const [assigning, setAssigning] = useState<'assign' | 'request' | null>(null);
  if (!d || !ep) return null;
  const label = (name: string, v: string | null) => (v ? option(name, v)?.label ?? v : '');
  const team: Array<[string, string]> = [
    ...(ep.care_manager_id ? [[personName(ep.care_manager_id), 'Lead care manager'] as [string, string]] : []), ...(ep.backup_care_manager_id ? [[personName(ep.backup_care_manager_id), 'Backup'] as [string, string]] : []),
    ...(ep.supervisor_id ? [[personName(ep.supervisor_id), 'Supervisor'] as [string, string]] : []),
    ...d.team.map((t) => [t.user_id ? personName(t.user_id) : String(t.name ?? ''), [label('care_team_role', t.role), t.organization].filter(Boolean).join(', ') || 'Care team'] as [string, string]),
  ];
  // One person once, with everything they are on this case.
  const people = team.reduce<Array<[string, string]>>((all, [n, role]) => { const same = all.find(([m]) => m === n); if (same) same[1] = `${same[1]}, ${role.toLowerCase()}`; else all.push([n, role]); return all; }, []);
  const missing = [!ep.care_manager_id && 'care manager', !ep.backup_care_manager_id && 'backup'].filter(Boolean) as string[];
  const items = [
    ...(can('episode.edit') ? [{ key: 'assign', label: 'Change care manager', onClick: () => setAssigning('assign') }] : []),
    { key: 'request', label: 'Member asked for a change', onClick: () => setAssigning('request') },
    ...(can('note.create') && can('task.create') && ep.stage !== 'closed' ? [{ key: 'conference', label: 'Record case conference', onClick: () => setConferring(true) }] : []),
  ];
  return (
    <>
      <Panel title="Care team" extra={<Dropdown trigger={['click']} placement="bottomRight" menu={{ items }}><Button type="link" aria-label="Edit care team">Edit</Button></Dropdown>}>
        <ul className="dp-team">
          {people.map(([name, role]) => <li key={name}><Face name={name} /><span><b>{name === user.name ? 'You' : name}</b><small>{role}</small></span></li>)}
        </ul>
        {missing.map((m) => <div key={m} className="dp-missing"><span>No {m} yet</span>{can('episode.edit') && <Button onClick={() => setAssigning('assign')}>Assign</Button>}</div>)}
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
  const authMark = (status: string) => (authTone(status) === 'good' ? 'good' as const : 'warn' as const); const why = (k: 'assessment_due' | 'care_plan_due' | 'next_contact_due') => ep.clock_sources?.[k]?.text && <small className="mpp-why">{ep.clock_sources[k]!.text}</small>;
  const inOutreach = async () => {
    try { await api(`/api/o/episode/${ep.id}`, { method: 'PATCH', json: { engagement_status: 'outreach_initiated', engagement_status_date: agencyToday() } }); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The status could not be saved.'); }
  };
  return (
    <>
      <Panel title="Where the case stands">
        <Stages label="Case stage" at={at < 0 ? d.stages.length : at} items={d.stages.map((s) => ({ key: s.key, label: s.label }))} />
        <Facts items={[
          (ep.engagement_status || ep.outreach_attempts > 0) && [<Term key="e" of="engagement" />, <span key="eng">{label('engagement_status', ep.engagement_status || 'pending')}{ep.stage === 'outreach' && ep.outreach_attempts > 0 && (!ep.engagement_status || ep.engagement_status === 'pending') && can('episode.edit') && <Button type="link" size="small" onClick={() => void inOutreach()}>Set to Currently in outreach</Button>}</span>],
          ep.stage === 'outreach' && ['Outreach attempts', `${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}`],
          ep.outreach_period && ['Outreach period', <>{ep.outreach_period.days} days, until {formatDate(ep.outreach_period.ends)}{!ep.outreach_period.confirmed && <small className="mpp-why">The plan has not confirmed this length</small>}</>],
          Boolean(ep.enrolled_on) && ['enrolled', 'closing', 'closed'].includes(ep.stage) && ['Enrolled', formatDate(ep.enrolled_on)],
          Boolean(suggested) && ep.stage === 'outreach' && ['Suggested benefit start', <>{formatDate(suggested)}<small className="mpp-why">{ep.billable_status === 'yes' ? 'Billing counts this service.' : ep.billable_status === 'no' ? 'Billing does not count this service.' : 'Billable status not known.'}</small></>],
        ]} />
      </Panel>
      <Panel title="Dates of the case">
        <Facts items={[
          ['Last contact', ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None'],
          ep.next_contact_due && ['Next contact due', <>{due(ep.next_contact_due)}{why('next_contact_due')}</>],
          ep.assessment_done ? ['Assessment done', formatDate(ep.assessment_done)] : ep.assessment_due && ['Assessment due', <>{due(ep.assessment_due)}{why('assessment_due')}</>],
          ep.care_plan_done ? ['Care plan done', formatDate(ep.care_plan_done)] : ep.care_plan_due && ['Care plan due', <>{due(ep.care_plan_due)}{why('care_plan_due')}</>],
          ...(ep.key_dates ?? []).filter((k) => k.label !== 'Enrolled').map((k): [ReactNode, ReactNode] => [k.label, formatDate(k.on)]),
        ]} />
      </Panel>
      {ep.ecm && can('note.view') && <CoreServices episodeId={String(ep.id)} today={d.today} />}
      <Panel title="Authorization and papers">
        <Rows items={[
          ...(service ? [{ key: 'service', icon: 'seal' as const, tone: authMark(service.status), title: ep.ecm ? 'ECM services' : 'Services', to: `/o/authorization/${service.id}`, note: `${service.start_date ? `${formatDate(service.start_date)} to ${formatDate(service.end_date)}${service.end_date ? daysTo(service.end_date) : ''}` : 'No dates'}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}${service.plan_reference ? `, ${service.plan_reference}` : ''}`, end: <Status tone={authTone(service.status)}>{label('auth_status', service.status)}</Status> }] : can('authorization.view') ? [{ key: 'service', icon: 'seal' as const, tone: 'warn' as const, title: 'No authorization for the services', to: memberAddress(String(member.id), 'authorization') }] : []),
          ...(outreach ? [{ key: 'outreach', icon: 'seal' as const, tone: authMark(outreach.status), title: 'Outreach', to: `/o/authorization/${outreach.id}`, note: `Until ${formatDate(outreach.end_date)}${outreach.plan_reference ? `, ${outreach.plan_reference}` : ''}`, end: <Status tone={authTone(outreach.status)}>{label('auth_status', outreach.status)}</Status> }] : []),
          { key: 'consent', icon: 'signature', tone: ascmi && ['active', 'expiring'].includes(ascmi.status) ? 'good' : 'warn', title: ascmi ? 'Data-sharing consent (ASCMI)' : 'No data-sharing consent (ASCMI) on file', to: memberAddress(String(member.id), 'documents'), note: `${ascmi?.signed_on ? `Signed ${formatDate(ascmi.signed_on)}${ascmi.expires_on ? `, until ${formatDate(ascmi.expires_on)}` : ''}. ` : ''}${d.consent.releases} ${d.consent.releases === 1 ? 'release' : 'releases'} of information`, end: ascmi ? <Status tone={['active', 'expiring'].includes(ascmi.status) ? 'good' : ascmi.status === 'declined' ? 'warn' : 'none'}>{label('consent_status', ascmi.status)}</Status> : undefined },
          ...(ep.documents ?? []).map((x) => ({ key: x.key, icon: 'file' as const, tone: x.state === 'present' ? 'good' as const : x.state === 'declined' ? 'none' as const : 'warn' as const, title: x.label, note: x.on ? formatDate(x.on) : undefined, to: memberAddress(String(member.id), 'documents'), end: <Status tone={x.state === 'present' ? 'good' : x.state === 'declined' ? 'none' : 'warn'}>{DOC_STATE[x.state]}</Status> })),
        ]} />
      </Panel>
    </>
  );
}
