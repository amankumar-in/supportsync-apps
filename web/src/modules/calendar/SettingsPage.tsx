// Calendar preferences, laid out like Google Calendar's settings. They live in each person's Settings
// (Settings › Calendar, Language and region, Connected accounts); the agency's scheduling rules live in
// Admin › Scheduling rules. Every change saves as it is made.
import { CopyOutlined, DeleteOutlined, LinkOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, List, Menu, Modal, Radio, Select, Space, Tag, Typography, Upload } from 'antd';
import { useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { cal, errorText, useBootstrap, useCalContext, useSaveSettings } from './api';
import { ColorSwatches, RemindersEditor, StaffSelect, ZoneSelect, CalPage, ColorDot } from './shared';
import { AGENCY_ACCESS_OPTIONS, CALENDAR_TYPE_LABELS, Failed, LEVEL_LABELS, Loading, Row, SavedBadge, SavedProvider, SaveOnBlurInput, SaveOnBlurNumber, Section, SwitchRow, usePatchCalendarLocally, useReloadBoot, useTrack } from './settings/common';
import { VIEW_LABELS, zoneCity } from './time';
import type { AgencySchedulingSettings, CalendarInfo, Level, ViewKey } from './types';
import './_parts/settings.css';

type Tab = 'general' | 'view' | 'reminders' | 'calendars' | 'add' | 'shortcuts';

/** The old /calendar/settings address: personal parts moved to Settings, the agency's rules to Admin. */
export function SettingsPage() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  if (tab === 'agency') return <Navigate to="/admin/scheduling" replace />;
  if (tab === 'connections') return <Navigate to={`/settings/accounts${search}`} replace />;
  if (tab === 'zones') return <Navigate to="/settings/region" replace />;
  return <Navigate to={`/settings/calendar${search}`} replace />;
}

/** Settings › Calendar: the person's calendar preferences and their calendars' sharing, in a left menu like Google Calendar. */
export function CalendarPreferences() {
  return <SavedProvider><Preferences /></SavedProvider>;
}

/** Settings › Language and region: time zones, time format and the first day of the week. */
export function RegionPreferences() {
  return <SavedProvider><Booted>{() => <><Zones /><DateTimeFormat /></>}</Booted></SavedProvider>;
}

/** Settings › Connected accounts. */
export function ConnectedAccounts() {
  return <SavedProvider><Booted>{() => <Connections />}</Booted></SavedProvider>;
}

/** Admin › Scheduling rules. */
export function AgencySchedulingRules() {
  const { can } = useMeta();
  return (
    <CalPage title="Scheduling rules" subtitle={<SavedBadge />} wide>
      <SavedProvider>{can('setup.customize') ? <Booted>{() => <AgencyRules />}</Booted> : <Alert type="warning" showIcon title="Only administrators can change the agency's scheduling rules." />}</SavedProvider>
    </CalPage>
  );
}

function Booted({ children }: { children: () => React.ReactNode }) {
  const { data: boot, isPending, error, refetch } = useBootstrap();
  if (isPending) return <Loading />;
  if (error || !boot) return <Failed error={error} retry={() => void refetch()} />;
  return <>{children()}</>;
}

function Preferences() {
  const { data: boot, isPending, error, refetch } = useBootstrap();
  const [params, setParams] = useSearchParams();
  const calendarId = params.get('calendar');
  const tab = (params.get('tab') as Tab | null) ?? (calendarId ? 'calendars' : 'general');
  const go = (next: Record<string, string | null>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); } setParams(p, { replace: true }); };
  if (isPending) return <Loading />;
  if (error || !boot) return <Failed error={error} retry={() => void refetch()} />;
  const mine = boot.calendars.filter((c) => c.is_mine || c.level === 'manage');
  const items = [
    { type: 'group' as const, label: 'General', children: [
      { key: 'general', label: 'Default view' }, { key: 'view', label: 'View options' }, { key: 'reminders', label: 'Reminders and agenda' }, { key: 'shortcuts', label: 'Keyboard shortcuts' },
    ] },
    { type: 'group' as const, label: 'My calendars', children: [
      { key: 'calendars', label: 'Settings and sharing' }, { key: 'add', label: 'Add, subscribe or import' },
    ] },
  ];
  return (
    <div className="cals-layout">
      <nav className="cals-nav" aria-label="Calendar settings sections">
        <Menu mode="inline" selectedKeys={[tab]} items={items} onClick={({ key }) => go({ tab: key, calendar: null })} />
        <Select className="cals-nav-select" value={tab} onChange={(k) => go({ tab: k, calendar: null })} options={items.flatMap((g) => g.children.map((c) => ({ value: c.key, label: c.label })))} aria-label="Calendar settings section" />
      </nav>
      <div className="cals-content">
        <SavedBadge />
        {tab === 'general' && <General />}
        {tab === 'view' && <ViewOptions />}
        {tab === 'reminders' && <RemindersSection />}
        {tab === 'shortcuts' && <Shortcuts />}
        {tab === 'calendars' && (calendarId ? <CalendarSettings id={calendarId} onBack={() => go({ calendar: null })} /> : <CalendarList calendars={mine} onOpen={(id) => go({ calendar: id })} />)}
        {tab === 'add' && <AddCalendars onCreated={(id) => go({ tab: 'calendars', calendar: id })} />}
      </div>
    </div>
  );
}

function useSave() {
  const save = useSaveSettings();
  const track = useTrack();
  return (patch: Parameters<typeof save>[0]) => void track(save(patch));
}

function General() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <Section title="Default view" description="How the calendar opens and what a new entry starts with. Only you see these.">
      <Row label="Open in" htmlFor="set-view"><Select id="set-view" className="cal-set-select" value={s.default_view} onChange={(v: ViewKey) => save({ default_view: v })} options={(Object.keys(VIEW_LABELS) as ViewKey[]).map((v) => ({ value: v, label: VIEW_LABELS[v] }))} /></Row>
      <Row label="Custom view" help="The span the Custom view shows (2 to 7 days, or 2 to 4 weeks)." htmlFor="set-custom">
        <Space.Compact>
          <Select id="set-custom" value={s.custom_view.count} onChange={(count) => save({ custom_view: { ...s.custom_view, count } })} options={(s.custom_view.unit === 'weeks' ? [2, 3, 4] : [2, 3, 4, 5, 6, 7]).map((n) => ({ value: n, label: String(n) }))} className="cals-number" />
          <Select value={s.custom_view.unit} onChange={(unit: 'days' | 'weeks') => save({ custom_view: { unit, count: unit === 'weeks' ? Math.min(Math.max(s.custom_view.count, 2), 4) : s.custom_view.count } })} options={[{ value: 'days', label: 'days' }, { value: 'weeks', label: 'weeks' }]} aria-label="Unit" />
        </Space.Compact>
      </Row>
      <Row label="Default length of new entries" htmlFor="set-dur"><Select id="set-dur" className="cal-set-select" value={s.default_duration} onChange={(v) => save({ default_duration: v })} options={[15, 20, 30, 45, 50, 60, 90, 120].map((m) => ({ value: m, label: `${m} minutes` }))} /></Row>
      <SwitchRow label="Keyboard shortcuts" help="Single keys such as C to create and T for today. Press ? on the calendar for the full list." checked={s.keyboard_shortcuts} onChange={(on) => save({ keyboard_shortcuts: on })} />
    </Section>
  );
}

function ViewOptions() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <Section title="View options">
      <SwitchRow label="Show weekends" checked={s.show_weekends} onChange={(on) => save({ show_weekends: on })} />
      <SwitchRow label="Show entries you declined" checked={s.show_declined} onChange={(on) => save({ show_declined: on })} />
      <SwitchRow label="Show week numbers" checked={s.show_week_numbers} onChange={(on) => save({ show_week_numbers: on })} />
      <Row label="Rows per hour" help="How finely the time grid is divided." htmlFor="set-den"><Radio.Group id="set-den" value={s.density} onChange={(e) => save({ density: e.target.value })} options={[{ value: 60, label: '1' }, { value: 30, label: '2' }, { value: 15, label: '4' }]} optionType="button" buttonStyle="solid" /></Row>
    </Section>
  );
}

function RemindersSection() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <>
      <Section title="Your reminders" description="Used for your own entries unless an entry sets its own. Saving also sets them on your personal calendar.">
        <RemindersEditor value={s.default_reminders} onChange={(r) => save({ default_reminders: r })} channels={['in_app', 'email']} />
      </Section>
      <Section title="Notifications">
        <SwitchRow label="Tell me when a member checks in" help="An in-app notice when the front desk checks in one of your members." checked={s.notify_on_arrival} onChange={(on) => save({ notify_on_arrival: on })} />
        <SwitchRow label="Email me my agenda every morning" checked={s.daily_agenda_email} onChange={(on) => save({ daily_agenda_email: on })} />
        {s.daily_agenda_email && <Row label="Send it at" htmlFor="set-agenda"><Input id="set-agenda" type="time" className="cals-number" value={s.daily_agenda_time} onChange={(e) => e.target.value && save({ daily_agenda_time: e.target.value })} /></Row>}
      </Section>
    </>
  );
}

function Zones() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Section title="Time zones" description={`The agency works in ${zoneCity(boot!.time_zone)} time. Your calendar can show another zone, and a second zone beside it.`}>
      <Row label="Show times in" help={s.time_zone ? undefined : 'Following the agency.'} htmlFor="set-tz"><ZoneSelect id="set-tz" value={s.time_zone ?? boot!.time_zone} onChange={(z) => save({ time_zone: z === boot!.time_zone ? null : z })} /></Row>
      {device !== (s.time_zone ?? boot!.time_zone) && <Row label=""><Button size="small" onClick={() => save({ time_zone: device })}>Use my device's zone ({zoneCity(device)})</Button></Row>}
      <Row label="Second time zone" help="Shown as a second column of hours beside the grid." htmlFor="set-tz2"><ZoneSelect id="set-tz2" allowClear placeholder="None" value={s.secondary_time_zone} onChange={(z) => save({ secondary_time_zone: z })} /></Row>
    </Section>
  );
}

function DateTimeFormat() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <Section title="Date and time format" description="Used for times across the app.">
      <Row label="Time format" htmlFor="set-fmt"><Radio.Group id="set-fmt" value={s.time_format} onChange={(e) => save({ time_format: e.target.value })} options={[{ value: '12h', label: '1:00 PM' }, { value: '24h', label: '13:00' }]} optionType="button" buttonStyle="solid" /></Row>
      <Row label="Week starts on" htmlFor="set-ws"><Radio.Group id="set-ws" value={s.week_start} onChange={(e) => save({ week_start: e.target.value })} options={[{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }, { value: 6, label: 'Saturday' }]} optionType="button" buttonStyle="solid" /></Row>
    </Section>
  );
}

function Shortcuts() {
  const { boot } = useCalContext();
  const save = useSave();
  return (
    <Section title="Keyboard shortcuts" description="Press ? on the calendar to see every shortcut.">
      <SwitchRow label="Turn on single-key shortcuts" help="Ctrl+S, Esc and Enter always work." checked={boot!.settings.keyboard_shortcuts} onChange={(on) => save({ keyboard_shortcuts: on })} />
    </Section>
  );
}

function CalendarList({ calendars, onOpen }: { calendars: CalendarInfo[]; onOpen: (id: string) => void }) {
  return (
    <Section title="Settings and sharing" description="Calendars you own or manage. Open one to change its name, color, sharing, default reminders and its private address." flush>
      <List
        dataSource={calendars} locale={{ emptyText: 'No calendars yet.' }}
        renderItem={(c) => (
          <List.Item className="cals-item" actions={[<Button key="o" onClick={() => onOpen(c.id)}>Open</Button>]}>
            <List.Item.Meta avatar={<ColorDot color={c.color} />} title={<a onClick={() => onOpen(c.id)}>{c.name}</a>} description={<Space size={4} wrap><Tag>{CALENDAR_TYPE_LABELS[c.type]}</Tag><Typography.Text type="secondary">{LEVEL_LABELS[c.level]}</Typography.Text>{c.external_error && <Tag color="red">Could not refresh</Tag>}</Space>} />
          </List.Item>
        )}
      />
    </Section>
  );
}

function CalendarSettings({ id, onBack }: { id: string; onBack: () => void }) {
  const { boot } = useCalContext();
  const { message, modal } = App.useApp();
  const track = useTrack();
  const reload = useReloadBoot();
  const patchLocal = usePatchCalendarLocally();
  const c = boot!.calendars.find((x) => x.id === id);
  const [shareWho, setShareWho] = useState<string | null>(null);
  const [shareLevel, setShareLevel] = useState<Level>('details');
  if (!c) return <Failed error={new Error('This calendar was not found, or it is not shared with you.')} retry={onBack} />;
  const manage = c.level === 'manage' || c.is_mine;
  const patch = async (p: Partial<CalendarInfo> & Record<string, unknown>) => { patchLocal(c.id, p); await track(cal(`/api/calendar/calendars/${c.id}`, { method: 'PATCH', json: p })); void reload(); };
  const feed = async (action: 'create' | 'reset' | 'remove') => { const r = await track(cal<{ feed_url: string | null }>(`/api/calendar/calendars/${c.id}/feed`, { json: { action } })); if (r) patchLocal(c.id, { feed_url: r.feed_url }); };
  const shares = c.shares ?? [];
  const staffName = (uid?: string) => boot!.staff.find((s) => s.id === uid)?.name ?? 'Someone';
  return (
    <>
      <Button type="link" className="cal-link-button" onClick={onBack}>‹ All calendars</Button>
      <Section title={c.name} description={`${CALENDAR_TYPE_LABELS[c.type]} calendar${c.is_mine ? ' (yours)' : ''}.`}>
        {c.type !== 'personal' && <Row label="Name" htmlFor="cal-name"><SaveOnBlurInput id="cal-name" value={c.name} required maxLength={120} disabled={!manage} onSave={(name) => void patch({ name })} /></Row>}
        <Row label="Description" htmlFor="cal-desc"><SaveOnBlurInput id="cal-desc" area value={c.description} maxLength={500} disabled={!manage} onSave={(description) => void patch({ description: description || null })} /></Row>
        <Row label="Color" help="Everyone sees this color unless they pick their own."><ColorSwatches value={c.color} onChange={(color) => manage && void patch({ color })} /></Row>
        <Row label="Time zone" htmlFor="cal-tz"><ZoneSelect id="cal-tz" allowClear placeholder="The agency's" value={c.time_zone} onChange={(time_zone) => manage && void patch({ time_zone })} /></Row>
      </Section>
      {manage && (
        <Section title="Who can see it" description="Sharing never shows member details to someone whose role cannot see them: those appointments appear as Busy.">
          <Row label="Everyone at the agency" htmlFor="cal-access"><Select id="cal-access" className="cal-set-select" value={c.agency_access ?? 'details'} onChange={(agency_access) => void patch({ agency_access })} options={AGENCY_ACCESS_OPTIONS} /></Row>
          <div className="cals-share-add">
            <StaffSelect value={shareWho} onChange={(v: never) => setShareWho(v)} placeholder="Add people or groups" exclude={shares.map((s) => s.user_id!).filter(Boolean)} />
            <Select value={shareLevel} onChange={setShareLevel} options={(Object.keys(LEVEL_LABELS) as Level[]).map((l) => ({ value: l, label: LEVEL_LABELS[l] }))} aria-label="Permission" />
            <Button icon={<PlusOutlined />} disabled={!shareWho} onClick={() => { if (shareWho) { void patch({ shares: [...shares, { user_id: shareWho, level: shareLevel }] }); setShareWho(null); } }}>Share</Button>
          </div>
          {shares.length > 0 && (
            <List size="small" dataSource={shares} renderItem={(s, i) => (
              <List.Item className="cals-share-row" actions={[
                <Select key="l" size="small" value={s.level} onChange={(level: Level) => void patch({ shares: shares.map((x, j) => (j === i ? { ...x, level } : x)) })} options={(Object.keys(LEVEL_LABELS) as Level[]).map((l) => ({ value: l, label: LEVEL_LABELS[l] }))} aria-label="Permission" />,
                <Button key="r" size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Stop sharing" onClick={() => void patch({ shares: shares.filter((_, j) => j !== i) })} />,
              ]}>
                <span className="cals-share-who">{s.user_id ? staffName(s.user_id) : `Team ${s.team_id}`}</span>
              </List.Item>
            )} />
          )}
        </Section>
      )}
      <Section title="Default reminders" description="Applied to entries on this calendar that do not set their own.">
        <Typography.Text strong>Timed entries</Typography.Text>
        <RemindersEditor value={c.default_reminders} onChange={(default_reminders) => manage && void patch({ default_reminders })} channels={['in_app', 'email']} />
        <Typography.Text strong className="ss-gap-top">All-day entries</Typography.Text>
        <RemindersEditor value={c.default_all_day_reminders} onChange={(default_all_day_reminders) => manage && void patch({ default_all_day_reminders })} channels={['in_app', 'email']} />
      </Section>
      {manage && (
        <Section title="Private address" description="Paste this address into Google Calendar, Outlook or Apple Calendar to see this calendar there. It shows times only ('Busy' or the appointment type) unless you turn on details. Anyone with the address can read it, so reset it if it was shared by mistake.">
          {c.feed_url ? (
            <>
              <Space.Compact className="ss-full"><Input readOnly value={c.feed_url} aria-label="Private address" /><Button icon={<CopyOutlined />} onClick={() => { void navigator.clipboard.writeText(c.feed_url!); void message.success('Address copied'); }}>Copy</Button></Space.Compact>
              <SwitchRow label="Include titles and places" help="Only where your agency allows it (Admin, Scheduling rules). A member's appointment is always shown as “Appointment”." checked={Boolean(c.feed_include_details)} onChange={(on) => void patch({ feed_include_details: on })} />
              <Space className="ss-gap-top">
                <Button icon={<ReloadOutlined />} onClick={() => modal.confirm({ title: 'Reset the private address?', content: 'The old address stops working at once.', okText: 'Reset', onOk: () => feed('reset') })}>Reset</Button>
                <Button danger onClick={() => void feed('remove')}>Turn off</Button>
              </Space>
            </>
          ) : <Button icon={<LinkOutlined />} onClick={() => void feed('create')}>Make a private address</Button>}
        </Section>
      )}
      {manage && <ImportSection calendar={c} />}
      {c.type === 'external' && (
        <Section title="Subscription" description={c.external_url ?? ''} extra={<Button icon={<ReloadOutlined />} onClick={() => void track(cal(`/api/calendar/calendars/${c.id}/refresh`, { json: {} }), 'Refreshed').then(() => reload())}>Refresh now</Button>}>
          {c.external_error ? <Alert type="error" showIcon title={`Could not refresh: ${c.external_error}`} /> : <Typography.Text type="secondary">Refreshed automatically every 30 minutes.</Typography.Text>}
        </Section>
      )}
      {manage && c.type !== 'personal' && (
        <Section title="Remove calendar">
          <DeleteCalendar calendar={c} onDone={onBack} />
        </Section>
      )}
    </>
  );
}

function ImportSection({ calendar }: { calendar: CalendarInfo }) {
  const track = useTrack();
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; removed: number; problems: string[] } | null>(null);
  return (
    <Section title="Import" description="Add entries from a calendar file (.ics) exported from Google, Outlook or Apple. Importing the same file again updates instead of doubling.">
      <Upload accept=".ics,text/calendar" showUploadList={false} beforeUpload={async (file) => {
        const ics = await file.text();
        const r = await track(cal<{ created: number; updated: number; skipped: number; removed: number; problems: string[] }>(`/api/calendar/calendars/${calendar.id}/import`, { json: { ics } }), 'Imported');
        if (r) setResult(r);
        return false;
      }}>
        <Button icon={<UploadOutlined />}>Choose a calendar file</Button>
      </Upload>
      {result && <Alert className="ss-gap-top" type={result.problems.length ? 'warning' : 'success'} showIcon title={`${result.created} added, ${result.updated} updated, ${result.skipped} skipped${result.removed ? `, ${result.removed} removed` : ''}.`} description={result.problems.length ? <ul>{result.problems.slice(0, 10).map((p, i) => <li key={i}>{p}</li>)}</ul> : undefined} />}
    </Section>
  );
}

function DeleteCalendar({ calendar, onDone }: { calendar: CalendarInfo; onDone: () => void }) {
  const { boot } = useCalContext();
  const track = useTrack();
  const reload = useReloadBoot();
  const [open, setOpen] = useState(false);
  const [moveTo, setMoveTo] = useState<string | null>(boot!.me.calendar_id);
  return (
    <>
      <Button danger icon={<DeleteOutlined />} onClick={() => setOpen(true)}>Remove {calendar.name}</Button>
      <Modal open={open} title={`Remove ${calendar.name}?`} okText="Remove" okButtonProps={{ danger: true }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { await track(cal(`/api/calendar/calendars/${calendar.id}?${moveTo ? `move_to=${moveTo}` : 'delete_events=true'}`, { method: 'DELETE' }), 'Calendar removed'); void reload(); setOpen(false); onDone(); }}>
        <Radio.Group value={moveTo ? 'move' : 'delete'} onChange={(e) => setMoveTo(e.target.value === 'move' ? boot!.me.calendar_id : null)} className="cal-scope">
          <Radio value="move">Move its entries to another calendar</Radio>
          <Radio value="delete">Delete its entries too (they go to the trash for 30 days)</Radio>
        </Radio.Group>
        {moveTo && <Select className="ss-full ss-gap-top" value={moveTo} onChange={setMoveTo} options={boot!.calendars.filter((c) => c.id !== calendar.id && (c.is_mine || c.level === 'edit' || c.level === 'manage') && c.type !== 'external').map((c) => ({ value: c.id, label: c.name }))} aria-label="Move entries to" />}
      </Modal>
    </>
  );
}

function AddCalendars({ onCreated }: { onCreated: (id: string) => void }) {
  const { boot } = useCalContext();
  const { can } = useMeta();
  const track = useTrack();
  const reload = useReloadBoot();
  const [form] = Form.useForm();
  const [sub] = Form.useForm();
  const create = async () => {
    const v = await form.validateFields();
    const r = await track(cal<{ calendar: CalendarInfo }>('/api/calendar/calendars', { json: { ...v, type: v.type ?? 'team' } }), 'Calendar created');
    if (r?.calendar) { await reload(); onCreated(r.calendar.id); }
  };
  const subscribe = async () => {
    const v = await sub.validateFields();
    const r = await track(cal<{ calendar: CalendarInfo }>('/api/calendar/calendars', { json: { name: v.name, external_url: v.url, type: 'external', color: v.color ?? '#616161' } }), 'Subscribed');
    if (r?.calendar) { await reload(); onCreated(r.calendar.id); }
  };
  return (
    <>
      {boot!.permissions.calendar.create && (
        <Section title="Create a calendar" description="For a team, program, site, room or vehicle, or the agency's holidays.">
          <Form form={form} layout="vertical" className="cals-form" initialValues={{ type: 'team', color: '#039be5' }} requiredMark="optional">
            <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the calendar a name.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name="type" label="Kind"><Radio.Group options={[{ value: 'team', label: 'Team or program' }, { value: 'resource', label: 'Room or resource' }, { value: 'holiday', label: 'Holidays' }]} optionType="button" buttonStyle="solid" /></Form.Item>
            <Form.Item name="description" label="Description"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
            <Form.Item name="color" label="Color"><ColorSwatches /></Form.Item>
            <Form.Item name="agency_access" label="Everyone at the agency can"><Select options={AGENCY_ACCESS_OPTIONS} placeholder="See all details" /></Form.Item>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => void create()}>Create calendar</Button>
          </Form>
        </Section>
      )}
      <Section title="Subscribe to a calendar by address" description="A public calendar address (https or webcal), for example school holidays or a partner's schedule. It is refreshed every 30 minutes and cannot be changed here.">
        <Form form={sub} layout="vertical" className="cals-form" requiredMark="optional">
          <Form.Item name="url" label="Address" rules={[{ required: true, message: 'Paste the address.' }, { pattern: /^(https|webcal):\/\//i, message: 'The address must start with https:// or webcal://' }]}><Input placeholder="https://… .ics" /></Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give it a name.' }]}><Input maxLength={120} /></Form.Item>
          <Button onClick={() => void subscribe()}>Subscribe</Button>
        </Form>
      </Section>
      <Section title="Colleagues' calendars" description="To see a colleague's calendar, use 'Add a colleague's calendar' in the calendar's side panel." />
      {can('setup.customize') && <Section title="Rooms, appointment types and holidays" description={<span>Set these up in <Link to="/o/schedule_resource">Rooms and resources</Link>, <Link to="/o/appointment_type">Appointment types</Link> and <Link to="/o/agency_holiday">Holidays</Link>.</span>} />}
    </>
  );
}

function Connections() {
  const { boot } = useCalContext();
  const { message } = App.useApp();
  const track = useTrack();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'connections'], queryFn: () => cal<{ providers: Array<{ provider: string; name: string; available: boolean }>; connections: Array<{ id: string; provider: string; account_email: string | null; calendar_id: string | null; external_calendar_id: string | null; direction: string; push_details: boolean; status: string; last_synced_at: string | null; last_error: string | null }> }>('/api/calendar/connections') });
  const start = async (provider: string) => {
    try { const r = await cal<{ url: string }>('/api/calendar/connections/start', { json: { provider, redirect_uri: `${window.location.origin}/settings/accounts` } }); location.assign(r.url); }
    catch (e) { void message.error(errorText(e)); }
  };
  if (isPending) return <Loading />;
  if (error) return <Failed error={error} retry={() => void refetch()} />;
  return (
    <Section title="Google Calendar and Outlook" description="Connect your own work account so your outside meetings show here as Busy, and your appointments show there. Appointments go out as 'Appointment' with no member name or notes unless you turn details on. A change made outside never moves an appointment here.">
      {data!.providers.map((p) => (
        <Row key={p.provider} label={p.name} help={p.available ? undefined : 'Not set up for this agency yet. An administrator needs to add the connection details.'}>
          <Button disabled={!p.available} onClick={() => void start(p.provider)}>Connect {p.name}</Button>
        </Row>
      ))}
      {data!.connections.length > 0 && (
        <List className="ss-gap-top" dataSource={data!.connections} renderItem={(c) => (
          <List.Item className="cals-connection" actions={[
            <Button key="s" size="small" onClick={() => void track(cal(`/api/calendar/connections/${c.id}/sync`, { json: {} }), 'Synced').then(() => refetch())}>Sync now</Button>,
            <Button key="p" size="small" onClick={() => void track(cal(`/api/calendar/connections/${c.id}`, { method: 'PATCH', json: { status: c.status === 'active' ? 'paused' : 'active' } })).then(() => refetch())}>{c.status === 'active' ? 'Pause' : 'Resume'}</Button>,
            <Button key="d" size="small" danger onClick={() => void track(cal(`/api/calendar/connections/${c.id}`, { method: 'DELETE' }), 'Disconnected').then(() => refetch())}>Disconnect</Button>,
          ]}>
            <List.Item.Meta title={`${c.provider === 'google' ? 'Google' : 'Outlook'} · ${c.account_email ?? ''}`} description={<span>{c.last_error ? <Typography.Text type="danger">{c.last_error}</Typography.Text> : c.last_synced_at ? `Last synced ${new Date(c.last_synced_at).toLocaleString('en-US')}` : 'Not synced yet'} · into {boot!.calendars.find((x) => x.id === c.calendar_id)?.name ?? 'no calendar chosen'}</span>} />
          </List.Item>
        )} />
      )}
    </Section>
  );
}

function AgencyRules() {
  const track = useTrack();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'agency-settings'], queryFn: () => cal<AgencySchedulingSettings & { merge_fields: string[]; lists: Array<{ key: string; label: string }> }>('/api/calendar/settings/agency') });
  const save = async (patch: Partial<AgencySchedulingSettings>) => { await track(cal('/api/calendar/settings/agency', { method: 'PUT', json: patch })); void refetch(); };
  const [lang, setLang] = useState('en');
  const languages = useMemo(() => Object.keys(data?.reminder_templates ?? {}), [data]);
  if (isPending) return <Loading />;
  if (error) return <Failed error={error} retry={() => void refetch()} />;
  // Older agencies may have no saved values for some of these; fall back to empty ones.
  const d = { ...data!, reminder_templates: data!.reminder_templates ?? {}, merge_fields: data!.merge_fields ?? [], not_confirmed: data!.not_confirmed ?? [], lists: data!.lists ?? [], notify_member: data!.notify_member ?? { created: false, changed: false, cancelled: false }, member_reminders: data!.member_reminders ?? [] };
  const outside = d.outside_detail ?? { allowed: false, agreement: null, by: null, at: null };
  const unconfirmed = (key: string) => (d.not_confirmed.includes(key) ? <Tag color="gold">Proposed default, not confirmed</Tag> : null);
  const tpl = d.reminder_templates[lang] ?? {};
  const setTpl = (patch: Record<string, string>) => void save({ reminder_templates: { ...d.reminder_templates, [lang]: { ...tpl, ...patch } } });
  return (
    <>
      <Section title="Cancellations, no-shows and notes">
        <Row label={<span>Late cancellation window {unconfirmed('late_cancel_hours')}</span>} help="A member who cancels later than this before the visit is marked as a late cancel." htmlFor="ag-late"><SaveOnBlurNumber id="ag-late" value={d.late_cancel_hours} min={0} max={168} suffix="hours" onSave={(v) => void save({ late_cancel_hours: v ?? 24 })} /></Row>
        <SwitchRow label="Create a follow-up task after a no-show" checked={d.follow_up_task_on_no_show} onChange={(on) => void save({ follow_up_task_on_no_show: on })} />
        <SwitchRow label="Create a follow-up task after a late cancel" checked={d.follow_up_task_on_late_cancel} onChange={(on) => void save({ follow_up_task_on_late_cancel: on })} />
        <Row label={<span>Notes overdue after {unconfirmed('missing_note_days')}</span>} help="Completed appointments with no signed note after this many days are listed under Requests and approvals." htmlFor="ag-notes"><SaveOnBlurNumber id="ag-notes" value={d.missing_note_days} min={0} max={60} suffix="days" onSave={(v) => void save({ missing_note_days: v ?? 3 })} /></Row>
        <SwitchRow label="Time off needs a supervisor's approval" checked={d.time_off_needs_approval} onChange={(on) => void save({ time_off_needs_approval: on })} />
        <SwitchRow label="A note can be started without an appointment" checked={d.note_without_appointment !== false} onChange={(on) => void save({ note_without_appointment: on })} />
        <Row label="An appointment cannot be moved or deleted once it is" help="Its status is changed back first. This is your agency’s choice." htmlFor="ag-lock">
          <Select id="ag-lock" mode="multiple" className="ss-full" value={d.locked_statuses ?? []} onChange={(v) => void save({ locked_statuses: v })} options={[{ value: 'confirmed', label: 'Confirmed' }, { value: 'checked_in', label: 'Checked in' }, { value: 'in_session', label: 'In session' }, { value: 'completed', label: 'Completed' }, { value: 'no_show', label: 'No-show' }]} />
        </Row>
        <Row label="A room booked twice at the same time" help="A room marked as shareable is never checked." htmlFor="ag-room">
          <Select id="ag-room" className="ss-full" value={d.room_double_booking ?? 'block'} onChange={(v) => void save({ room_double_booking: v })} options={[{ value: 'block', label: 'Is refused' }, { value: 'warn', label: 'Needs a reason' }]} />
        </Row>
        <Row label="Staff with no current, verified license or certification" help="Checked on the appointment’s date, for staff whose credentials are kept in SupportSync or when the appointment type names what it needs. Billing checks credentials separately." htmlFor="ag-cred">
          <Select id="ag-cred" className="ss-full" value={d.credential_rule ?? 'warn'} onChange={(v) => void save({ credential_rule: v })} options={[{ value: 'warn', label: 'Booking needs a reason' }, { value: 'block', label: 'Booking is refused' }, { value: 'off', label: 'Not checked when booking' }]} />
        </Row>
      </Section>
      <Section title="Outside calendars, published links and invitations" description="By default anything that leaves SupportSync says only “Appointment” or “Busy” and the time: no member, program or service name, no notes and no address. A member's appointment in a published link is always “Appointment”.">
        <Row label="Agreement that covers fuller detail" help="For example the outside calendar provider's business associate agreement and its date. Needed before the switch below can be turned on." htmlFor="ag-outside" top stack><SaveOnBlurInput id="ag-outside" maxLength={500} value={outside.agreement} onSave={(text) => void save({ outside_detail: { allowed: outside.allowed && Boolean(text.trim()), agreement: text.trim() || null } } as never)} /></Row>
        <SwitchRow label="Allow staff to send titles and details outside" help={outside.allowed && outside.by ? `Turned on by ${outside.by}${outside.at ? ` on ${new Date(outside.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}. Each person still chooses it for their own calendar.` : 'Staff meeting titles, descriptions and places may then go to outside guests, published links and connected calendars, where the person chooses it. Every change here is written to the audit log.'} checked={outside.allowed} disabled={!outside.agreement} onChange={(on) => void save({ outside_detail: { allowed: on, agreement: outside.agreement } } as never)} />
      </Section>
      <Section title="Messages to members" description="Messages go only to members who agreed to that kind of contact, and are held during their quiet hours.">
        <SwitchRow label="When an appointment is booked" checked={d.notify_member.created} onChange={(on) => void save({ notify_member: { ...d.notify_member, created: on } })} />
        <SwitchRow label="When it is changed" checked={d.notify_member.changed} onChange={(on) => void save({ notify_member: { ...d.notify_member, changed: on } })} />
        <SwitchRow label="When it is cancelled" checked={d.notify_member.cancelled} onChange={(on) => void save({ notify_member: { ...d.notify_member, cancelled: on } })} />
        <Row label="Standard member reminders" help="Used when the appointment type sets none." top><RemindersEditor value={d.member_reminders} onChange={(member_reminders) => void save({ member_reminders })} channels={['sms', 'email']} /></Row>
      </Section>
      <Section title="Reminder wording" description={<span>Keep it neutral: no program, diagnosis or staff surname. You can use {d.merge_fields.map((f) => `{${f}}`).join(', ')}.</span>} extra={<Select value={lang} onChange={setLang} options={[...new Set([...languages, 'en', 'es'])].map((l) => ({ value: l, label: l === 'en' ? 'English' : l === 'es' ? 'Spanish' : l }))} aria-label="Language" />}>
        <Row label="Text message" stack htmlFor="tpl-sms"><SaveOnBlurInput id="tpl-sms" area value={tpl.sms} maxLength={320} onSave={(sms) => setTpl({ sms })} /></Row>
        <Row label="Text asking to confirm" stack htmlFor="tpl-csms"><SaveOnBlurInput id="tpl-csms" area value={tpl.confirm_sms} maxLength={320} onSave={(confirm_sms) => setTpl({ confirm_sms })} /></Row>
        <Row label="Email subject" stack htmlFor="tpl-subj"><SaveOnBlurInput id="tpl-subj" value={tpl.email_subject} maxLength={160} onSave={(email_subject) => setTpl({ email_subject })} /></Row>
        <Row label="Email" stack htmlFor="tpl-body"><SaveOnBlurInput id="tpl-body" area rows={5} value={tpl.email_body} maxLength={4000} onSave={(email_body) => setTpl({ email_body })} /></Row>
      </Section>
      {d.lists.length > 0 && <Section title="Lists used by scheduling" description={<span>Cancel reasons, no-show reasons, statuses and more: {d.lists.map((l, i) => <span key={l.key}>{i ? ', ' : ''}<Link to={`/setup/lists?list=${l.key}`}>{l.label}</Link></span>)}.</span>} />}
    </>
  );
}
