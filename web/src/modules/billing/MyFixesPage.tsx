// My billing fixes (research BL-S03; flow steps j_hold and j_fix). Charges on hold until the signed-in person fixes
// something on their own record, usually a note. Each row says the fix in words and opens the record where it is made,
// so people who cannot see charges can still clear them. The charge is checked again by itself after the fix.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Table, Typography } from 'antd';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';

interface Fix { line_id: string; code: string; message: string; line_number: string; service_date: string; note_id: string | null; note_number: string | null; attempt_id: string | null; member_id: string | null; member_name: string | null }

export function MyFixesPage() {
  const q = useQuery({ queryKey: ['billing', 'fixes', 'mine'], queryFn: () => api<{ fixes: Fix[] }>('/api/billing/fixes/mine'), refetchInterval: 60_000 });
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">My billing fixes</Typography.Title>
          <Typography.Text type="secondary">Services that cannot be billed until you correct something. Fix it on the record; the charge is checked again by itself.</Typography.Text>
        </div>
        <Button onClick={() => void q.refetch()}>Refresh</Button>
      </header>
      {q.error && <Alert type="error" showIcon title="Your billing fixes could not be loaded." />}
      <Table<Fix>
        rowKey={(f) => `${f.line_id}:${f.code}`} loading={q.isLoading} dataSource={q.data?.fixes ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 760 }}
        locale={{ emptyText: 'Nothing is waiting on you.' }}
        columns={[
          { title: 'Service date', dataIndex: 'service_date', width: 130, render: (v: string) => formatDate(v) },
          { title: 'Member', dataIndex: 'member_name', width: 200, render: (v: string | null, f) => (f.member_id ? <Link to={`/o/member/${f.member_id}`}>{v ?? 'Member'}</Link> : '') },
          { title: 'What to fix', dataIndex: 'message' },
          { title: 'Where', key: 'where', width: 200, render: (_: unknown, f) => (f.note_id ? <Link to={`/notes/${f.note_id}`}>Open note {f.note_number}</Link> : f.attempt_id ? <Link to={`/o/outreach_attempt/${f.attempt_id}`}>Open the outreach attempt</Link> : <Typography.Text type="secondary">Charge {f.line_number}</Typography.Text>) },
        ]}
      />
    </div>
  );
}
