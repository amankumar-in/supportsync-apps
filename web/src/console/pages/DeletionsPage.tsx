// Agencies whose data was deleted at the end of their agreement, or is about to be. Precedent: the deleted accounts list of Google Workspace resellers.
import { useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Page, Status, type Tone } from '../../ui/Page';
import { useConsole } from '../api';
import { PageHead, QueryState } from '../bits';

export interface Deletion {
  id: string; agency_id: string; agency_name: string; state: 'asked' | 'declined' | 'approved' | 'held' | 'stopped' | 'deleted' | 'signed'; reason: string; asked_at: string; asked_by_name: string; approved_at: string | null; approved_by_name: string | null; declined_reason: string | null; problem: string | null;
  instruction: { choice: 'return' | 'delete'; text: string | null; by: string | null; title: string | null; at: string | null; reference: string | null; keep_until: string | null; export_at: string | null; export_to: string | null; last_day: string };
  counts: Record<string, number>; files: number; kept: Array<{ hold_id: string; number: string; matter: string; records: number }>; deleted_at: string | null;
  providers: Array<{ id: string; name: string; service: string; outcome: 'deleted' | 'none' | null; on: string | null; reference: string | null; by_name: string | null }>;
  backup_days: number | null; backup_months: number | null; backups_until: string | null; signed_at: string | null; signed_by_name: string | null; signed_title: string | null; sent_to: string | null; sent_on: string | null; sent_by_name: string | null;
}
export const STATE: Record<Deletion['state'], [string, Tone]> = { asked: ['Waiting for approval', 'warn'], declined: ['Declined', 'none'], approved: ['Deleting', 'info'], held: ['Kept by a legal hold', 'warn'], stopped: ['Stopped', 'bad'], deleted: ['Certificate to sign', 'warn'], signed: ['Certificate signed', 'good'] };

export function DeletionsPage() {
  const query = useConsole<{ deletions: Deletion[] }>(['deletions'], '/api/console/deletions'); const navigate = useNavigate();
  return (
    <Page>
      <PageHead title="Deleted agencies" />
      <QueryState query={query}>{(d) => (
        <DataTable<Deletion> rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (x) => navigate(`/console/deletions/${x.id}`) }} dataSource={d.deletions} cards={['Status', 'Deleted', 'Certificate']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No deleted agencies' }} columns={[
          { title: 'Agency', render: (_, x) => <strong>{x.agency_name}</strong> }, { title: 'Status', render: (_, x) => <Status tone={STATE[x.state][1]}>{STATE[x.state][0]}</Status> }, { title: 'Requested', render: (_, x) => `${x.asked_by_name}, ${formatDateTime(x.asked_at)}` },
          { title: 'Deleted', render: (_, x) => x.deleted_at && formatDateTime(x.deleted_at) }, { title: 'Last backup expires', render: (_, x) => x.backups_until && formatDate(x.backups_until) }, { title: 'Certificate', render: (_, x) => x.signed_at && `${x.signed_by_name}, ${formatDate(x.signed_at)}` },
        ]} />
      )}</QueryState>
    </Page>
  );
}
