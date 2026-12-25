// Calendar preferences, laid out like Google Calendar's settings. They live in each person's Settings
// (Settings › Calendar, Language and region, Connected accounts); the agency's scheduling rules live in
// Admin › Scheduling rules. Every change saves as it is made.
import { MailLogging } from '../messaging/MailLogging';
import { CopyOutlined, DeleteOutlined, LinkOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, List, Menu, Modal, Radio, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { ImportExport } from './settings/ImportExport';
import { CheckInPoints } from './settings/CheckInPoints';
import { StatusRules } from './settings/StatusRules';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { cal, useBootstrap, useCalContext, useSaveSettings } from './api';
import { TimeSelect, ColorSwatches, RemindersEditor, StaffSelect, ZoneSelect, CalPage, ColorDot } from './shared';
import { AGENCY_ACCESS_OPTIONS, CALENDAR_TYPE_LABELS, Failed, LEVEL_LABELS, Loading, Row, SavedBadge, SavedProvider, SaveOnBlurInput, SaveOnBlurNumber, Section, SwitchRow, usePatchCalendarLocally, useReloadBoot, useTrack } from './settings/common';
import { AgencyOutsideCalendars, OutsideCalendars } from './OutsideCalendars';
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
  return <><SavedProvider><Booted>{() => <OutsideCalendars />}</Booted></SavedProvider><div className="ss-gap-top"><MailLogging /></div></>;
}

/** Admin › Scheduling rules. */
export function AgencySchedulingRules() {
  const { can } = useMeta();
  return (
    <CalPage title="Scheduling rules" subtitle={<SavedBadge />} wide>
      <SavedProvider>{can('setup.customize') ? <Booted>{() => <AgencyRules />}</Booted> : <Alert type="warning" showIcon title="Only administrators can change scheduling rules." />}</SavedProvider>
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
    <Section title="Default view">
      <Row label="Open in" htmlFor="set-view"><Select id="set-view" className="cal-set-select" value={s.default_view} onChange={(v: ViewKey) => save({ default_view: v })} options={(Object.keys(VIEW_LABELS) as ViewKey[]).map((v) => ({ value: v, label: VIEW_LABELS[v] }))} /></Row>
      <Row label="Custom view" help="2 to 7 days or 2 to 4 weeks." htmlFor="set-custom">
        <Space.Compact>
          <Select id="set-custom" value={s.custom_view.count} onChange={(count) => save({ custom_view: { ...s.custom_view, count } })} options={(s.custom_view.unit === 'weeks' ? [2, 3, 4] : [2, 3, 4, 5, 6, 7]).map((n) => ({ value: n, label: String(n) }))} className="cals-number" />
          <Select value={s.custom_view.unit} onChange={(unit: 'days' | 'weeks') => save({ custom_view: { unit, count: unit === 'weeks' ? Math.min(Math.max(s.custom_view.count, 2), 4) : s.custom_view.count } })} options={[{ value: 'days', label: 'days' }, { value: 'weeks', label: 'weeks' }]} aria-label="Unit" />
        </Space.Compact>
      </Row>
      <Row label="Default entry length" htmlFor="set-dur"><Select id="set-dur" className="cal-set-select" value={s.default_duration} onChange={(v) => save({ default_duration: v })} options={[15, 20, 30, 45, 50, 60, 90, 120].map((m) => ({ value: m, label: `${m} minutes` }))} /></Row>
      <SwitchRow label="Keyboard shortcuts" checked={s.keyboard_shortcuts} onChange={(on) => save({ keyboard_shortcuts: on })} />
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
      <SwitchRow label="Show declined entries" checked={s.show_declined} onChange={(on) => save({ show_declined: on })} />
      <SwitchRow label="Show week numbers" checked={s.show_week_numbers} onChange={(on) => save({ show_week_numbers: on })} />
      <Row label="Rows per hour" htmlFor="set-den"><Radio.Group id="set-den" value={s.density} onChange={(e) => save({ density: e.target.value })} options={[{ value: 60, label: '1' }, { value: 30, label: '2' }, { value: 15, label: '4' }]} optionType="button" buttonStyle="solid" /></Row>
    </Section>
  );
}

function RemindersSection() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <>
      <Section title="Reminders">
        <RemindersEditor value={s.default_reminders} onChange={(r) => save({ default_reminders: r })} channels={['in_app', 'email']} />
      </Section>
      <Section title="Notifications">
        <Row label="Reminders, arrivals and online bookings"><Link to="/settings/notifications">Choose in app, email or browser</Link></Row>
        <SwitchRow label="Email daily agenda" checked={s.daily_agenda_email} onChange={(on) => save({ daily_agenda_email: on })} />
        {s.daily_agenda_email && <Row label="Send at" htmlFor="set-agenda"><Input id="set-agenda" type="time" className="cals-number" value={s.daily_agenda_time} onChange={(e) => e.target.value && save({ daily_agenda_time: e.target.value })} /></Row>}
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
    <Section title="Time zones">
      <Row label="Show times in" help={s.time_zone ? undefined : `Agency default (${zoneCity(boot!.time_zone)})`} htmlFor="set-tz"><ZoneSelect id="set-tz" value={s.time_zone ?? boot!.time_zone} onChange={(z) => save({ time_zone: z === boot!.time_zone ? null : z })} /></Row>
      {device !== (s.time_zone ?? boot!.time_zone) && <Row label=""><Button size="small" onClick={() => save({ time_zone: device })}>Use device time zone ({zoneCity(device)})</Button></Row>}
      <Row label="Second time zone" htmlFor="set-tz2"><ZoneSelect id="set-tz2" allowClear placeholder="None" value={s.secondary_time_zone} onChange={(z) => save({ secondary_time_zone: z })} /></Row>
    </Section>
  );
}

/** How dates and numbers read on this person's screen. The first choice is the agency's own. */
const DATE_LOOKS = { words: 'Dec 22, 2026', numbers: '12/22/2026', day_first: '22 Dec 2026', iso: '2026-12-22' }; const NUMBER_LOOKS = { us: '1,234.5', eu: '1.234,5', space: '1 234,5' };
function Formats() {
  const { meta, refresh } = useMeta(); const { message } = App.useApp(); const mine = (meta.membership.preferences.formats ?? {}) as { date?: string; number?: string }; const agency = (meta.agency.settings.formats ?? {}) as { date?: string; number?: string };
  const save = async (patch: { date?: string | null; number?: string | null }) => { try { await act('save_my_formats', patch); await refresh(); message.success('Saved'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const options = (looks: Record<string, string>, usual: string) => [{ value: '', label: `Agency default (${looks[usual]})` }, ...Object.entries(looks).map(([value, label]) => ({ value, label }))];
  return <>
    <Row label="Date format" htmlFor="set-date"><Select id="set-date" className="fs-show" value={mine.date ?? ''} options={options(DATE_LOOKS, agency.date ?? 'words')} onChange={(v) => void save({ date: v || null })} /></Row>
    <Row label="Number format" htmlFor="set-number"><Select id="set-number" className="fs-show" value={mine.number ?? ''} options={options(NUMBER_LOOKS, agency.number ?? 'us')} onChange={(v) => void save({ number: v || null })} /></Row>
  </>;
}

function DateTimeFormat() {
  const { boot } = useCalContext();
  const s = boot!.settings;
  const save = useSave();
  return (
    <Section title="Date and time format">
      <Formats />
      <Row label="Time format" htmlFor="set-fmt"><Radio.Group id="set-fmt" value={s.time_format} onChange={(e) => save({ time_format: e.target.value })} options={[{ value: '12h', label: '1:00 PM' }, { value: '24h', label: '13:00' }]} optionType="button" buttonStyle="solid" /></Row>
      <Row label="Week starts on" htmlFor="set-ws"><Radio.Group id="set-ws" value={s.week_start} onChange={(e) => save({ week_start: e.target.value })} options={[{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }, { value: 6, label: 'Saturday' }]} optionType="button" buttonStyle="solid" /></Row>
    </Section>
  );
}

function Shortcuts() {
  const { boot } = useCalContext();
  const save = useSave();
  return (
    <Section title="Keyboard shortcuts">
      <SwitchRow label="Single-key shortcuts" checked={boot!.settings.keyboard_shortcuts} onChange={(on) => save({ keyboard_shortcuts: on })} />
    </Section>
  );
}

function CalendarList({ calendars, onOpen }: { calendars: CalendarInfo[]; onOpen: (id: string) => void }) {
  return (
    <Section title="Settings and sharing" flush>
      <List
        dataSource={calendars} locale={{ emptyText: 'No calendars yet' }}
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
  if (!c) return <Failed error={new Error('Calendar not found, or not shared with you.')} retry={onBack} />;
  const manage = c.level === 'manage' || c.is_mine;
  const patch = async (p: Partial<CalendarInfo> & Record<string, unknown>) => { patchLocal(c.id, p); await track(cal(`/api/calendar/calendars/${c.id}`, { method: 'PATCH', json: p })); void reload(); };
  const feed = async (action: 'create' | 'reset' | 'remove') => { const r = await track(cal<{ feed_url: string | null }>(`/api/calendar/calendars/${c.id}/feed`, { json: { action } })); if (r) patchLocal(c.id, { feed_url: r.feed_url }); };
  const shares = c.shares ?? [];
  const staffName = (uid?: string) => boot!.staff.find((s) => s.id === uid)?.name ?? 'Someone';
  return (
    <>
      <Button type="link" className="cal-link-button" onClick={onBack}>‹ All calendars</Button>
      <Section title={c.name} extra={<Tag>{CALENDAR_TYPE_LABELS[c.type]}</Tag>}>
        {c.type !== 'personal' && <Row label="Name" htmlFor="cal-name"><SaveOnBlurInput id="cal-name" value={c.name} required maxLength={120} disabled={!manage} onSave={(name) => void patch({ name })} /></Row>}
        <Row label="Description" htmlFor="cal-desc"><SaveOnBlurInput id="cal-desc" area value={c.description} maxLength={500} disabled={!manage} onSave={(description) => void patch({ description: description || null })} /></Row>
        <Row label="Color"><ColorSwatches value={c.color} onChange={(color) => manage && void patch({ color })} /></Row>
        <Row label="Time zone" htmlFor="cal-tz"><ZoneSelect id="cal-tz" allowClear placeholder="Agency default" value={c.time_zone} onChange={(time_zone) => manage && void patch({ time_zone })} /></Row>
      </Section>
      {manage && (
        <Section title="Sharing" description="Roles that can’t see member details see those appointments as Busy.">
          <Row label="Everyone at the agency" htmlFor="cal-access"><Select id="cal-access" className="cal-set-select" value={c.agency_access ?? 'details'} onChange={(agency_access) => void patch({ agency_access })} options={AGENCY_ACCESS_OPTIONS} /></Row>
          <div className="cals-share-add">
            <StaffSelect value={shareWho} onChange={(v: never) => setShareWho(v)} placeholder="Add people" exclude={shares.map((s) => s.user_id!).filter(Boolean)} />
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
      <Section title="Default reminders">
        <Typography.Text strong>Timed entries</Typography.Text>
        <RemindersEditor value={c.default_reminders} onChange={(default_reminders) => manage && void patch({ default_reminders })} channels={['in_app', 'email']} />
        <Typography.Text strong className="ss-gap-top">All-day entries</Typography.Text>
        <RemindersEditor value={c.default_all_day_reminders} onChange={(default_all_day_reminders) => manage && void patch({ default_all_day_reminders })} channels={['in_app', 'email']} />
      </Section>
      {manage && (
        <Section title="Private address" description="Anyone with this address can read the calendar. Reset it if it was shared by mistake.">
          {c.feed_url ? (
            <>
              <Space.Compact className="ss-full"><Input readOnly value={c.feed_url} aria-label="Private address" /><Button icon={<CopyOutlined />} onClick={() => { void navigator.clipboard.writeText(c.feed_url!); void message.success('Address copied'); }}>Copy</Button></Space.Compact>
              <SwitchRow label="Include titles and places" help="A member’s appointment always shows as “Appointment”." checked={Boolean(c.feed_include_details)} onChange={(on) => void patch({ feed_include_details: on })} />
              <Space className="ss-gap-top">
                <Button icon={<ReloadOutlined />} onClick={() => modal.confirm({ title: 'Reset the private address?', content: 'The old address stops working at once.', okText: 'Reset', onOk: () => feed('reset') })}>Reset</Button>
                <Button danger onClick={() => void feed('remove')}>Turn off</Button>
              </Space>
            </>
          ) : <Button icon={<LinkOutlined />} onClick={() => void feed('create')}>Create private address</Button>}
        </Section>
      )}
      <ImportExport calendar={c} canImport={manage || c.level === 'edit'} />
      {c.type === 'external' && (
        <Section title="Subscription" description={c.external_url ?? ''} extra={<Button icon={<ReloadOutlined />} onClick={() => void track(cal(`/api/calendar/calendars/${c.id}/refresh`, { json: {} }), 'Refreshed').then(() => reload())}>Refresh</Button>}>
          {c.external_error ? <Alert type="error" showIcon title={`Could not refresh: ${c.external_error}`} description={c.external_synced_at ? `Showing the copy from ${formatDateTime(c.external_synced_at)}, which may be out of date.` : undefined} /> : <Typography.Text type="secondary">{c.external_synced_at ? `Last refreshed ${formatDateTime(c.external_synced_at)}` : 'Not refreshed yet'}</Typography.Text>}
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
          <Radio value="move">Move entries to another calendar</Radio>
          <Radio value="delete">Delete entries (kept in trash for 30 days)</Radio>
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
        <Section title="Create a calendar">
          <Form form={form} layout="vertical" className="cals-form" initialValues={{ type: 'team', color: '#039be5' }} requiredMark="optional">
            <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name="type" required label="Type"><Radio.Group options={[{ value: 'team', label: 'Team or program' }, { value: 'resource', label: 'Room or resource' }, { value: 'holiday', label: 'Holidays' }]} optionType="button" buttonStyle="solid" /></Form.Item>
            <Form.Item name="description" label="Description"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
            <Form.Item name="color" required label="Color"><ColorSwatches /></Form.Item>
            <Form.Item name="agency_access" label="Agency access"><Select options={AGENCY_ACCESS_OPTIONS} placeholder="View all details" /></Form.Item>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => void create()}>Create calendar</Button>
          </Form>
        </Section>
      )}
      <Section title="Subscribe to a calendar" description="Subscribed calendars refresh every 30 minutes and can’t be edited here.">
        <Form form={sub} layout="vertical" className="cals-form" requiredMark="optional">
          <Form.Item name="url" label="Address" rules={[{ required: true, message: 'Address is required.' }, { pattern: /^(https|webcal):\/\//i, message: 'Enter an address that starts with https:// or webcal://.' }]}><Input placeholder="https://… .ics" /></Form.Item>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
          <Button onClick={() => void subscribe()}>Subscribe</Button>
        </Form>
      </Section>
      {can('setup.customize') && <Section title="Rooms, appointment types and holidays" description={<span>Set these up in <Link to="/o/schedule_resource">Rooms and resources</Link>, <Link to="/o/appointment_type">Appointment types</Link> and <Link to="/o/agency_holiday">Holidays</Link>.</span>} />}
    </>
  );
}

const hm = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function AgencyRules() {
  const { picklist } = useMeta();
  const track = useTrack();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'agency-settings'], queryFn: async () => { const { settings, ...rest } = await cal<{ settings: AgencySchedulingSettings; lists: string[]; voice_calls: boolean }>('/api/calendar/settings/agency'); return { ...settings, ...rest }; } });
  const save = async (patch: Partial<AgencySchedulingSettings>) => { await track(cal('/api/calendar/settings/agency', { method: 'PUT', json: patch })); void refetch(); };
  // The count and the days are one rule: saved when both are there, or both empty.
  const [missedDraft, setMissedDraft] = useState<{ count: number | null; days: number | null } | null>(null);
  const saveMissed = (next: { count: number | null; days: number | null }) => { setMissedDraft(next); if (Boolean(next.count) === Boolean(next.days)) void save({ missed_alert_count: next.count, missed_alert_days: next.days }).then(() => setMissedDraft(null)); };
  if (isPending) return <Loading />;
  if (error) return <Failed error={error} retry={() => void refetch()} />;
  // Older agencies may have no saved values for some of these; fall back to empty ones.
  const d = { ...data!, not_confirmed: data!.not_confirmed ?? [], lists: data!.lists ?? [], notify_member: data!.notify_member ?? { created: false, changed: false, cancelled: false }, member_reminders: data!.member_reminders ?? [] };
  const outside = d.outside_detail ?? { allowed: false, agreement: null, by: null, at: null };
  const unconfirmed = (key: string) => (d.not_confirmed.includes(key) ? <Tag color="gold">Proposed default · not confirmed</Tag> : null);
  return (
    <>
      <Section title="Cancellations, no-shows and notes">
        <Row label={<span>Late cancellation window {unconfirmed('late_cancel_hours')}</span>} htmlFor="ag-late"><SaveOnBlurNumber id="ag-late" value={d.late_cancel_hours} min={0} max={168} suffix="hours" onSave={(v) => void save({ late_cancel_hours: v ?? 24 })} /></Row>
        <SwitchRow label="Create a follow-up task after a no-show" checked={d.follow_up_task_on_no_show} onChange={(on) => void save({ follow_up_task_on_no_show: on })} />
        <SwitchRow label="Create a follow-up task after a late cancel" checked={d.follow_up_task_on_late_cancel} onChange={(on) => void save({ follow_up_task_on_late_cancel: on })} />
        <Row label="Alert after missed appointments" help="Creates one review task. No-shows and late cancellations count." top>
          <Space wrap><SaveOnBlurNumber label="Missed appointments" allowEmpty value={missedDraft?.count ?? d.missed_alert_count} min={1} max={50} suffix="missed" onSave={(v) => saveMissed({ count: v, days: missedDraft?.days ?? d.missed_alert_days ?? null })} /><span>in</span><SaveOnBlurNumber label="Days" allowEmpty value={missedDraft?.days ?? d.missed_alert_days} min={1} max={730} suffix="days" onSave={(v) => saveMissed({ count: missedDraft?.count ?? d.missed_alert_count ?? null, days: v })} /></Space>
        </Row>
        <Row label="No-show fee" help="Never charged to a Medi-Cal member. Staff charge it from the appointment." htmlFor="ag-nsfee"><SaveOnBlurNumber id="ag-nsfee" allowEmpty value={d.no_show_fee} min={0} max={1000} suffix="USD" onSave={(v) => void save({ no_show_fee: v })} /></Row>
        <Row label="Late cancellation fee" htmlFor="ag-lcfee"><SaveOnBlurNumber id="ag-lcfee" allowEmpty value={d.late_cancel_fee} min={0} max={1000} suffix="USD" onSave={(v) => void save({ late_cancel_fee: v })} /></Row>
        <SwitchRow label="Confirm contact details and coverage at check-in" checked={d.check_in_details !== false} onChange={(on) => void save({ check_in_details: on })} />
        <SwitchRow label="Require a signature or identity check for group sessions" help="A participant’s charge is held until one is recorded." checked={d.participation_evidence_required === true} onChange={(on) => void save({ participation_evidence_required: on })} />
        <Row label={<span>Notes overdue after {unconfirmed('missing_note_days')}</span>} htmlFor="ag-notes"><SaveOnBlurNumber id="ag-notes" value={d.missing_note_days} min={0} max={60} suffix="days" onSave={(v) => void save({ missing_note_days: v ?? 3 })} /></Row>
        <SwitchRow label="Allow notes without an appointment" checked={d.note_without_appointment !== false} onChange={(on) => void save({ note_without_appointment: on })} />
        <Row label="Locked statuses" help="Appointments in these statuses can’t be moved or deleted." htmlFor="ag-lock">
          <Select id="ag-lock" mode="multiple" className="ss-full" value={d.locked_statuses ?? []} onChange={(v) => void save({ locked_statuses: v })} options={[{ value: 'confirmed', label: 'Confirmed' }, { value: 'checked_in', label: 'Checked in' }, { value: 'in_session', label: 'In progress' }, { value: 'completed', label: 'Completed' }, { value: 'no_show', label: 'No-show' }]} />
        </Row>
        <Row label="Room double booking" help="Shareable rooms are never checked." htmlFor="ag-room">
          <Select id="ag-room" className="ss-full" value={d.room_double_booking ?? 'block'} onChange={(v) => void save({ room_double_booking: v })} options={[{ value: 'block', label: 'Refuse' }, { value: 'warn', label: 'Require reason' }]} />
        </Row>
        <Row label="Missing credentials" help="Checked on the appointment date. Billing checks credentials separately." htmlFor="ag-cred">
          <Select id="ag-cred" className="ss-full" value={d.credential_rule ?? 'warn'} onChange={(v) => void save({ credential_rule: v })} options={[{ value: 'warn', label: 'Require reason' }, { value: 'block', label: 'Refuse booking' }, { value: 'off', label: 'Don’t check' }]} />
        </Row>
      </Section>
      <Section title="Outside calendars, published links and invitations" description="Anything that leaves SupportSync shows only “Appointment” or “Busy” and the time, unless you allow more below.">
        <Row label="Agreement on record" help="Required before you can turn on the switch below." htmlFor="ag-outside" top stack><SaveOnBlurInput id="ag-outside" placeholder="Business associate agreement and date" maxLength={500} value={outside.agreement} onSave={(text) => void save({ outside_detail: { allowed: outside.allowed && Boolean(text.trim()), agreement: text.trim() || null } } as never)} /></Row>
        <SwitchRow label="Allow titles and details outside" help={outside.allowed && outside.by ? `Turned on · ${outside.by}${outside.at ? ` · ${new Date(outside.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}` : 'Changes are written to the audit log.'} checked={outside.allowed} disabled={!outside.agreement} onChange={(on) => void save({ outside_detail: { allowed: on, agreement: outside.agreement } } as never)} />
      </Section>
      <StatusRules settings={d} save={save} />
      <Section title="Display and defaults">
        <Row label="First day of the week for new users" htmlFor="ag-week"><Select id="ag-week" className="ss-full" value={d.week_start ?? 0} onChange={(v) => void save({ week_start: v })} options={[{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }, { value: 6, label: 'Saturday' }]} /></Row>
        <Row label="Appointment type color" htmlFor="ag-style"><Select id="ag-style" className="ss-full" value={d.type_color_style ?? 'fill'} onChange={(v) => void save({ type_color_style: v })} options={[{ value: 'fill', label: 'Background' }, { value: 'outline', label: 'Text and border' }]} /></Row>
        <Row label="Refresh subscribed calendars every" htmlFor="ag-feed"><SaveOnBlurNumber id="ag-feed" value={d.feed_refresh_minutes ?? 30} min={15} max={1440} suffix="min" onSave={(v) => void save({ feed_refresh_minutes: v ?? 30 })} /></Row>
        <Row label="Sync connected calendars every" htmlFor="ag-sync"><SaveOnBlurNumber id="ag-sync" value={d.sync_minutes ?? 2} min={2} max={60} suffix="min" onSave={(v) => void save({ sync_minutes: v ?? 2 })} /></Row>
        <Row label="Appointment search" help="For people without a scheduling role." htmlFor="ag-search"><Select id="ag-search" className="ss-full" value={d.search_scope ?? 'own'} onChange={(v) => void save({ search_scope: v })} options={[{ value: 'own', label: 'Own appointments' }, { value: 'team', label: 'Team appointments' }, { value: 'agency', label: 'Every calendar they can see' }]} /></Row>
        <Row label={<span>Members can be messaged {unconfirmed('contact_from')}</span>} help="A member’s own quiet hours come first." htmlFor="ag-contact"><Space wrap><TimeSelect id="ag-contact" label="From" format="12h" value={hm(d.contact_from ?? '09:00')} onChange={(m) => void save({ contact_from: toHm(m) })} /><span>to</span><TimeSelect label="To" format="12h" value={hm(d.contact_to ?? '19:00')} onChange={(m) => void save({ contact_to: toHm(m) })} /></Space></Row>
        <Row label="Waitlist offers expire after" help="Leave blank to expire at the appointment start time." htmlFor="ag-offer"><SaveOnBlurNumber id="ag-offer" allowEmpty value={d.offer_expires_hours} min={1} max={720} suffix="hours" onSave={(v) => void save({ offer_expires_hours: v })} /></Row>
      </Section>
      <CheckInPoints />
      <Section title="Maps">
        <SwitchRow label="Allow links to Google Maps" help="A link sends the address to Google when someone opens it." checked={d.map_links === true} onChange={(on) => void save({ map_links: on })} />
      </Section>
      <AgencyOutsideCalendars />
      <Section title="Messages to members" description="Messages go only to members who agreed to that kind of contact, and wait during quiet hours." extra={<Link to="/messages/templates?tab=appointments">Edit wording</Link>}>
        <SwitchRow label="When an appointment is booked" checked={d.notify_member.created} onChange={(on) => void save({ notify_member: { ...d.notify_member, created: on } })} />
        <SwitchRow label="When it is changed" checked={d.notify_member.changed} onChange={(on) => void save({ notify_member: { ...d.notify_member, changed: on } })} />
        <SwitchRow label="When it is canceled" checked={d.notify_member.cancelled} onChange={(on) => void save({ notify_member: { ...d.notify_member, cancelled: on } })} />
        <SwitchRow label="Ask for feedback after a visit" help="One question, two hours after the visit." checked={d.feedback_after_visit === true} onChange={(on) => void save({ feedback_after_visit: on })} />
        <Row label="Default member reminders" top><RemindersEditor value={d.member_reminders} onChange={(member_reminders) => void save({ member_reminders })} channels={d.voice_calls ? ['sms', 'email', 'call'] : ['sms', 'email']} /></Row>
      </Section>
      {d.lists.length > 0 && <Section title="Lists used by scheduling" description={<span>{d.lists.map((key, i) => <span key={key}>{i ? ', ' : ''}<Link to={`/setup/lists/${key}`}>{picklist(key)?.label ?? key}</Link></span>)}</span>} />}
    </>
  );
}
