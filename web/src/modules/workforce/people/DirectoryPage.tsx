// Staff › Directory. Follows the BambooHR employee directory: one row per person with photo, title and contact,
// search and filters.
import { EnforceNotice, useClearanceList } from './Clearance';
import { StaffFigures, useStaffFigures } from './HomePage';
import { App, Button, Input, Popover, Select, Skeleton, Typography } from 'antd';
import { useSize } from '../../../ui/size';
import { StartImport } from '../../imports/StartImport';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { formatDate, formatPhone, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { AddStaffDialog } from './AddStaffDialog';
import { PeopleFrame, PersonCell, StatusTag, caseloadText, statusOf, useWorkforce, type Person } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Notice, Status } from '../../../ui/Page';
import { ViewDialog } from '../../../platform/list/Views';
import { api } from '../../../lib/api';
import type { SavedView } from '../../../lib/types';
import { useQuery } from '@tanstack/react-query';

interface OrgNode { person: { userId: string; name: string; title: string | null; role: string; image: string | null }; reports: OrgNode[] }

const FILTERS = ['role', 'program', 'language', 'site', 'tag', 'status'] as const;

export function Directory() {
  const { can, meta } = useMeta();
  const [adding, setAdding] = useState(false); const [importing, setImporting] = useState(false);
  const { message, modal } = App.useApp();
  // The filters stand in the address: a filtered list can be linked, saved as a view, and comes back after opening a person.
  const [params, setParams] = useSearchParams(); const [chosen, setChosen] = useState<string>(); const [naming, setNaming] = useState(false); const [saving, setSaving] = useState(false);
  const put = (next: Record<string, string | undefined>) => { setParams((was) => { const p = new URLSearchParams(was); for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true }); };
  const filter = (key: (typeof FILTERS)[number]) => (v?: string) => { setChosen(undefined); put({ [key]: v }); };
  const q = params.get('q') ?? ''; const role = params.get('role') ?? undefined; const status = params.get('status') ?? 'current'; const language = params.get('language') ?? undefined; const site = params.get('site') ?? undefined; const program = params.get('program') ?? undefined; const tag = params.get('tag') ?? undefined;
  const views = useQuery({ queryKey: ['views', 'staff_profile'], queryFn: () => api<{ views: SavedView[] }>('/api/o/staff_profile/views') }); const view = views.data?.views.find((v) => v.id === chosen);
  const programs = useRecords('program', { pageSize: 100, sort: [{ field: 'name', dir: 'asc' }] }, can('program.view'));
  const dir = useWorkforce<{ people: Person[] }>('directory');
  const people = useMemo(() => dir.data?.people ?? [], [dir.data]);
  const roles = useMemo(() => [...new Set(people.flatMap((p) => [p.role_name, ...(p.more_roles ?? [])]))].sort().map((value) => ({ value, label: value })), [people]);
  const languages = useMemo(() => [...new Set(people.flatMap((p) => p.languages))].sort().map((value) => ({ value, label: meta.picklists.find((l) => l.key === 'language')?.options.find((o) => o.value === value)?.label ?? value })), [people, meta]);
  const sites = useMemo(() => [...new Set(people.map((p) => p.site_name).filter(Boolean) as string[])].sort().map((value) => ({ value, label: value })), [people]);
  const shown = people.filter((p) => {
    const now = statusOf(p);
    if (status === 'current' ? now === 'former' : status === 'external' ? now === 'former' || !p.is_external : status !== 'all' && now !== status) return false;
    if (role && p.role_name !== role && !p.more_roles?.includes(role)) return false;
    if (program && !p.program_ids.includes(program)) return false;
    if (tag && !p.tags?.includes(tag)) return false;
    if (language && !p.languages.includes(language)) return false;
    if (site && p.site_name !== site) return false;
    const text = q.trim().toLowerCase();
    return !text || [p.name, p.preferred_name, p.job_title, p.department, p.email, p.team_name, p.site_name, p.npi, p.external_organization].some((v) => String(v ?? '').toLowerCase().includes(text));
  });
  const clearance = useClearanceList(); const phone = useSize() === 'phone'; const figures = useStaffFigures(); const navigate = useNavigate();
  const tagNames = (meta.picklists.find((l) => l.key === 'sensitive_tag')?.options ?? []).map((o) => ({ value: o.value, label: o.label })); const seesTags = people.some((p) => p.tags !== undefined);
  const set = Object.fromEntries(FILTERS.flatMap((k) => { const v = params.get(k); return v ? [[k, v]] : []; })); const some = Object.keys(set).length > 0;
  const apply = (id?: string) => { setChosen(id); const found = views.data?.views.find((v) => v.id === id); put(Object.fromEntries(FILTERS.map((k) => { const f = found?.config.filters?.find((x) => x.field === k); return [k, f ? String(f.value) : undefined]; }))); };
  const remove = (v: SavedView) => modal.confirm({ title: `Delete the view ${v.name}?`, content: 'Everybody it is shared with loses it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/views/${v.id}`, { method: 'DELETE' }); apply(undefined); await views.refetch(); } catch (e) { void message.error((e as Error).message); } } });
  const download = async () => {
    setSaving(true); try { const file = await act<{ name: string; csv: string }>('export_staff_list', { user_ids: shown.map((p) => p.user_id) }); const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); URL.revokeObjectURL(url); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not export.'); } finally { setSaving(false); }
  };
  const columns: ColumnsType<Person> = [
    { title: 'Name', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), defaultSortOrder: 'ascend', render: (_, p) => <><PersonCell own person={p} sub={[p.job_title ?? p.role_name, p.is_external ? p.external_organization : null].filter(Boolean).join(' · ')} />{p.is_external && <span className="wf-tag-gap"><Status tone="none">External</Status></span>}</> },
    { title: 'Role', dataIndex: 'role_name', sorter: (a, b) => a.role_name.localeCompare(b.role_name), responsive: ['md'], render: (_, p) => [p.role_name, ...(p.more_roles ?? [])].join(', ') },
    { title: 'Team', dataIndex: 'team_name', responsive: ['lg'], render: (v: string | null) => v ?? '' },
    { title: 'Direct supervisor', key: 'supervisor', responsive: ['lg'], render: (_, p) => p.supervisor_name ?? '' },
    { title: 'Clinical supervisor', key: 'clinical', responsive: ['lg'], render: (_, p) => p.clinical_supervisor ?? '' },
    { title: 'Caseload', key: 'caseload', align: 'right', sorter: (a, b) => (a.caseload ?? 0) - (b.caseload ?? 0), render: (_, p) => (p.caseload || p.caseload_capacity != null ? caseloadText(p.caseload ?? 0, p.caseload_capacity) : '') },
    { title: 'Phone', key: 'phone', responsive: ['xl'], render: (_, p) => formatPhone(p.work_phone) },
    { title: 'Email', key: 'email', responsive: ['xl'], render: (_, p) => <a href={`mailto:${p.work_email ?? p.email}`}>{p.work_email ?? p.email}</a> },
    { title: 'Start date', key: 'start', responsive: ['xl'], sorter: (a, b) => String(a.start_date ?? '').localeCompare(String(b.start_date ?? '')), render: (_, p) => formatDate(p.start_date) },
    { title: 'Status', key: 'status', render: (_, p) => <StatusTag status={statusOf(p)} /> },
    ...(clearance.data?.people.length ? [{ title: 'Clearance', key: 'cleared', render: (_: unknown, p: Person) => { const c = clearance.data!.people.find((x) => x.user_id === p.user_id); return !c ? '' : c.cleared ? <Status tone="good">Cleared</Status> : <Status tone={clearance.data!.enforced ? 'bad' : 'warn'}>{`Not cleared (${c.missing})`}</Status>; } }] : []),
    ...(people.some((p) => p.last_sign_in !== undefined) ? [{ title: 'Last sign-in', key: 'seen', responsive: ['xxl' as const], sorter: (a: Person, b: Person) => String(a.last_sign_in ?? '').localeCompare(String(b.last_sign_in ?? '')), render: (_: unknown, p: Person) => (p.last_sign_in ? fromNow(p.last_sign_in) : 'Never') }] : []),
  ];
  // A column that nobody listed has anything in is left out.
  const filled: Record<string, (p: Person) => unknown> = { team_name: (p) => p.team_name, supervisor: (p) => p.supervisor_name, clinical: (p) => p.clinical_supervisor, caseload: (p) => p.caseload || p.caseload_capacity != null, phone: (p) => p.work_phone, start: (p) => p.start_date };
  // On a phone the name's own line says the job; the role would say it again under the face.
  const seen = columns.filter((c) => !(phone && c.title === 'Role')).filter((c) => { const has = filled[String(c.key ?? (c as { dataIndex?: string }).dataIndex)]; return !has || shown.some((p) => Boolean(has(p))); });
  const chosenCount = [role, program, language, site, tag].filter(Boolean).length + (status === 'current' ? 0 : 1);
  const choices = <>
    <Select allowClear placeholder="Role" aria-label="Role" value={role} onChange={filter('role')} options={roles} />
    {can('program.view') && <Select allowClear placeholder="Program" aria-label="Program" value={program} onChange={filter('program')} popupMatchSelectWidth={false} options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: String(p.name) }))} />}
    <Select allowClear placeholder="Language" aria-label="Language" value={language} onChange={filter('language')} options={languages} />
    {sites.length > 0 && <Select allowClear placeholder="Site" aria-label="Site" value={site} onChange={filter('site')} options={sites} />}
    {seesTags && <Select allowClear placeholder="Sensitive tag" aria-label="Sensitive tag" value={tag} onChange={filter('tag')} popupMatchSelectWidth={false} options={tagNames} />}
    <Select aria-label="Status" value={status} onChange={(v: string) => filter('status')(v === 'current' ? undefined : v)} options={[{ value: 'current', label: 'Current' }, { value: 'invited', label: 'Invited' }, { value: 'external', label: 'External' }, { value: 'onboarding', label: 'Onboarding' }, { value: 'offboarding', label: 'Offboarding' }, { value: 'former', label: 'Inactive' }, { value: 'all', label: 'All' }]} />
  </>;
  return (
    <PeopleFrame actions={can('setup.users') && <>{phone ? <MoreActions items={[...figures.figures.map((f) => ({ key: f.key, label: f.text, onClick: () => void navigate(f.to) })), ...(figures.unconfirmed.length ? [{ key: 'u', label: 'Staff settings to confirm', onClick: () => void navigate('/workforce/settings') }] : []), ...(can('data.import') ? [{ key: 'i', label: 'Import', onClick: () => setImporting(true) }] : []), ...(can('data.export') && shown.length > 0 ? [{ key: 'e', label: 'Export', onClick: () => void download() }] : [])]} /> : <>{can('data.import') && <Button icon={<Icon name="upload" />} onClick={() => setImporting(true)}>Import</Button>}{can('data.export') && shown.length > 0 && <Button loading={saving} onClick={() => void download()}>Export</Button>}</>}<Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add staff member</Button></>}>
      {dir.error ? <Notice of={[{ tone: 'bad', title: 'Could not load directory', why: (dir.error as Error).message }]} /> : dir.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <>
          {!phone && <><StaffFigures {...figures} /><EnforceNotice /></>}
          <div className={phone ? 'wf-filters is-line' : 'wf-filters'}>
            <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" defaultValue={q} onChange={(e) => put({ q: e.target.value || undefined })} />
            {phone ? <Popover trigger="click" placement="bottomRight" content={<div className="wf-filters wf-filters-held">{choices}</div>}><Button icon={<Icon name="filter" />} aria-label="Filter">{chosenCount > 0 && chosenCount}</Button></Popover> : choices}
            {phone && <span className="ls-sort-slot" />}
            {Boolean(views.data?.views.length) && <Select allowClear placeholder="Saved views" aria-label="Saved views" popupMatchSelectWidth={false} value={chosen} onChange={apply} options={(views.data?.views ?? []).map((v) => ({ value: v.id, label: v.name }))} />}
            {some && !chosen && <Button type="link" onClick={() => setNaming(true)}>Save view</Button>}
            {view?.mine && <Button type="link" onClick={() => remove(view)}>Delete view</Button>}
            {some && <Button type="link" onClick={() => apply(undefined)}>Clear filters</Button>}
            {!phone && <Typography.Text type="secondary">{shown.length} {shown.length === 1 ? 'person' : 'people'}</Typography.Text>}
          </div>
          <DataTable<Person> className="wf-directory" opens={{ to: (p) => `/workforce/staff/${p.user_id}` }} rowKey="user_id" size="middle" columns={seen} dataSource={shown} pagination={shown.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} cards={[]} scroll={{ x: 'max-content' }} />
          {phone && <EnforceNotice />}
        </>
      )}
      {naming && <ViewDialog object="staff_profile" config={{ filters: Object.entries(set).map(([field, value]) => ({ field, op: 'eq', value })) }} onClose={() => setNaming(false)} onSaved={(id) => { setChosen(id); void views.refetch(); }} />}
      {importing && <StartImport object="staff" types={[{ key: 'staff', plural: 'Staff' }]} onClose={() => setImporting(false)} />}
      {adding && <AddStaffDialog onClose={() => setAdding(false)} />}
    </PeopleFrame>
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
