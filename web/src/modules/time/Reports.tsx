// Attendance and staff time for any range of dates, and the payroll files.
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { Loading, useActions, usePick } from '../workforce/people/helpers';
import { PeriodNav } from './shared';
import { hm, type FileRow, type Hours, type Range } from './types';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { Choose } from '../../ui/Choose';

interface Attendance { late_counted: boolean; rows: Array<Hours & { user_id: string; name: string; title: string | null; days: number; worked: number; off: number; scheduled: number | null; late: number | null; meal_findings: number; missing: number; changes: number }> }
interface Line { activity: string; funding_source: string; program: string | null; cost_code: string | null; minutes: number }
interface TimeReport { people: Array<{ user_id: string; name: string; entered: number; clocked: number | null; lines: Line[] }>; sources: Array<{ name: string; minutes: number }> }

export function Reports({ clock }: { clock: boolean }) {
  const { meta } = useMeta(); const act = useActions(); const [params, setParams] = useSearchParams(); const today = agencyToday(); const [range, setRange] = useState<[string, string]>([dayjs(today).startOf('month').format('YYYY-MM-DD'), today]); const [user, setUser] = useState<string>(); const [site, setSite] = useState<string>();
  const kind = clock && params.get('report') !== 'staff-time' ? 'attendance' : 'staff-time'; const sites = useQuery({ queryKey: ['time', 'sites'], queryFn: () => listRecords('site', { pageSize: 200 }) });
  const text = new URLSearchParams({ from: range[0], to: range[1], ...(user ? { user_id: user } : {}), ...(site ? { site_id: site } : {}) }).toString(); const path = `/api/time/${kind === 'attendance' ? 'attendance' : 'staff-time-report'}?${text}`;
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      <div className="cp-bar">
        <div className="tm-actions">
          {clock && <Choose view label="Report" value={kind} onChange={(v) => setParams({ tab: 'reports', ...(v === 'staff-time' ? { report: 'staff-time' } : {}) }, { replace: true })} options={[{ value: 'attendance', label: 'Attendance' }, { value: 'staff-time', label: 'Staff time' }]} />}
          <DatePicker.RangePicker allowClear={false} format={DATE_FORMATS} value={[dayjs(range[0]), dayjs(range[1])]} onChange={(v) => { const [a, b] = v as [Dayjs, Dayjs]; setRange([a.format('YYYY-MM-DD'), b.format('YYYY-MM-DD')]); }} />
          <Select allowClear showSearch optionFilterProp="label" placeholder="Staff member" aria-label="Staff member" className="tm-filter" value={user} onChange={setUser} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} />
          {(sites.data?.records.length ?? 0) > 1 && <Select allowClear placeholder="Site" aria-label="Site" className="tm-filter" value={site} onChange={setSite} options={sites.data!.records.map((s) => ({ value: s.id, label: String(s.name) }))} />}
        </div>
        <Button icon={<Icon name="download" />} onClick={() => void act.download(`${path}&format=csv`)}>Export</Button>
      </div>
      {kind === 'attendance' ? <AttendanceTable path={path} range={range} /> : <StaffTimeTable path={path} clock={clock} />}
    </div>
  );
}
function AttendanceTable({ path, range }: { path: string; range: [string, string] }) {
  const q = useQuery({ queryKey: ['time', path], queryFn: () => api<Attendance>(path) }); const blank = (n: number | null) => (n ? n : ''); const [, setParams] = useSearchParams();
  return (
    <Loading query={q}>{(r) => (
      <DataTable<Attendance['rows'][number]> rowKey="user_id" size="middle" dataSource={r.rows} pagination={r.rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} opens={{ run: (x) => setParams({ tab: 'team', user: x.user_id, period: range[1] }) }} locale={{ emptyText: 'No time entries in these dates' }} cards={[]} scroll={{ x: 'max-content' }} columns={[
        { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, x) => <strong>{x.name}</strong> }, { title: 'Days worked', dataIndex: 'days', align: 'right', sorter: (a, b) => a.days - b.days }, { title: 'Hours worked', key: 'w', align: 'right', sorter: (a, b) => a.worked - b.worked, render: (_, x) => hm(x.worked) },
        { title: 'Scheduled', key: 's', align: 'right', render: (_, x) => (x.scheduled === null ? '' : hm(x.scheduled)) }, { title: 'Overtime', key: 'o', align: 'right', sorter: (a, b) => a.overtime - b.overtime, render: (_, x) => (x.overtime ? hm(x.overtime) : '') }, { title: 'Double time', key: 'd', align: 'right', render: (_, x) => (x.double ? hm(x.double) : '') }, { title: 'Time off', key: 'f', align: 'right', render: (_, x) => (x.off ? hm(x.off) : '') },
        ...(r.late_counted ? [{ title: 'Late starts', key: 'l', align: 'right' as const, render: (_: unknown, x: Attendance['rows'][number]) => blank(x.late) }] : []), { title: 'Meal period findings', key: 'm', align: 'right', render: (_, x) => blank(x.meal_findings) }, { title: 'Missing clock-outs', key: 'x', align: 'right', render: (_, x) => blank(x.missing) }, { title: 'Manual changes', key: 'c', align: 'right', render: (_, x) => blank(x.changes) },
      ]} />
    )}</Loading>
  );
}
function StaffTimeTable({ path, clock }: { path: string; clock: boolean }) {
  const q = useQuery({ queryKey: ['time', path], queryFn: () => api<TimeReport>(path) }); const pick = usePick();
  return (
    <Loading query={q}>{(r) => (
      <>
        {r.sources.length > 0 && <dl className="tm-totals">{r.sources.map((s) => <div key={s.name}><dt>{s.name}</dt><dd>{hm(s.minutes)}</dd></div>)}</dl>}
        <DataTable<TimeReport['people'][number]> rowKey="user_id" size="middle" dataSource={r.people} pagination={false} opens={null} locale={{ emptyText: 'No staff time in these dates' }} cards={[]} scroll={{ x: 'max-content' }}
          expandable={{ rowExpandable: (p) => p.lines.length > 0, expandedRowRender: (p) => <DataTable<Line> opens={null} size="small" pagination={false} rowKey={(l) => `${l.activity}${l.funding_source}${l.program}${l.cost_code}`} dataSource={p.lines} columns={[{ title: 'Activity', key: 'a', render: (_, l) => pick('staff_activity', l.activity) }, { title: 'Funding source', dataIndex: 'funding_source' }, { title: 'Program', dataIndex: 'program' }, { title: 'Cost code', key: 'cc', render: (_, l) => pick('wf_cost_code', l.cost_code) }, { title: 'Hours', key: 'h', align: 'right', render: (_, l) => hm(l.minutes) }]} /> }}
          columns={[{ title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, p) => <strong>{p.name}</strong> }, { title: 'Staff time', key: 'e', align: 'right', sorter: (a, b) => a.entered - b.entered, render: (_, p) => hm(p.entered) }, ...(clock ? [{ title: 'Clocked', key: 'c', align: 'right' as const, render: (_: unknown, p: TimeReport['people'][number]) => (p.clocked === null ? '' : hm(p.clocked)) }, { title: 'Difference', key: 'd', align: 'right' as const, render: (_: unknown, p: TimeReport['people'][number]) => (p.clocked === null || p.clocked === p.entered ? '' : hm(p.entered - p.clocked)) }] : [])]} />
      </>
    )}</Loading>
  );
}

interface Payroll { period: Range; ready: Array<Hours & { user_id: string; name: string; worked: number; off: number; premiums: number; exported_at: string | null }>; waiting: Array<{ user_id: string; name: string; status: string }>; no_id: Array<{ user_id: string; name: string }>; again: number; changed: string[]; files: FileRow[] }
export function PayrollFiles({ period, onPeriod }: { period: string | null; onPeriod: (day: string) => void }) {
  const day = period ?? agencyToday(); const act = useActions(); const [busy, setBusy] = useState(false); const q = useQuery({ queryKey: ['time', 'payroll', day], queryFn: () => api<Payroll>(`/api/time/payroll?period=${day}`) }); const nav = useQuery({ queryKey: ['time', 'team', period], queryFn: () => api<{ previous: Range; next: Range; today: string }>(`/api/time/team${period ? `?period=${period}` : ''}`) });
  const names = (list: Array<{ name: string }>) => list.map((x) => x.name).join(', ');
  const make = async () => { setBusy(true); try { const r = await api<{ id: string }>('/api/time/payroll', { json: { period: q.data!.period.start } }); await act.download(`/api/time/files/${r.id}`); void act.message.success('Payroll file created'); } catch (e) { act.fail(e); } finally { setBusy(false); } };
  return (
    <Loading query={q}>{(p) => (
      <div className="tm-stack l-flex l-col l-g16 l-min0">
        <div className="cp-bar">{nav.data ? <PeriodNav period={p.period} previous={nav.data.previous} next={nav.data.next} today={nav.data.today} onChange={onPeriod} /> : <span />}<Button type="primary" icon={<Icon name="download" />} disabled={!p.ready.length} loading={busy} onClick={() => void make()}>Create payroll file</Button></div>
        {p.waiting.length > 0 && <Notice of={[{ tone: 'warn', title: p.waiting.length === 1 ? '1 time card is not approved and will be left out' : `${p.waiting.length} time cards are not approved and will be left out`, why: names(p.waiting) }]} />}
        {p.no_id.length > 0 && <Notice of={[{ tone: 'warn', title: 'No payroll ID', why: `${names(p.no_id)}. Add it in Time card settings.` }]} />}
        {p.again > 0 && <Notice of={[{ tone: 'info', title: p.again === 1 ? '1 of these cards was in an earlier file' : `${p.again} of these cards were in an earlier file` }]} />}
        {p.changed.length > 0 && <Notice of={[{ tone: 'warn', title: 'Changed since the last file', why: p.changed.join(', ') }]} />}
        <DataTable<Payroll['ready'][number]> rowKey="user_id" size="middle" pagination={false} opens={null} dataSource={p.ready} locale={{ emptyText: 'No approved time cards' }} cards={[]} scroll={{ x: 'max-content' }} columns={[
          { title: 'Staff member', key: 'n', render: (_, x) => <strong>{x.name}</strong> }, ...(['regular', 'overtime', 'double', 'off'] as const).map((k) => ({ title: { regular: 'Regular', overtime: 'Overtime', double: 'Double time', off: 'Time off and holidays' }[k], key: k, align: 'right' as const, render: (_: unknown, x: Payroll['ready'][number]) => (x[k] ? hm(x[k]) : '') })), { title: 'Meal period premiums', key: 'p', align: 'right', render: (_, x) => x.premiums || '' }, { title: 'Last exported', key: 'e', render: (_, x) => (x.exported_at ? formatDateTime(x.exported_at) : '') },
        ]} />
        <Files files={p.files} title="Payroll files" />
      </div>
    )}</Loading>
  );
}
export function Files({ files, title }: { files: FileRow[]; title: string }) {
  const act = useActions();
  return (
    <section><Typography.Title level={5}>{title}</Typography.Title>
      <DataTable<FileRow> rowKey="id" size="middle" pagination={false} dataSource={files} opens={{ run: (f) => void act.download(`/api/time/files/${f.id}`) }} locale={{ emptyText: 'No files' }} cards={[]} scroll={{ x: 'max-content' }} columns={[{ title: 'Dates', key: 'd', render: (_, f) => <strong>{formatDate(f.period_start)} to {formatDate(f.period_end)}</strong> }, { title: 'Staff', dataIndex: 'people', align: 'right' }, { title: 'Lines', dataIndex: 'rows', align: 'right' }, { title: 'Made by', dataIndex: 'by_name' }, { title: 'Created', key: 'a', render: (_, f) => formatDateTime(f.at) }, { title: '', key: 'x', align: 'right', render: () => <Icon name="download" label="Download" /> }]} />
    </section>
  );
}
