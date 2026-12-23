// Staff › Supervision. Follows the supervision hours logs used for BBS licensure tracking (a weekly log with totals by
// category, signed off by the supervisor of record) and Workday time approval (a manager approves or returns a
// submitted week).
import { Badge, Button, Form, Input, Modal, Popconfirm, Progress, Space, Tabs, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { RecordsCard } from '../../billing/RecordsCard';
import { Loading, addDays, useActions, usePick, useRefreshOnSave, weekStart } from './helpers';
import { PersonCell, StaffPageFrame, useWorkforce, useWorkforceRefresh } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { toneOf } from '../../../ui/tone';
import { Notice, Status } from '../../../ui/Page';

interface Card {
  user_id: string; name: string; role: string | null; supervisee_type: string | null; supervisors: Array<{ id: string; user_id: string; name: string; primary: boolean; start_date: string | null; end_date: string | null }>;
  placement_end: string | null; required_supervision_hours: number | null; required_total_hours: number | null; approved_total: number; approved_supervision: number; members_assigned: number; flags: Array<{ text: string; rule: string }>; awaiting_cosign: number;
}
interface Overview { today: string; cards: Card[]; supervisors: Array<{ user_id: string; name: string; supervisees: number }>; canManage: boolean; rule: { categories: string[]; min: number | null; max: number | null; confirmed: boolean } }
interface Entry { id: string; date: string; category: string | null; hours: number; supervisor: string | null; supervisor_id: string | null; format: string | null; status: string | null; notes: string | null; return_note: string | null }

const STATUS_COLOR: Record<string, string | undefined> = { approved: 'green', submitted: 'blue', returned: 'orange', draft: undefined };
const round = (n: number) => Math.round(n * 100) / 100;
const weekLabel = (monday: string) => `${formatDate(monday)} to ${formatDate(addDays(monday, 6))}`;

export function SupervisionPage() {
  const [params, setParams] = useSearchParams();
  const { can, meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const overview = useWorkforce<Overview>('supervision');
  const supervises = overview.data?.cards.some((c) => c.supervisors.some((s) => s.user_id === meta.user.id)) ?? false;
  const manage = can('workforce.manage');
  // Only people who sign off other people's hours ask for the submitted weeks.
  const submitted = useRecords('supervision_hours', { filters: [{ field: 'status', op: 'eq', value: 'submitted' }], sort: [{ field: 'date', dir: 'asc' }], pageSize: 500 }, can('supervision_hours.view') && (supervises || manage));
  const person = params.get('person');
  const tab = params.get('tab') ?? 'mine';
  const toApprove = (submitted.data?.records ?? []).filter((r) => r.user_id !== meta.user.id);
  const items = [
    { key: 'mine', label: 'My hours', children: <HoursLog userId={person ?? meta.user.id} overview={overview.data} self={!person || person === meta.user.id} /> },
    ...(can('supervision_hours.view') && (toApprove.length > 0 || supervises || manage) ? [{ key: 'approve', label: <Badge count={new Set(toApprove.map((r) => `${r.user_id}${weekStart(String(r.date))}`)).size} size="small" offset={[8, -2]}>To approve</Badge>, children: <ApproveTab rows={toApprove} loading={submitted.isLoading} error={submitted.error} /> }] : []),
    { key: 'supervisees', label: 'Supervisees', children: <Loading query={overview}>{(d) => <SuperviseesTab cards={d.cards} />}</Loading> },
    ...(manage && can('supervision_assignment.view') ? [{ key: 'supervisors', label: 'Supervisors of record', children: <SupervisorsTab /> }] : []),
  ];
  return (
    <StaffPageFrame title="Supervision">
      <Tabs activeKey={items.some((i) => i.key === tab) ? tab : 'mine'} onChange={(key) => { refresh(); setParams(key === 'mine' ? (person ? { person } : {}) : { tab: key }, { replace: true }); }} items={items} />
    </StaffPageFrame>
  );
}

// ---------- Hours log ----------

function HoursLog({ userId, overview, self }: { userId: string; overview: Overview | undefined; self: boolean }) {
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const del = useDeleteRecord('supervision_hours');
  const today = agencyToday();
  const [week, setWeek] = useState(weekStart(today));
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const log = useWorkforce<Entry[]>(`supervision/hours/${userId}`);
  const card = overview?.cards.find((c) => c.user_id === userId);
  const rule = overview?.rule;
  const canAdd = self && can('supervision_hours.create');
  return (
    <Loading query={log}>
      {(entries) => {
        const inWeek = entries.filter((e) => weekStart(e.date) === week).sort((a, b) => a.date.localeCompare(b.date));
        const byCategory = new Map<string, number>();
        for (const e of inWeek) byCategory.set(e.category ?? 'other', round((byCategory.get(e.category ?? 'other') ?? 0) + e.hours));
        const total = round(inWeek.reduce((n, e) => n + e.hours, 0));
        const supervision = round(inWeek.filter((e) => rule?.categories.includes(e.category ?? '')).reduce((n, e) => n + e.hours, 0));
        const minimum = card?.required_supervision_hours ?? rule?.min ?? null;
        const maximum = rule?.max ?? null;
        const open = inWeek.filter((e) => e.status === 'draft' || e.status === 'returned');
        const state = !inWeek.length ? null : open.some((e) => e.status === 'returned') ? 'returned' : open.length ? 'draft' : inWeek.some((e) => e.status === 'submitted') ? 'submitted' : 'approved';
        const weeks = [...new Set(entries.map((e) => weekStart(e.date)))].sort().reverse().map((w) => {
          const mine = entries.filter((e) => weekStart(e.date) === w);
          const status = mine.some((e) => e.status === 'returned') ? 'returned' : mine.some((e) => e.status === 'draft') ? 'draft' : mine.some((e) => e.status === 'submitted') ? 'submitted' : 'approved';
          return { week: w, total: round(mine.reduce((n, e) => n + e.hours, 0)), supervision: round(mine.filter((e) => rule?.categories.includes(e.category ?? '')).reduce((n, e) => n + e.hours, 0)), status };
        });
        const editable = (e: Entry) => self && (e.status === 'draft' || e.status === 'returned' || e.status === null);
        const columns: ColumnsType<Entry> = [
          { title: 'Date', key: 'd', render: (_, e) => formatDate(e.date) },
          { title: 'Category', key: 'c', render: (_, e) => pick('wf_hours_category', e.category) },
          { title: 'Hours', dataIndex: 'hours', align: 'right' },
          { title: 'Supervisor', dataIndex: 'supervisor', responsive: ['md'] },
          { title: 'Format', key: 'f', responsive: ['lg'], render: (_, e) => pick('supervision_format', e.format) },
          { title: 'Status', key: 's', render: (_, e) => <Status tone={toneOf(STATUS_COLOR[e.status ?? 'draft'])}>{pick('wf_hours_status', e.status ?? 'draft')}</Status> },
          { title: 'Notes', key: 'n', responsive: ['lg'], render: (_, e) => (e.return_note ? <Typography.Text type="danger">Returned: {e.return_note}</Typography.Text> : e.notes ?? '') },
          ...(self ? [{ title: '', key: 'a', align: 'right' as const, render: (_: unknown, e: Entry) => (editable(e) ? (
            <Space size={4}>
              <Button size="small" type="link" onClick={() => void api<RecordRow>(`/api/o/supervision_hours/${e.id}`).then(setEditing).catch((x) => act.fail(x))}>Edit</Button>
              <Popconfirm title="Delete this entry?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => void del.mutateAsync(e.id).then(() => { void act.message.success('Entry deleted'); refresh(); }).catch((x) => act.fail(x))}><Button size="small" type="link" danger>Delete</Button></Popconfirm>
            </Space>
          ) : null) }] : []),
        ];
        return (
          <div className="wf-stack">
            {!self && <Notice of={[{ tone: 'info', title: <span>Hours for <strong>{card?.name ?? 'this person'}</strong>. <Link to="/workforce/supervision">Back to my hours</Link></span> }]} />}
            <div className="wf-filters">
              <Button aria-label="Previous week" icon={<Icon name="left" />} onClick={() => setWeek(addDays(week, -7))} />
              <Typography.Text strong>{weekLabel(week)}</Typography.Text>
              <Button aria-label="Next week" icon={<Icon name="right" />} onClick={() => setWeek(addDays(week, 7))} />
              {week !== weekStart(today) && <Button type="link" onClick={() => setWeek(weekStart(today))}>This week</Button>}
              {state && <Status tone={toneOf(STATUS_COLOR[state])}>{pick('wf_hours_status', state)}</Status>}
              <span className="wf-spacer" />
              {canAdd && <Button icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add hours</Button>}
              {canAdd && <Button type="primary" disabled={!open.length} onClick={() => void act.save(() => api('/api/workforce/supervision/hours/submit', { json: { week } }), 'Week submitted for approval').then((ok) => ok && refresh())}>Submit week</Button>}
            </div>
            <section className="wf-figures" aria-label="Week totals">
              <div className="wf-figure"><span className="wf-figure-value">{total}</span><span className="wf-figure-label">{maximum != null ? `Total hours · limit ${maximum}` : 'Total hours'}</span></div>
              <div className="wf-figure"><span className="wf-figure-value">{supervision}{minimum != null ? <small> of {minimum}</small> : null}</span><span className="wf-figure-label">Supervision hours{rule && !rule.confirmed ? ' · not confirmed' : ''}</span></div>
              {[...byCategory.entries()].map(([cat, hours]) => <div className="wf-figure" key={cat}><span className="wf-figure-value">{hours}</span><span className="wf-figure-label">{pick('wf_hours_category', cat)}</span></div>)}
            </section>
            {minimum != null && <Progress percent={Math.min(100, Math.round((supervision / (minimum || 1)) * 100))} size="small" status={supervision >= minimum ? 'success' : 'normal'} format={() => `${supervision} of ${minimum}`} />}
            <DataTable<Entry> opens={{ run: (e) => void api<RecordRow>(`/api/o/supervision_hours/${e.id}`).then(setEditing).catch((x) => act.fail(x)), when: editable }} rowKey="id" size="small" columns={columns} dataSource={inWeek} pagination={false} locale={{ emptyText: 'No hours this week' }} cards={[]} scroll={{ x: 'max-content' }} />
            <section aria-label="All weeks">
              <Typography.Title level={5}>All weeks</Typography.Title>
              <DataTable opens={{ run: (w) => setWeek(w.week) }} size="small" rowKey="week" dataSource={weeks} pagination={weeks.length > 12 ? { pageSize: 12, showSizeChanger: false } : false} locale={{ emptyText: 'No hours logged' }} cards={[]} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Week', key: 'w', render: (_, w) => weekLabel(w.week) }, { title: 'Total hours', dataIndex: 'total', align: 'right' }, { title: 'Supervision hours', dataIndex: 'supervision', align: 'right' },
                  { title: 'Status', key: 's', render: (_, w) => <Status tone={toneOf(STATUS_COLOR[w.status])}>{pick('wf_hours_status', w.status)}</Status> },
                ]} />
            </section>
            <RecordForm object="supervision_hours" open={adding || Boolean(editing)} record={editing ?? undefined} defaults={{ user_id: userId, date: weekStart(today) === week ? today : week }} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} title={editing ? 'Edit hours' : 'Add hours'} />
          </div>
        );
      }}
    </Loading>
  );
}

// ---------- To approve ----------

function ApproveTab({ rows, loading, error }: { rows: RecordRow[]; loading: boolean; error: unknown }) {
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const [returning, setReturning] = useState<{ userId: string; week: string; name: string } | null>(null);
  const [form] = Form.useForm<{ note: string }>();
  const weeks = useMemo(() => {
    const map = new Map<string, { key: string; userId: string; name: string; week: string; total: number; byCategory: Map<string, number> }>();
    for (const r of rows) {
      const week = weekStart(String(r.date)); const key = `${String(r.user_id)}|${week}`;
      const w = map.get(key) ?? { key, userId: String(r.user_id), name: String(r._labels?.user_id ?? 'Staff member'), week, total: 0, byCategory: new Map<string, number>() };
      w.total = round(w.total + Number(r.hours)); w.byCategory.set(String(r.category), round((w.byCategory.get(String(r.category)) ?? 0) + Number(r.hours)));
      map.set(key, w);
    }
    return [...map.values()].sort((a, b) => a.week.localeCompare(b.week));
  }, [rows]);
  const decide = (userId: string, week: string, approve: boolean, note?: string) => act.save(
    () => api('/api/workforce/supervision/hours/decide', { json: { userId, week, approve, note } }),
    (r: { decided: number; skipped: number }) => `${approve ? 'Approved' : 'Returned'} ${r.decided} ${r.decided === 1 ? 'entry' : 'entries'}${r.skipped ? `. ${r.skipped} left for the supervisor who gave that supervision.` : ''}`,
  ).then((ok) => { if (ok) refresh(); return ok; });
  if (error) return <Loading query={{ error }}>{() => null}</Loading>;
  return (
    <div className="wf-stack">
      <DataTable opens={{ to: (w) => `/workforce/supervision?person=${w.userId}` }} rowKey="key" size="middle" loading={loading} dataSource={weeks} pagination={false} locale={{ emptyText: 'No pending weeks' }} cards={[]} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Supervisee', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, w) => <Link to={`/workforce/supervision?person=${w.userId}`} className="ss-row-link">{w.name}</Link> },
          { title: 'Week', key: 'w', defaultSortOrder: 'ascend', sorter: (a, b) => a.week.localeCompare(b.week), render: (_, w) => weekLabel(w.week) },
          { title: 'Total hours', dataIndex: 'total', align: 'right' },
          { title: 'By category', key: 'c', responsive: ['md'], render: (_, w) => [...w.byCategory.entries()].map(([c, h]) => `${pick('wf_hours_category', c)} ${h}`).join(' · ') },
          { title: 'Actions', key: 'a', render: (_, w) => (
            <Space wrap size={4}>
              <Button size="small" type="primary" onClick={() => void decide(w.userId, w.week, true)}>Approve</Button>
              <Button size="small" onClick={() => { form.resetFields(); setReturning({ userId: w.userId, week: w.week, name: w.name }); }}>Return</Button>
            </Space>
          ) },
        ]} />
      <Modal open={Boolean(returning)} title="Return week" okText="Return" onCancel={() => setReturning(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { if (await decide(returning!.userId, returning!.week, false, v.note)) setReturning(null); }).catch(() => null)}>
        <Typography.Paragraph>{returning?.name} · {returning ? weekLabel(returning.week) : ''}</Typography.Paragraph>
        <Form form={form} layout="vertical"><Form.Item name="note" label="Comments" rules={[{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={600} /></Form.Item></Form>
      </Modal>
    </div>
  );
}

// ---------- Supervisees ----------

function SuperviseesTab({ cards }: { cards: Card[] }) {
  const pick = usePick();
  const columns: ColumnsType<Card> = [
    { title: 'Supervisee', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, c) => <PersonCell own person={{ user_id: c.user_id, name: c.name }} sub={c.role} /> },
    { title: 'Type', key: 't', responsive: ['md'], render: (_, c) => pick('wf_supervisee_type', c.supervisee_type) },
    { title: 'Supervisors of record', key: 's', responsive: ['lg'], render: (_, c) => c.supervisors.map((s) => s.name + (s.primary ? '' : ' (secondary)')).join(', ') },
    { title: 'Weekly supervision hours', key: 'r', align: 'right', render: (_, c) => c.required_supervision_hours ?? '' },
    { title: 'Approved hours to date', key: 'h', align: 'right', sorter: (a, b) => a.approved_total - b.approved_total, render: (_, c) => <span>{c.approved_total}{c.required_total_hours ? <Typography.Text type="secondary"> of {c.required_total_hours}</Typography.Text> : null}</span> },
    { title: 'Approved supervision', key: 'as', responsive: ['lg'], align: 'right', render: (_, c) => c.approved_supervision },
    { title: 'Placement ends', key: 'e', responsive: ['lg'], render: (_, c) => formatDate(c.placement_end) },
    { title: 'Caseload', key: 'cl', render: (_, c) => <Link to={`/workforce/staff/${c.user_id}`}>{c.members_assigned} {c.members_assigned === 1 ? 'member' : 'members'}</Link> },
    { title: 'Flags', key: 'f', render: (_, c) => (c.flags.length ? <Space size={4} wrap>{c.flags.map((f) => <Tooltip key={f.text} title={f.rule}><Status tone="warn">{f.text}</Status></Tooltip>)}</Space> : '') },
    { title: 'Hours', key: 'l', render: (_, c) => <Link to={`/workforce/supervision?person=${c.user_id}`}>Open log</Link> },
  ];
  return <DataTable<Card> opens={{ to: (c) => `/workforce/staff/${c.user_id}` }} rowKey="user_id" size="middle" columns={columns} dataSource={cards} pagination={false} locale={{ emptyText: 'No supervisees' }} cards={[]} scroll={{ x: 'max-content' }} />;
}

// ---------- Supervisors of record ----------

function SupervisorsTab() {
  useRefreshOnSave('supervision_assignment');
  return <RecordsCard object="supervision_assignment" title="Supervisors of record" columns={['supervisee_id', 'supervisor_id', 'supervisee_type', 'start_date', 'end_date', 'is_primary', 'required_supervision_hours']} empty="No supervisors of record" addText="Add supervisor of record" />;
}
