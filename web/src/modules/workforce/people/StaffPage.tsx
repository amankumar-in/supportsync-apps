// Staff › one person. Follows the BambooHR employee profile: who they are on the left, tabs for each part of their
// record on the right. The first tab is their work in the product (cases, tasks, appointments, visits, notes), as the
// Salesforce user record shows a person's open work, so a profile is the way in to everything assigned to them.
import { filesItem, historyItem } from '../../../platform/FieldValue';
import { Avatar, Button, Skeleton, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatPhone, initials } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { RecordForm } from '../../../platform/RecordForm';
import { RecordsCard } from '../../billing/RecordsCard';
import { usePick } from './helpers';
import { PersonalContact } from './PersonalContact';
import { Qualifications, type Credential, type Enrollment, type Screening } from './Qualifications';
import { AccessTab } from './access';
import { ClearanceCard } from './Clearance';
import { Leaving, useOffboarding } from './Leaving';
import { StartDialog } from './OnboardingPage';
import { Hire, PlacementEnd } from '../supervision/Placement';
import { StaffPageFrame, StatusTag, statusOf, caseloadText, useWorkforce, useWorkforceRefresh, type Person } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Notice, Status } from '../../../ui/Page';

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

const title = (value: string | null | undefined) => (value ? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');

export function StaffPage() {
  const { userId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const { can, meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const pick = usePick();
  const [editing, setEditing] = useState(false); const [dialog, setDialog] = useState<'leave' | 'end' | 'hire' | null>(null);
  const profile = useWorkforce<Profile>(`staff/${userId}`);
  const p = profile.data;
  const work = useWorkforce<Work>(`staff/${userId}/work`, Boolean(p));
  const seesLeaving = Boolean(p && !p.self && (p.canManage || p.canSeeHr || can('setup.users') || p.person.supervisor_id === meta.user.id)); const leaving = useOffboarding(userId, seesLeaving); const leaves = Boolean(leaving.data?.run);
  if (profile.error) return <StaffPageFrame title="Staff member"><Notice of={[{ tone: 'bad', title: 'Could not load staff member', why: (profile.error as Error).message }]} /></StaffPageFrame>;
  if (!p) return <StaffPageFrame title="Staff member"><Skeleton active avatar paragraph={{ rows: 8 }} /></StaffPageFrame>;
  const person = p.person;
  const w = work.data;
  const blocked = [p.gates.schedule, p.gates.sign].filter((g) => !g.allowed && g.message);
  const warned = [p.gates.schedule].filter((g) => g.allowed && g.message);
  const asked = params.get('tab') ?? 'work'; const tab = asked === 'training' ? 'credentials' : asked;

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

  const hrTab = (
    <div className="wf-stack l-flex l-col l-g16">
      {p.seesPersonal && <PersonalContact userId={userId} canEdit={p.canSeeHr} />}
      {p.seesEmergency && <RecordsCard object="staff_emergency_contact" title="Emergency contacts" addText="Add emergency contact" empty="No emergency contacts" filters={[{ field: 'user_id', op: 'eq', value: userId }]} defaults={{ user_id: userId }} columns={['name', 'relationship', 'phone', 'is_primary']} readOnly={!p.canSeeHr} />}
      <RecordsCard object="staff_equipment" title="Equipment" addText="Add equipment" empty="No equipment" filters={[{ field: 'user_id', op: 'eq', value: userId }]} defaults={{ user_id: userId }} columns={['name', 'type', 'asset_number', 'issued_on', 'returned_on']} readOnly={!can('staff_equipment.create')} />
      <RecordsCard object="staff_document" title="Documents" addText="Add document" empty="No documents" filters={[{ field: 'user_id', op: 'eq', value: userId }]} defaults={{ user_id: userId }} columns={['title', 'category', 'document_id', 'expires_on', 'hr_only']} readOnly={!can('workforce.hr')} />
      <RecordsCard object="staff_checkin" title="Check-ins" addText="Add check-in" empty="No check-ins" filters={[{ field: 'user_id', op: 'eq', value: userId }]} defaults={{ user_id: userId }} columns={['date', 'type', 'summary', 'author_id']} readOnly={!can('staff_checkin.create')} />
      {p.seesTimeOff && <RecordsCard object="time_off_request" title="Time off" addText="" empty="No time off requests" readOnly filters={[{ field: 'user_id', op: 'eq', value: userId }]} columns={['type', 'start_date', 'end_date', 'status']} />}
    </div>
  );

  // What the server offers once is offered once: somebody already leaving has the Leaving tab, and only a trainee has a placement.
  const trainee = p.restrictions.length > 0 && !p.self; const placement = { user_id: userId, name: person.name, placement_end: p.supervision.filter((s) => s.as === 'supervisor' && s.end_date).map((s) => s.end_date!).sort().pop() ?? null };
  const more = [...(trainee && can('supervision_assignment.edit') ? [{ key: 'end', label: 'Change placement end', onClick: () => setDialog('end') }] : []), ...(trainee && can('workforce.manage') && can('setup.users') && can('setup.roles') ? [{ key: 'hire', label: 'Hire', onClick: () => setDialog('hire') }] : []), ...(p.canManage && !p.self && !leaves && statusOf(person) !== 'former' ? [{ key: 'leave', label: 'Start offboarding', onClick: () => setDialog('leave') }] : [])];
  return (
    <StaffPageFrame title={<>{person.name}{person.credential_suffix ? `, ${person.credential_suffix}` : ''}</>} tag={<><StatusTag status={statusOf(person)} />{person.is_external && <span className="wf-tag-gap"><Status tone="none">External</Status></span>}</>}
      actions={<>{(more.length > 0 || person.profile_id) && <MoreActions items={[...more, ...(person.profile_id && can('staff_profile.view') ? [filesItem('staff_profile', person.profile_id), historyItem('staff_profile', person.profile_id)] : [])]} />}{can('setup.users') && statusOf(person) === 'invited' && <Button onClick={() => setParams({ tab: 'access' })}>Invitation</Button>}{can('staff_profile.edit') && person.profile_id ? <Button icon={<Icon name="edit" />} onClick={() => setEditing(true)}>Edit profile</Button> : null}</>}>
      {(blocked.length > 0 || warned.length > 0 || !p.gates.training.allowed || p.missing.length > 0) && (
        <div className="l-flex l-col l-g8">
          {blocked.map((g) => <Notice key={g.message} of={[{ tone: 'bad', title: g.message }]} />)}
          {!blocked.length && warned.map((g) => <Notice key={g.message} of={[{ tone: 'warn', title: g.message }]} />)}
          {p.missing.length > 0 && <Notice of={[{ tone: 'warn', title: 'Profile incomplete', why: `Missing: ${p.missing.join(', ')}` }]} />}
          {!p.gates.training.allowed && <Notice of={[{ tone: 'warn', title: p.gates.training.message }]} />}
        </div>
      )}
      <ClearanceCard userId={userId} />
      <div className="wf-profile">
        <aside className="wf-profile-side" aria-label="Profile">
          <div className="wf-profile-name">
            <Avatar size={88} src={person.photo_url ?? person.image ?? undefined}>{initials(person.name)}</Avatar>
            <Typography.Title level={4}>{person.preferred_name || person.name}</Typography.Title>
            <Typography.Text type="secondary">{person.job_title ?? person.role_name}{person.pronouns ? ` · ${person.pronouns}` : ''}</Typography.Text>
          </div>
          <dl className="wf-facts l-grid l-g8 l-m0">
            <div><dt>Role</dt><dd>{person.role_name}</dd></div>
            {person.is_external && <div><dt>Organization</dt><dd>{person.external_organization}</dd></div>}
            {person.team_name && <div><dt>Team</dt><dd>{person.team_name}</dd></div>}
            {person.department && <div><dt>Department</dt><dd>{person.department}</dd></div>}
            <div><dt>Supervisor</dt><dd>{person.supervisor_id ? <Link to={`/workforce/staff/${person.supervisor_id}`}>{person.supervisor_name}</Link> : 'None'}</dd></div>
            <div><dt>Email</dt><dd><a href={`mailto:${person.work_email ?? person.email}`}>{person.work_email ?? person.email}</a></dd></div>
            {person.work_phone && <div><dt>Phone</dt><dd>{formatPhone(person.work_phone)}</dd></div>}
            {person.npi && <div><dt>NPI</dt><dd>{person.npi}</dd></div>}
            {person.staff_classification && <div><dt>Staff classification</dt><dd>{pick('wf_staff_classification', person.staff_classification)}</dd></div>}
            {person.languages.length > 0 && <div><dt>Languages</dt><dd>{person.languages.map((l) => pick('language', l)).join(', ')}</dd></div>}
            {person.populations.length > 0 && <div><dt>Populations served</dt><dd>{person.populations.join(', ')}</dd></div>}
            {person.specialties.length > 0 && <div><dt>Specialties</dt><dd>{person.specialties.join(', ')}</dd></div>}
            {person.employment_type && <div><dt>Employment type</dt><dd>{pick('wf_employment_type', person.employment_type)}</dd></div>}
            {person.start_date && <div><dt>Start date</dt><dd>{formatDate(person.start_date)}</dd></div>}
            <div><dt>Caseload</dt><dd>{caseloadText(person.caseload, person.caseload_capacity)}</dd></div>
            {person.availability_note && <div><dt>Availability</dt><dd>{person.availability_note}</dd></div>}
            {p.canManage && person.last_sign_in && <div><dt>Last sign-in</dt><dd>{formatDateTime(person.last_sign_in)}</dd></div>}
          </dl>
        </aside>
        <Tabs activeKey={tab} onChange={(key) => setParams(key === 'work' ? {} : { tab: key }, { replace: true })} items={[
          { key: 'work', label: 'Work', children: workTab },
          ...(p.seesCredentials || p.seesTraining ? [{ key: 'credentials', label: p.seesCredentials && p.seesTraining ? 'Credentials and training' : p.seesTraining ? 'Training' : 'Credentials', children: <Qualifications userId={userId} credentials={p.credentials} enrollments={p.enrollments} screenings={p.screenings} canAdd={p.self || p.canCredential} canEnroll={p.canCredential} seesCredentials={p.seesCredentials} seesTraining={p.seesTraining} /> }] : []),
          ...(leaves ? [{ key: 'leaving', label: 'Leaving', children: <Leaving userId={userId} name={person.name} query={leaving} /> }] : []),
          { key: 'supervision', label: 'Supervision', children: supervisionTab },
          ...(p.canSeeHr || p.seesTimeOff || p.seesPersonal || p.seesEmergency ? [{ key: 'hr', label: 'HR', children: hrTab }] : []),
          ...(can('setup.users') ? [{ key: 'access', label: 'Access', children: <AccessTab userId={userId} /> }] : []),
        ]} />
      </div>
      {dialog === 'leave' && <StartDialog kind="offboarding" userId={userId} onClose={() => setDialog(null)} onDone={() => { refresh(); setParams({ tab: 'leaving' }, { replace: true }); }} />}
      {dialog === 'end' && <PlacementEnd who={placement} onClose={() => setDialog(null)} />}
      {dialog === 'hire' && <Hire who={placement} onClose={() => setDialog(null)} />}
      {person.profile_id && editing && <EditProfile id={person.profile_id} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
    </StaffPageFrame>
  );
}

/** The profile's own form, with the saved values loaded first. */
function EditProfile({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const record = useRecord('staff_profile', id);
  if (!record.data) return null;
  return <RecordForm object="staff_profile" open onClose={onClose} record={record.data} onSaved={onSaved} title="Edit profile" />;
}
