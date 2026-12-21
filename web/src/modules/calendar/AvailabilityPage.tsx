// Working hours and time off. Weekly hours (several blocks a day), schedules that start or end on a
// date, single days that differ, daily and weekly limits, and time off. People who manage others can
// edit anyone's hours and apply a saved template to several people at once.
import { CalendarOutlined, CopyOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Collapse, DatePicker, Empty, Input, InputNumber, List, Modal, Popconfirm, Select, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { cal, errorText, useCalContext } from './api';
import { CalHost, useCalHost } from './host';
import { BlocksEditor, CalPage, DayPicker, HoursEditor, hoursProblem, StaffSelect, ZoneSelect } from './shared';
import { hoursSummary, blocksText, Loading, Failed } from './settings/common';
import { addDays, longDate, today as todayIn, whenText, instantAt, type Day } from './time';
import { BlockLimits } from './BlockLimits';
import type { AvailabilityResult, AvailabilitySchedule, CalEvent, HoursBlock, WeekHours } from './types';
import './_parts/settings.css';

const STANDARD: WeekHours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }]]));

export function AvailabilityPage() {
  return <CalHost><Availability /></CalHost>;
}

function Availability() {
  const { boot, tz, format } = useCalContext();
  const host = useCalHost();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const manager = Boolean(boot?.me.can_manage_others || boot?.permissions.staff_availability.edit && boot?.me.is_scheduler);
  const staffId = (manager && params.get('staff')) || boot?.me.id || '';
  const person = boot?.staff.find((s) => s.id === staffId);
  const data = useQuery({ queryKey: ['cal', 'availability', staffId], queryFn: () => cal<AvailabilityResult>(`/api/calendar/availability?staff_id=${staffId}`), enabled: Boolean(staffId) });
  const timeOff = useQuery({
    queryKey: ['cal', 'events', 'time-off', staffId],
    queryFn: () => cal<{ events: CalEvent[] }>(`/api/calendar/events?from=${encodeURIComponent(instantAt(todayIn(tz), 0, tz).toISOString())}&to=${encodeURIComponent(instantAt(addDays(todayIn(tz), 365), 0, tz).toISOString())}&staff_ids=${staffId}&kinds=out_of_office&include=`),
    enabled: Boolean(staffId),
  });
  const [templateOpen, setTemplateOpen] = useState(false);
  const save = async (body: Record<string, unknown>, done = 'Working hours saved') => {
    try { await cal('/api/calendar/availability', { method: 'PUT', json: { staff_id: staffId, ...body } }); void message.success(done); void data.refetch(); }
    catch (e) { void message.error(errorText(e)); }
  };
  const remove = async (path: string) => { try { await cal(path, { method: 'DELETE' }); void data.refetch(); } catch (e) { void message.error(errorText(e)); } };

  const schedules = (data.data?.schedules ?? []).slice().sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''));
  return (
    <CalPage
      title="Working hours and time off" subtitle={person ? (staffId === boot?.me.id ? 'Your hours' : `${person.name}'s hours`) : undefined}
      extra={<>
        {manager && <StaffSelect value={staffId} onChange={(v: never) => { const p = new URLSearchParams(params); p.set('staff', v); setParams(p, { replace: true }); }} allowClear={false} className="calf-staff-select" />}
        {manager && (data.data?.templates?.length ?? 0) > 0 && <Button icon={<CopyOutlined />} onClick={() => setTemplateOpen(true)}>Apply a template</Button>}
        <Button icon={<CalendarOutlined />} onClick={() => host.newEntry({ kind: 'out_of_office', all_day: true, staff_id: staffId, start_date: todayIn(tz), end_date: todayIn(tz), start_at: instantAt(todayIn(tz), 0, tz).toISOString(), end_at: instantAt(addDays(todayIn(tz), 1), 0, tz).toISOString() })}>Add time off</Button>
      </>}
    >
      <div className="cals-content cals-content-wide">
        {data.isPending ? <Loading /> : data.error ? <Failed error={data.error} retry={() => void data.refetch()} /> : (
          <>
            {schedules.length === 0 && (
              <Alert type="info" showIcon title="No working hours are set." description="Until hours are set, staff scheduling treats this person as always available and online booking pages do not offer them."
                action={<Button type="primary" onClick={() => void save({ name: 'Regular hours', hours: STANDARD, time_zone: null })}>Start with weekdays 9 to 5</Button>} />
            )}
            {schedules.map((s) => <ScheduleCard key={s.id} schedule={s} format={format} weekStart={boot?.settings.week_start ?? 0} onSave={(body) => save({ ...body, id: s.id })} onDelete={() => void remove(`/api/calendar/availability/${s.id}`)} />)}
            {schedules.length > 0 && <Button icon={<PlusOutlined />} onClick={() => void save({ name: 'New schedule', hours: schedules[0]!.hours, effective_from: addDays(todayIn(tz), 7) }, 'Schedule added')}>Add a schedule that starts on a date</Button>}
            <Overrides result={data.data!} format={format} onSave={async (body) => { try { await cal('/api/calendar/availability/overrides', { method: 'PUT', json: body }); void message.success('Day saved'); void data.refetch(); } catch (e) { void message.error(errorText(e)); } }} onDelete={(id) => void remove(`/api/calendar/availability/overrides/${id}`)} staffId={staffId} />
            <Card title="Time off in the next year" size="small">
              {timeOff.isPending ? <Loading /> : (timeOff.data?.events ?? []).length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No time off booked." /> : (
                <List dataSource={timeOff.data!.events} renderItem={(e) => (
                  <List.Item actions={[<Button key="o" size="small" onClick={() => host.showEvent(e)}>Open</Button>]}>
                    <List.Item.Meta title={<Space>{e.title || 'Out of office'}{e.approval_status === 'pending' && <Tag color="gold">Waiting for approval</Tag>}{e.approval_status === 'declined' && <Tag color="red">Declined</Tag>}</Space>} description={whenText(e, tz, format)} />
                  </List.Item>
                )} />
              )}
            </Card>
          </>
        )}
      </div>
      {templateOpen && <TemplateDialog templates={data.data?.templates ?? []} onClose={() => setTemplateOpen(false)} onApplied={() => { setTemplateOpen(false); void data.refetch(); }} />}
    </CalPage>
  );
}

function ScheduleCard({ schedule, format, weekStart, onSave, onDelete }: { schedule: AvailabilitySchedule; format: '12h' | '24h'; weekStart: number; onSave: (body: Record<string, unknown>) => Promise<void>; onDelete: () => void }) {
  const [draft, setDraft] = useState(schedule);
  useEffect(() => setDraft(schedule), [schedule]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(schedule);
  const problem = hoursProblem(draft.hours);
  return (
    <Card
      size="small" className="cals-section"
      title={<Input variant="borderless" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={80} aria-label="Schedule name" className="cals-schedule-name" />}
      extra={<Space>
        <Typography.Text type="secondary" className="cals-hours-summary">{hoursSummary(schedule.hours, format)}</Typography.Text>
        <Popconfirm title="Remove this schedule?" okText="Remove" okButtonProps={{ danger: true }} onConfirm={onDelete}><Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove schedule" /></Popconfirm>
      </Space>}
    >
      <div className="cals-schedule-fields">
        <label className="cals-field"><span className="cals-small">Starts</span><DayPicker ariaLabel="Starts" allowClear placeholder="Already in effect" value={draft.effective_from} onChange={(d) => setDraft({ ...draft, effective_from: d })} /></label>
        <label className="cals-field"><span className="cals-small">Ends</span><DayPicker ariaLabel="Ends" allowClear placeholder="No end" value={draft.effective_to} min={draft.effective_from ?? undefined} onChange={(d) => setDraft({ ...draft, effective_to: d })} /></label>
        <label className="cals-field"><span className="cals-small">Time zone</span><ZoneSelect allowClear placeholder="The agency's" value={draft.time_zone} onChange={(z) => setDraft({ ...draft, time_zone: z })} /></label>
        <label className="cals-field"><span className="cals-small">Most appointments a day</span><InputNumber min={1} max={50} value={draft.max_per_day ?? undefined} onChange={(n) => setDraft({ ...draft, max_per_day: n ?? null })} placeholder="No limit" /></label>
        <label className="cals-field"><span className="cals-small">Most a week</span><InputNumber min={1} max={200} value={draft.max_per_week ?? undefined} onChange={(n) => setDraft({ ...draft, max_per_week: n ?? null })} placeholder="No limit" /></label>
      </div>
      <HoursEditor value={draft.hours} onChange={(hours) => setDraft({ ...draft, hours })} format={format} weekStart={weekStart} extra={(block, change) => <BlockLimits block={block} onChange={change} />} />
      <div className="cals-schedule-foot">
        {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
        <span className="ss-toolbar-spacer" />
        {dirty && <Button onClick={() => setDraft(schedule)}>Undo changes</Button>}
        <Button type="primary" disabled={!dirty || Boolean(problem)} onClick={() => void onSave({ name: draft.name, hours: draft.hours, effective_from: draft.effective_from, effective_to: draft.effective_to, time_zone: draft.time_zone, max_per_day: draft.max_per_day, max_per_week: draft.max_per_week })}>Save</Button>
      </div>
    </Card>
  );
}

function Overrides({ result, format, onSave, onDelete, staffId }: { result: AvailabilityResult; format: '12h' | '24h'; onSave: (body: Record<string, unknown>) => Promise<void>; onDelete: (id: string) => void; staffId: string }) {
  const { tz } = useCalContext();
  const [day, setDay] = useState<Day | null>(null);
  const [blocks, setBlocks] = useState<HoursBlock[]>([]);
  const [reason, setReason] = useState('');
  const upcoming = result.overrides.filter((o) => o.date >= todayIn(tz)).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Card size="small" title="Days that are different" extra={<Button size="small" icon={<PlusOutlined />} onClick={() => { setDay(addDays(todayIn(tz), 1)); setBlocks([{ start: '09:00', end: '13:00' }]); setReason(''); }}>Change one day</Button>}>
      {upcoming.length === 0 ? <Typography.Text type="secondary">No single days are changed. Use this for a late start, an early finish or a day off that is not time off.</Typography.Text> : (
        <List size="small" dataSource={upcoming} renderItem={(o) => (
          <List.Item actions={[<Button key="e" size="small" onClick={() => { setDay(o.date); setBlocks(o.blocks); setReason(o.reason ?? ''); }}>Edit</Button>, <Button key="d" size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove" onClick={() => onDelete(o.id)} />]}>
            <List.Item.Meta title={longDate(o.date)} description={`${blocksText(o.blocks, format)}${o.reason ? ` · ${o.reason}` : ''}`} />
          </List.Item>
        )} />
      )}
      <Modal open={Boolean(day)} title="Hours on one day" okText="Save" onCancel={() => setDay(null)} destroyOnHidden onOk={async () => { if (!day) return; await onSave({ staff_id: staffId, date: day, blocks, reason: reason || null }); setDay(null); }}>
        <Space orientation="vertical" className="ss-full">
          <DatePicker value={day ? dayjs(day) : null} onChange={(d) => setDay(d ? d.format('YYYY-MM-DD') : null)} format="ddd, MMM D, YYYY" className="ss-full" />
          {blocks.length ? <BlocksEditor blocks={blocks} onChange={setBlocks} format={format} /> : <Typography.Text type="secondary">Not working this day.</Typography.Text>}
          <Space><Button size="small" icon={<PlusOutlined />} onClick={() => setBlocks([...blocks, { start: '13:00', end: '17:00' }])}>Add hours</Button><Button size="small" onClick={() => setBlocks([])}>Not working</Button></Space>
          <Input placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} aria-label="Reason" />
        </Space>
      </Modal>
    </Card>
  );
}

function TemplateDialog({ templates, onClose, onApplied }: { templates: NonNullable<AvailabilityResult['templates']>; onClose: () => void; onApplied: () => void }) {
  const { format } = useCalContext();
  const { message } = App.useApp();
  const [templateId, setTemplateId] = useState(templates[0]?.id);
  const [staff, setStaff] = useState<string[]>([]);
  const [from, setFrom] = useState<Day | null>(null);
  const [replace, setReplace] = useState(true);
  const t = templates.find((x) => x.id === templateId);
  return (
    <Modal open title="Apply a template" okText="Apply" okButtonProps={{ disabled: !templateId || !staff.length }} onCancel={onClose} destroyOnHidden
      onOk={async () => { try { await cal('/api/calendar/availability/apply-template', { json: { template_id: templateId, staff_ids: staff, effective_from: from, replace } }); void message.success('Template applied'); onApplied(); } catch (e) { void message.error(errorText(e)); } }}>
      <Space orientation="vertical" className="ss-full">
        <Select className="ss-full" value={templateId} onChange={setTemplateId} options={templates.map((x) => ({ value: x.id, label: x.name }))} aria-label="Template" />
        {t && <Typography.Text type="secondary">{hoursSummary(t.hours, format)}</Typography.Text>}
        <StaffSelect multiple value={staff} onChange={(v: never) => setStaff(v)} placeholder="Apply to" />
        <DayPicker ariaLabel="Starting from" allowClear placeholder="Starting now" value={from} onChange={setFrom} />
        <Collapse ghost size="small" items={[{ key: 'r', label: 'Options', children: <Select value={replace ? 'replace' : 'add'} onChange={(v) => setReplace(v === 'replace')} options={[{ value: 'replace', label: 'Replace their current hours from that date' }, { value: 'add', label: 'Add as another schedule' }]} className="ss-full" aria-label="How to apply" /> }]} />
      </Space>
    </Modal>
  );
}
