// How well the service answers against its targets, who is called for a critical alert, planned maintenance and restore drills.
// Precedents: Datadog's list of service level objectives, PagerDuty's escalation policy, Statuspage's scheduled maintenance.
import { Alert, Button, Checkbox, Col, Dropdown, Form, Input, InputNumber, Modal, Row, Select, Space } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { DATETIME_FORMATS } from '../../lib/dates-input';
import { formatDateTime, formatDecimals, formatNumber, zoned } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { Icon } from '../../ui/Icon';
import { Section, Status } from '../../ui/Page';
import { useConsole, useOperator, useOptions } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Level { key: string; label: string; unit: string; value: number; confirmed_by: string | null; confirmed_at: string | null; measured: number | null; period: string; met: boolean | null }
interface Window { id: string; title: string; text: string | null; starts_at: string; ends_at: string; closed: boolean; state: 'planned' | 'done' | 'cancelled'; made_by_name: string }
interface Drill { id: string; kind: string; started_at: string; hours: number; lost_minutes: number; target_hours: number; target_minutes: number; met: boolean; notes: string | null; owner: string | null; corrected_at: string | null; correction: string | null; made_by_name: string }
interface Service { levels: Level[]; writes: { p95: number | null; p99: number | null }; minutes_down: number; on_call: { people: Array<{ user_id: string; phone: string | null }>; again_minutes: number }; windows: Window[]; drills: Drill[] }
const useService = () => useConsole<Service>(['service'], '/api/console/service', { refetchInterval: 60_000 });
const useMay = () => useOperator().data?.keys.includes('operations.manage') ?? false;
const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const amount = (n: number, unit: string) => (unit === '%' ? `${n}%` : `${formatNumber(n)} ${n === 1 && unit !== 'ms' ? unit.replace(/s$/, '') : unit}`);

/** A moment in the zone that every time of the console shows (Pacific), whatever clock the computer has. */
function Moment({ value, onChange, id }: { value?: Dayjs | null; onChange?: (v: Dayjs | null) => void; id?: string }) {
  return <DatePicker id={id} className="ss-full" showTime={{ format: 'h:mm A', use12Hours: true, minuteStep: 5 }} format={DATETIME_FORMATS} placeholder="MM/DD/YYYY 9:00 AM" value={value ?? null} onChange={(v) => onChange?.(v as Dayjs | null)} />;
}
/** The clock time on screen, read in the console's zone. */
const iso = (d: Dayjs) => dayjs.tz(d.format('YYYY-MM-DDTHH:mm:ss'), 'America/Los_Angeles').toISOString();

export function LevelsTab() {
  const query = useService(); const may = useMay(); const [edit, setEdit] = useState<Level | null>(null);
  return <QueryState query={query}>{(d) => <>
    <DataTable<Level> cards={['Target', 'Measured', 'State']} rowKey="key" pagination={false} opens={may ? { run: (l) => setEdit(l) } : null} dataSource={d.levels} scroll={{ x: 'max-content' }} columns={[
      { title: 'Measure', render: (_, l) => <strong>{l.label}</strong> }, { title: 'Target', render: (_, l) => amount(l.value, l.unit) },
      { title: 'Measured', render: (_, l) => (l.measured === null ? 'Not measured yet' : amount(l.measured, l.unit)) }, { title: 'Period', dataIndex: 'period' },
      { title: 'State', render: (_, l) => (l.met === null ? '' : <Status tone={l.met ? 'good' : 'bad'}>{l.met ? 'On target' : 'Missed'}</Status>) },
      { title: 'Confirmed', render: (_, l) => (l.confirmed_by ? `${l.confirmed_by}, ${formatDateTime(l.confirmed_at)}` : 'Not confirmed') }]} />
    <p className="ss-gap-top">{d.writes.p95 !== null && `Saving in the last 24 hours: 95 of 100 requests within ${formatNumber(d.writes.p95)} ms, 99 of 100 within ${formatNumber(d.writes.p99)} ms. `}{d.minutes_down > 0 && `${amount(d.minutes_down, 'minutes')} without an answer in 30 days.`}</p>
    {edit && <TargetDialog level={edit} onClose={() => setEdit(null)} />}
  </>}</QueryState>;
}
function TargetDialog({ level, onClose }: { level: Level; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<{ value: number; confirmed: boolean }>();
  return <Modal open title={level.label} okText="Save target" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ value: level.value, confirmed: Boolean(level.confirmed_by) }} onFinish={(v) => void save(`/api/console/service/targets/${level.key}`, 'POST', v, 'Target saved').then((ok) => { if (ok) onClose(); })}>
      <Form.Item name="value" label={`Target, ${level.unit === '%' ? 'percent' : level.unit === 'ms' ? 'milliseconds' : level.unit}`} rules={need('Target')}><InputNumber min={0} max={level.unit === '%' ? 100 : undefined} className="ss-full" /></Form.Item>
      <Form.Item name="confirmed" valuePropName="checked"><Checkbox>Confirmed as our target</Checkbox></Form.Item></Form></Modal>;
}

export function OnCallTab() {
  const query = useService(); return <QueryState query={query}>{(d) => <OnCall key={JSON.stringify(d.on_call)} d={d.on_call} />}</QueryState>;
}
function OnCall({ d }: { d: Service['on_call'] }) {
  const may = useMay(); const operators = useOptions().data?.operators ?? []; const { save, busy, problem } = useSave(); const [form] = Form.useForm<Service['on_call']>();
  return <><Problem error={problem} />{d.people.length === 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title="Nobody is on call. A critical alert reaches Operators only in the console." />}
    <Form form={form} layout="vertical" disabled={!may} initialValues={{ people: d.people.length ? d.people : [{ user_id: undefined, phone: null }], again_minutes: d.again_minutes }} onFinish={(v) => void save('/api/console/service/on-call', 'POST', { people: (v.people ?? []).filter((p) => p?.user_id).map((p) => ({ user_id: p.user_id, phone: p.phone || null })), again_minutes: v.again_minutes }, 'On call saved')}>
      <Form.List name="people">{(rows, { add, remove, move }) => <>{rows.map((r, n) => <Row key={r.key} gutter={12} align="bottom">
        <Col xs={24} sm={10}><Form.Item name={[r.name, 'user_id']} label={n === 0 ? 'Called first' : 'Called next'} rules={need('Operator')}><Select showSearch={{ optionFilterProp: 'label' }} options={operators.map((o) => ({ value: o.id, label: o.name }))} /></Form.Item></Col>
        <Col xs={18} sm={9}><Form.Item name={[r.name, 'phone']} label="Mobile for texts"><Input inputMode="tel" autoComplete="off" /></Form.Item></Col>
        <Col xs={6} sm={5}><Form.Item><Space><Button type="text" icon={<Icon name="up" />} aria-label="Move up" disabled={n === 0} onClick={() => move(n, n - 1)} /><Button type="text" icon={<Icon name="trash" />} aria-label="Remove" onClick={() => remove(r.name)} /></Space></Form.Item></Col></Row>)}
        <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => add({ user_id: undefined, phone: null })}>Add person</Button></>}</Form.List>
      <Form.Item name="again_minutes" label="Minutes until the next person is called" rules={need('Minutes')}><InputNumber min={5} max={60} /></Form.Item>
      {may && <Button type="primary" htmlType="submit" loading={busy}>Save</Button>}
    </Form></>;
}

const STATE: Record<Window['state'], string> = { planned: 'Planned', done: 'Ended', cancelled: 'Cancelled' };
export function MaintenanceTab() {
  const query = useService(); const may = useMay(); const { save, problem } = useSave(); const [edit, setEdit] = useState<Window | 'new' | null>(null); const end = (w: Window, how: 'done' | 'cancelled') => void save(`/api/console/service/maintenance/${w.id}/end`, 'POST', { how }, how === 'done' ? 'Maintenance ended' : 'Maintenance cancelled');
  return <><Problem error={problem} /><QueryState query={query}>{(d) => <>
    {may && <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Plan maintenance</Button>}
    <DataTable<Window> cards={['Starts', 'Ends', 'State']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={may ? { run: (w) => { if (w.state === 'planned') setEdit(w); } } : null} dataSource={d.windows} locale={{ emptyText: 'No maintenance' }} scroll={{ x: 'max-content' }} columns={[
        { title: 'Maintenance', render: (_, w) => <strong>{w.title}</strong> }, { title: 'Starts', render: (_, w) => formatDateTime(w.starts_at) }, { title: 'Ends', render: (_, w) => formatDateTime(w.ends_at) }, { title: 'App', render: (_, w) => (w.closed ? 'Closed' : 'Stays open') }, { title: 'State', render: (_, w) => STATE[w.state] },
        ...(may ? [{ title: '', key: 'do', render: (_: unknown, w: Window) => (w.state !== 'planned' ? null : <Dropdown trigger={['click']} menu={{ items: [{ key: 'end', label: 'End now', disabled: new Date(w.starts_at) > new Date(), onClick: () => end(w, 'done') }, { key: 'no', label: 'Cancel maintenance', onClick: () => end(w, 'cancelled') }] }}><Button type="text" icon={<Icon name="more" />} aria-label="More" /></Dropdown>) }] : [])]} />
    {edit && <WindowDialog w={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}</>}</QueryState></>;
}
function WindowDialog({ w, onClose }: { w: Window | null; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<{ title: string; text?: string; starts: Dayjs; ends: Dayjs; closed: boolean }>();
  return <Modal open title={w ? 'Maintenance' : 'Plan maintenance'} okText={w ? 'Save' : 'Plan maintenance'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} width={620} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ title: w?.title, text: w?.text ?? undefined, starts: w ? zoned(w.starts_at) : undefined, ends: w ? zoned(w.ends_at) : undefined, closed: w?.closed ?? false }} onFinish={(v) => void save('/api/console/service/maintenance', 'POST', { id: w?.id ?? null, title: v.title, text: v.text || null, starts_at: iso(v.starts), ends_at: iso(v.ends), closed: v.closed }, w ? 'Maintenance saved' : 'Maintenance planned').then((ok) => { if (ok) onClose(); })}>
      <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={120} /></Form.Item>
      <Row gutter={16}><Col xs={24} sm={12}><Form.Item name="starts" label="Starts, Pacific time" rules={need('Start')}><Moment /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="ends" label="Ends, Pacific time" rules={need('End')}><Moment /></Form.Item></Col></Row>
      <Form.Item name="closed" valuePropName="checked"><Checkbox>Close the app and the member website during this time</Checkbox></Form.Item>
      <Form.Item name="text" label="Message to staff of the agencies"><Input.TextArea rows={2} maxLength={500} /></Form.Item></Form></Modal>;
}

const KIND: Record<string, string> = { database: 'Database', files: 'Files', full: 'Database and files' };
export function DrillsTab() {
  const query = useService(); const may = useMay(); const [make, setMake] = useState(false); const [fix, setFix] = useState<Drill | null>(null); const [show, setShow] = useState<Drill | null>(null);
  return <QueryState query={query}>{(d) => <>
    {may && <Button data-saves className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => setMake(true)}>Record drill</Button>}
    <DataTable<Drill> cards={['Restored', 'Ready after', 'Data lost', 'Result']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={{ run: (x) => (may && !x.met && !x.corrected_at ? setFix(x) : setShow(x)) }} dataSource={d.drills} locale={{ emptyText: 'No restore drills' }} scroll={{ x: 'max-content' }} columns={[
        { title: 'Drill', render: (_, x) => <strong>{formatDateTime(x.started_at)}</strong> }, { title: 'Restored', render: (_, x) => KIND[x.kind] }, { title: 'Ready after', render: (_, x) => `${formatDecimals(x.hours, 1)} hours` }, { title: 'Data lost', render: (_, x) => amount(Math.round(x.lost_minutes), 'minutes') },
        { title: 'Result', render: (_, x) => (x.met ? <Status tone="good">Within targets</Status> : <Status tone={x.corrected_at ? 'none' : 'bad'}>{x.corrected_at ? 'Missed, corrected' : 'Missed'}</Status>) }, { title: 'Corrected by', render: (_, x) => x.owner ?? '' }]} />
    {make && <DrillDialog onClose={() => setMake(false)} />}{fix && <CorrectDialog drill={fix} onClose={() => setFix(null)} />}
    {show && <Modal open title={`Restore drill, ${formatDateTime(show.started_at)}`} footer={null} onCancel={() => setShow(null)}><p>{KIND[show.kind]}. Targets then: running again within {amount(Number(show.target_hours), 'hours')}, at most {amount(Number(show.target_minutes), 'minutes')} of data lost. Recorded by {show.made_by_name}.</p>{show.notes && <Section title="Notes"><p>{show.notes}</p></Section>}{show.correction && <Section title="Correction"><p>{show.correction}</p></Section>}</Modal>}
  </>}</QueryState>;
}
function DrillDialog({ onClose }: { onClose: () => void }) {
  const { save, busy, problem } = useSave(); const operators = useOptions().data?.operators ?? []; const [form] = Form.useForm<{ kind: string; started: Dayjs; ready: Dayjs; wanted: Dayjs; got: Dayjs; notes?: string; owner_id?: string }>();
  return <Modal open title="Record restore drill" okText="Record drill" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} width={620} destroyOnHidden><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ kind: 'full' }} onFinish={(v) => void save('/api/console/service/drills', 'POST', { kind: v.kind, started_at: iso(v.started), ready_at: iso(v.ready), wanted_at: iso(v.wanted), restored_to: iso(v.got), notes: v.notes || null, owner_id: v.owner_id ?? null }, 'Drill recorded').then((ok) => { if (ok) onClose(); })}>
      <Form.Item name="kind" label="Restored" rules={need('Restored')}><Select options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} /></Form.Item>
      <Row gutter={16}><Col xs={24} sm={12}><Form.Item name="started" label="Restore started, Pacific time" rules={need('Start')}><Moment /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="ready" label="Copy ready to work in" rules={need('Ready')}><Moment /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item name="wanted" label="Moment to restore" rules={need('Moment')}><Moment /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="got" label="Newest data in the copy" rules={need('Newest data')}><Moment /></Form.Item></Col></Row>
      <Form.Item name="owner_id" label="Who corrects a missed target"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={operators.map((o) => ({ value: o.id, label: o.name }))} /></Form.Item>
      <Form.Item name="notes" label="What was checked in the copy"><Input.TextArea rows={3} maxLength={2000} /></Form.Item></Form></Modal>;
}
function CorrectDialog({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<{ text: string }>();
  return <Modal open title="Correction" okText="Mark as corrected" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden><Problem error={problem} /><p>The drill of {formatDateTime(drill.started_at)} took {formatDecimals(drill.hours, 1)} hours and lost {amount(Math.round(drill.lost_minutes), 'minutes')} of data.</p>
    <Form form={form} layout="vertical" onFinish={(v) => void save(`/api/console/service/drills/${drill.id}/correct`, 'POST', v, 'Correction recorded').then((ok) => { if (ok) onClose(); })}><Form.Item name="text" label="What was changed" rules={[{ required: true, whitespace: true, message: 'What was changed is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item></Form></Modal>;
}
