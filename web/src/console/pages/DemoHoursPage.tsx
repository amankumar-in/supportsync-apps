// When visitors can book a demo, and who gives it. Precedent: Calendly's availability page (hours by weekday and person, days off,
// notice and how far ahead) beside the event's own settings.
import { Alert, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { zoneName } from '../../modules/calendar/time';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Page, Section } from '../../ui/Page';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import '../../styles/demos.css';

const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']] as const;
type Day = (typeof DAYS)[number][0];
type Hours = Partial<Record<Day, Array<{ start: string; end: string }>>>;
interface Person { id: string; name: string; email: string; hours: Hours | null }
interface Settings {
  time_zone: string; url: string; open: boolean; notice_hours: number; days_ahead: number; every_minutes: number; gap_before: number; gap_after: number; max_per_day: number | null;
  types: Array<{ id: string; name: string; default_duration: number; offered: boolean }>; hosts: string[]; people: Person[]; days_off: Array<{ id: string; date: string; name: string | null; staff_id: string | null }>;
}

const clock = (value: string) => { const [h, m] = value.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const TIMES = Array.from({ length: (22 - 6) * 4 + 1 }, (_, i) => { const at = 6 * 60 + i * 15; const value = `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`; return { value, label: clock(value) }; });
const dayWords = (blocks: Array<{ start: string; end: string }>) => blocks.map((b) => `${clock(b.start)} to ${clock(b.end)}`).join(', ');
/** "Monday to Friday, 9:00 AM to 5:00 PM", with days that share their hours named together. */
function weekWords(hours: Hours | null): string {
  const groups: Array<{ words: string; first: string; last: string; index: number }> = [];
  DAYS.forEach(([key, label], index) => {
    const blocks = hours?.[key];
    if (!blocks?.length) return;
    const words = dayWords(blocks); const before = groups.at(-1);
    if (before && before.words === words && before.index === index - 1) { before.last = label; before.index = index; } else groups.push({ words, first: label, last: label, index });
  });
  return groups.map((g) => `${g.first}${g.first === g.last ? '' : ` to ${g.last}`}, ${g.words}`).join('; ') || 'No hours, so no times are offered';
}

export function DemoHoursPage() {
  const query = useConsole<Settings>(['demo-hours'], '/api/console/demo-hours');
  return (
    <Page>
      <PageHead title="Demo hours" back={{ to: '/console/demos', label: 'Demos' }} />
      <QueryState query={query}>{(d) => <Loaded d={d} />}</QueryState>
    </Page>
  );
}

function Loaded({ d }: { d: Settings }) {
  const { save, busy, problem } = useSave();
  const [form] = Form.useForm();
  const [person, setPerson] = useState<Person | null>(null);
  const [adding, setAdding] = useState(false);
  const name = (id: string | null) => (id ? d.people.find((p) => p.id === id)?.name ?? 'Someone who left' : 'Everyone');
  const hosts = d.people.filter((p) => d.hosts.includes(p.id));
  const submit = async (v: Record<string, unknown> & { types: Array<{ id: string; minutes: number; offered: boolean }> }) => { await save('/api/console/demo-hours', 'PUT', { ...v, max_per_day: v.max_per_day ?? null }, 'Saved'); };
  return (
    <>
      {!d.open && <Alert type="warning" showIcon className="ss-gap-bottom" title="Visitors can't book a demo now" />}
      <Section title="Booking" extra={<a href={d.url} target="_blank" rel="noreferrer">Open the booking page</a>}>
        <Problem error={problem} />
        <Form form={form} layout="vertical" onFinish={submit} initialValues={{ ...d, types: d.types.map((t) => ({ id: t.id, minutes: t.default_duration, offered: t.offered })) }}>
          <Form.Item name="open" label="Visitors can book" valuePropName="checked" required><Switch /></Form.Item>
          <Form.Item name="hosts" label="Who gives demos" rules={[{ required: true, message: 'Choose who gives demos.' }]}><Select mode="multiple" options={d.people.map((p) => ({ value: p.id, label: p.name }))} optionFilterProp="label" /></Form.Item>
          <div className="demo-fields">
            <Form.Item name="notice_hours" label="Notice in hours" rules={[{ required: true, message: 'Notice is required.' }]}><InputNumber min={0} max={720} /></Form.Item>
            <Form.Item name="days_ahead" label="Days ahead" rules={[{ required: true, message: 'Days ahead is required.' }]}><InputNumber min={1} max={365} /></Form.Item>
            <Form.Item name="every_minutes" label="Start times every" rules={[{ required: true, message: 'Start times are required.' }]}><Select options={[15, 20, 30, 45, 60].map((n) => ({ value: n, label: `${n} minutes` }))} /></Form.Item>
            <Form.Item name="max_per_day" label="Most demos a day, each person"><InputNumber min={1} max={50} placeholder="No limit" /></Form.Item>
            <Form.Item name="gap_before" label="Free minutes before" rules={[{ required: true, message: 'Enter 0 or more.' }]}><InputNumber min={0} max={240} /></Form.Item>
            <Form.Item name="gap_after" label="Free minutes after" rules={[{ required: true, message: 'Enter 0 or more.' }]}><InputNumber min={0} max={240} /></Form.Item>
          </div>
          {d.types.map((t, i) => (
            <Space key={t.id} align="baseline" wrap className="demo-type">
              <Form.Item name={['types', i, 'id']} hidden><Input /></Form.Item>
              <Form.Item name={['types', i, 'offered']} valuePropName="checked"><Checkbox>Offer {t.name}</Checkbox></Form.Item>
              <Form.Item name={['types', i, 'minutes']} label="Minutes" rules={[{ required: true, message: 'Minutes are required.' }]}><InputNumber min={10} max={240} /></Form.Item>
            </Space>
          ))}
          <div className="l-flex l-end"><Button type="primary" htmlType="submit" loading={busy}>Save</Button></div>
        </Form>
      </Section>

      <Section title="Working hours">
        <DataTable<Person> rowKey="id" cards={['Person', 'Hours']} pagination={false} opens={{ run: setPerson }} dataSource={hosts} locale={{ emptyText: 'No people give demos' }}
          columns={[{ title: 'Person', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Hours', render: (_, r) => weekWords(r.hours) }]} />
        <Typography.Text type="secondary">Times are in {zoneName(d.time_zone)}.</Typography.Text>
      </Section>

      <Section title="Days off" extra={<Button icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add day off</Button>}>
        <DataTable<Settings['days_off'][number]> rowKey="id" cards={['Day', 'Who']} pagination={false} opens={null} dataSource={d.days_off} locale={{ emptyText: 'No days off' }}
          columns={[
            { title: 'Day', render: (_, r) => <strong>{formatDate(r.date)}</strong> }, { title: 'Who', render: (_, r) => name(r.staff_id) }, { title: 'Why', dataIndex: 'name' },
            { key: 'remove', align: 'right', render: (_, r) => <Popconfirm title={`Remove the day off on ${formatDate(r.date)}?`} description={r.staff_id ? 'Visitors can book that day again.' : 'Visitors can book that day again. A holiday that repeats is removed for every year.'} okText="Remove" onConfirm={() => save(`/api/console/demo-hours/days-off/${r.id}`, 'DELETE', undefined, 'Day off removed')}><Button size="small" loading={busy}>Remove</Button></Popconfirm> },
          ]} />
      </Section>

      {person && <HoursDrawer person={person} onClose={() => setPerson(null)} />}
      {adding && <DayOff people={hosts} onClose={() => setAdding(false)} />}
    </>
  );
}

function HoursDrawer({ person, onClose }: { person: Person; onClose: () => void }) {
  const { save, busy, problem } = useSave();
  const [week, setWeek] = useState<Hours>(person.hours ?? {});
  const set = (day: Day, blocks: Array<{ start: string; end: string }>) => setWeek((w) => ({ ...w, [day]: blocks }));
  const submit = async () => { if (await save(`/api/console/demo-hours/people/${encodeURIComponent(person.id)}`, 'PUT', { hours: week }, 'Hours saved')) onClose(); };
  return (
    <Drawer open size={560} title={`Hours of ${person.name}`} onClose={onClose} extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void submit()}>Save hours</Button></Space>}>
      <Problem error={problem} />
      {DAYS.map(([day, label]) => {
        const blocks = week[day] ?? [];
        return (
          <div className="demo-day" key={day}>
            <Checkbox checked={blocks.length > 0} onChange={(e) => set(day, e.target.checked ? [{ start: '09:00', end: '17:00' }] : [])}>{label}</Checkbox>
            <div>
              {blocks.map((b, i) => (
                <Space key={i} wrap className="demo-block l-mb8">
                  <Select aria-label={`${label}, from`} options={TIMES} value={b.start} onChange={(start) => set(day, blocks.map((x, j) => (j === i ? { ...x, start } : x)))} />
                  <span>to</span>
                  <Select aria-label={`${label}, to`} options={TIMES} value={b.end} onChange={(end) => set(day, blocks.map((x, j) => (j === i ? { ...x, end } : x)))} />
                  {i > 0 && <Button type="text" icon={<Icon name="close" />} aria-label={`Remove these hours on ${label}`} onClick={() => set(day, blocks.filter((_, j) => j !== i))} />}
                </Space>
              ))}
              {blocks.length === 1 && <Button type="link" size="small" onClick={() => set(day, [{ start: blocks[0]!.start, end: '12:00' }, { start: '13:00', end: blocks[0]!.end }])}>Add a break</Button>}
              {!blocks.length && <Typography.Text type="secondary">No demos</Typography.Text>}
            </div>
          </div>
        );
      })}
    </Drawer>
  );
}

function DayOff({ people, onClose }: { people: Person[]; onClose: () => void }) {
  const { save, busy, problem } = useSave();
  const [form] = Form.useForm();
  return (
    <Modal open title="Add day off" okText="Add day off" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Problem error={problem} />
      <Form form={form} layout="vertical" preserve={false} initialValues={{ staff_id: '' }} onFinish={async (v: { date: string; staff_id: string; name?: string }) => { if (await save('/api/console/demo-hours/days-off', 'POST', { date: v.date, staff_id: v.staff_id || null, name: v.name || null }, 'Day off added')) onClose(); }}>
        <Form.Item name="date" label="Day" rules={[{ required: true, message: 'Day is required.' }]}><DayInput /></Form.Item>
        <Form.Item name="staff_id" label="Who" required><Select options={[{ value: '', label: 'Everyone' }, ...people.map((p) => ({ value: p.id, label: p.name }))]} /></Form.Item>
        <Form.Item name="name" label="Why"><Input maxLength={120} /></Form.Item>
      </Form>
    </Modal>
  );
}
