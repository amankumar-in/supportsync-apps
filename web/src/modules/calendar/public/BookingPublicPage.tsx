// A public booking page (no sign-in), in the visitor's own time zone: pick the kind of visit, a day
// with open times, a time, then a few details. Times another visitor just took are refused clearly.
import { ArrowLeftOutlined, CalendarOutlined, ClockCircleOutlined, GlobalOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Calendar as AntCalendar, Card, Checkbox, ConfigProvider, Form, Input, Result, Select, Skeleton, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { API_URL } from '../../../config';
import { api, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { cx } from '../dyncss';
import { browserZone, clock, dayOf, longDate, minuteOf, zoneCity, zoneOptions, type Day } from '../time';
import '../../../styles/calendar-public.css';

interface PageInfo {
  agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null };
  page: { title: string; description: string | null; mode: 'instant' | 'request'; time_zone: string; questions: Array<{ key: string; label: string; type: string; required: boolean; options?: string[] }>; window_days: number; allow_reschedule: boolean; allow_cancel: boolean; cancel_cutoff_hours: number; location_type: string | null; staff: string[]; personal_link: boolean };
  appointment_types: Array<{ id: string; name: string; description: string | null; color: string | null; duration_minutes: number; modalities: string[] | null }>;
}
interface Slots { time_zone: string; duration_minutes: number; slots: Array<{ start: string; end: string }>; days: Day[] }
interface Booked { status: 'scheduled' | 'requested'; start: string; end: string; time_zone: string; appointment_type: string; confirmation_message: string | null; manage_url: string; ics_url: string; intake_form: string | null }

export function BookingPublicPage() {
  const { agency, slug } = useParams();
  const [params] = useSearchParams();
  const link = params.get('link') ?? undefined;
  const base = `/api/public/booking/${agency}/${slug}`;
  const info = useQuery({ queryKey: ['public-booking', agency, slug, link], queryFn: () => api<PageInfo>(`${base}${link ? `?link=${encodeURIComponent(link)}` : ''}`), retry: false });
  const [typeId, setTypeId] = useState<string | null>(null);
  const [tz, setTz] = useState(browserZone());
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const [day, setDay] = useState<Day | null>(null);
  const [slot, setSlot] = useState<{ start: string; end: string } | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const types = info.data?.appointment_types ?? [];
  const chosenType = typeId ?? (types.length === 1 ? types[0]!.id : null);
  const type = types.find((t) => t.id === chosenType);
  const from = month.startOf('month').format('YYYY-MM-DD');
  const to = month.endOf('month').format('YYYY-MM-DD');
  const slots = useQuery({ queryKey: ['public-slots', base, chosenType, from, link], queryFn: () => api<Slots>(`${base}/slots?type=${chosenType}&from=${from}&to=${to}${link ? `&link=${encodeURIComponent(link)}` : ''}`), enabled: Boolean(chosenType), retry: false });
  const daySet = useMemo(() => new Set((slots.data?.slots ?? []).map((s) => dayOf(s.start, tz))), [slots.data, tz]);
  const dayTimes = (slots.data?.slots ?? []).filter((s) => day && dayOf(s.start, tz) === day);

  if (info.isPending) return <div className="calp-shell"><Card className="calp-card"><Skeleton active /></Card></div>;
  if (info.error || !info.data) return <div className="calp-shell"><Result status="warning" title="This booking page is not available" subTitle={info.error instanceof ApiError && info.error.status === 410 ? 'This personal link was already used or has expired.' : 'It may have been turned off. Please contact the organization directly.'} /></div>;
  const { agency: org, page } = info.data;

  const submit = async (values: Record<string, unknown>) => {
    if (!slot || !chosenType) return;
    setBusy(true); setProblem(null);
    const { first_name, last_name, email, phone, website, ...answers } = values;
    try {
      setBooked(await api<Booked>(`${base}/book`, { json: { appointment_type_id: chosenType, start: slot.start, first_name, last_name, email: email || undefined, phone: phone || undefined, answers, time_zone: tz, language: navigator.language, link, website: website ?? '' } }));
    } catch (e) {
      const text = e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
      setProblem(text);
      if (e instanceof ApiError && e.status === 409) { setSlot(null); void slots.refetch(); }
    } finally { setBusy(false); }
  };
  const when = (s: { start: string; end: string }) => `${longDate(dayOf(s.start, tz))}, ${clock(minuteOf(s.start, tz), '12h')} – ${clock(minuteOf(s.end, tz), '12h')}`;

  const side = (
    <div className="calp-side">
      {org.branding?.logoUrl && <img src={org.branding.logoUrl} alt="" className="calp-logo" />}
      <Typography.Text type="secondary">{org.name}</Typography.Text>
      <Typography.Title level={3} className="calp-title">{page.title}</Typography.Title>
      {type && <Typography.Text className="calp-fact"><ClockCircleOutlined /> {type.duration_minutes} minutes</Typography.Text>}
      {page.location_type === 'telehealth' && <Typography.Text className="calp-fact"><VideoCameraOutlined /> Video visit</Typography.Text>}
      {slot && <Typography.Text className="calp-fact"><CalendarOutlined /> {when(slot)}</Typography.Text>}
      <Typography.Text className="calp-fact"><GlobalOutlined /> {zoneCity(tz)} time</Typography.Text>
      {page.description && <Typography.Paragraph className="calp-desc">{page.description}</Typography.Paragraph>}
      {page.mode === 'request' && <Alert type="info" showIcon title="Your time is held until the staff confirm it." />}
    </div>
  );

  let main;
  if (booked) {
    main = (
      <Result
        status="success" title={booked.status === 'requested' ? 'Request sent' : 'You are booked'}
        subTitle={<span>{booked.appointment_type} · {when({ start: booked.start, end: booked.end })}<br />{booked.confirmation_message ?? (booked.status === 'requested' ? 'We will confirm the time with you soon.' : 'A confirmation is on its way.')}</span>}
        extra={[
          <Button key="ics" href={booked.ics_url.startsWith('http') ? booked.ics_url : `${API_URL}${booked.ics_url}`} icon={<CalendarOutlined />}>Add to my calendar</Button>,
          <Button key="manage" type="primary" href={booked.manage_url}>Change or cancel</Button>,
        ]}
      />
    );
  } else if (!chosenType) {
    main = (
      <div className="calp-types">
        <Typography.Title level={4}>What would you like to book?</Typography.Title>
        {types.map((t) => (
          <button type="button" key={t.id} className="calp-type" onClick={() => { setTypeId(t.id); setDay(null); setSlot(null); }}>
            <strong>{t.name}</strong><span className="calp-type-meta">{t.duration_minutes} minutes</span>
            {t.description && <span className="calp-type-desc">{t.description}</span>}
          </button>
        ))}
        {types.length === 0 && <Typography.Text type="secondary">Nothing can be booked online right now.</Typography.Text>}
      </div>
    );
  } else if (!slot) {
    main = (
      <div className="calp-pick">
        <div className="calp-pick-head">
          {types.length > 1 && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => { setTypeId(null); setDay(null); }} aria-label="Choose another kind of visit" />}
          <Typography.Title level={4} className="calp-pick-title">Pick a day and time</Typography.Title>
        </div>
        <div className="calp-pick-body">
          <AntCalendar
            fullscreen={false} value={day ? dayjs(day) : month} onPanelChange={(d) => setMonth(d)}
            disabledDate={(d) => d.isBefore(dayjs(), 'day') || d.isAfter(dayjs().add(page.window_days, 'day'), 'day') || (!slots.isPending && !daySet.has(d.format('YYYY-MM-DD')))}
            onSelect={(d, info) => { if (info.source === 'date' && daySet.has(d.format('YYYY-MM-DD'))) setDay(d.format('YYYY-MM-DD')); }}
            fullCellRender={(d, info) => info.type === 'date' ? <div className={cx('calp-day', daySet.has(d.format('YYYY-MM-DD')) && 'has-times', day === d.format('YYYY-MM-DD') && 'is-picked')}>{d.date()}</div> : info.originNode}
            className="calp-calendar"
          />
          <div className="calp-times" aria-live="polite">
            {slots.isPending ? <Skeleton active /> : slots.error ? <Alert type="error" showIcon title="Times could not be loaded." /> : !day ? (
              <Typography.Text type="secondary">{daySet.size ? 'Choose a day with a dot.' : `No open times in ${month.format('MMMM')}. Try the next month.`}</Typography.Text>
            ) : (
              <>
                <Typography.Text strong>{longDate(day)}</Typography.Text>
                <div className="calp-time-list">
                  {dayTimes.map((s) => <Button key={s.start} className="calp-time" onClick={() => setSlot(s)}>{clock(minuteOf(s.start, tz), '12h')}</Button>)}
                </div>
              </>
            )}
          </div>
        </div>
        <Select showSearch={{ optionFilterProp: 'label' }} value={tz} onChange={setTz} options={zoneOptions()} className="calp-zone" aria-label="Time zone" prefix={<GlobalOutlined />} />
        {daySet.size === 0 && !slots.isPending && <Button className="ss-gap-top" onClick={() => setMonth(month.add(1, 'month'))}>Next month</Button>}
        <Typography.Text type="secondary" className="calp-foot">Times are shown in {zoneCity(tz)} time.</Typography.Text>
      </div>
    );
  } else {
    main = (
      <div className="calp-form">
        <div className="calp-pick-head"><Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setSlot(null)} aria-label="Choose another time" /><Typography.Title level={4} className="calp-pick-title">Your details</Typography.Title></div>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical" requiredMark="optional" onFinish={(v) => void submit(v)}>
          <Space.Compact className="ss-full calp-name">
            <Form.Item name="first_name" label="First name" rules={[{ required: true, message: 'Enter your first name.' }]} className="calp-grow"><Input maxLength={100} autoComplete="given-name" /></Form.Item>
            <Form.Item name="last_name" label="Last name" rules={[{ required: true, message: 'Enter your last name.' }]} className="calp-grow"><Input maxLength={100} autoComplete="family-name" /></Form.Item>
          </Space.Compact>
          <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Check the email address.' }, ({ getFieldValue }) => ({ validator: (_, v) => (v || getFieldValue('phone') ? Promise.resolve() : Promise.reject(new Error('Enter an email or a phone number.'))) })]}><Input maxLength={200} autoComplete="email" inputMode="email" /></Form.Item>
          <Form.Item name="phone" label="Mobile phone" dependencies={['email']}><Input maxLength={30} autoComplete="tel" inputMode="tel" /></Form.Item>
          {page.questions.map((q) => (
            <Form.Item key={q.key} name={q.key} label={q.type === 'checkbox' ? undefined : q.label} valuePropName={q.type === 'checkbox' ? 'checked' : 'value'} rules={q.required ? [{ required: true, message: 'Please answer this.' }] : []}>
              {q.type === 'textarea' ? <Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /> : q.type === 'dropdown' ? <Select options={(q.options ?? []).map((o) => ({ value: o, label: o }))} /> : q.type === 'checkbox' ? <Checkbox>{q.label}</Checkbox> : <Input maxLength={300} inputMode={q.type === 'phone' ? 'tel' : undefined} />}
            </Form.Item>
          ))}
          <Form.Item name="website" className="calp-hp" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
          <Typography.Paragraph type="secondary" className="calp-note">Please do not include health details here. We use your contact details only about this appointment.</Typography.Paragraph>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{page.mode === 'request' ? 'Send request' : 'Book'}</Button>
        </Form>
      </div>
    );
  }

  return (
    <ConfigProvider theme={buildTheme(org.branding?.primaryColor ?? undefined, false, false)}>
      <div className="calp-shell">
        <Card className="calp-card"><div className="calp-layout">{side}<div className="calp-main">{main}</div></div></Card>
      </div>
    </ConfigProvider>
  );
}
