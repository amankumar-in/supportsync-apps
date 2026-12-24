// A waitlist offer: an earlier time was found for a member. The first person to accept gets it.
import { CalendarOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, ConfigProvider, Result, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api as call, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { longDay } from '../../../platform/slot-words';
import { browserZone, clock, dayOf, minuteOf, zoneName } from '../time';
import { LanguageSwitch } from './PublicFrame';
import '../../../styles/calendar-public.css';
import { useSpanish } from '../../../lib/spanish';

interface Offer { language: 'en' | 'es'; agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; start: string; end: string; time_zone: string; status: 'offered' | 'accepted' | 'filled' | 'expired' }

const W = {
  en: { gone: 'This offer is not available', goneSub: 'It may have expired. Please call the agency.', wrong: 'Something went wrong. Please try again.', yours: 'The time is yours', onWay: 'A confirmation is on its way.', filled: 'Someone else took this time', filledSub: 'You are still on the waiting list, and we will let you know about the next opening.', expired: 'This offer has expired', expiredSub: 'You are still on the waiting list.', title: 'An earlier time is open', firstGets: 'The first person to accept gets it.', take: 'Book this time' },
  es: { gone: 'Esta oferta no está disponible', goneSub: 'Puede que haya vencido. Llame a la agencia.', wrong: 'Algo salió mal. Inténtelo de nuevo.', yours: 'La cita es suya', onWay: 'Le enviaremos una confirmación.', filled: 'Otra persona tomó este horario', filledSub: 'Usted sigue en la lista de espera. Le avisaremos cuando haya otro horario.', expired: 'Esta oferta venció', expiredSub: 'Usted sigue en la lista de espera.', title: 'Hay un horario más temprano', firstGets: 'Lo obtiene la primera persona que lo acepte.', take: 'Reservar este horario' },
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
  if (q.isPending) return <main className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></main>;
  if (q.error || !o) return <main className="calp-shell"><Result status="warning" title={t.gone} subTitle={t.goneSub} /></main>;
  const when = `${longDay(dayOf(o.start, tz), lang)}, ${clock(minuteOf(o.start, tz), '12h')} – ${clock(minuteOf(o.end, tz), '12h')}`;
  const accept = async () => { setBusy(true); setProblem(null); try { setData(await call<Offer>(`/api/public/offer/${token}/accept`, { json: {}, headers: { 'x-language': lang } })); } catch (e) { setProblem(e instanceof ApiError ? e.message : t.wrong); } finally { setBusy(false); } };
  return (
    <ConfigProvider theme={buildTheme(o.agency.branding?.primaryColor ?? undefined, false, false)}>
      <main className="calp-shell" lang={lang}>
        <Card className="calp-card calp-narrow">
          <div className="calp-lang"><LanguageSwitch lang={lang} setLang={setPicked} /></div>
          {o.status === 'accepted' ? <Result status="success" title={t.yours} subTitle={`${when} (${zoneName(tz, lang)}). ${t.onWay}`} />
            : o.status === 'filled' ? <Result status="info" title={t.filled} subTitle={t.filledSub} />
            : o.status === 'expired' ? <Result status="warning" title={t.expired} subTitle={t.expiredSub} />
            : (
              <>
                <Typography.Text type="secondary">{o.agency.name}</Typography.Text>
                <Typography.Title level={3} aria-level={1} className="calp-title">{t.title}</Typography.Title>
                <Typography.Paragraph className="calp-when"><CalendarOutlined /> {when}</Typography.Paragraph>
                <Typography.Text type="secondary">{zoneName(tz, lang)}. {t.firstGets}</Typography.Text>
                {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
                <Button type="primary" size="large" block className="ss-gap-top" loading={busy} onClick={() => void accept()}>{t.take}</Button>
              </>
            )}
        </Card>
      </main>
    </ConfigProvider>
  );
}
