// A public booking page (no sign-in), in English or Spanish and in the visitor's own time zone: pick
// the kind of visit, a day with open times, a time, then a few details. A time another visitor just
// took is refused clearly. The page asks only for what the agency turned on.
import { cameFrom } from '../../../lib/came-from';
import { ArrowLeftOutlined, CalendarOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, ConfigProvider, Form, Input, Result, Select, Skeleton, Typography } from 'antd';
import esES from 'antd/locale/es_ES';
import { useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { API_URL } from '../../../config';
import { SlotPicker } from '../../../platform/SlotPicker';
import { slotWords } from '../../../platform/slot-words';
import { formatPhone } from '../../../lib/format';
import { api as call, ApiError } from '../../../lib/api';
import { BirthDate } from '../../../platform/BirthDate';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import { browserZone, clock, minuteOf, zoneName, zoneOptions } from '../time';
import type { SpanishWords } from '../BookingSpanish';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { useSpanish } from '../../../lib/spanish';

type Lang = 'en' | 'es';
interface Question { key: string; label: string; type: string; required: boolean; options?: string[]; before?: boolean }
interface PageInfo {
  agency: { name: string; phone?: string | null; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null };
  page: {
    title: string; description: string | null; mode: 'instant' | 'request'; time_zone: string; questions: Question[]; window_days: number; allow_reschedule: boolean; allow_cancel: boolean;
    cancel_cutoff_hours: number; location_type: string | null; staff: string[]; personal_link: boolean; languages?: string[] | null;
    translations?: { es?: SpanishWords } | null;
    ask_date_of_birth?: boolean; ask_medi_cal_id?: boolean; ask_health_plan?: boolean; require_phone?: boolean; verify_contact?: boolean; offer_text_consent?: boolean; screening?: boolean; ask_organization?: boolean; privacy_note?: string | null;
  };
  appointment_types: Array<{ id: string; name: string; description: string | null; color: string | null; duration_minutes: number; modalities: string[] | null }>;
}
interface Slots { time_zone: string; duration_minutes: number; slots: Array<{ start: string; end: string }>; days: string[] }
interface Booked { status: 'scheduled' | 'requested'; start: string; end: string; time_zone: string; appointment_type: string; confirmation_message: string | null; manage_url: string; ics_url: string; intake_form: string | null; forms: Array<{ title: string; url: string | null }> }

const W = {
  en: {
    codeTitle: 'Enter your code', codeSent: (to: string) => `We sent a 6-digit code to ${to}.`, codeAgain: 'Send a new code',
    notAvailable: 'This booking page is not available', notAvailableSub: 'It may have been turned off. Please contact the organization directly.', linkUsed: 'This personal link was already used or has expired.',
    minutes: 'minutes', video: 'Video visit', withUs: (n: number) => `${n} minutes with a member of our team`, held: 'Your time is held until staff confirm it.', what: 'What would you like to book?', nothing: 'Nothing can be booked online right now.', callUs: 'To make an appointment, call us at',
    details: 'Your details', first: 'First name', last: 'Last name', email: 'Email', phone: 'Mobile phone', phoneCall: 'Phone number for callbacks', dob: 'Date of birth', cin: 'Medi-Cal ID (CIN)', cinHelp: 'On your Medi-Cal card: 8 numbers and a letter.', plan: 'Health plan',
    okText: 'You may text me about this appointment. Message and data rates may apply. Reply STOP to stop.', noHealth: 'Do not include health details here. Your contact details are used only for this appointment.',
    book: 'Book', send: 'Send request', requestSent: 'Request sent', booked: 'You are booked', willConfirm: 'Staff will confirm your time soon.', confirmation: 'A confirmation is on its way.', fillBefore: 'Please fill in before your visit:', sentLater: 'we will send it to you',
    addCal: 'Add to my calendar', change: 'Change or cancel', needFirst: 'First name is required.', needLast: 'Last name is required.', badEmail: 'Enter a valid email address.', needContact: 'Enter an email or a phone number.', needOrganization: 'Organization is required.', badPhone: 'Enter a 10-digit phone number.', oneContact: 'Enter an email, a mobile phone, or both.', needPhone: 'Enter a phone number for callbacks.', answer: 'Answer is required.', badCin: 'Enter 8 numbers followed by a letter.', other: 'Something went wrong. Please try again.', zone: 'Time zone', back: 'Back', organization: 'Organization', next: 'Continue', start: 'A few questions first', contactTitle: 'How can we reach you?', sendContact: 'Send', sent: 'Message sent', sentSub: 'Thank you for contacting us. We will be in touch.', okContact: 'You may text me. Message and data rates may apply. Reply STOP to stop.',
  },
  es: {
    codeTitle: 'Escriba su código', codeSent: (to: string) => `Enviamos un código de 6 dígitos a ${to}.`, codeAgain: 'Enviar otro código',
    notAvailable: 'Esta página de citas no está disponible', notAvailableSub: 'Puede que se haya desactivado. Comuníquese directamente con la organización.', linkUsed: 'Este enlace personal ya se usó o venció.',
    minutes: 'minutos', video: 'Visita por video', withUs: (n: number) => `${n} minutos con alguien de nuestro equipo`, held: 'Su horario queda reservado hasta que el personal lo confirme.', what: '¿Qué desea programar?', nothing: 'Por ahora no se pueden hacer citas en línea.', callUs: 'Para hacer una cita, llámenos al',
    details: 'Sus datos', first: 'Nombre', last: 'Apellido', email: 'Correo electrónico', phone: 'Teléfono celular', phoneCall: 'Teléfono para devolverle la llamada', dob: 'Fecha de nacimiento', cin: 'Número de Medi-Cal (CIN)', cinHelp: 'En su tarjeta de Medi-Cal: 8 números y una letra.', plan: 'Plan de salud',
    okText: 'Pueden enviarme mensajes de texto sobre esta cita. Pueden aplicarse tarifas de mensajes y datos. Responda STOP para dejar de recibirlos.', noHealth: 'No incluya información de salud aquí. Sus datos de contacto se usan solo para esta cita.',
    book: 'Programar', send: 'Enviar solicitud', requestSent: 'Solicitud enviada', booked: 'Su cita está programada', willConfirm: 'El personal confirmará su hora pronto.', confirmation: 'Le enviaremos una confirmación.', fillBefore: 'Complete antes de su cita:', sentLater: 'se lo enviaremos',
    addCal: 'Agregar a mi calendario', change: 'Cambiar o cancelar', needFirst: 'El nombre es obligatorio.', needLast: 'El apellido es obligatorio.', badEmail: 'Escriba un correo electrónico válido.', needContact: 'Escriba un correo o un teléfono.', needOrganization: 'La organización es obligatoria.', badPhone: 'Escriba un teléfono de 10 dígitos.', oneContact: 'Escriba un correo, un teléfono celular o ambos.', needPhone: 'Escriba un teléfono para devolverle la llamada.', answer: 'La respuesta es obligatoria.', badCin: 'Escriba 8 números seguidos de una letra.', other: 'Algo salió mal. Inténtelo de nuevo.', zone: 'Zona horaria', back: 'Atrás', organization: 'Organización', next: 'Continuar', start: 'Primero, unas preguntas', contactTitle: '¿Cómo podemos comunicarnos con usted?', sendContact: 'Enviar', sent: 'Mensaje enviado', sentSub: 'Gracias por escribirnos. Nos comunicaremos con usted.', okContact: 'Pueden enviarme mensajes de texto. Pueden aplicarse tarifas de mensajes y datos. Responda STOP para dejar de recibirlos.',
  },
};

const longDate = (iso: string, tz: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso)).replace(/^(\p{L}+), /u, lang === 'es' ? '$1 ' : '$1, ');

/** One question the agency added, before the times or with the visitor's details. */
function QuestionField({ q, label, needed, words }: { q: Question; label: string; needed: string; /** The choices in Spanish. The English one is what is sent. */ words?: Record<string, string> }) {
  const options = (q.options ?? []).map((o) => ({ value: o, label: words?.[o] || o }));
  return (
    <Form.Item name={q.key} label={q.type === 'checkbox' ? undefined : label} valuePropName={q.type === 'checkbox' ? 'checked' : 'value'} rules={q.required ? [{ required: true, message: needed }, ...(q.type === 'checkbox' ? [{ validator: (_: unknown, v: unknown) => (v ? Promise.resolve() : Promise.reject(new Error(needed))) }] : [])] : []}>
      {q.type === 'textarea' ? <Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /> : q.type === 'dropdown' ? <Select options={options} />
        : q.type === 'multiselect' ? <Select mode="multiple" options={options} showSearch={{ optionFilterProp: 'label' }} /> : q.type === 'checkbox' ? <Checkbox>{label}</Checkbox> : <Input maxLength={300} inputMode={q.type === 'phone' ? 'tel' : undefined} />}
    </Form.Item>
  );
}

/** Where the visitor came from: the utm_ values in the address the link was opened with. */
const campaignFrom = (params: URLSearchParams) => Object.fromEntries([...['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].map((k) => [k, params.get(k)] as const), ['referrer', cameFrom()] as const].filter((x): x is [string, string] => Boolean(x[1])).map(([k, v]) => [k, v.slice(0, 100)]));

/** The page is opened at its own address, or drawn by the public site with the agency and page given to it. */
export function BookingPublicPage({ page: fixed }: { page?: { agency: string; slug: string } } = {}) {
  const route = useParams();
  const agency = fixed?.agency ?? route.agency; const slug = fixed?.slug ?? route.slug;
  const [params] = useSearchParams(); const client = useQueryClient();
  const embedded = params.get('embed') === '1';
  const link = params.get('link') ?? undefined;
  const base = `/api/public/booking/${agency}/${slug}`;
  const info = useQuery({ queryKey: ['public-booking', agency, slug, link], queryFn: () => api<PageInfo>(`${base}${link ? `?link=${encodeURIComponent(link)}` : ''}`), retry: false });
  const offered = (info.data?.page.languages ?? []).filter((l): l is Lang => l === 'en' || l === 'es');
  const [wanted, setLang] = useState<Lang>(() => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const lang = useSpanish('booking', wanted);
  const t = W[lang];
  const api = <T,>(path: string, init?: { json?: unknown }) => call<T>(path, { ...init, headers: { 'x-language': lang } });
  const [loadedAt] = useState(() => Date.now());
  const started = useRef(loadedAt);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [tz, setTz] = useState(browserZone());
  const [slot, setSlot] = useState<{ start: string; end: string } | null>(null);
  const [step, setStep] = useState<'time' | 'details'>('time');
  const dark = useDark();
  const [booked, setBooked] = useState<Booked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<{ values: Record<string, unknown>; sentTo: string } | null>(null);
  const [code, setCode] = useState('');
  const [screened, setScreened] = useState<{ to: 'times' | 'contact'; ids: string[]; answers: Record<string, unknown> } | null>(null);
  const [sent, setSent] = useState<{ message: string | null } | null>(null);
  const types = (info.data?.appointment_types ?? []).filter((x) => !screened || screened.ids.includes(x.id));
  const chosenType = typeId ?? (types.length === 1 ? types[0]!.id : null);
  const type = types.find((x) => x.id === chosenType);

  if (info.isPending) return <div className="calb"><Skeleton active /></div>;
  if (info.error || !info.data) return <div className="calb"><Result status="warning" title={t.notAvailable} subTitle={info.error instanceof ApiError && info.error.status === 410 ? t.linkUsed : t.notAvailableSub} /></div>;
  const { agency: org, page } = info.data;
  const first = page.screening ? page.questions.filter((q) => q.before) : [];
  const later = page.questions.filter((q) => !first.includes(q));
  const asking = first.length > 0 && !screened;
  const tr = lang === 'es' ? page.translations?.es : undefined;
  const title = tr?.title || page.title;
  const description = tr?.description || page.description;
  const privacy = tr?.privacy_note || (lang === 'es' && !page.privacy_note ? t.noHealth : page.privacy_note || t.noHealth); const typeName = (x: { id: string; name: string }) => tr?.types?.[x.id] || x.name;
  const qLabel = (q: Question) => tr?.questions?.[q.key] || q.label;
  const timeText = (iso: string) => clock(minuteOf(iso, tz), '12h');

  const restart = () => { setSlot(null); setStep('time'); setProblem(null); };
  const screen = async (answers: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      const go = await api<{ to: 'times' | 'contact'; appointment_type_ids: string[] }>(`${base}/screen`, { json: { answers } });
      setScreened({ to: go.to, ids: go.appointment_type_ids, answers }); setTypeId(null); restart();
    } catch (e) { setProblem(e instanceof ApiError ? e.message : t.other); } finally { setBusy(false); }
  };
  const sendContact = async ({ ok_text, website, ...who }: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { setSent(await api(`${base}/contact`, { json: { ...who, answers: screened?.answers ?? {}, language: lang, website: website ?? '', ok_text: ok_text === true, elapsed_ms: Date.now() - started.current, campaign: campaignFrom(params) } })); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : t.other); } finally { setBusy(false); }
  };
  const submit = async (values: Record<string, unknown>, given?: string) => {
    if (!slot || !chosenType) return;
    setBusy(true); setProblem(null);
    if (page.verify_contact && !given) {
      try { const r = await api<{ sent_to: string }>(`${base}/code`, { json: { email: values.email || undefined, phone: values.phone || undefined, ok_text: values.ok_text === true, language: lang, website: values.website ?? '' } }); setCheck({ values, sentTo: r.sent_to }); setCode(''); }
      catch (e) { setProblem(e instanceof ApiError ? e.message : t.other); } finally { setBusy(false); }
      return;
    }
    const { first_name, last_name, email, phone, website, date_of_birth, cin, health_plan, ok_text, organization, ...answers } = values;
    try {
      setBooked(await api<Booked>(`${base}/book`, { json: {
        appointment_type_id: chosenType, start: slot.start, first_name, last_name, email: email || undefined, phone: phone || undefined, organization: organization || undefined, answers: { ...screened?.answers, ...answers }, campaign: campaignFrom(params), time_zone: tz, language: lang, link, website: website ?? '',
        date_of_birth: date_of_birth || undefined, cin: cin ? String(cin).toUpperCase() : undefined, health_plan: health_plan || undefined, ok_text: ok_text === true, elapsed_ms: Date.now() - started.current, ...(given ? { code: given } : {}),
      } }));
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : t.other);
      if (e instanceof ApiError && e.status === 409) { setSlot(null); setStep('time'); void client.invalidateQueries({ queryKey: ['public-slots', base] }); }
    } finally { setBusy(false); }
  };
  const when = (s: { start: string; end: string }) => `${longDate(s.start, tz, lang)}, ${timeText(s.start)} – ${timeText(s.end)}`;

  const facts = type ? (fixed ? t.withUs(type.duration_minutes) : [`${type.duration_minutes} ${t.minutes}`, page.location_type === 'telehealth' ? t.video : null].filter(Boolean).join(' · ')) : null;
  const chosen = slot && slotWords(slot, tz, lang, '12h');
  const back = step === 'details' && slot && !booked ? () => { if (check) { setCheck(null); setProblem(null); return; } setStep('time'); setProblem(null); }
    : booked || sent || asking ? null : chosenType && types.length > 1 ? () => { setTypeId(null); restart(); } : screened ? () => { setScreened(null); setTypeId(null); restart(); } : null;
  const intro = (
    <div className="calb-intro">
      {back && <Button type="text" icon={<ArrowLeftOutlined />} className="calb-back" onClick={back}>{t.back}</Button>}
      <h1>{title}</h1>
      {facts && <p className="calb-facts">{facts}</p>}
      {description && !(fixed && facts) && <p className="l-preline">{description}</p>}
      {page.mode === 'request' && !booked && <p className="l-preline">{t.held}</p>}
      {chosen && step === 'details' && !booked && <p className="calb-when l-cut l-tiny"><strong>{chosen.time}</strong><span>{chosen.day}</span><span>{zoneName(tz, lang)}</span></p>}
    </div>
  );

  const who = (
    <>
      <div className="calp-name">
        <Form.Item name="first_name" label={t.first} rules={[{ required: true, message: t.needFirst }]}><Input maxLength={80} autoComplete="given-name" /></Form.Item>
        <Form.Item name="last_name" label={t.last} rules={[{ required: true, message: t.needLast }]}><Input maxLength={80} autoComplete="family-name" /></Form.Item>
      </div>
      {page.require_phone ? (
        <>
          <Form.Item name="phone" label={t.phoneCall} rules={[{ required: true, message: t.needPhone }, { pattern: /(\D*\d){10}/, message: t.needPhone }]}><Input maxLength={30} autoComplete="tel" inputMode="tel" /></Form.Item>
          <Form.Item name="email" label={t.email} rules={[{ type: 'email', message: t.badEmail }]}><Input maxLength={200} autoComplete="email" inputMode="email" /></Form.Item>
        </>
      ) : (
        <>
          <Form.Item name="email" label={t.email} extra={t.oneContact} rules={[{ type: 'email', message: t.badEmail }, ({ getFieldValue }) => ({ validator: (_, v) => (v || getFieldValue('phone') ? Promise.resolve() : Promise.reject(new Error(t.needContact))) })]}><Input maxLength={200} autoComplete="email" inputMode="email" /></Form.Item>
          <Form.Item name="phone" label={t.phone} dependencies={['email']} rules={[{ validator: (_, v?: string) => { const digits = (v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return !v?.trim() || digits.length === 10 ? Promise.resolve() : Promise.reject(new Error(t.badPhone)); } }]}><Input maxLength={30} autoComplete="tel" inputMode="tel" /></Form.Item>
        </>
      )}
      {page.ask_organization && <Form.Item name="organization" label={t.organization} rules={[{ required: screened?.to !== 'contact', message: t.needOrganization }]}><Input maxLength={200} autoComplete="organization" /></Form.Item>}
    </>
  );

  let main;
  if (booked) {
    main = (
      <Result
        status="success" title={booked.status === 'requested' ? t.requestSent : t.booked}
        subTitle={<span>{booked.appointment_type} · {when({ start: booked.start, end: booked.end })}<br />{booked.confirmation_message ?? (booked.status === 'requested' ? t.willConfirm : t.confirmation)}</span>}
        extra={[
          <Button key="ics" href={booked.ics_url.startsWith('http') ? booked.ics_url : `${API_URL}${booked.ics_url}`} icon={<CalendarOutlined />}>{t.addCal}</Button>,
          <Button key="manage" type="link" href={booked.manage_url}>{t.change}</Button>,
        ]}
      >
        {booked.forms.length > 0 && (
          <>
            <p><strong>{t.fillBefore}</strong></p>
            <ul>{booked.forms.map((f) => <li key={f.title}>{f.url ? <a href={f.url} target="_blank" rel="noreferrer">{f.title}</a> : `${f.title} (${t.sentLater})`}</li>)}</ul>
          </>
        )}
      </Result>
    );
  } else if (sent) {
    main = <Result status="success" title={t.sent} subTitle={sent.message ?? t.sentSub} />;
  } else if (asking) {
    main = (
      <div className="calp-form">
        <h2>{t.start}</h2>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form key="screen" layout="vertical" requiredMark="optional" onFinish={(v) => void screen(v)}>
          {first.map((q) => <QuestionField key={q.key} q={q} label={qLabel(q)} needed={t.answer} words={tr?.options?.[q.key]} />)}
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{t.next}</Button>
        </Form>
      </div>
    );
  } else if (screened?.to === 'contact') {
    main = (
      <div className="calp-form">
        <h2>{t.contactTitle}</h2>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form key="contact" layout="vertical" requiredMark="optional" onFinish={(v) => void sendContact(v)} initialValues={{ ok_text: false }}>
          {who}
          {page.offer_text_consent !== false && <Form.Item name="ok_text" valuePropName="checked"><Checkbox>{t.okContact}</Checkbox></Form.Item>}
          <Form.Item name="website" className="calp-hp" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
          <Typography.Paragraph type="secondary" className="calp-note">{privacy}</Typography.Paragraph>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{t.sendContact}</Button>
        </Form>
      </div>
    );
  } else if (!chosenType) {
    main = (
      <div className="l-grid l-g10">
        <h2>{t.what}</h2>
        {types.map((x) => (
          <button type="button" key={x.id} className="calp-type" onClick={() => { setTypeId(x.id); restart(); }}>
            <strong>{typeName(x)}</strong><span className="l-quiet l-small">{x.duration_minutes} {t.minutes}</span>
            {x.description && <span className="l-quiet l-small">{tr?.type_descriptions?.[x.id] || x.description}</span>}
          </button>
        ))}
        {types.length === 0 && <Typography.Text type="secondary">{t.nothing}{org.phone ? <> {t.callUs} <a href={`tel:${org.phone}`}>{formatPhone(org.phone)}</a>.</> : null}</Typography.Text>}
      </div>
    );
  } else if (!slot || step === 'time') {
    main = null;
  } else if (check) {
    main = (
      <div className="calp-form">
        <h2>{t.codeTitle}</h2>
        <p>{t.codeSent(check.sentTo)}</p>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Input.OTP length={6} size="large" value={code} onChange={setCode} aria-label={t.codeTitle} />
        <div className="calp-code"><Button type="primary" size="large" disabled={code.length !== 6} loading={busy} onClick={() => void submit(check.values, code)}>{page.mode === 'request' ? t.send : t.book}</Button><Button size="large" type="link" disabled={busy} onClick={() => void submit(check.values)}>{t.codeAgain}</Button></div>
      </div>
    );
  } else {
    main = (
      <div className="calp-form">
        <h2>{t.details}</h2>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical" requiredMark="optional" onFinish={(v) => void submit(v)} initialValues={{ ok_text: false }}>
          {who}
          {page.ask_date_of_birth && <Form.Item name="date_of_birth" label={t.dob}><BirthDate lang={lang} /></Form.Item>}
          {page.ask_medi_cal_id && <Form.Item name="cin" label={t.cin} extra={t.cinHelp} rules={[{ pattern: /^\d{8}[A-Za-z]$/, message: t.badCin }]}><Input maxLength={9} className="calp-cin" /></Form.Item>}
          {page.ask_health_plan && <Form.Item name="health_plan" label={t.plan}><Input maxLength={120} /></Form.Item>}
          {later.map((q) => <QuestionField key={q.key} q={q} label={qLabel(q)} needed={t.answer} words={tr?.options?.[q.key]} />)}
          {page.offer_text_consent !== false && <Form.Item name="ok_text" valuePropName="checked"><Checkbox>{t.okText}</Checkbox></Form.Item>}
          <Form.Item name="website" className="calp-hp" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
          <Typography.Paragraph type="secondary" className="calp-note">{privacy}</Typography.Paragraph>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>{page.mode === 'request' ? t.send : t.book}</Button>
        </Form>
      </div>
    );
  }

  const zone = !main && <Select variant="borderless" showSearch={{ optionFilterProp: 'label' }} value={tz} onChange={setTz} options={zoneOptions(lang)} labelRender={(o) => zoneName(String(o.value), lang)} popupMatchSelectWidth={false} placement="bottomRight" className="calb-zone" aria-label={t.zone} />;
  const language = offered.length > 1 && <LanguageSwitch lang={lang} setLang={setLang} />;
  return (
    <ConfigProvider theme={buildTheme(org.branding?.primaryColor ?? undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame agency={org} own={Boolean(fixed)} embedded={embedded} sheet={!fixed} lang={lang} tools={zone || language ? <>{language}{zone}</> : null}>
        {main ? (booked || sent ? main : <div className="calb-two">{intro}<div>{main}</div></div>) : (
          <>
            {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
            <SlotPicker key={`${chosenType}:${tz}`} queryKey={['public-slots', base, chosenType, link]} tz={tz} lang={lang} windowDays={page.window_days} picked={slot} onPick={(s) => { setSlot(s); setProblem(null); }} header={intro}
              load={async (from, to) => (await api<Slots>(`${base}/slots?type=${chosenType}&from=${from}&to=${to}${link ? `&link=${encodeURIComponent(link)}` : ''}`)).slots}
              action={<Button type="primary" size="large" className="sp-go" disabled={!slot} onClick={() => setStep('details')}>{t.next}</Button>} />
          </>
        )}
      </PublicFrame>
    </ConfigProvider>
  );
}
