// The public form an agency links from its website, shows inside it or opens over it. No sign-in; nothing about the agency's records is exposed,
// and nothing of another company is loaded.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, ConfigProvider, Form, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { LeadFormFields, type AskedQuestion } from '../modules/crm/LeadFormFields';
import { buildTheme } from '../theme';
import { Nothing, Notice } from '../ui/Page';
import '../styles/crm.css';
import { isRequired } from '../lib/required';

/** The words of the page around the questions. The referral form also comes in Spanish, which no one has reviewed. */
const WORDS = {
  en: { referralHeading: 'Ask for help or refer someone', first: 'First name', required: isRequired, personFirst: 'First name of the person who needs help', emergency: 'This form is not for emergencies. In an emergency, call 911. For a mental health crisis, call or text 988.', consent: 'Consent is required.', notice: 'Privacy notice', send: 'Send', thanks: 'Thank you. We will contact you soon.', number: 'Your number is', failed: 'Could not send. Try again.', other: 'Español' },
  es: { referralHeading: 'Pida ayuda o refiera a alguien', first: 'Nombre', required: (l: string) => (l.endsWith('?') ? 'Falta esta respuesta.' : `${l}: falta esta respuesta.`), personFirst: 'Nombre de la persona que necesita ayuda', emergency: 'Este formulario no es para emergencias. En una emergencia, llame al 911. En una crisis de salud mental, llame o envíe un texto al 988.', consent: 'Falta su consentimiento.', notice: 'Aviso de privacidad', send: 'Enviar', thanks: 'Gracias. Nos comunicaremos con usted pronto.', number: 'Su número es', failed: 'No se pudo enviar. Inténtelo otra vez.', other: 'English' },
};

interface PublicForm { lang: 'en' | 'es'; agency: string; primaryColor: string | null; kind: 'member' | 'partner' | 'referral'; heading: string | null; intro: string | null; thanks: string | null; redirectUrl: string | null; consentText: string; privacyNoticeUrl: string | null; questions: AskedQuestion[] }

/** Which questions this device answered on this form before. Only their names are kept, never an answer. */
const remembered = (token: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`supportsync.form.${token}`) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } };

export function PublicLeadFormPage() {
  const { token = '' } = useParams(); const [params, setParams] = useSearchParams(); const lang = params.get('lang') === 'es' ? 'es' : 'en'; const t = WORDS[lang]; const [form] = Form.useForm();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['public-form', token, lang], queryFn: () => api<PublicForm>(`/api/public/lead-forms/${token}?lang=${lang}`), retry: false, placeholderData: (before) => before });
  const [done, setDone] = useState(false); const [reference, setReference] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [before] = useState(() => remembered(token));
  if (isLoading) return <main className="crm-public"><Skeleton active /></main>;
  if (error || !data) return <main className="crm-public">{error instanceof ApiError && error.status === 404 ? <Nothing title="This form is not available" /> : <Nothing title="The form could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />}</main>;
  const questions = data.questions.filter((q) => !(q.once && before.includes(q.key)));
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    const hidden = Object.fromEntries(data.questions.filter((q) => q.hidden && q.param && params.get(q.param)).map((q) => [q.key, params.get(q.param!)]));
    try {
      const sent = await api<{ reference?: string | null }>(`/api/public/lead-forms/${token}?lang=${lang}`, { json: { ...values, ...hidden, answered: before } });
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
  return (
    <ConfigProvider theme={buildTheme(data.primaryColor ?? undefined, false, false)}>
      <main className="crm-public">
        <p>{data.agency}</p>
        {data.kind === 'referral' && !done && <Button type="link" lang={lang === 'es' ? 'en' : 'es'} onClick={() => { form.setFields(Object.keys(form.getFieldsValue(true) as object).map((name) => ({ name, errors: [] }))); setParams((p) => { if (lang === 'es') p.delete('lang'); else p.set('lang', 'es'); return p; }, { replace: true }); }}>{t.other}</Button>}
        {done ? <><h1 role="status">{data.thanks || t.thanks}</h1>{reference && <p>{t.number} {reference}.</p>}</> : (
          <>
            <h1>{data.heading && !(data.kind === 'referral' && lang === 'es') ? data.heading : data.kind === 'referral' ? t.referralHeading : 'Contact us'}</h1>
            {data.intro && <p className="crm-public-intro">{data.intro}</p>}
            <p>{data.kind === 'referral' ? t.emergency : data.kind === 'partner' ? 'Do not include details about a client or patient.' : 'Do not include medical details. In an emergency, call 911.'}</p>
            {data.kind === 'referral' && lang === 'es' && <p>Traducción no revisada (not reviewed).</p>}
            <Form form={form} layout="vertical" onFinish={(v: Record<string, unknown>) => void submit(v)} requiredMark="optional" scrollToFirstError>
              <LeadFormFields questions={questions} words={{ lang: data.kind === 'referral' ? lang : 'en', first: data.kind === 'referral' ? t.personFirst : t.first, required: t.required }} />
              <Form.Item name="website" className="ss-honeypot" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
              <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error(t.consent))) }]}><Checkbox>{data.consentText}</Checkbox></Form.Item>
              {data.privacyNoticeUrl && <p><a href={data.privacyNoticeUrl} target="_blank" rel="noreferrer">{t.notice}</a></p>}
              <Notice of={[problem && { tone: 'bad', title: problem }]} />
              <Button type="primary" htmlType="submit" block size="large" loading={busy}>{t.send}</Button>
            </Form>
          </>
        )}
      </main>
    </ConfigProvider>
  );
}
