// Staff › one person › Credentials and training. Follows the provider profile of CredentialStream, where training stands beside licenses, enrollments and checks,
// so that whoever plans work sees in one look what a person may do and what is running out.
import { Button, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { Notice, Section, Status } from '../../../ui/Page';
import { usePick } from './helpers';
import { WorkerFiles } from './WorkerFiles';
import { CredentialTag, useWorkforce, useWorkforceRefresh } from './shared';

export interface Credential { id: string; name: string; type: string | null; identifier: string | null; issuing_body: string | null; state_code: string | null; expiry_date: string | null; essential: boolean; verification_status: string | null; verified_on: string | null; state: string; expiry_label: string; rule: string }
export interface Enrollment { id: string; number: string; status: string; payer: string | null; effective_date: string | null; end_date: string | null; recredentialing_due: string | null; provider_number: string | null; counties?: string[] | null }
export interface Screening { list: string; last_checked: string | null; result: string | null; due: boolean }
interface Training {
  items: Array<{ assignment_id: string; course: { id: string; title: string }; due_date: string | null; status: string; status_label: string; blocking: boolean }>;
  transcript: Array<{ id: string; title: string; completed_on: string; status: string; hours: number | null; expires_on: string | null }>; hours_total: number;
}

export function Qualifications({ userId, credentials, enrollments, screenings, canAdd, canEnroll, seesCredentials, seesTraining }: { userId: string; credentials: Credential[]; enrollments: Enrollment[]; screenings: Screening[]; canAdd: boolean; canEnroll: boolean; seesCredentials: boolean; seesTraining: boolean }) {
  const pick = usePick(); const refresh = useWorkforceRefresh(); const [adding, setAdding] = useState<'staff_credential' | 'payer_enrollment' | null>(null);
  // Asked for from the clearance list above (?add=background_check): the form opens with that type, once.
  const [params, setParams] = useSearchParams(); const asked = params.get('add'); const [type, setType] = useState<string | null>(null);
  useEffect(() => { if (!asked || !canAdd) return; setType(asked); setAdding('staff_credential'); setParams((now) => { const next = new URLSearchParams(now); next.delete('add'); return next; }, { replace: true }); }, [asked, canAdd, setParams]);
  return (
    <div className={seesCredentials && seesTraining ? 'wf-beside' : undefined}>
      {seesTraining && <TrainingSide userId={userId} />}
      {seesCredentials && (
        <div>
          <WorkerFiles userId={userId} />
          <Section title="Licenses and certifications" extra={canAdd && <Button size="small" onClick={() => setAdding('staff_credential')}>Add credential</Button>}>
            <DataTable opens={{ to: (r) => `/o/staff_credential/${r.id}` }} size="small" rowKey="id" dataSource={credentials} pagination={false} locale={{ emptyText: 'No credentials' }} cards={['s', 'e']}
              columns={[
                { title: 'Credential', key: 'n', render: (_, r) => <><b>{r.name}</b>{r.identifier ? <span className="wf-sub l-quiet l-block l-small">{r.identifier}</span> : null}</> },
                { title: 'Expires', key: 'e', render: (_, r) => formatDate(r.expiry_date) },
                { title: 'Status', key: 's', render: (_, r) => <CredentialTag state={r.state} /> },
              ]} />
          </Section>
          <Section title="Payer enrollment" extra={canEnroll && <Button size="small" onClick={() => setAdding('payer_enrollment')}>Add enrollment</Button>}>
            <DataTable opens={{ to: (r) => `/o/payer_enrollment/${r.id}` }} size="small" rowKey="id" dataSource={enrollments} pagination={false} locale={{ emptyText: 'No payer enrollments' }} cards={['s', 'e']}
              columns={[
                { title: 'Payer', key: 'p', render: (_, r) => <><b>{r.payer ?? r.number}</b>{r.provider_number ? <span className="wf-sub l-quiet l-block l-small">ID {r.provider_number}</span> : null}{r.counties?.length ? <span className="wf-sub l-quiet l-block l-small">{r.counties.map((c) => pick('county_ca', c)).join(', ')}</span> : null}</> },
                { title: 'Effective', key: 'e', render: (_, r) => (r.effective_date ? `${formatDate(r.effective_date)}${r.end_date ? ` to ${formatDate(r.end_date)}` : ''}` : '') },
                { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'approved' ? 'good' : ['denied', 'suspended'].includes(r.status) ? 'bad' : 'none'}>{pick('wf_enrollment_status', r.status)}</Status> },
              ]} />
          </Section>
          <Section title="Exclusion checks">
            <DataTable opens={null} size="small" rowKey="list" dataSource={screenings} pagination={false} cards={['c', 's']}
              columns={[
                { title: 'List', key: 'l', render: (_, r) => <b>{pick('wf_screening_list', r.list)}</b> },
                { title: 'Last checked', key: 'c', render: (_, r) => (r.last_checked ? formatDate(r.last_checked) : 'Never') },
                { title: 'Status', key: 's', render: (_, r) => (r.result && r.result !== 'clear' && r.result !== 'not_a_match' ? <Status tone="bad">{pick('wf_screening_result', r.result)}</Status> : r.due ? <Status tone="warn">Due</Status> : <Status tone="good">No match</Status>) },
              ]} />
          </Section>
        </div>
      )}
      {adding && <RecordForm object={adding} open onClose={() => { setAdding(null); setType(null); }} defaults={adding === 'staff_credential' ? { subject: 'staff', user_id: userId, ...(type ? { type, name: pick('wf_credential_type', type) } : {}) } : { kind: 'individual', user_id: userId }} onSaved={() => { setAdding(null); setType(null); refresh(); }} />}
    </div>
  );
}

function TrainingSide({ userId }: { userId: string }) {
  const pick = usePick(); const training = useWorkforce<Training>(`training/people/${userId}`);
  if (training.error) return <Notice of={[{ tone: 'bad', title: 'Could not load training', why: (training.error as Error).message }]} />;
  if (!training.data) return <Skeleton active />;
  const t = training.data;
  return (
    <div>
      <Section title="Assigned training" extra={<Link to={`/workforce/training?person=${userId}`}>Open training</Link>}>
        <DataTable opens={null} size="small" rowKey="assignment_id" dataSource={t.items} pagination={false} locale={{ emptyText: 'No assigned training' }} cards={['d', 's']}
          columns={[
            { title: 'Course', key: 'c', render: (_, r) => <><b>{r.course.title}</b>{r.blocking ? <span className="wf-sub l-quiet l-block l-small">Needed before a case is assigned</span> : null}</> },
            { title: 'Due', key: 'd', render: (_, r) => formatDate(r.due_date) },
            { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'overdue' ? 'bad' : r.status === 'complete' ? 'good' : 'none'}>{r.status_label}</Status> },
          ]} />
      </Section>
      <Section title="Completed training">
        <DataTable opens={null} size="small" rowKey="id" dataSource={t.transcript} pagination={t.transcript.length > 15 ? { pageSize: 15, showSizeChanger: false } : false} locale={{ emptyText: 'No completed training' }} cards={['d', 's']}
          columns={[
            { title: 'Course', key: 'c', render: (_, r) => <><b>{r.title}</b>{r.hours ? <span className="wf-sub l-quiet l-block l-small">{r.hours} {r.hours === 1 ? 'hour' : 'hours'}</span> : null}</> },
            { title: 'Completed', key: 'd', render: (_, r) => formatDate(r.completed_on) },
            { title: 'Valid until', key: 'e', render: (_, r) => formatDate(r.expires_on) },
            { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'verified' ? 'good' : r.status === 'rejected' ? 'bad' : 'warn'}>{pick('wf_completion_status', r.status)}</Status> },
          ]} />
        {t.hours_total > 0 && <p className="l-quiet">Total hours: {t.hours_total}</p>}
      </Section>
    </div>
  );
}
