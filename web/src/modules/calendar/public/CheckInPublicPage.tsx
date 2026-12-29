// Self check-in on a tablet at the front desk, or on the member's own phone from the QR code there. Big targets, no names on
// screen, and back to the start by itself so the next person sees nothing. Precedent: Phreesia and airport check-in kiosks.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Form, Input, Skeleton } from 'antd';
import esES from 'antd/locale/es_ES';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api as call, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { BirthDate } from '../../../platform/BirthDate';
import { buildTheme } from '../../../theme';
import { LanguageSwitch, PublicFrame } from './PublicFrame';
import { Nothing } from '../../../ui/Page';
import { useSpanish } from '../../../lib/spanish';

const W = {
  en: { gone: 'This check-in page is not available', goneSub: 'Please see the front desk.', title: 'Check in', last: 'Last name', dob: 'Date of birth', needLast: 'Last name is required.', needDob: 'Date of birth is required.', go: 'Check in', done: 'You are checked in', at: (t: string) => `Your appointment is at ${t}. Please have a seat.`, early: 'You are early. The front desk can help if you need something while you wait.', paper: 'Please see the front desk. There are forms to finish.', yours: 'Please finish these before your visit.', fill: 'Fill in forms', sign: 'Read and sign', none: 'We could not find an appointment for today', noneSub: 'Please see the front desk.', again: 'Done', retry: 'Try again', wrong: 'Something went wrong. Please see the front desk.' },
  es: { gone: 'Esta página de registro no está disponible', goneSub: 'Pase a la recepción.', title: 'Registrar mi llegada', last: 'Apellido', dob: 'Fecha de nacimiento', needLast: 'El apellido es obligatorio.', needDob: 'La fecha de nacimiento es obligatoria.', go: 'Registrar mi llegada', done: 'Ya registramos su llegada', at: (t: string) => `Su cita es a las ${t}. Tome asiento, por favor.`, early: 'Llegó temprano. La recepción puede ayudarle si necesita algo mientras espera.', paper: 'Pase a la recepción. Hay formularios por terminar.', yours: 'Complete esto antes de su cita, por favor.', fill: 'Llenar formularios', sign: 'Leer y firmar', none: 'No encontramos una cita para hoy', noneSub: 'Pase a la recepción.', again: 'Listo', retry: 'Intentar de nuevo', wrong: 'Algo salió mal. Pase a la recepción.' },
};
interface Page { agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null } }
interface Answer { found: boolean; time: string | null; early: boolean; paperwork: boolean; /** What the person can finish here and now, and whether something is left for the front desk. */ own?: { forms_path: string | null; sign_path: string | null; desk: boolean } }

export function CheckInPublicPage() {
  const { token } = useParams();
  const tablet = useSearchParams()[0].get('phone') !== '1';
  const dark = useDark();
  const [wanted, setLang] = useState<'en' | 'es'>(() => (navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en')); const lang = useSpanish('booking', wanted);
  const t = W[lang];
  const page = useQuery({ queryKey: ['check-in', token], queryFn: () => call<Page>(`/api/public/check-in/${token}`), retry: false });
  const [form] = Form.useForm();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const restart = () => { setAnswer(null); setProblem(null); form.resetFields(); };
  // A shared tablet clears itself: after an answer, and when someone walks away from a half-filled form.
  const typed = Form.useWatch([], form);
  useEffect(() => {
    if (!tablet) return;
    const timer = window.setTimeout(() => { setAnswer(null); setProblem(null); form.resetFields(); }, answer ? 12_000 : 60_000);
    return () => window.clearTimeout(timer);
  }, [answer, typed, tablet, form]);
  if (page.isPending) return <div className="calb"><Skeleton active /></div>;
  if (page.error || !page.data) return <PublicFrame agency={{ name: 'SupportSync' }} own lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />} sheet="narrow"><Nothing sign="link" title={t.gone}>{t.goneSub}</Nothing></PublicFrame>;
  const send = async (v: { last_name: string; date_of_birth: string }) => {
    setBusy(true); setProblem(null);
    try { setAnswer(await call<Answer>(`/api/public/check-in/${token}`, { json: v, headers: { 'x-language': lang } })); }
    catch (e) { setProblem(e instanceof ApiError && e.status !== 500 ? e.message : t.wrong); } finally { setBusy(false); }
  };
  const agency = page.data.agency;
  return (
    <ConfigProvider theme={buildTheme(agency.branding?.primaryColor ?? undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame sheet="narrow" agency={agency} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
        <div className="calb-checkin">
          {answer ? (
            answer.found
              ? <Nothing sign="ok" title={t.done} action={<div className="calp-actions">
                  {answer.own?.forms_path && <Button type="primary" size="large" block href={answer.own.forms_path}>{t.fill}</Button>}
                  {answer.own?.sign_path && <Button type={answer.own.forms_path ? 'default' : 'primary'} size="large" block href={answer.own.sign_path}>{t.sign}</Button>}
                  <Button type={answer.own?.forms_path || answer.own?.sign_path ? 'text' : 'primary'} size="large" block onClick={restart}>{t.again}</Button>
                </div>}>{t.at(answer.time ?? '')}{answer.own?.forms_path || answer.own?.sign_path ? <><br />{t.yours}</> : null}{answer.paperwork && (answer.own?.desk ?? true) ? <><br />{t.paper}</> : null}{!answer.paperwork && answer.early ? <><br />{t.early}</> : null}</Nothing>
              : <Nothing sign="info" title={t.none} action={<div className="calp-actions"><Button type="primary" size="large" block onClick={restart}>{t.retry}</Button></div>}>{t.noneSub}</Nothing>
          ) : (
            <>
              <h1>{t.title}</h1>
              {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
              <Form form={form} layout="vertical" size="large" requiredMark={false} autoComplete="off" onFinish={(v) => void send(v)}>
                <Form.Item name="last_name" label={t.last} rules={[{ required: true, whitespace: true, message: t.needLast }]}><Input maxLength={80} autoComplete="off" spellCheck={false} /></Form.Item>
                <Form.Item name="date_of_birth" label={t.dob} rules={[{ required: true, message: t.needDob }]}><BirthDate lang={lang} shared={tablet} /></Form.Item>
                <Button type="primary" htmlType="submit" size="large" block loading={busy}>{t.go}</Button>
              </Form>
            </>
          )}
        </div>
      </PublicFrame>
    </ConfigProvider>
  );
}
