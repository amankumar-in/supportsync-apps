// Staff › Directory. Follows the BambooHR employee directory: one row per person with photo, title and contact,
// search and filters, and an org chart view built from who reports to whom.
import { ApartmentOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { Alert, Input, Segmented, Select, Skeleton, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { formatDate, formatPhone } from '../../../lib/format';
import { PersonCell, StaffPageFrame, StatusTag, caseloadText, useWorkforce, type Person } from './shared';

interface OrgNode { person: { userId: string; name: string; title: string | null; role: string; image: string | null }; reports: OrgNode[] }

export function DirectoryPage() {
  const [view, setView] = useState<'list' | 'org'>('list');
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string>();
  const [status, setStatus] = useState<string>('current');
  const [language, setLanguage] = useState<string>();
  const dir = useWorkforce<{ people: Person[] }>('directory');
  const people = useMemo(() => dir.data?.people ?? [], [dir.data]);
  const roles = useMemo(() => [...new Map(people.map((p) => [p.role_key, p.role_name])).entries()].map(([value, label]) => ({ value, label })), [people]);
  const languages = useMemo(() => [...new Set(people.flatMap((p) => p.languages))].sort().map((value) => ({ value, label: value })), [people]);
  const shown = people.filter((p) => {
    const current = p.account_status === 'active' && p.status !== 'former';
    if (status === 'current' ? !current : status === 'inactive' ? current : status !== 'all' && p.status !== status) return false;
    if (role && p.role_key !== role) return false;
    if (language && !p.languages.includes(language)) return false;
    const text = q.trim().toLowerCase();
    return !text || [p.name, p.preferred_name, p.job_title, p.department, p.email, p.team_name, p.npi].some((v) => String(v ?? '').toLowerCase().includes(text));
  });
  const columns: ColumnsType<Person> = [
    { title: 'Name', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), defaultSortOrder: 'ascend', render: (_, p) => <PersonCell person={p} sub={p.job_title ?? p.role_name} /> },
    { title: 'Role', dataIndex: 'role_name', sorter: (a, b) => a.role_name.localeCompare(b.role_name), responsive: ['md'] },
    { title: 'Team', dataIndex: 'team_name', responsive: ['lg'], render: (v: string | null) => v ?? '' },
    { title: 'Supervisor', key: 'supervisor', responsive: ['lg'], render: (_, p) => p.supervisor_name ?? '' },
    { title: 'Caseload', key: 'caseload', align: 'right', sorter: (a, b) => (a.caseload ?? 0) - (b.caseload ?? 0), render: (_, p) => (p.caseload || p.caseload_capacity != null ? caseloadText(p.caseload ?? 0, p.caseload_capacity) : '') },
    { title: 'Phone', key: 'phone', responsive: ['xl'], render: (_, p) => formatPhone(p.work_phone) },
    { title: 'Email', key: 'email', responsive: ['xl'], render: (_, p) => <a href={`mailto:${p.work_email ?? p.email}`}>{p.work_email ?? p.email}</a> },
    { title: 'Start date', key: 'start', responsive: ['xl'], sorter: (a, b) => String(a.start_date ?? '').localeCompare(String(b.start_date ?? '')), render: (_, p) => formatDate(p.start_date) },
    { title: 'Status', key: 'status', render: (_, p) => <StatusTag status={p.account_status !== 'active' ? 'former' : p.status} /> },
  ];
  return (
    <StaffPageFrame title="Directory" actions={<Segmented value={view} onChange={(v) => setView(v as 'list' | 'org')} options={[{ value: 'list', icon: <UnorderedListOutlined />, label: 'List' }, { value: 'org', icon: <ApartmentOutlined />, label: 'Org chart' }]} />}>
      {dir.error ? <Alert type="error" showIcon title="Could not load the directory" description={(dir.error as Error).message} /> : dir.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : view === 'org' ? <OrgChart /> : (
        <>
          <div className="wf-filters">
            <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
            <Select allowClear placeholder="Role" aria-label="Role" value={role} onChange={setRole} options={roles} />
            <Select allowClear placeholder="Language" aria-label="Language" value={language} onChange={setLanguage} options={languages} />
            <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'current', label: 'Current staff' }, { value: 'onboarding', label: 'Onboarding' }, { value: 'offboarding', label: 'Offboarding' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All' }]} />
            <Typography.Text type="secondary">{shown.length} {shown.length === 1 ? 'person' : 'people'}</Typography.Text>
          </div>
          <Table<Person> rowKey="user_id" size="middle" columns={columns} dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No staff match these filters' }} scroll={{ x: 'max-content' }} />
        </>
      )}
    </StaffPageFrame>
  );
}

function OrgChart() {
  const chart = useWorkforce<{ roots: OrgNode[]; count: number }>('org-chart');
  if (chart.isLoading) return <Skeleton active />;
  if (!chart.data?.roots.length) return <Typography.Text type="secondary">No staff</Typography.Text>;
  const branch = (nodes: OrgNode[]) => (
    <ul className="wf-org">
      {nodes.map((n) => <li key={n.person.userId}><PersonCell person={{ user_id: n.person.userId, name: n.person.name, image: n.person.image }} sub={n.person.title ?? n.person.role} />{n.reports.length > 0 && branch(n.reports)}</li>)}
    </ul>
  );
  return branch(chart.data.roots);
}
