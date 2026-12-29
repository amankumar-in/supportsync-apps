// Supervision › Hours. One person's log week by week, as in the hour logs used for licensure, and the weeks a supervisor approves. Hours of a signed
// session are in the log already. Approved hours are locked: a change is a new version, and the earlier one stays readable.
import { Button, Dropdown, Form, Input, InputNumber, Modal, Popconfirm, Select, Space } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { RecordForm } from '../../../platform/RecordForm';
import { Icon } from '../../../ui/Icon';
import { Facts, Section, Status } from '../../../ui/Page';
import { toneOf } from '../../../ui/tone';
import { Loading, addDays, useActions, usePick, weekStart } from '../people/helpers';
import { useWorkforce, useWorkforceRefresh } from '../people/shared';
import { round, weekLabel, type Overview } from './shared';

interface Entry { id: string; date: string; category: string | null; hours: number; supervisor: string | null; supervisor_id: string | null; format: string | null; status: string | null; notes: string | null; return_note: string | null; from_session: boolean; session_id: string | null; corrects_id: string | null; version: number; correction_reason: string | null }
const STATUS_COLOR: Record<string, string | undefined> = { approved: 'green', submitted: 'blue', returned: 'orange' };
const stateOf = (list: Entry[]) => (!list.length ? null : ['returned', 'draft', 'submitted'].find((s) => list.some((e) => (e.status ?? 'draft') === s)) ?? 'approved');

export function Hours({ overview }: { overview: Overview | undefined }) {
  const { meta, can } = useMeta();
  const [params, setParams] = useSearchParams();
  const mine = overview?.cards.filter((c) => c.user_id !== meta.user.id) ?? [];
  const self = overview?.cards.some((c) => c.user_id === meta.user.id) || !mine.length;
  const person = params.get('person') ?? (self ? meta.user.id : mine[0]!.user_id);
  const approves = overview?.cards.some((c) => c.supervisors.some((s) => s.user_id === meta.user.id)) || can('workforce.manage');
  const people = [...(self ? [{ value: meta.user.id, label: 'My hours' }] : []), ...mine.map((c) => ({ value: c.user_id, label: c.name }))];
  const open = (id: string) => setParams({ tab: 'hours', ...(id === meta.user.id ? {} : { person: id }) }, { replace: true });
  return (
    <div className="wf-stack l-flex l-col l-g16">
      {approves && can('supervision_hours.view') && <Approve onOpen={open} />}
      {people.length > 1 && <div className="wf-filters"><Select aria-label="Staff member" value={person} options={people} onChange={open} showSearch={people.length > 7 ? { optionFilterProp: 'label' } : false} /></div>}
      <Log key={person} userId={person} overview={overview} self={person === meta.user.id} />
    </div>
  );
}

function Log({ userId, overview, self }: { userId: string; overview: Overview | undefined; self: boolean }) {
  const { can, meta, picklist } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const del = useDeleteRecord('supervision_hours');
  const today = agencyToday();
  const [week, setWeek] = useState(weekStart(today));
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [correcting, setCorrecting] = useState<Entry | null>(null);
  const [versions, setVersions] = useState<Entry | null>(null);
  const log = useWorkforce<Entry[]>(`supervision/hours/${userId}`);
  const card = overview?.cards.find((c) => c.user_id === userId);
  const rule = overview?.rule;
  const canAdd = self && can('supervision_hours.create');
  const supervises = !self && Boolean(card?.supervisors.some((s) => s.user_id === meta.user.id));
  return (
    <Loading query={log}>
      {(all) => {
        // A correction that waits is listed, and counts once it is approved. A version it replaced is under "Versions".
        const entries = all.filter((e) => e.status !== 'corrected');
        const counted = entries.filter((e) => !(e.corrects_id && e.status !== 'approved'));
        const sum = (list: Entry[]) => round(list.reduce((n, e) => n + e.hours, 0));
        const supervised = (list: Entry[]) => sum(list.filter((e) => rule?.categories.includes(e.category ?? '')));
        const inWeek = entries.filter((e) => weekStart(e.date) === week).sort((a, b) => a.date.localeCompare(b.date));
        const weekCounted = counted.filter((e) => weekStart(e.date) === week);
        const order = (picklist('wf_hours_category')?.options ?? []).map((o) => o.value); const categories = [...new Set(weekCounted.map((e) => e.category ?? 'other'))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
        const minimum = card ? card.required_supervision_hours : rule?.min ?? null;
        const maximum = card ? card.max_hours : rule?.max ?? null;
        const open = inWeek.filter((e) => ['draft', 'returned'].includes(e.status ?? 'draft'));
        const state = stateOf(inWeek);
        const weeks = [...new Set(entries.map((e) => weekStart(e.date)))].sort().reverse().map((w) => { const own = counted.filter((e) => weekStart(e.date) === w); return { week: w, total: sum(own), supervision: supervised(own), status: stateOf(entries.filter((e) => weekStart(e.date) === w)) ?? 'draft' }; });
        const editable = (e: Entry) => self && !e.corrects_id && ['draft', 'returned'].includes(e.status ?? 'draft');
        const correctable = (e: Entry) => e.status === 'approved' && (self || (supervises && (!rule?.categories.includes(e.category ?? '') || e.supervisor_id === meta.user.id))) && !entries.some((x) => x.corrects_id === e.id);
        const edit = (e: Entry) => void api<RecordRow>(`/api/o/supervision_hours/${e.id}`).then(setEditing).catch((x) => act.fail(x));
        const columns: ColumnsType<Entry> = [
          { title: 'Date', key: 'd', render: (_, e) => formatDate(e.date) },
          { title: 'Category', key: 'c', render: (_, e) => pick('wf_hours_category', e.category) },
          { title: 'Hours', dataIndex: 'hours', align: 'right' },
          { title: 'Supervisor', dataIndex: 'supervisor' },
          { title: 'Format', key: 'f', render: (_, e) => pick('supervision_format', e.format) },
          { title: 'Status', key: 's', render: (_, e) => <Status tone={toneOf(STATUS_COLOR[e.status ?? 'draft'])}>{e.corrects_id && e.status !== 'approved' ? `Correction, ${pick('wf_hours_status', e.status).toLowerCase()}` : pick('wf_hours_status', e.status ?? 'draft')}</Status> },
          { title: 'Notes', key: 'n', render: (_, e) => [e.from_session && 'From a signed session', e.return_note && e.status === 'returned' && `Returned: ${e.return_note}`, e.correction_reason && `Corrected: ${e.correction_reason}`, e.notes].filter(Boolean).join('. ') },
          { title: '', key: 'a', align: 'right', render: (_, e) => (
            <Space size={4} wrap>
              {editable(e) && <Button size="small" onClick={() => edit(e)}>Edit</Button>}
              {editable(e) && <Popconfirm title="Delete this entry?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => void del.mutateAsync(e.id).then(() => { void act.message.success('Entry deleted'); refresh(); }).catch((x) => act.fail(x))}><Button size="small">Delete</Button></Popconfirm>}
              {correctable(e) && <Button size="small" onClick={() => setCorrecting(e)}>Correct</Button>}
              {e.corrects_id && <Button size="small" type="link" onClick={() => setVersions(e)}>Versions</Button>}
            </Space>
          ) },
        ];
        return (
          <div className="wf-stack l-flex l-col l-g16">
            <div className="wf-filters">
              <Button aria-label="Previous week" icon={<Icon name="left" />} onClick={() => setWeek(addDays(week, -7))} />
              <strong>{weekLabel(week)}</strong>
              <Button aria-label="Next week" icon={<Icon name="right" />} disabled={week >= weekStart(today)} onClick={() => setWeek(addDays(week, 7))} />
              {state && <Status tone={toneOf(STATUS_COLOR[state])}>{pick('wf_hours_status', state)}</Status>}
              <span className="wf-spacer" />
              {all.length > 0 && <Dropdown trigger={['click']} menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'csv', label: 'CSV' }], onClick: ({ key }) => void act.download(`/api/workforce/supervision/hours/${userId}/file?format=${key}`) }}><Button icon={<Icon name="download" />}>Export</Button></Dropdown>}
              {canAdd && <Button type={inWeek.length ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add hours</Button>}
              {canAdd && open.length > 0 && <Button type="primary" onClick={() => void act.save(() => api('/api/workforce/supervision/hours/submit', { json: { week } }), 'Week submitted for approval').then((ok) => ok && refresh())}>Submit week</Button>}
            </div>
            {(inWeek.length > 0 || maximum !== null || minimum !== null || card) && <Facts items={[
              ['Total hours', maximum === null ? sum(weekCounted) : `${sum(weekCounted)}, maximum ${maximum}`],
              ['Supervision hours', minimum === null ? supervised(weekCounted) : `${supervised(weekCounted)}, minimum ${minimum}`],
              ...categories.map((c): [string, number] => [pick('wf_hours_category', c), sum(weekCounted.filter((e) => (e.category ?? 'other') === c))]),
              card && ['Approved to date', card.required_total_hours ? `${card.approved_total} of ${card.required_total_hours}` : card.approved_total],
            ]} />}
            {(minimum !== null || maximum !== null) && <p className="l-quiet l-small l-m0">Informational. Confirm with your supervisor and the Board’s rules.</p>}
            <DataTable<Entry> opens={{ run: (e) => (editable(e) ? edit(e) : setVersions(e)), when: (e) => editable(e) || Boolean(e.corrects_id) }} rowKey="id" size="middle" columns={columns} dataSource={inWeek} pagination={false} locale={{ emptyText: 'No hours this week' }} cards={['Category', 'Hours', 'Status']} scroll={{ x: 'max-content' }} />
            {weeks.length > 0 && <Section title="All weeks">
              <DataTable opens={{ run: (w) => setWeek(w.week) }} size="middle" rowKey="week" dataSource={weeks} pagination={weeks.length > 12 ? { pageSize: 12, showSizeChanger: false } : false} locale={{ emptyText: 'No hours' }} cards={[]} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Week', key: 'w', render: (_, w) => weekLabel(w.week) }, { title: 'Total hours', dataIndex: 'total', align: 'right' }, { title: 'Supervision hours', dataIndex: 'supervision', align: 'right' },
                  { title: 'Status', key: 's', render: (_, w) => <Status tone={toneOf(STATUS_COLOR[w.status])}>{pick('wf_hours_status', w.status)}</Status> },
                ]} />
            </Section>}
            <RecordForm object="supervision_hours" open={adding || Boolean(editing)} record={editing ?? undefined} defaults={{ user_id: userId, date: weekStart(today) === week ? today : week }} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} title={editing ? 'Edit hours' : 'Add hours'} />
            {correcting && <Correct entry={correcting} waits={self} onClose={() => setCorrecting(null)} onDone={refresh} />}
            <Modal open={Boolean(versions)} title="Versions" footer={<Button onClick={() => setVersions(null)}>Close</Button>} onCancel={() => setVersions(null)}>
              {versions && <DataTable<Entry> opens={null} rowKey="id" size="small" pagination={false} cards={[]} dataSource={chain(all, versions)} columns={[
                { title: 'Version', dataIndex: 'version' }, { title: 'Date', key: 'd', render: (_, e) => formatDate(e.date) }, { title: 'Hours', dataIndex: 'hours', align: 'right' }, { title: 'Status', key: 's', render: (_, e) => pick('wf_hours_status', e.status) }, { title: 'Reason', dataIndex: 'correction_reason' },
              ]} />}
            </Modal>
          </div>
        );
      }}
    </Loading>
  );
}

/** An entry with every version before it, the newest first. */
function chain(all: Entry[], from: Entry): Entry[] { const out: Entry[] = []; for (let e: Entry | undefined = from; e && out.length < 50; e = all.find((x) => x.id === e!.corrects_id)) out.push(e); return out; }

function Correct({ entry, waits, onClose, onDone }: { entry: Entry; waits: boolean; onClose: () => void; onDone: () => void }) {
  const act = useActions();
  const [form] = Form.useForm<{ date: string; hours: number; reason: string }>();
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Correct hours" okText={waits ? 'Submit correction' : 'Save correction'} confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => { setBusy(true); const ok = await act.save(() => api(`/api/workforce/supervision/hours/${entry.id}/correct`, { json: v }), waits ? 'Correction submitted for approval' : 'Hours corrected'); setBusy(false); if (ok) { onDone(); onClose(); } }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ date: entry.date, hours: entry.hours }}>
        <Form.Item name="date" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput what="Date" max="today" /></Form.Item>
        <Form.Item name="hours" label="Hours" rules={[{ required: true, message: 'Hours is required.' }]}><InputNumber min={0.25} max={24} step={0.25} inputMode="decimal" /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ---------- Weeks that wait ----------

interface Week { key: string; userId: string; name: string; week: string; total: number; byCategory: Map<string, number> }
function Approve({ onOpen }: { onOpen: (userId: string) => void }) {
  const { meta } = useMeta();
  const refresh = useWorkforceRefresh();
  const act = useActions();
  const pick = usePick();
  const list = useRecords('supervision_hours', { filters: [{ field: 'status', op: 'eq', value: 'submitted' }], sort: [{ field: 'date', dir: 'asc' }], pageSize: 500 });
  const [returning, setReturning] = useState<Week | null>(null);
  const [form] = Form.useForm<{ note: string }>();
  const weeks = useMemo(() => {
    const map = new Map<string, Week>();
    for (const r of (list.data?.records ?? []).filter((x) => x.user_id !== meta.user.id)) {
      const week = weekStart(String(r.date)); const key = `${String(r.user_id)}|${week}`;
      const w = map.get(key) ?? { key, userId: String(r.user_id), name: String(r._labels?.user_id ?? 'Staff member'), week, total: 0, byCategory: new Map<string, number>() };
      w.total = round(w.total + Number(r.hours)); w.byCategory.set(String(r.category), round((w.byCategory.get(String(r.category)) ?? 0) + Number(r.hours))); map.set(key, w);
    }
    return [...map.values()].sort((a, b) => a.week.localeCompare(b.week));
  }, [list.data, meta.user.id]);
  const decide = (w: Week, approve: boolean, note?: string) => act.save(
    () => api('/api/workforce/supervision/hours/decide', { json: { userId: w.userId, week: w.week, approve, note } }),
    (r: { decided: number; skipped: number }) => (!r.decided ? 'Nothing approved. These hours need approval from the supervisor who gave the supervision.' : `${approve ? 'Approved' : 'Returned'} ${r.decided} ${r.decided === 1 ? 'entry' : 'entries'}${r.skipped ? `. ${r.skipped} left for the supervisor who gave that supervision.` : ''}`),
  ).then((ok) => { if (ok) refresh(); return ok; });
  if (list.error) return <Loading query={{ error: list.error }}>{() => null}</Loading>;
  if (!weeks.length) return null;
  return (
    <Section title="Pending approval" count={weeks.length}>
      <DataTable<Week> opens={{ run: (w) => onOpen(w.userId) }} rowKey="key" size="middle" dataSource={weeks} pagination={false} cards={[]} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Supervisee', key: 'n', render: (_, w) => <strong>{w.name}</strong> },
          { title: 'Week', key: 'w', render: (_, w) => weekLabel(w.week) },
          { title: 'Total hours', dataIndex: 'total', align: 'right' },
          { title: 'By category', key: 'c', render: (_, w) => [...w.byCategory.entries()].map(([c, h]) => `${pick('wf_hours_category', c)} ${h}`).join(', ') },
          { title: 'Actions', key: 'a', render: (_, w) => <Space size={4} wrap><Button data-saves size="small" onClick={() => void decide(w, true)}>Approve</Button><Button size="small" onClick={() => { form.resetFields(); setReturning(w); }}>Return</Button></Space> },
        ]} />
      <Modal open={Boolean(returning)} title="Return week" okText="Return" onCancel={() => setReturning(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { if (await decide(returning!, false, v.note)) setReturning(null); }).catch(() => null)}>
        <p>{returning ? `${returning.name}, ${weekLabel(returning.week)}` : ''}</p>
        <Form form={form} layout="vertical"><Form.Item name="note" label="Comments" rules={[{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={600} /></Form.Item></Form>
      </Modal>
    </Section>
  );
}
