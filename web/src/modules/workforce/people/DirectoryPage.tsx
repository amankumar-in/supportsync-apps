// Staff › Directory. Follows the BambooHR employee directory: one row per person with photo, title and contact,
// search and filters.
import { EnforceNotice, useClearanceList } from './Clearance';
import { Button, Input, Select, Skeleton, Typography } from 'antd';
import { StartImport } from '../../imports/StartImport';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { formatDate, formatPhone, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { AddStaffDialog } from './AddStaffDialog';
import { PersonCell, StaffPageFrame, StatusTag, caseloadText, statusOf, useWorkforce, type Person } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Notice, Status } from '../../../ui/Page';

interface OrgNode { person: { userId: string; name: string; title: string | null; role: string; image: string | null }; reports: OrgNode[] }

export function DirectoryPage() {
  const { can, meta } = useMeta();
  const [adding, setAdding] = useState(false); const [importing, setImporting] = useState(false);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string>();
  const [status, setStatus] = useState<string>('current');
  const [language, setLanguage] = useState<string>();
  const [site, setSite] = useState<string>();
  const dir = useWorkforce<{ people: Person[] }>('directory');
  const people = useMemo(() => dir.data?.people ?? [], [dir.data]);
  const roles = useMemo(() => [...new Map(people.map((p) => [p.role_key, p.role_name])).entries()].map(([value, label]) => ({ value, label })), [people]);
  const languages = useMemo(() => [...new Set(people.flatMap((p) => p.languages))].sort().map((value) => ({ value, label: meta.picklists.find((l) => l.key === 'language')?.options.find((o) => o.value === value)?.label ?? value })), [people, meta]);
  const sites = useMemo(() => [...new Set(people.map((p) => p.site_name).filter(Boolean) as string[])].sort().map((value) => ({ value, label: value })), [people]);
  const shown = people.filter((p) => {
    const now = statusOf(p);
    if (status === 'current' ? now === 'former' : status === 'external' ? now === 'former' || !p.is_external : status !== 'all' && now !== status) return false;
    if (role && p.role_key !== role) return false;
    if (language && !p.languages.includes(language)) return false;
    if (site && p.site_name !== site) return false;
    const text = q.trim().toLowerCase();
    return !text || [p.name, p.preferred_name, p.job_title, p.department, p.email, p.team_name, p.site_name, p.npi, p.external_organization].some((v) => String(v ?? '').toLowerCase().includes(text));
  });
  const clearance = useClearanceList();
  const columns: ColumnsType<Person> = [
    { title: 'Name', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), defaultSortOrder: 'ascend', render: (_, p) => <><PersonCell own person={p} sub={[p.job_title ?? p.role_name, p.is_external ? p.external_organization : null].filter(Boolean).join(' · ')} />{p.is_external && <span className="wf-tag-gap"><Status tone="none">External</Status></span>}</> },
    { title: 'Role', dataIndex: 'role_name', sorter: (a, b) => a.role_name.localeCompare(b.role_name), responsive: ['md'] },
    { title: 'Team', dataIndex: 'team_name', responsive: ['lg'], render: (v: string | null) => v ?? '' },
    { title: 'Supervisor', key: 'supervisor', responsive: ['lg'], render: (_, p) => p.supervisor_name ?? '' },
    { title: 'Caseload', key: 'caseload', align: 'right', sorter: (a, b) => (a.caseload ?? 0) - (b.caseload ?? 0), render: (_, p) => (p.caseload || p.caseload_capacity != null ? caseloadText(p.caseload ?? 0, p.caseload_capacity) : '') },
    { title: 'Phone', key: 'phone', responsive: ['xl'], render: (_, p) => formatPhone(p.work_phone) },
    { title: 'Email', key: 'email', responsive: ['xl'], render: (_, p) => <a href={`mailto:${p.work_email ?? p.email}`}>{p.work_email ?? p.email}</a> },
    { title: 'Start date', key: 'start', responsive: ['xl'], sorter: (a, b) => String(a.start_date ?? '').localeCompare(String(b.start_date ?? '')), render: (_, p) => formatDate(p.start_date) },
    { title: 'Status', key: 'status', render: (_, p) => <StatusTag status={statusOf(p)} /> },
    ...(clearance.data?.people.length ? [{ title: 'Clearance', key: 'cleared', render: (_: unknown, p: Person) => { const c = clearance.data!.people.find((x) => x.user_id === p.user_id); return !c ? '' : c.cleared ? <Status tone="good">Cleared</Status> : <Status tone={clearance.data!.enforced ? 'bad' : 'warn'}>{`Not cleared (${c.missing})`}</Status>; } }] : []),
    ...(people.some((p) => p.last_sign_in !== undefined) ? [{ title: 'Last sign-in', key: 'seen', responsive: ['xxl' as const], sorter: (a: Person, b: Person) => String(a.last_sign_in ?? '').localeCompare(String(b.last_sign_in ?? '')), render: (_: unknown, p: Person) => (p.last_sign_in ? fromNow(p.last_sign_in) : 'Never') }] : []),
  ];
  return (
    <StaffPageFrame title="Directory" actions={can('setup.users') && <>{can('data.import') && <Button icon={<Icon name="upload" />} onClick={() => setImporting(true)}>Import</Button>}<Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add staff member</Button></>}>
      {dir.error ? <Notice of={[{ tone: 'bad', title: 'Could not load directory', why: (dir.error as Error).message }]} /> : dir.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <>
          <EnforceNotice />
          <div className="wf-filters">
            <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
            <Select allowClear placeholder="Role" aria-label="Role" value={role} onChange={setRole} options={roles} />
            <Select allowClear placeholder="Language" aria-label="Language" value={language} onChange={setLanguage} options={languages} />
            {sites.length > 0 && <Select allowClear placeholder="Site" aria-label="Site" value={site} onChange={setSite} options={sites} />}
            <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'current', label: 'Current' }, { value: 'invited', label: 'Invited' }, { value: 'external', label: 'External' }, { value: 'onboarding', label: 'Onboarding' }, { value: 'offboarding', label: 'Offboarding' }, { value: 'former', label: 'Inactive' }, { value: 'all', label: 'All' }]} />
            <Typography.Text type="secondary">{shown.length} {shown.length === 1 ? 'person' : 'people'}</Typography.Text>
          </div>
          <DataTable<Person> opens={{ to: (p) => `/workforce/staff/${p.user_id}` }} rowKey="user_id" size="middle" columns={columns} dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} cards={[]} scroll={{ x: 'max-content' }} />
        </>
      )}
      {importing && <StartImport object="staff" types={[{ key: 'staff', plural: 'Staff' }]} onClose={() => setImporting(false)} />}
      {adding && <AddStaffDialog onClose={() => setAdding(false)} />}
    </StaffPageFrame>
  );
}

/** Not on a screen since 2026-12-23: agencies did not need it. The supervisor stands on each profile. */
export function OrgChart() {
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
