// A public booking page (no sign-in), in English or Spanish and in the visitor's own time zone: pick
// the kind of visit, a day with open times, a time, then a few details. A time another visitor just
// took is refused clearly. The page asks only for what the agency turned on.
import { BrandLogo } from '../../../shell/Brand';
import { ArrowLeftOutlined, CalendarOutlined, ClockCircleOutlined, GlobalOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Calendar as AntCalendar, Card, Checkbox, ConfigProvider, Form, Input, Result, Segmented, Select, Skeleton, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { API_URL } from '../../../config';
import { api, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { cx } from '../dyncss';
import { browserZone, clock, dayOf, minuteOf, zoneCity, zoneOptions, type Day } from '../time';
import '../../../styles/calendar-public.css';

type Lang = 'en' | 'es';
interface Question { key: string; label: string; type: string; required: boolean; options?: string[]; before?: boolean }
interface PageInfo {
  agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null };
  page: {
    title: string; description: string | null; mode: 'instant' | 'request'; time_zone: string; questions: Question[]; window_days: number; allow_reschedule: boolean; allow_cancel: boolean;
    cancel_cutoff_hours: number; location_type: string | null; staff: string[]; personal_link: boolean; languages?: string[] | null;
    translations?: Record<string, { title?: string; description?: string; confirmation_message?: string; questions?: Record<string, string> }> | null;
    ask_date_of_birth?: boolean; ask_medi_cal_id?: boolean; ask_health_plan?: boolean; require_phone?: boolean; offer_text_consent?: boolean; screening?: boolean; ask_organization?: boolean; privacy_note?: string | null;
  };
  appointment_types: Array<{ id: string; name: string; description: string | null; color: string | null; duration_minutes: number; modalities: string[] | null }>;
}
interface Slots { time_zone: string; duration_minutes: number; slots: Array<{ start: string; end: string }>; days: Day[] }
interface Booked { status: 'scheduled' | 'requested'; start: string; end: string; time_zone: string; appointment_type: string; confirmation_message: string | null; manage_url: string; ics_url: string; intake_form: string | null }

const W = {
  en: {
    notAvailable: 'This booking page is not available', notAvailableSub: 'It may have been turned off. Please contact the organization directly.', linkUsed: 'This personal link was already used or has expired.',
    minutes: 'minutes', video: 'Video visit', held: 'Your time is held until the staff confirm it.', what: 'What would you like to book?', nothing: 'Nothing can be booked online right now.',
    pick: 'Pick a day and time', chooseDot: 'Select a highlighted day.', noTimes: (m: string) => `No open times in ${m}. Try the next month.`, nextMonth: 'Next month', shownIn: (z: string) => `Times are shown in ${z} time.`,
    details: 'Your details', first: 'First name', last: 'Last name', email: 'Email', phone: 'Mobile phone', phoneCall: 'Phone number for callbacks', dob: 'Date of birth', cin: 'Medi-Cal ID (CIN)', cinHelp: 'On your Medi-Cal card: 8 numbers and a letter.', plan: 'Health plan',
    okText: 'You may text me about this appointment. Message and data rates may apply. Reply STOP to stop.', noHealth: 'Do not include health details here. Your contact details are used only for this appointment.',
    book: 'Book', send: 'Send request', requestSent: 'Request sent', booked: 'You are booked', willConfirm: 'The staff will confirm your time soon.', confirmation: 'A confirmation is on its way.',
    addCal: 'Add to my calendar', change: 'Change or cancel', needFirst: 'First name is required.', needLast: 'Last name is required.', badEmail: 'Enter a valid email address.', needContact: 'Enter an email or a phone number.', needPhone: 'Enter a phone number for callbacks.', answer: 'Answer is required.', badCin: 'Enter 8 numbers followed by a letter.', other: 'Something went wrong. Please try again.', zone: 'Time zone', back: 'Back', organization: 'Organization', next: 'Continue', start: 'A few questions first', contactTitle: 'How can we reach you?', sendContact: 'Send', sent: 'Message sent', sentSub: 'Thank you for contacting us. We will be in touch.', okContact: 'You may text me. Message and data rates may apply. Reply STOP to stop.',
  },
  es: {
    notAvailable: 'Esta página de citas no está disponible', notAvailableSub: 'Puede que se haya desactivado. Comuníquese directamente con la organización.', linkUsed: 'Este enlace personal ya se usó o venció.',
    minutes: 'minutos', video: 'Visita por video', held: 'Su horario queda reservado hasta que el personal lo confirme.', what: '¿Qué desea programar?', nothing: 'Por ahora no se pueden hacer citas en línea.',
    pick: 'Elija un día y una hora', chooseDot: 'Elija un día resaltado.', noTimes: (m: string) => `No hay horarios disponibles en ${m}. Pruebe el mes siguiente.`, nextMonth: 'Mes siguiente', shownIn: (z: string) => `Los horarios se muestran en la hora de ${z}.`,
    details: 'Sus datos', first: 'Nombre', last: 'Apellido', email: 'Correo electrónico', phone: 'Teléfono celular', phoneCall: 'Teléfono para devolverle la llamada', dob: 'Fecha de nacimiento', cin: 'Número de Medi-Cal (CIN)', cinHelp: 'En su tarjeta de Medi-Cal: 8 números y una letra.', plan: 'Plan de salud',
    okText: 'Pueden enviarme mensajes de texto sobre esta cita. Pueden aplicarse tarifas de mensajes y datos. Responda STOP para dejar de recibirlos.', noHealth: 'No incluya información de salud aquí. Sus datos de contacto se usan solo para esta cita.',
    book: 'Programar', send: 'Enviar solicitud', requestSent: 'Solicitud enviada', booked: 'Su cita está programada', willConfirm: 'El personal confirmará su hora pronto.', confirmation: 'Le enviaremos una confirmación.',
    addCal: 'Agregar a mi calendario', change: 'Cambiar o cancelar', needFirst: 'El nombre es obligatorio.', needLast: 'El apellido es obligatorio.', badEmail: 'Escriba un correo electrónico válido.', needContact: 'Escriba un correo o un teléfono.', needPhone: 'Escriba un teléfono para devolverle la llamada.', answer: 'La respuesta es obligatoria.', badCin: 'Escriba 8 números seguidos de una letra.', other: 'Algo salió mal. Inténtelo de nuevo.', zone: 'Zona horaria', back: 'Atrás', organization: 'Organización', next: 'Continuar', start: 'Primero, unas preguntas', contactTitle: '¿Cómo podemos comunicarnos con usted?', sendContact: 'Enviar', sent: 'Mensaje enviado', sentSub: 'Gracias por escribirnos. Nos comunicaremos con usted.', okContact: 'Pueden enviarme mensajes de texto. Pueden aplicarse tarifas de mensajes y datos. Responda STOP para dejar de recibirlos.',
  },
};

const longDate = (iso: string, tz: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso));
const dayLabel = (d: Day, lang: Lang) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));

/** One question the agency added, before the times or with the visitor's details. */
function QuestionField({ q, label, needed }: { q: Question; label: string; needed: string }) {
  const options = (q.options ?? []).map((o) => ({ value: o, label: o }));
  return (
    <Form.Item name={q.key} label={q.type === 'checkbox' ? undefined : label} valuePropName={q.type === 'checkbox' ? 'checked' : 'value'} rules={q.required ? [{ required: true, message: needed }, ...(q.type === 'checkbox' ? [{ validator: (_: unknown, v: unknown) => (v ? Promise.resolve() : Promise.reject(new Error(needed))) }] : [])] : []}>
      {q.type === 'textarea' ? <Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /> : q.type === 'dropdown' ? <Select options={options} />
        : q.type === 'multiselect' ? <Select mode="multiple" options={options} showSearch={{ optionFilterProp: 'label' }} /> : q.type === 'checkbox' ? <Checkbox>{label}</Checkbox> : <Input maxLength={300} inputMode={q.type === 'phone' ? 'tel' : undefined} />}
    </Form.Item>
  );
}

/** Where the visitor came from: the utm_ values in the address the link was opened with. */
const campaignFrom = (params: URLSearchParams) => Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].map((k) => [k, params.get(k)] as const).filter((x): x is [string, string] => Boolean(x[1])).map(([k, v]) => [k, v.slice(0, 100)]));

/** The page is opened at its own address, or drawn by the public site with the agency and page given to it. */
export function BookingPublicPage({ page: fixed }: { page?: { agency: string; slug: string } } = {}) {
  const route = useParams();
  const agency = fixed?.agency ?? route.agency; const slug = fixed?.slug ?? route.slug;
  const [params] = useSearchParams();
  const embedded = params.get('embed') === '1';
  const link = params.get('link') ?? undefined;
  const base = `/api/public/booking/${agency}/${slug}`;
  const info = useQuery({ queryKey: ['public-booking', agency, slug, link], queryFn: () => api<PageInfo>(`${base}${link ? `?link=${encodeURIComponent(link)}` : ''}`), retry: false });
  const offered = (info.data?.page.languages ?? []).filter((l): l is Lang => l === 'en' || l === 'es');
  const [lang, setLang] = useState<Lang>(() => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'));
  const t = W[lang];
  const [loadedAt] = useState(() => Date.now());
  const started = useRef(loadedAt);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [tz, setTz] = useState(browserZone());
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const [day, setDay] = useState<Day | null>(null);
  const [slot, setSlot] = useState<{ start: string; end: string } | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [screened, setScreened] = useState<{ to: 'times' | 'contact'; ids: string[]; answers: Record<string, unknown> } | null>(null);
  const [sent, setSent] = useState<{ message: string | null } | null>(null);
  const types = (info.data?.appointment_types ?? []).filter((x) => !screened || screened.ids.includes(x.id));
  const chosenType = typeId ?? (types.length === 1 ? types[0]!.id : null);
  const type = types.find((x) => x.id === chosenType);
  const from = month.startOf('month').format('YYYY-MM-DD');
  const to = month.endOf('month').format('YYYY-MM-DD');
  const slots = useQuery({ queryKey: ['public-slots', base, chosenType, from, link], queryFn: () => api<Slots>(`${base}/slots?type=${chosenType}&from=${from}&to=${to}${link ? `&link=${encodeURIComponent(link)}` : ''}`), enabled: Boolean(chosenType), retry: false });
  const daySet = useMemo(() => new Set((slots.data?.slots ?? []).map((s) => dayOf(s.start, tz))), [slots.data, tz]);
  const dayTimes = (slots.data?.slots ?? []).filter((s) => day && dayOf(s.start, tz) === day);

  if (info.isPending) return <div className="calp-shell"><Card className="calp-card"><Skeleton active /></Card></div>;
  if (info.error || !info.data) return <div className="calp-shell"><Result status="warning" title={t.notAvailable} subTitle={info.error instanceof ApiError && info.error.status === 410 ? t.linkUsed : t.notAvailableSub} /></div>;
  const { agency: org, page } = info.data;
  const first = page.screening ? page.questions.filter((q) => q.before) : [];
  const later = page.questions.filter((q) => !first.includes(q));
  const asking = first.length > 0 && !screened;
  const tr = lang === 'es' ? page.translations?.es : undefined;
  const title = tr?.title || page.title;
  const description = tr?.description || page.description;
  const qLabel = (q: Question) => tr?.questions?.[q.key] || q.label;
  const timeText = (iso: string) => clock(minuteOf(iso, tz), '12h');

  const screen = async (answers: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      const go = await api<{ to: 'times' | 'contact'; appointment_type_ids: string[] }>(`${base}/screen`, { json: { answers } });
      setScreened({ to: go.to, ids: go.appointment_type_ids, answers }); setTypeId(null); setDay(null); setSlot(null);
    } catch (e) { setProblem(e instanceof ApiError ? e.message : t.other); } finally { setBusy(false); }
  };
  const sendContact = async ({ ok_text, website, ...who }: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { setSent(await api(`${base}/contact`, { json: { ...who, answers: screened?.answers ?? {}, language: lang, website: website ?? '', ok_text: ok_text === true, elapsed_ms: Date.now() - started.current, campaign: campaignFrom(params) } })); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : t.other); } finally { setBusy(false); }
  };
  const submit = async (values: Record<string, unknown>) => {
    if (!slot || !chosenType) return;
    setBusy(true); setProblem(null);
    const { first_name, last_name, email, phone, website, date_of_birth, cin, health_plan, ok_text, organization, ...answers } = values;
    try {
      setBooked(await api<Booked>(`${base}/book`, { json: {
        appointment_type_id: chosenType, start: slot.start, first_name, last_name, email: email || undefined, phone: phone || undefined, organization: organization || undefined, answers: { ...screened?.answers, ...answers }, campaign: campaignFrom(params), time_zone: tz, language: lang, link, website: website ?? '',
        date_of_birth: date_of_birth || undefined, cin: cin ? String(cin).toUpperCase() : undefined, health_plan: health_plan || undefined, ok_text: ok_text === true, elapsed_ms: Date.now() - started.current,
      } }));
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : t.other);
      if (e instanceof ApiError && e.status === 409) { setSlot(null); void slots.refetch(); }
    } finally { setBusy(false); }
  };
  const when = (s: { start: string; end: string }) => `${longDate(s.start, tz, lang)}, ${timeText(s.start)} – ${timeText(s.end)}`;

  const side = (
    <div className="calp-side">
      {org.branding?.logoUrl && <img src={org.branding.logoUrl} alt="" className="calp-logo" />}
      {fixed ? <BrandLogo tone="auto" className="calp-logo" /> : <Typography.Text type="secondary">{org.name}</Typography.Text>}
      <Typography.Title level={3} className="calp-title">{title}</Typography.Title>
      {type && <Typography.Text className="calp-fact"><ClockCircleOutlined /> {type.duration_minutes} {t.minutes}</Typography.Text>}
      {page.location_type === 'telehealth' && <Typography.Text className="calp-fact"><VideoCameraOutlined /> {t.video}</Typography.Text>}
      {slot && <Typography.Text className="calp-fact"><CalendarOutlined /> {when(slot)}</Typography.Text>}
      <Typography.Text className="calp-fact"><GlobalOutlined /> {zoneCity(tz)}</Typography.Text>
      {description && <Typography.Paragraph className="calp-desc">{description}</Typography.Paragraph>}
      {page.mode === 'request' && <Alert type="info" showIcon title={t.held} />}
      {offered.length > 1 && <Segmented className="calp-lang" value={lang} onChange={(v) => setLang(v as Lang)} options={offered.map((l) => ({ value: l, label: l === 'es' ? 'Español' : 'English' }))} />}
    </div>
  );

  const who = (
    <>
      <Space.Compact className="ss-full calp-name">
        <Form.Item name="first_name" label={t.first} rules={[{ required: true, message: t.needFirst }]} className="calp-grow"><Input maxLength={80} autoComplete="given-name" /></Form.Item>
        <Form.Item name="last_name" label={t.last} rules={[{ required: true, message: t.needLast }]} className="calp-grow"><Input maxLength={80} autoComplete="family-name" /></Form.Item>
      </Space.Compact>
      {page.require_phone ? (
        <>
          <Form.Item name="phone" label={t.phoneCall} rules={[{ required: true, message: t.needPhone }, { pattern: /(\D*\d){10}/, message: t.needPhone }]}><Input maxLength={30} autoComplete="tel" inputMode="tel" /></Form.Item>
          <Form.Item name="email" label={t.email} rules={[{ type: 'email', message: t.badEmail }]}><Input maxLength={200} autoComplete="email" inputMode="email" /></Form.Item>
        </>
      ) : (
        <>
          <Form.Item name="email" label={t.email} rules={[{ type: 'email', message: t.badEmail }, ({ getFieldValue }) => ({ validator: (_, v) => (v || getFieldValue('phone') ? Promise.resolve() : Promise.reject(new Error(t.needContact))) })]}><Input maxLength={200} autoComplete="email" inputMode="email" /></Form.Item>
          <Form.Item name="phone" label={t.phone} dependencies={['email']}><Input maxLength={30} autoComplete="tel" inputMode="tel" /></Form.Item>
        </>
      )}
      {page.ask_organization && <Form.Item name="organization" label={t.organization} rules={[{ required: screened?.to !== 'contact', message: t.answer }]}><Input maxLength={200} autoComplete="organization" /></Form.Item>}
    </>
  );

  let main;
  if (booked) {
    main = (
      <Result
        status="success" title={booked.status === 'requested' ? t.requestSent : t.booked}
        subTitle={<span>{booked.appointment_type} · {when({ start: booked.start, end: booked.end })}<br />{(lang === 'es' ? tr?.confirmation_message : null) ?? booked.confirmation_message ?? (booked.status === 'requested' ? t.willConfirm : t.confirmation)}</span>}
        extra={[
          <Button key="ics" href={booked.ics_url.startsWith('http') ? booked.ics_url : `${API_URL}${booked.ics_url}`} icon={<CalendarOutlined />}>{t.addCal}</Button>,
          <Button key="manage" type="primary" href={booked.manage_url}>{t.change}</Button>,
        ]}
      />
    );
  } else if (sent) {
    main = <Result status="success" title={t.sent} subTitle={sent.message ?? t.sentSub} />;
  } else if (asking) {
    main = (
      <div className="calp-form">
        <Typography.Title level={4}>{t.start}</Typography.Title>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form key="screen" layout="vertical" requiredMark="optional" onFinish={(v) => void screen(v)}>
          {first.map((q) => <QuestionField key={q.key} q={q} label={qLabel(q)} needed={t.answer} />)}
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{t.next}</Button>
        </Form>
      </div>
    );
  } else if (screened?.to === 'contact') {
    main = (
      <div className="calp-form">
        <div className="calp-pick-head"><Button type="text" icon={<ArrowLeftOutlined />} onClick={() => { setScreened(null); setProblem(null); }} aria-label={t.back} /><Typography.Title level={4} className="calp-pick-title">{t.contactTitle}</Typography.Title></div>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form key="contact" layout="vertical" requiredMark="optional" onFinish={(v) => void sendContact(v)} initialValues={{ ok_text: false }}>
          {who}
          {page.offer_text_consent !== false && <Form.Item name="ok_text" valuePropName="checked"><Checkbox>{t.okContact}</Checkbox></Form.Item>}
          <Form.Item name="website" className="calp-hp" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
          <Typography.Paragraph type="secondary" className="calp-note">{page.privacy_note || t.noHealth}</Typography.Paragraph>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{t.sendContact}</Button>
        </Form>
      </div>
    );
  } else if (!chosenType) {
    main = (
      <div className="calp-types">
        <Typography.Title level={4}>{t.what}</Typography.Title>
        {types.map((x) => (
          <button type="button" key={x.id} className="calp-type" onClick={() => { setTypeId(x.id); setDay(null); setSlot(null); }}>
            <strong>{x.name}</strong><span className="calp-type-meta">{x.duration_minutes} {t.minutes}</span>
            {x.description && <span className="calp-type-desc">{x.description}</span>}
          </button>
        ))}
        {types.length === 0 && <Typography.Text type="secondary">{t.nothing}</Typography.Text>}
      </div>
    );
  } else if (!slot) {
    main = (
      <div className="calp-pick">
        <div className="calp-pick-head">
          {(types.length > 1 || screened) && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => { setDay(null); if (types.length > 1) setTypeId(null); else setScreened(null); }} aria-label={t.back} />}
          <Typography.Title level={4} className="calp-pick-title">{t.pick}</Typography.Title>
        </div>
        <div className="calp-pick-body">
          <AntCalendar
            fullscreen={false} value={day ? dayjs(day) : month} onPanelChange={(d) => setMonth(d)} mode="month"
            headerRender={({ value, onChange }) => (
              <div className="calp-cal-head">
                <Button type="text" aria-label="Previous month" disabled={value.isSame(dayjs(), 'month')} onClick={() => { const n = value.subtract(1, 'month'); onChange(n); setMonth(n); }}>‹</Button>
                <strong>{value.toDate().toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'long', year: 'numeric' })}</strong>
                <Button type="text" aria-label="Next month" onClick={() => { const n = value.add(1, 'month'); onChange(n); setMonth(n); }}>›</Button>
              </div>
            )}
            disabledDate={(d) => d.isBefore(dayjs(), 'day') || d.isAfter(dayjs().add(page.window_days, 'day'), 'day') || (!slots.isPending && !daySet.has(d.format('YYYY-MM-DD')))}
            onSelect={(d, i) => { if (i.source === 'date' && daySet.has(d.format('YYYY-MM-DD'))) setDay(d.format('YYYY-MM-DD')); }}
            fullCellRender={(d, i) => (i.type === 'date' ? <div className={cx('calp-day', daySet.has(d.format('YYYY-MM-DD')) && 'has-times', day === d.format('YYYY-MM-DD') && 'is-picked')}>{d.date()}</div> : i.originNode)}
            className="calp-calendar"
          />
          <div className="calp-times" aria-live="polite">
            {slots.isPending ? <Skeleton active /> : slots.error ? <Alert type="error" showIcon title={t.other} /> : !day ? (
              <Typography.Text type="secondary">{daySet.size ? t.chooseDot : t.noTimes(month.toDate().toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'long' }))}</Typography.Text>
            ) : (
              <>
                <Typography.Text strong>{dayLabel(day, lang)}</Typography.Text>
                <div className="calp-time-list">{dayTimes.map((s) => <Button key={s.start} className="calp-time" onClick={() => setSlot(s)}>{timeText(s.start)}</Button>)}</div>
              </>
            )}
          </div>
        </div>
        <Select showSearch={{ optionFilterProp: 'label' }} value={tz} onChange={setTz} options={zoneOptions()} className="calp-zone" aria-label={t.zone} prefix={<GlobalOutlined />} />
        {daySet.size === 0 && !slots.isPending && <Button className="ss-gap-top" onClick={() => setMonth(month.add(1, 'month'))}>{t.nextMonth}</Button>}
        <Typography.Text type="secondary" className="calp-foot">{t.shownIn(zoneCity(tz))}</Typography.Text>
      </div>
    );
  } else {
    main = (
      <div className="calp-form">
        <div className="calp-pick-head"><Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setSlot(null)} aria-label={t.back} /><Typography.Title level={4} className="calp-pick-title">{t.details}</Typography.Title></div>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical" requiredMark="optional" onFinish={(v) => void submit(v)} initialValues={{ ok_text: false }}>
          {who}
          {page.ask_date_of_birth && <Form.Item name="date_of_birth" label={t.dob}><Input type="date" max={dayjs().format('YYYY-MM-DD')} autoComplete="bday" /></Form.Item>}
          {page.ask_medi_cal_id && <Form.Item name="cin" label={t.cin} extra={t.cinHelp} rules={[{ pattern: /^\d{8}[A-Za-z]$/, message: t.badCin }]}><Input maxLength={9} className="calp-cin" /></Form.Item>}
          {page.ask_health_plan && <Form.Item name="health_plan" label={t.plan}><Input maxLength={120} /></Form.Item>}
          {later.map((q) => <QuestionField key={q.key} q={q} label={qLabel(q)} needed={t.answer} />)}
          {page.offer_text_consent !== false && <Form.Item name="ok_text" valuePropName="checked"><Checkbox>{t.okText}</Checkbox></Form.Item>}
          <Form.Item name="website" className="calp-hp" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
          <Typography.Paragraph type="secondary" className="calp-note">{page.privacy_note || t.noHealth}</Typography.Paragraph>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{page.mode === 'request' ? t.send : t.book}</Button>
        </Form>
      </div>
    );
  }

  return (
    <ConfigProvider theme={buildTheme(org.branding?.primaryColor ?? undefined, false, false)}>
      <div className={embedded ? 'calp-shell calp-embedded' : 'calp-shell'} lang={lang}>
        <Card className="calp-card"><div className="calp-layout">{side}<div className="calp-main">{main}</div></div></Card>
      </div>
    </ConfigProvider>
  );
}
