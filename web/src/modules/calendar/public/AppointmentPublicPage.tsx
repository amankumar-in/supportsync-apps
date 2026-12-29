// A member's own appointment link (from a reminder text or email): see the time, confirm, cancel, or
// move it when the agency allows. No sign-in, and no details beyond what the member needs.
import { CheckCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Input, Modal, Result, Skeleton, Tag, Typography } from 'antd';
import esES from 'antd/locale/es_ES';
import { useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { api as call, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import { formatPhone } from '../../../lib/format';
import { browserZone, dayOf, zoneName } from '../time';
import { longDay, slotWords } from '../../../platform/slot-words';
import { SlotPicker, type Slot } from '../../../platform/SlotPicker';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { useSpanish } from '../../../lib/spanish';
import { Ways } from '../../../ui/Actions';
import { Icon } from '../../../ui/Icon';

interface Appt { /** Set for a time booked with SupportSync itself, which the page calls a demo (or a call) and says with whom. */ demo?: { call: boolean; host: string | null } | null; language: 'en' | 'es'; agency: { name: string; phone: string | null; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; status: string; proposed?: boolean; start: string; end: string; time_zone: string; location_type: string | null; video_url?: string | null; place?: string | null; staff_name?: string | null; confirmed: boolean; can_confirm: boolean; can_cancel: boolean; can_reschedule: boolean; late_cancel_hours: number; /** Free language help, in the agency's own words. */ language_help?: string | null }

const W = {
  en: { gone: 'This link is not available', goneSub: 'It may have expired. Please call the agency.', wrong: 'Something went wrong. Please try again.', directions: 'Directions', video: 'Video visit', join: 'Join the video visit', phone: 'Phone call', changeTitle: 'Change your appointment', current: 'Current time', keepTime: 'Keep current time', change: 'Change time', title: 'Your appointment', cancelled: 'Canceled', confirmed: 'Confirmed', waiting: 'Waiting for our confirmation', byUs: 'Confirmed by us', tellUs: 'Please tell us if you will be there.', community: 'In the community', atHome: 'At your home', questions: 'Questions? Call', withName: 'With', yes: 'I’ll be there', cancel: 'Cancel appointment', add: 'Add to my calendar', call: 'To change this appointment, please call', agency: 'the agency', sure: 'Cancel this appointment?', keep: 'Keep appointment', late: (h: number) => `Canceling less than ${h} hours before may count as a late cancellation.`, reason: 'Reason', offered: 'We can offer you this time', accept: 'Accept', decline: 'Decline', declined: 'You declined this time. We will contact you about another one.' },
  es: { gone: 'Este enlace no está disponible', goneSub: 'Puede que haya vencido. Llame a la agencia.', wrong: 'Algo salió mal. Inténtelo de nuevo.', directions: 'Cómo llegar', video: 'Visita por video', join: 'Entrar a la visita por video', phone: 'Llamada telefónica', changeTitle: 'Cambie su cita', current: 'Hora actual', keepTime: 'Dejar la hora actual', change: 'Cambiar la hora', title: 'Su cita', cancelled: 'Cancelada', confirmed: 'Confirmada', waiting: 'Esperando nuestra confirmación', byUs: 'Confirmada por nosotros', tellUs: 'Díganos si va a asistir.', community: 'En la comunidad', atHome: 'En su casa', questions: '¿Preguntas? Llame al', withName: 'Con', yes: 'Ahí estaré', cancel: 'Cancelar la cita', add: 'Agregar a mi calendario', call: 'Para cambiar esta cita, llame al', agency: 'la agencia', sure: '¿Cancelar esta cita?', keep: 'Conservar la cita', late: (h: number) => `Si cancela con menos de ${h} horas de anticipación, puede contar como cancelación tardía.`, reason: 'Motivo', offered: 'Podemos ofrecerle este horario', accept: 'Aceptar', decline: 'Rechazar', declined: 'Usted rechazó este horario. Nos comunicaremos con usted para ofrecerle otro.' },
};

/** The words that name the appointment, for a demo and for a call with SupportSync. */
const DEMO = {
  en: {
    demo: { title: 'Your demo', with: 'With', video: 'Video demo', join: 'Join the video demo', changeTitle: 'Change your demo', cancel: 'Cancel demo', call: 'To change this demo, please call', sure: 'Cancel this demo?', keep: 'Keep demo' },
    call: { title: 'Your call', with: 'With', video: 'Video call', join: 'Join the video call', changeTitle: 'Change your call', cancel: 'Cancel call', call: 'To change this call, please call', sure: 'Cancel this call?', keep: 'Keep call' },
  },
  es: {
    demo: { title: 'Su demostración', with: 'Con', video: 'Demostración por video', join: 'Entrar a la demostración por video', changeTitle: 'Cambie su demostración', cancel: 'Cancelar la demostración', call: 'Para cambiar esta demostración, llame a', sure: '¿Cancelar esta demostración?', keep: 'Conservar la demostración' },
    call: { title: 'Su llamada', with: 'Con', video: 'Llamada por video', join: 'Entrar a la llamada por video', changeTitle: 'Cambie su llamada', cancel: 'Cancelar la llamada', call: 'Para cambiar esta llamada, llame a', sure: '¿Cancelar esta llamada?', keep: 'Conservar la llamada' },
  },
};

export function AppointmentPublicPage() {
  const { token } = useParams();
  const base = `/api/public/appointment/${token}`;
  const [picked, setPicked] = useState<'en' | 'es' | null>(null);
  const q = useQuery({ queryKey: ['public-appt', token], queryFn: () => call<Appt>(base), retry: false });
  const [data, setData] = useState<Appt | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [moving, setMoving] = useState(false); const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const tz = browserZone(); const dark = useDark();
  const a = data ?? q.data;
  const lang = useSpanish<'en' | 'es'>('booking', picked ?? a?.language ?? (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const named = a?.demo ? DEMO[lang][a.demo.call ? 'call' : 'demo'] : null; const t = { ...W[lang], ...named };
  const api = <T,>(path: string, init?: { json?: unknown }) => call<T>(path, { ...init, headers: { 'x-language': lang } });
  const [to, setTo] = useState<Slot | null>(null);
  if (q.isPending) return <div className="calb"><Skeleton active /></div>;
  if (q.error || !a) return <div className="calb"><Result status="warning" title={t.gone} subTitle={t.goneSub} /></div>;
  const act = async (path: string, body?: unknown) => { setBusy(true); setProblem(null); try { setData(await api<Appt>(`${base}/${path}`, { json: body ?? {} })); return true; } catch (e) { setProblem(e instanceof ApiError ? e.message : t.wrong); return false; } finally { setBusy(false); } };
  const cancelled = a.status.startsWith('cancelled');
  const { time } = slotWords(a, tz, lang, '12h'); const day = longDay(dayOf(a.start, tz), lang);
  const how = a.location_type === 'telehealth' ? t.video : a.location_type === 'phone' ? t.phone : a.location_type === 'community' && !a.place ? t.community : a.location_type === 'member_home' && !a.place ? t.atHome : null;
  return (
    <ConfigProvider theme={buildTheme(a.agency.branding?.primaryColor ?? undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame agency={a.agency} lang={lang} sheet={moving ? true : 'narrow'} tools={<><LanguageSwitch lang={lang} setLang={setPicked} />{moving && <span className="calb-zone-text l-cut">{zoneName(tz, lang)}</span>}</>}>
        {moving ? (
          <>
            {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
            <SlotPicker queryKey={['public-appt-slots', token]} tz={tz} lang={lang} picked={to} onPick={setTo} disabled={busy} load={async (from, until) => (await api<{ slots: Slot[] }>(`${base}/slots?from=${from}&to=${until}`)).slots}
              header={<div className="calb-intro"><h1>{t.changeTitle}</h1><p className="calb-when l-cut l-tiny"><span>{t.current}</span><strong>{time}</strong><span>{day}</span></p></div>}
              action={<><Button size="large" disabled={busy} onClick={() => { setMoving(false); setProblem(null); }}>{t.keepTime}</Button><Button type="primary" size="large" disabled={!to} loading={busy} onClick={() => void act('reschedule', { start: to!.start }).then((ok) => { if (ok) setMoving(false); else setTo(null); })}>{t.change}</Button></>} />
          </>
        ) : (
        <div className="calb-intro">
          <h1>{a.proposed ? t.offered : t.title}</h1>
          {(refused || cancelled || a.confirmed || a.status === 'requested' || a.status === 'scheduled') && !a.proposed && <div className="ss-gap-top">{refused ? <Typography.Paragraph>{t.declined}</Typography.Paragraph> : cancelled ? <Tag color="red">{t.cancelled}</Tag> : a.confirmed ? <Tag color="green" icon={<CheckCircleOutlined />}>{t.confirmed}</Tag> : a.status === 'requested' ? <Tag>{t.waiting}</Tag> : <Tag color="green">{t.byUs}</Tag>}</div>}
          {refused && a.proposed && <Typography.Paragraph className="ss-gap-top">{t.declined}</Typography.Paragraph>}
          <ul className="calp-facts l-list">
            <li><Icon name="calendar" size={20} /><span><strong>{day}</strong><small>{time}, {zoneName(tz, lang)}</small></span></li>
            {(how || a.place) && <li><Icon name={a.location_type === 'telehealth' ? 'video' : a.location_type === 'phone' ? 'phone' : a.location_type === 'member_home' ? 'visit' : 'place'} size={20} /><span><strong>{how ?? a.place}</strong>{a.place && <small>{how ? `${a.place} · ` : ''}<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.place)}`} target="_blank" rel="noopener noreferrer">{t.directions}</a></small>}</span></li>}
            {(named && a.demo?.host ? a.demo.host : a.staff_name) && <li><Icon name="person" size={20} /><span><strong>{named && a.demo?.host ? `${named.with} ${a.demo.host}` : `${t.withName} ${a.staff_name}`}</strong></span></li>}
          </ul>
          {a.can_confirm && !a.confirmed && <Typography.Paragraph className="ss-gap-top">{t.tellUs}</Typography.Paragraph>}
          {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
          {a.proposed && !refused && <div className="calp-actions"><Button type="primary" size="large" block loading={busy} onClick={() => void act('accept')}>{t.accept}</Button><Button size="large" block loading={busy} onClick={() => void act('decline').then((ok) => setRefused(ok))}>{t.decline}</Button></div>}
          {!cancelled && !a.proposed && (
            <>
              <div className="calp-actions">
                {a.can_confirm && !a.confirmed && <Button type="primary" size="large" block loading={busy} onClick={() => void act('confirm')}>{t.yes}</Button>}
                {a.video_url && <Button type={a.can_confirm && !a.confirmed ? 'default' : 'primary'} size="large" block href={a.video_url} target="_blank" rel="noopener noreferrer">{t.join}</Button>}
              </div>
              <Ways label={t.title} items={[
                { key: 'add', label: t.add, icon: 'calendar', run: () => window.location.assign(`${API_URL}${base}/ics`) },
                ...(a.can_reschedule ? [{ key: 'move', label: t.change, icon: 'history' as const, run: () => { setMoving(true); setTo(null); } }] : []),
                ...(a.can_cancel ? [{ key: 'cancel', label: t.cancel, icon: 'close' as const, danger: true, run: () => setCancelOpen(true) }] : []),
              ]} />
            </>
          )}
          {a.can_cancel && !cancelled && !a.proposed && a.agency.phone && <Typography.Paragraph type="secondary" className="calp-note">{t.questions} <a href={`tel:${a.agency.phone}`}>{formatPhone(a.agency.phone)}</a></Typography.Paragraph>}
          {!a.can_cancel && !cancelled && !a.proposed && <Typography.Paragraph type="secondary" className="calp-note">{t.call} {a.agency.phone ? <a href={`tel:${a.agency.phone}`}>{formatPhone(a.agency.phone)}</a> : t.agency}.</Typography.Paragraph>}
          {a.language_help && <Typography.Paragraph type="secondary" className="calp-note l-preline ss-gap-top">{a.language_help}</Typography.Paragraph>}
        </div>
        )}
        <Modal open={cancelOpen} title={t.sure} okText={t.cancel} okButtonProps={{ danger: true, loading: busy }} cancelText={t.keep} onCancel={() => setCancelOpen(false)} onOk={() => { void act('cancel', { reason: reason || undefined }).then(() => setCancelOpen(false)); }}>
          <Typography.Paragraph type="secondary">{t.late(a.late_cancel_hours)}</Typography.Paragraph>
          <Input.TextArea placeholder={t.reason} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} aria-label={t.reason} />
        </Modal>
      </PublicFrame>
    </ConfigProvider>
  );
}
