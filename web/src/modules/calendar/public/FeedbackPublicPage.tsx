// One question after a visit. Opened from a link that names nobody.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Form, Input, Radio, Skeleton } from 'antd';
import esES from 'antd/locale/es_ES';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api as call, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { Nothing } from '../../../ui/Page';
import { useSpanish } from '../../../lib/spanish';

const W = {
  en: { gone: 'This page is not available', goneSub: 'It may have expired.', title: 'How was your visit?', scale: ['Very bad', 'Bad', 'OK', 'Good', 'Very good'], more: 'Tell us more (optional)', note: 'Please do not include health details. For help with your care, call us.', send: 'Send', need: 'Choose an answer.', thanks: 'Thank you', thanksSub: 'Your answer was sent.', wrong: 'Something went wrong. Please try again.' },
  es: { gone: 'Esta página no está disponible', goneSub: 'Puede que haya vencido.', title: '¿Cómo estuvo su visita?', scale: ['Muy mal', 'Mal', 'Regular', 'Bien', 'Muy bien'], more: 'Cuéntenos más (opcional)', note: 'No incluya información de salud. Si necesita ayuda con su atención, llámenos.', send: 'Enviar', need: 'Elija una respuesta.', thanks: 'Gracias', thanksSub: 'Recibimos su respuesta.', wrong: 'Algo salió mal. Inténtelo de nuevo.' },
};
interface Page { agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; done: boolean }

export function FeedbackPublicPage() {
  const { token } = useParams();
  const dark = useDark();
  const [wanted, setLang] = useState<'en' | 'es'>(() => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const lang = useSpanish('booking', wanted);
  const t = W[lang];
  const page = useQuery({ queryKey: ['feedback', token], queryFn: () => call<Page>(`/api/public/feedback/${token}`), retry: false });
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (page.isPending) return <div className="calb"><Skeleton active /></div>;
  if (page.error || !page.data) return <PublicFrame agency={{ name: 'SupportSync' }} own lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />} sheet="narrow"><Nothing sign="link" title={t.gone}>{t.goneSub}</Nothing></PublicFrame>;
  const send = async (v: { rating: number; comment?: string }) => {
    setBusy(true); setProblem(null);
    try { await call(`/api/public/feedback/${token}`, { json: { rating: v.rating, comment: v.comment?.trim() || null, language: lang } }); setDone(true); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : t.wrong); } finally { setBusy(false); }
  };
  return (
    <ConfigProvider theme={buildTheme(page.data.agency.branding?.primaryColor ?? undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame sheet="narrow" agency={page.data.agency} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
        <div className="calb-checkin">
          {done || page.data.done ? <Nothing sign="ok" title={t.thanks}>{t.thanksSub}</Nothing> : (
            <Form layout="vertical" size="large" requiredMark={false} onFinish={(v) => void send(v)}>
              <h1>{t.title}</h1>
              {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
              <Form.Item name="rating" rules={[{ required: true, message: t.need }]}><Radio.Group className="l-grid l-g12" aria-label={t.title} options={[5, 4, 3, 2, 1].map((n) => ({ value: n, label: t.scale[n - 1] }))} /></Form.Item>
              <Form.Item name="comment" label={t.more} extra={t.note}><Input.TextArea maxLength={1000} autoSize={{ minRows: 3, maxRows: 6 }} /></Form.Item>
              <Button type="primary" htmlType="submit" block loading={busy}>{t.send}</Button>
            </Form>
          )}
        </div>
      </PublicFrame>
    </ConfigProvider>
  );
}
