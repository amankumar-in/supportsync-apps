// An outside guest answers an invitation, from the link in its email: Yes, No or Maybe, a note, another time. No sign-in.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Form, Input, Radio, Skeleton, Tag } from 'antd';
import esES from 'antd/locale/es_ES';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api as call, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { DatePicker } from '../../../platform/pickers';
import { longDay, slotWords } from '../../../platform/slot-words';
import { buildTheme } from '../../../theme';
import { browserZone, dayOf, zoneName } from '../time';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { Icon } from '../../../ui/Icon';
import { Nothing } from '../../../ui/Page';
import { useSpanish } from '../../../lib/spanish';

const W = {
  en: { gone: 'This invitation is not available', goneSub: 'Ask the person who invited you to send it again.', going: 'Are you going?', yes: 'Yes', no: 'No', maybe: 'Maybe', note: 'Note (optional)', other: 'Propose another time (optional)', send: 'Send answer', need: 'Choose an answer.', sent: 'Your answer was sent.', cancelled: 'Canceled', over: 'This has already taken place.', repeats: 'Repeats. Your answer is for every date.', wrong: 'Something went wrong. Please try again.' },
  es: { gone: 'Esta invitación no está disponible', goneSub: 'Pida a quien le invitó que la envíe otra vez.', going: '¿Va a asistir?', yes: 'Sí', no: 'No', maybe: 'Tal vez', note: 'Nota (opcional)', other: 'Proponga otro horario (opcional)', send: 'Enviar respuesta', need: 'Elija una respuesta.', sent: 'Recibimos su respuesta.', cancelled: 'Cancelada', over: 'Ya se realizó.', repeats: 'Se repite. Su respuesta vale para todas las fechas.', wrong: 'Algo salió mal. Inténtelo de nuevo.' },
};
interface Invitation { agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; title: string; start: string; end: string; all_day: boolean; repeats: boolean; cancelled: boolean; over: boolean; response: 'yes' | 'no' | 'maybe' | null; note: string | null; proposed_start: string | null }

export function RsvpPublicPage() {
  const { id, key } = useParams();
  const path = `/api/public/rsvp/${id}/${key}`;
  const dark = useDark(); const tz = browserZone();
  const [wanted, setLang] = useState<'en' | 'es'>(() => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const lang = useSpanish('booking', wanted);
  const t = W[lang];
  const page = useQuery({ queryKey: ['rsvp', id, key], queryFn: () => call<Invitation>(path), retry: false });
  const [sent, setSent] = useState<Invitation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (page.isPending) return <div className="calb"><Skeleton active /></div>;
  const a = sent ?? page.data;
  if (page.error || !a) return <PublicFrame agency={{ name: 'SupportSync' }} own lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />} sheet="narrow"><Nothing sign="link" title={t.gone}>{t.goneSub}</Nothing></PublicFrame>;
  const send = async (v: { response: string; note?: string; proposed?: Dayjs | null }) => {
    setBusy(true); setProblem(null);
    try { setSent(await call<Invitation>(path, { json: { response: v.response, note: v.note?.trim() || null, proposed_start: v.proposed ? v.proposed.toDate().toISOString() : null }, headers: { 'x-language': lang } })); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : t.wrong); } finally { setBusy(false); }
  };
  const when = a.all_day ? longDay(dayOf(a.start, tz), lang) : `${longDay(dayOf(a.start, tz), lang)} · ${slotWords(a, tz, lang, '12h').time}`;
  return (
    <ConfigProvider theme={buildTheme(a.agency.branding?.primaryColor ?? undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame sheet="narrow" agency={a.agency} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
        <div className="calb-checkin">
          <h1>{a.title}</h1>
          <ul className="calp-facts l-list ss-gap-bottom"><li><Icon name="calendar" size={20} /><span><strong>{when}</strong>{!a.all_day && <small>{zoneName(tz, lang)}</small>}{a.repeats && <small>{t.repeats}</small>}</span></li></ul>
          {a.cancelled ? <Tag color="red">{t.cancelled}</Tag> : a.over ? <Alert type="info" title={t.over} /> : (
            <Form layout="vertical" size="large" requiredMark={false} initialValues={{ response: a.response ?? undefined, note: a.note ?? undefined }} onFinish={(v) => void send(v)}>
              {sent && <Alert type="success" showIcon title={t.sent} className="ss-gap-bottom" />}
              {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
              <Form.Item name="response" label={t.going} rules={[{ required: true, message: t.need }]}><Radio.Group optionType="button" options={[{ value: 'yes', label: t.yes }, { value: 'no', label: t.no }, { value: 'maybe', label: t.maybe }]} /></Form.Item>
              <Form.Item name="note" label={t.note}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
              <Form.Item name="proposed" label={t.other}><DatePicker showTime={{ format: 'h:mm A', minuteStep: 5, use12Hours: true }} format={'MM/DD/YYYY h:mm A'} showNow={false} className="ss-full" /></Form.Item>
              <Button type="primary" htmlType="submit" block loading={busy}>{t.send}</Button>
            </Form>
          )}
        </div>
      </PublicFrame>
    </ConfigProvider>
  );
}
