// A waitlist offer: an earlier time was found for a member. The first person to accept gets it.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Skeleton } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api as call, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { longDay } from '../../../platform/slot-words';
import { browserZone, clock, dayOf, minuteOf, zoneName } from '../time';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { Icon } from '../../../ui/Icon';
import { Nothing } from '../../../ui/Page';
import '../../../styles/calendar-public.css';
import { useSpanish } from '../../../lib/spanish';

interface Offer { language: 'en' | 'es'; agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; start: string; end: string; time_zone: string; status: 'offered' | 'accepted' | 'filled' | 'expired' | 'withdrawn' }

const W = {
  en: { gone: 'This offer is not available', goneSub: 'It may have expired. Please call the agency.', wrong: 'Something went wrong. Please try again.', yours: 'You have this appointment', filled: 'Someone else took this time', filledSub: 'You are still on the waiting list, and we will let you know about the next opening.', expired: 'This offer has expired', expiredSub: 'You are still on the waiting list.', title: 'An earlier time is open', firstGets: 'The first person to accept gets it.', take: 'Book this time' },
  es: { gone: 'Esta oferta no está disponible', goneSub: 'Puede que haya vencido. Llame a la agencia.', wrong: 'Algo salió mal. Inténtelo de nuevo.', yours: 'Usted tiene esta cita', filled: 'Otra persona tomó este horario', filledSub: 'Usted sigue en la lista de espera. Le avisaremos cuando haya otro horario.', expired: 'Esta oferta venció', expiredSub: 'Usted sigue en la lista de espera.', title: 'Hay un horario más temprano', firstGets: 'Lo obtiene la primera persona que lo acepte.', take: 'Reservar este horario' },
};

export function OfferPublicPage() {
  const { token } = useParams();
  const [picked, setPicked] = useState<'en' | 'es' | null>(null);
  const q = useQuery({ queryKey: ['public-offer', token], queryFn: () => call<Offer>(`/api/public/offer/${token}`), retry: false });
  const [data, setData] = useState<Offer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tz = browserZone();
  const o = data ?? q.data;
  const lang = useSpanish<'en' | 'es'>('booking', picked ?? o?.language ?? (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const t = W[lang];
  if (q.isPending) return <div className="calb"><Skeleton active /></div>;
  if (q.error || !o) return <PublicFrame agency={{ name: 'SupportSync' }} own lang={lang} tools={<LanguageSwitch lang={lang} setLang={setPicked} />} sheet="narrow"><Nothing sign="link" title={t.gone}>{t.goneSub}</Nothing></PublicFrame>;
  const day = longDay(dayOf(o.start, tz), lang); const hours = `${clock(minuteOf(o.start, tz), '12h')} – ${clock(minuteOf(o.end, tz), '12h')}, ${zoneName(tz, lang)}`;
  const accept = async () => { setBusy(true); setProblem(null); try { setData(await call<Offer>(`/api/public/offer/${token}/accept`, { json: {}, headers: { 'x-language': lang } })); } catch (e) { setProblem(e instanceof ApiError ? e.message : t.wrong); } finally { setBusy(false); } };
  return (
    <ConfigProvider theme={buildTheme(o.agency.branding?.primaryColor ?? undefined, false, false)}>
      <PublicFrame agency={o.agency} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setPicked} />} sheet="narrow">
        {o.status === 'accepted' ? <Nothing sign="ok" title={t.yours}>{day}, {hours}</Nothing>
          : o.status === 'filled' ? <Nothing sign="calendar" title={t.filled}>{t.filledSub}</Nothing>
          : o.status === 'withdrawn' ? <Nothing sign="link" title={t.gone}>{t.goneSub}</Nothing>
          : o.status === 'expired' ? <Nothing sign="calendar" title={t.expired}>{t.expiredSub}</Nothing>
          : (
            <>
              <div className="calb-intro"><h1>{t.title}</h1><p>{t.firstGets}</p></div>
              <ul className="calp-facts l-list"><li><Icon name="calendar" size={20} /><span><strong>{day}</strong><small>{hours}</small></span></li></ul>
              {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
              <div className="calp-actions"><Button type="primary" size="large" block loading={busy} onClick={() => void accept()}>{t.take}</Button></div>
            </>
          )}
      </PublicFrame>
    </ConfigProvider>
  );
}
