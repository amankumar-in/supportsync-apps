// The public form an agency links from its website, shows inside it or opens over it. No sign-in; nothing about the agency's records is exposed,
// and nothing of another company is loaded.
import { Calls } from '../ui/Calls';
import { Icon } from '../ui/Icon';
import { PublicFrame } from '../modules/calendar/public/PublicFrame';
import { cameFrom } from '../lib/came-from';
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, ConfigProvider, Form, Input, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError, isMissing } from '../lib/api';
import { solving, type Challenge } from '../lib/challenge';
import { LeadFormFields, type AskedQuestion } from '../modules/crm/LeadFormFields';
import { buildTheme } from '../theme';
import { Nothing, Notice } from '../ui/Page';
import '../styles/crm.css';
import spanish from 'antd/locale/es_ES';
import { useSpanish } from '../lib/spanish';

/** The words of the page around the questions. The referral form also comes in Spanish, which no one has reviewed. */
const WORDS = {
  en: { referralHeading: 'Ask for help for you or someone else', first: 'First name', required: (l: string) => (l.trim().endsWith('?') ? 'Answer this question.' : `${l} is required.`), emergency: 'This form is not for emergencies. In an emergency, call 911. For a mental health crisis, call or text 988.', consent: 'Consent is required.', contact: 'Check the box so we can contact you.',
    next: 'Sending this form does not sign anyone up for a program. We will contact you about it.', help: (phone: string) => `Need help with this form? Call ${phone}.`, unreviewed: 'A translator has not reviewed this form yet.', notice: 'How we use your information', send: 'Send', thanks: 'We got your request. We will contact you.', number: (r: string) => `Your reference number is ${r}. Keep it.`, failed: 'Could not send. Try again.', gone: 'This form is not available', notLoaded: 'The form could not load', again: 'Try again', other: 'Español' },
  es: { referralHeading: 'Pida ayuda para usted o para otra persona', first: 'Nombre', required: (l: string) => (l.endsWith('?') ? 'Falta esta respuesta.' : `${l}: falta esta respuesta.`), emergency: 'Este formulario no es para emergencias. Si es una emergencia, llame al 911. Si tiene una crisis de salud mental, llame o mande un mensaje de texto al 988.', consent: 'Falta su consentimiento.', contact: 'Marque la casilla para que podamos comunicarnos con usted.',
    next: 'Enviar este formulario no inscribe a nadie en un programa. Nos comunicaremos con usted.', help: (phone: string) => `¿Necesita ayuda con este formulario? Llame al ${phone}.`, unreviewed: 'Un traductor todavía no ha revisado este formulario.', notice: 'Cómo usamos su información', send: 'Enviar', thanks: 'Recibimos su solicitud. Nos comunicaremos con usted.', number: (r: string) => `Su número de referencia es ${r}. Guárdelo.`, failed: 'No se pudo enviar. Inténtelo otra vez.', gone: 'Este formulario no está disponible', notLoaded: 'No se pudo cargar el formulario', again: 'Intentar de nuevo', other: 'English' },
};

interface PublicForm { lang: 'en' | 'es'; agency: string; phone: string | null; primaryColor: string | null; kind: 'member' | 'partner' | 'referral'; heading: string | null; intro: string | null; thanks: string | null; redirectUrl: string | null; consentText: string; privacyNoticeUrl: string | null; questions: AskedQuestion[]; challenge: Challenge }

/** Which questions this device answered on this form before. Only their names are kept, never an answer. */
const remembered = (token: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`supportsync.form.${token}`) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

export function PublicLeadFormPage() {
  const { token = '' } = useParams(); const [params, setParams] = useSearchParams(); const lang = useSpanish<'en' | 'es'>('forms', params.get('lang') === 'es' ? 'es' : 'en'); const t = WORDS[lang]; const [form] = Form.useForm();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['public-form', token, lang], queryFn: () => api<PublicForm>(`/api/public/lead-forms/${token}?lang=${lang}`), retry: false, placeholderData: (before) => before });
  const [done, setDone] = useState(false); const [reference, setReference] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [before] = useState(() => remembered(token));
  // Worked out while the visitor is typing. One that ran out, or was used by a try that was refused, is replaced.
  const sum = useRef<ReturnType<typeof solving> | null>(null); useEffect(() => { if (data && !sum.current) sum.current = solving(data.challenge); }, [data]);
  // Inside an agency's own website the form has no page of its own around it.
  const embedded = window.self !== window.top;
  if (isLoading) return <div className="calb"><Skeleton active /></div>;
  if (error || !data) return <div className="calb">{isMissing(error) ? <Nothing title={t.gone} /> : <Nothing title={t.notLoaded} action={<Button onClick={() => void refetch()}>{t.again}</Button>} />}</div>;
  const questions = data.questions.filter((q) => !(q.once && before.includes(q.key)));
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    const hidden = Object.fromEntries(data.questions.filter((q) => q.hidden && q.param && params.get(q.param)).map((q) => [q.key, params.get(q.param!)]));
    try {
      const send = async () => api<{ reference?: string | null }>(`/api/public/lead-forms/${token}?lang=${lang}`, { json: { ...values, ...hidden, answered: before, referrer: cameFrom(), challenge: await sum.current } }); let sent;
      try { sent = await send(); } catch (e) { if (!(e instanceof ApiError) || e.code !== 'challenge') throw e; sum.current = solving((await api<PublicForm>(`/api/public/lead-forms/${token}`)).challenge); sent = await send(); }
      const answered = data.questions.filter((q) => q.once && values[q.key] !== undefined && values[q.key] !== null && values[q.key] !== '').map((q) => q.key);
      if (answered.length) try { localStorage.setItem(`supportsync.form.${token}`, JSON.stringify([...new Set([...before, ...answered])])); } catch { /* a browser that keeps nothing asks again */ }
      // Inside the agency's own page the whole window goes there, not only the frame.
      if (data.redirectUrl) { window.open(data.redirectUrl, '_top'); return; }
      setReference(sent.reference ?? null); setDone(true);
    } catch (e) {
      const fields = e instanceof ApiError ? (e.fields ?? []).filter((f) => f.path === 'first_name' || f.path === 'consent' || questions.some((q) => q.key === f.path)) : [];
      if (fields.length) { form.setFields(fields.map((f) => ({ name: f.path, errors: [f.message] }))); form.scrollToField(fields[0]!.path); } else setProblem(e instanceof ApiError ? e.message : t.failed);
    } finally { setBusy(false); }
  };
  // The first sentence is the heading; what follows it reads as ordinary words under it.
  const [, said, rest] = /^(.*?[.!?])(?:\s+(.+))?$/s.exec((data.thanks || t.thanks).trim()) ?? [null, data.thanks || t.thanks, undefined];
  return (
    <ConfigProvider theme={buildTheme(data.primaryColor ?? undefined, false, false)} locale={data.kind === 'referral' && lang === 'es' ? spanish : undefined}>
      <PublicFrame agency={{ name: data.agency }} lang={lang} embedded={embedded} sheet="narrow"
        tools={data.kind === 'referral' && !done ? <Button type="text" lang={lang === 'es' ? 'en' : 'es'} onClick={() => { form.setFields(Object.keys(form.getFieldsValue(true) as object).map((name) => ({ name, errors: [] }))); setParams((p) => { if (lang === 'es') p.delete('lang'); else p.set('lang', 'es'); return p; }, { replace: true }); }}>{t.other}</Button> : undefined}>
      <div className="crm-public">
        {done ? <div className="crm-done"><span className="pg-nothing-sign" aria-hidden><Icon name="ok" size={24} /></span><h1 role="status">{said}</h1>{rest && <p>{rest}</p>}{reference && <p>{t.number(reference)}</p>}</div> : (
          <>
            <h1>{data.heading && !(data.kind === 'referral' && lang === 'es') ? data.heading : data.kind === 'referral' ? t.referralHeading : 'Contact us'}</h1>
            {data.intro && <p className="crm-public-intro">{data.intro}</p>}
            {data.kind === 'referral' && <p>{t.next}{data.phone ? ` ${t.help(data.phone)}` : ''}</p>}
            {/* The agency's own words may already ask a partner for no health details: then the built-in sentence would say it twice. Anything else keeps it. */}
            {!(data.kind === 'partner' && /health (information|details)/i.test(data.intro ?? '')) && <p><Calls>{data.kind === 'referral' ? t.emergency : data.kind === 'partner' ? 'Do not include details about the people you serve.' : 'Do not include medical details. In an emergency, call 911.'}</Calls></p>}
            {data.kind === 'referral' && lang === 'es' && <p>{t.unreviewed}</p>}
            <Form form={form} layout="vertical" onFinish={(v: Record<string, unknown>) => void submit(v)} requiredMark="optional" scrollToFirstError>
              <LeadFormFields questions={questions} words={data.kind !== 'referral' ? { lang: 'en', first: t.first, required: t.required } : lang === 'es'
                ? { lang, first: 'Nombre', selfFirst: 'Su nombre', otherFirst: 'Nombre de la persona', required: (_, choice) => (choice ? 'Elija una respuesta.' : 'Escriba una respuesta.') }
                : { lang, first: 'First name', selfFirst: 'Your first name', otherFirst: 'Their first name', required: (_, choice) => (choice ? 'Choose an answer.' : 'Answer this question.') }} />
              <Form.Item name="website" className="ss-honeypot" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
              <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error(data.kind === 'referral' ? t.contact : t.consent))) }]}><Checkbox>{data.consentText}</Checkbox></Form.Item>
              {data.privacyNoticeUrl && <p><a href={data.privacyNoticeUrl} target="_blank" rel="noreferrer">{t.notice}</a></p>}
              <Notice of={[problem && { tone: 'bad', title: problem }]} />
              <Button type="primary" htmlType="submit" block size="large" loading={busy}>{t.send}</Button>
            </Form>
          </>
        )}
      </div>
      </PublicFrame>
    </ConfigProvider>
  );
}
