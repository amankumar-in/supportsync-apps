// Staff › one person. Follows the BambooHR employee profile: who they are with both supervisors on top, a tab for each part of their
// record, their work facts at the side. HR starts with the staff file. The Work tab is their work in the product (cases, tasks, appointments, visits, notes), as the
// Salesforce user record shows a person's open work, so a profile is the way in to everything assigned to them.
import { filesItem, historyItem } from '../../../platform/FieldValue';
import { Avatar, Button, Skeleton, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatPhone, initials } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { RecordForm } from '../../../platform/RecordForm';
import { usePick } from './helpers';
import { ClinicalRight, NameClinical, Openings, Override, StaffFile } from '../file/StaffFile';
import { FileRest } from '../file/Rest';
import { fullName, type Named, type StaffFileData } from '../file/model';
import { Qualifications, type Credential, type Enrollment, type Screening } from './Qualifications';
import { AccessTab } from './access';
import { ClearanceCard } from './Clearance';
import { Leaving, useOffboarding } from './Leaving';
import { StartDialog } from './OnboardingPage';
import { Hire, PlacementEnd } from '../supervision/Placement';
import { STATUS, StaffPageFrame, StatusTag, statusOf, caseloadText, useWorkforce, useWorkforceRefresh, type Person } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Notice, Page, Side, Status } from '../../../ui/Page';

interface Gate { allowed: boolean; message: string | null; enforced?: boolean }
interface Profile {
  today: string; self: boolean; canManage: boolean; canSeeHr: boolean; canCredential: boolean; seesCredentials: boolean; seesTraining: boolean; seesTimeOff: boolean; seesPersonal: boolean; seesEmergency: boolean;
  /** Fields the agency requires for this person's classification and the profile lacks. */ missing: string[];
  person: Person & { caseload: number; caqh_due: string | null; caqh_status?: { label: string; status: string } };
  reports: Array<{ user_id: string; name: string; title: string | null }>;
  credentials: Credential[];
  enrollments: Enrollment[];
  screenings: Screening[];
  gates: { schedule: Gate; sign: Gate; training: Gate };
  emergency: Array<{ id: string; name: string; relationship: string | null; phone: string | null; is_primary: boolean | null }>;
  checkins: Array<{ id: string; date: string | null; type: string | null; summary: string | null; author: string | null }>;
  supervision: Array<{ id: string; supervisor_id: string; supervisee_id: string; supervisor: string | null; supervisee: string | null; supervisee_type: string | null; start_date: string | null; end_date: string | null; is_primary: boolean | null; as: 'supervisor' | 'supervisee' }>;
  restrictions: string[];
}
interface Work {
  caseload: { lead: number; backup: number; capacity: number | null; over: boolean };
  cases: Array<{ id: string; number: string; stage: string; member_id: string; member: string; program: string | null; next_contact_due: string | null; lead: boolean }>;
  openTasks: number; upcoming: number;
  tasks: Array<{ id: string; subject: string; status: string; priority: string | null; due_date: string | null; member_id: string | null; member: string | null }>;
  appointments: Array<{ id: string; title: string | null; start_at: string; end_at: string | null; status: string | null; member_id: string | null; member: string | null }>;
  visits: Array<{ id: string; title: string | null; status: string; outcome: string | null; started_at: string | null; start_at: string | null; member: string | null }>;
  notes: Array<{ id: string; number: string; type: string | null; status: string; service_date: string | null; member: string | null }>;
  noteCounts: Record<string, number>;
}

/** Both supervisors stand beside each other under the name, by their full name, and each leads to their own page. */
const boss = (label: string, who: Named | null) => <span className="l-min0">{label} {who ? <Link className="l-ink" to={`/workforce/staff/${who.user_id}`}><b>{fullName(who)}</b></Link> : <b>None</b>}</span>;
const title = (value: string | null | undefined) => (value ? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
/** An address too long for one line breaks after its @. */
const splitAtAt = (address: string) => { const at = address.indexOf('@') + 1; return <>{address.slice(0, at)}<wbr />{address.slice(at)}</>; };

export function StaffPage() {
  const { userId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const { can, meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const pick = usePick();
  const [editing, setEditing] = useState(false); const [dialog, setDialog] = useState<'leave' | 'end' | 'hire' | 'right' | 'clinical' | 'override' | null>(null);
  const profile = useWorkforce<Profile>(`staff/${userId}`);
  const p = profile.data;
  const work = useWorkforce<Work>(`staff/${userId}/work`, Boolean(p)); const file = useWorkforce<StaffFileData>(`staff/${userId}/file`, Boolean(p)); const f = file.data;
  const seesLeaving = Boolean(p && !p.self && (p.canManage || p.canSeeHr || can('setup.users') || p.person.supervisor_id === meta.user.id)); const leaving = useOffboarding(userId, seesLeaving); const leaves = Boolean(leaving.data?.run);
  if (profile.error) return <StaffPageFrame title="Staff member"><Notice of={[{ tone: 'bad', title: 'Could not load staff member', why: (profile.error as Error).message }]} /></StaffPageFrame>;
  if (!p) return <StaffPageFrame title="Staff member"><Skeleton active avatar paragraph={{ rows: 8 }} /></StaffPageFrame>;
  const person = p.person;
  const w = work.data;
  const blocked = [p.gates.schedule, p.gates.sign].filter((g) => !g.allowed && g.message);
  const warned = [p.gates.schedule].filter((g) => g.allowed && g.message);
  // Credentials, training and HR were tabs of their own until 2026-12-29 and stand in the file now: their old addresses lead there.
  const first = p.canSeeHr && !p.self ? 'file' : 'work'; const asked = params.get('tab') ?? first; const tab = ['credentials', 'training', 'hr'].includes(asked) ? 'file' : asked;

  const anyWork = Boolean(w && (w.caseload.lead || w.caseload.backup || w.openTasks || w.upcoming || w.noteCounts.draft));
  // A capacity on file shows the caseload at zero too: “0 of 35” is who a supervisor looks for.
  const showsLead = Boolean(w && (w.caseload.lead > 0 || w.caseload.capacity !== null));
  const workTab = work.error ? <Notice of={[{ tone: 'info', title: 'Only the staff member, their supervisor, and staff managers can view this work' }]} /> : !w ? <Skeleton active /> : (
    <div className="wf-stack l-flex l-col l-g16">
      {(anyWork || showsLead) && (
        <section className="wf-figures" aria-label="Workload">
          {showsLead && <div className={`wf-figure${w.caseload.over ? ' wf-figure-alert' : ''}`}><span className="wf-figure-value">{caseloadText(w.caseload.lead, w.caseload.capacity)}</span><span className="wf-figure-label">Lead caseload</span></div>}
          {w.caseload.backup > 0 && <div className="wf-figure"><span className="wf-figure-value">{w.caseload.backup}</span><span className="wf-figure-label">Backup cases</span></div>}
          {w.openTasks > 0 && <div className="wf-figure"><span className="wf-figure-value">{w.openTasks}</span><span className="wf-figure-label">Open tasks</span></div>}
          {w.upcoming > 0 && <div className="wf-figure"><span className="wf-figure-value">{w.upcoming}</span><span className="wf-figure-label">Upcoming appointments</span></div>}
          {(w.noteCounts.draft ?? 0) > 0 && <div className="wf-figure wf-figure-alert"><span className="wf-figure-value">{w.noteCounts.draft}</span><span className="wf-figure-label">Unsigned notes</span></div>}
        </section>
      )}
      {!anyWork && <p className="l-quiet l-m0">No open work</p>}
      {w.cases.length > 0 && (
        <section aria-label="Caseload">
          <Typography.Title level={5}>Caseload</Typography.Title>
          <DataTable opens={{ to: (r) => `/o/episode/${r.id}` }} size="small" rowKey="id" dataSource={w.cases} pagination={w.cases.length > 15 ? { pageSize: 15, showSizeChanger: false } : false} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Case', key: 'n', render: (_, r) => <Link to={`/o/episode/${r.id}`} className="ss-row-link">{r.number}</Link> },
              { title: 'Member', key: 'm', render: (_, r) => <Link to={`/o/member/${r.member_id}`}>{r.member}</Link> },
              { title: 'Program', dataIndex: 'program' },
              { title: 'Stage', key: 's', render: (_, r) => pick('episode_stage', r.stage) },
              { title: 'Role', key: 'r', render: (_, r) => (r.lead ? 'Lead' : 'Backup') },
              { title: 'Next contact due', key: 'd', render: (_, r) => (r.next_contact_due ? <span className={r.next_contact_due < p.today ? 'wf-late' : undefined}>{formatDate(r.next_contact_due)}</span> : '') },
            ]} />
        </section>
      )}
      {w.tasks.length > 0 && (
        <section aria-label="Open tasks">
          <Typography.Title level={5}>Open tasks</Typography.Title>
          <DataTable opens={{ to: (r) => `/o/task/${r.id}` }} size="small" rowKey="id" dataSource={w.tasks} pagination={w.tasks.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Subject', key: 's', render: (_, r) => <Link to={`/o/task/${r.id}`} className="ss-row-link">{r.subject}</Link> },
              { title: 'Member', key: 'm', render: (_, r) => (r.member_id ? <Link to={`/o/member/${r.member_id}`}>{r.member}</Link> : '') },
              { title: 'Priority', key: 'p', render: (_, r) => pick('priority', r.priority) },
              { title: 'Due date', key: 'd', render: (_, r) => (r.due_date ? <span className={r.due_date < p.today ? 'wf-late' : undefined}>{formatDate(r.due_date)}</span> : '') },
              { title: 'Status', key: 'st', render: (_, r) => pick('task_status', r.status) },
            ]} />
        </section>
      )}
      {w.appointments.length > 0 && (
        <section aria-label="Upcoming appointments">
          <Typography.Title level={5}>Upcoming appointments</Typography.Title>
          <DataTable opens={{ to: (r) => `/o/calendar_event/${r.id}` }} size="small" rowKey="id" dataSource={w.appointments} pagination={w.appointments.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Date and time', key: 't', render: (_, r) => <Link to={`/o/calendar_event/${r.id}`} className="ss-row-link">{formatDateTime(r.start_at)}</Link> },
              { title: 'Appointment', dataIndex: 'title' },
              { title: 'Member', key: 'm', render: (_, r) => (r.member_id ? <Link to={`/o/member/${r.member_id}`}>{r.member}</Link> : '') },
              { title: 'Status', key: 's', render: (_, r) => pick('appointment_status', r.status) },
            ]} />
        </section>
      )}
      {w.visits.length > 0 && (
        <section aria-label="Recent video visits">
          <Typography.Title level={5}>Recent video visits</Typography.Title>
          <DataTable opens={{ to: (r) => `/visits/${r.id}` }} size="small" rowKey="id" dataSource={w.visits} pagination={false} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Date and time', key: 't', render: (_, r) => <Link to={`/visits/${r.id}`} className="ss-row-link">{formatDateTime(r.started_at ?? r.start_at)}</Link> },
              { title: 'Visit', dataIndex: 'title' },
              { title: 'Member', dataIndex: 'member' },
              { title: 'Outcome', key: 'o', render: (_, r) => title(r.outcome ?? r.status) },
            ]} />
        </section>
      )}
      {w.notes.length > 0 && (
        <section aria-label="Recent notes">
          <Typography.Title level={5}>Recent notes</Typography.Title>
          <DataTable opens={{ to: (r) => `/notes/${r.id}` }} size="small" rowKey="id" dataSource={w.notes} pagination={false} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Note', key: 'n', render: (_, r) => <Link to={`/notes/${r.id}`} className="ss-row-link">{r.number}</Link> },
              { title: 'Date of service', key: 'd', render: (_, r) => formatDate(r.service_date) },
              { title: 'Type', key: 't', render: (_, r) => pick('note_type', r.type) },
              { title: 'Member', dataIndex: 'member' },
              { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'draft' ? 'warn' : 'none'}>{pick('note_status', r.status)}</Status> },
            ]} />
        </section>
      )}
    </div>
  );

  const supervisionTab = (
    <div className="wf-stack l-flex l-col l-g16">
      <section aria-label="Supervisors of record">
        <Typography.Title level={5}>Supervisors of record</Typography.Title>
        <DataTable opens={null} size="small" rowKey="id" dataSource={p.supervision} pagination={false} locale={{ emptyText: 'No supervisors of record' }} cards={[]} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Supervisor', key: 'a', render: (_, r) => <Link to={`/workforce/staff/${r.supervisor_id}`}>{r.supervisor}</Link> },
            { title: 'Supervisee', key: 'b', render: (_, r) => <Link to={`/workforce/staff/${r.supervisee_id}`}>{r.supervisee}</Link> },
            { title: 'Type', key: 't', render: (_, r) => pick('wf_supervisee_type', r.supervisee_type) },
            { title: 'Primary', key: 'p', render: (_, r) => (r.is_primary ? 'Yes' : '') },
            { title: 'Start date', key: 's', render: (_, r) => formatDate(r.start_date) },
            { title: 'End date', key: 'e', render: (_, r) => formatDate(r.end_date) },
          ]} />
      </section>
      {p.reports.length > 0 && (
        <section aria-label="Direct reports">
          <Typography.Title level={5}>Direct reports</Typography.Title>
          <ul className="wf-org">{p.reports.map((r) => <li key={r.user_id}><Link to={`/workforce/staff/${r.user_id}`}>{r.name}</Link>{r.title ? ` · ${r.title}` : ''}</li>)}</ul>
        </section>
      )}
      <Notice of={[(p.restrictions.length > 0) && { tone: 'info', title: 'Trainee restrictions', why: <ul className="wf-org">{p.restrictions.map((r) => <li key={r}>{r}</li>)}</ul> }]} />
      <Link to={`/supervision?tab=hours&person=${userId}`}>Supervision hours</Link>
    </div>
  );

  const fileTab = file.error ? <Notice of={[{ tone: 'info', title: 'Only the person, their direct supervisor and HR can open this file' }]} /> : !f ? <Skeleton active /> : (
    <div className="l-flex l-col l-g16">
      <StaffFile file={f} screenings={p.seesCredentials ? p.screenings : []} />
      {p.seesCredentials && <Qualifications userId={userId} enrollments={p.enrollments} canEnroll={p.canCredential} />}
      {(p.canSeeHr || p.seesTimeOff || p.seesPersonal || p.seesEmergency) && <FileRest userId={userId} has={f.has} enroll={p.canCredential && p.enrollments.length === 0} sees={{ hr: p.canSeeHr, self: p.self, personal: p.seesPersonal, emergency: p.seesEmergency, timeOff: p.seesTimeOff }} />}
      {f.sees.openings && <Openings userId={userId} />}
    </div>
  );

  // What the server offers once is offered once: somebody already leaving has the Leaving tab, and only a trainee has a placement.
  const trainee = p.restrictions.length > 0 && !p.self; const placement = { user_id: userId, name: person.name, placement_end: p.supervision.filter((s) => s.as === 'supervisor' && s.end_date).map((s) => s.end_date!).sort().pop() ?? null };
  const more = [...(f?.may.name_supervisor ? [{ key: 'clinical', label: f.clinical ? 'Change clinical supervisor' : 'Name clinical supervisor', onClick: () => setDialog('clinical') }] : []), ...(f?.may.give_right ? [{ key: 'right', label: f.clinical_right.on ? 'Remove as clinical supervisor' : 'Make clinical supervisor', onClick: () => setDialog('right') }] : []), ...(f?.clearance && !f.clearance.cleared && can('credentialing.manage') && !p.self ? [{ key: 'override', label: 'Temporary override', onClick: () => setDialog('override') }] : []), ...(trainee && can('supervision_assignment.edit') ? [{ key: 'end', label: 'Change placement end', onClick: () => setDialog('end') }] : []), ...(trainee && can('workforce.manage') && can('setup.users') && can('setup.roles') ? [{ key: 'hire', label: 'Hire', onClick: () => setDialog('hire') }] : []), ...(p.canManage && !p.self && !leaves && statusOf(person) !== 'former' ? [{ key: 'leave', label: 'Start offboarding', onClick: () => setDialog('leave') }] : [])];
  return (
    <Page cards parts>
      <Head title={`${person.name}${person.credential_suffix ? `, ${person.credential_suffix}` : ''}`} status={<>{f?.clearance && !f.clearance.cleared && ['active', 'onboarding'].includes(statusOf(person) ?? 'active') ? <Status tone={f.clearance.enforced ? 'bad' : 'warn'}>Not cleared</Status> : !file.isLoading && <StatusTag status={statusOf(person)} />}{person.is_external && <span className="wf-tag-gap"><Status tone="none">External</Status></span>}</>}
        photo={<Avatar size={48} src={person.photo_url ?? person.image ?? undefined}>{initials(person.name)}</Avatar>}
        about={<>{person.job_title ?? person.role_name} · {boss('Direct supervisor', f?.direct ?? (person.supervisor_id ? { user_id: person.supervisor_id, name: person.supervisor_name ?? '', suffix: null } : null))} · {boss('Clinical supervisor', f?.clinical ?? null)}</>}
        actions={(more.length > 0 || person.profile_id || can('setup.users')) && <MoreActions items={[...more, ...(person.profile_id && can('staff_profile.view') ? [{ ...filesItem('staff_profile', person.profile_id), label: 'Attachments' }, historyItem('staff_profile', person.profile_id)] : [])]}>{can('setup.users') && statusOf(person) === 'invited' && <Button onClick={() => setParams({ tab: 'access' })}>Invitation</Button>}{can('staff_profile.edit') && person.profile_id ? <Button icon={<Icon name="edit" />} onClick={() => setEditing(true)}>Edit profile</Button> : null}</MoreActions>} />
      {tab !== 'file' && <Notice of={[...blocked.map((g) => ({ tone: 'bad' as const, title: g.message })), ...(blocked.length ? [] : warned.map((g) => ({ tone: 'warn' as const, title: g.message }))), !p.gates.training.allowed && { tone: 'warn', title: p.gates.training.message },
        f?.clearance && !f.clearance.cleared && { tone: f.clearance.enforced ? 'bad' : 'warn', title: 'Not cleared to work with members', why: `${f.clearance.missing} ${f.clearance.missing === 1 ? 'item is' : 'items are'} open in the staff file.`, action: <Button onClick={() => setParams({ tab: 'file' })}>Open file</Button> }]} />}
      <Notice of={[p.missing.length > 0 && { tone: 'warn', title: 'Profile incomplete', why: `Missing: ${p.missing.join(', ')}` }]} />
      {file.error && <ClearanceCard userId={userId} />}
      <Columns side={
        <Side title="Work"><Facts items={[
          ['Role', person.role_name], person.is_external && ['Organization', person.external_organization], person.team_name && ['Team', person.team_name], person.department && ['Department', person.department],
          f?.clinical_right.on && ['May supervise clinically', f.clinical_right.license ?? 'Yes'], f && f.clinical_right.supervises.length > 0 && ['Clinically supervises', f.clinical_right.supervises.join(', ')], f?.clearance && (f.clearance.cleared ? ['Clearance', 'Cleared'] : ['Status', STATUS[statusOf(person) ?? 'active']?.label]),
          ['Email', <a className="l-any" href={`mailto:${person.work_email ?? person.email}`}>{splitAtAt(person.work_email ?? person.email)}</a>], person.work_phone && ['Phone', formatPhone(person.work_phone)], person.npi && ['NPI', person.npi], person.staff_classification && ['Staff classification', pick('wf_staff_classification', person.staff_classification)],
          person.languages.length > 0 && ['Languages', person.languages.map((l) => pick('language', l)).join(', ')], person.populations.length > 0 && ['Populations served', person.populations.join(', ')], person.specialties.length > 0 && ['Specialties', person.specialties.join(', ')], person.pronouns && ['Pronouns', person.pronouns],
          person.employment_type && ['Employment type', pick('wf_employment_type', person.employment_type)], person.start_date && ['Start date', formatDate(person.start_date)], ['Caseload', caseloadText(person.caseload, person.caseload_capacity)], person.availability_note && ['Availability', person.availability_note], p.canManage && person.last_sign_in && ['Last sign-in', formatDateTime(person.last_sign_in)],
        ]} /></Side>}>
        <Tabs activeKey={tab} onChange={(key) => setParams(key === first ? {} : { tab: key }, { replace: true })} items={[
          ...(first === 'file' ? [{ key: 'file', label: 'File', children: fileTab }] : []),
          { key: 'work', label: 'Work', children: workTab },
          ...(first !== 'file' && !file.error ? [{ key: 'file', label: 'File', children: fileTab }] : []),
          ...(leaves ? [{ key: 'leaving', label: 'Leaving', children: <Leaving userId={userId} name={person.name} query={leaving} /> }] : []),
          { key: 'supervision', label: 'Supervision', children: supervisionTab },
          ...(can('setup.users') ? [{ key: 'access', label: 'Access', children: <AccessTab userId={userId} /> }] : []),
        ]} />
      </Columns>
      {dialog === 'right' && f && <ClinicalRight file={f} onClose={() => setDialog(null)} />}
      {dialog === 'clinical' && f && <NameClinical file={f} onClose={() => setDialog(null)} />}
      {dialog === 'override' && <Override userId={userId} name={person.name} onClose={() => setDialog(null)} />}
      {dialog === 'leave' && <StartDialog kind="offboarding" userId={userId} onClose={() => setDialog(null)} onDone={() => { refresh(); setParams({ tab: 'leaving' }, { replace: true }); }} />}
      {dialog === 'end' && <PlacementEnd who={placement} onClose={() => setDialog(null)} />}
      {dialog === 'hire' && <Hire who={placement} onClose={() => setDialog(null)} />}
      {person.profile_id && editing && <EditProfile id={person.profile_id} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
    </Page>
  );
}

/** The profile's own form, with the saved values loaded first. */
function EditProfile({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const record = useRecord('staff_profile', id);
  if (!record.data) return null;
  return <RecordForm object="staff_profile" open onClose={onClose} record={record.data} onSaved={onSaved} title="Edit profile" />;
}
