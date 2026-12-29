// Staff › one person › File: with which payers the person may work, and how they qualify for programs. Follows the provider profile of CredentialStream.
import { Button } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { Section, Status } from '../../../ui/Page';
import { usePick } from './helpers';
import { WorkerFiles } from './WorkerFiles';
import { useWorkforceRefresh } from './shared';

export interface Credential { id: string; name: string; type: string | null; identifier: string | null; issuing_body: string | null; state_code: string | null; expiry_date: string | null; essential: boolean; verification_status: string | null; verified_on: string | null; state: string; expiry_label: string; rule: string }
export interface Enrollment { id: string; number: string; status: string; payer: string | null; effective_date: string | null; end_date: string | null; recredentialing_due: string | null; provider_number: string | null; counties?: string[] | null }
export interface Screening { list: string; last_checked: string | null; result: string | null; due: boolean }

export function Qualifications({ userId, enrollments, canEnroll }: { userId: string; enrollments: Enrollment[]; canEnroll: boolean }) {
  const pick = usePick(); const refresh = useWorkforceRefresh(); const [adding, setAdding] = useState(false);
  return (
    <>
      <WorkerFiles userId={userId} />
      {(enrollments.length > 0 || canEnroll) && (
        <Section title="Payer enrollment" extra={canEnroll && <Button size="small" onClick={() => setAdding(true)}>Add enrollment</Button>}>
          <DataTable opens={{ to: (r) => `/o/payer_enrollment/${r.id}` }} size="small" rowKey="id" dataSource={enrollments} pagination={false} locale={{ emptyText: 'No payer enrollments' }} cards={['s', 'e']}
            columns={[
              { title: 'Payer', key: 'p', render: (_, r) => <><b>{r.payer ?? r.number}</b>{r.provider_number ? <span className="wf-sub l-quiet l-block l-small">ID {r.provider_number}</span> : null}{r.counties?.length ? <span className="wf-sub l-quiet l-block l-small">{r.counties.map((c) => pick('county_ca', c)).join(', ')}</span> : null}</> },
              { title: 'Effective', key: 'e', render: (_, r) => (r.effective_date ? `${formatDate(r.effective_date)}${r.end_date ? ` to ${formatDate(r.end_date)}` : ''}` : '') },
              { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'approved' ? 'good' : ['denied', 'suspended'].includes(r.status) ? 'bad' : 'none'}>{pick('wf_enrollment_status', r.status)}</Status> },
            ]} />
        </Section>
      )}
      {adding && <RecordForm object="payer_enrollment" open onClose={() => setAdding(false)} defaults={{ kind: 'individual', user_id: userId }} onSaved={() => { setAdding(false); refresh(); }} />}
    </>
  );
}
