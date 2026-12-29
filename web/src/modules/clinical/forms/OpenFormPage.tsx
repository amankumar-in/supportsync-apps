// A form that anybody may fill in: from a link, a printed code or inside the agency's own website. It first asks who the form is about, then the form itself. Nothing from
// the agency's records is shown, and nothing of another company is loaded. Precedents: Jotform (public form), Phreesia (who are you, then the questions).
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Form, Input, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { API_URL } from '../../../config';
import { api, ApiError } from '../../../lib/api';
import { solving, type Challenge } from '../../../lib/challenge';
import { BirthDate } from '../../../platform/BirthDate';
import { Icon } from '../../../ui/Icon';
import { LinkStopped } from '../../../ui/heading';
import { PublicFrame } from '../../calendar/public/PublicFrame';
import { LanguageChoice } from '../LanguageChoice';
import { directionOf, languageTag, tr, type Answers, type Lang } from '../forms-eval';
import { Filling, themeClass, type FillView, type FormTheme, type Sent } from './Filling';
import '../../../styles/calendar-public.css';
import '../../../styles/clinical.css';
import { memberTitle } from './member-title';

interface OpenView extends FillView { agency: string; theme: FormTheme; noticeUrl: string | null; challenge: Challenge | null }
interface Who { first_name: string; last_name: string; date_of_birth: string; phone?: string; email?: string; other?: boolean; sent_by?: string; relation?: string; website?: string }
interface Refused { path: string; message: string }
const WHO = ['first_name', 'last_name', 'date_of_birth', 'phone', 'email', 'sent_by', 'relation'];

const WORDS = {
  en: { who: 'Who is this form about?', first: 'First name', last: 'Last name', birth: 'Date of birth', phone: 'Phone', email: 'Email', other: 'I am filling this in for someone else', mine: 'Your name', relation: 'How you know them', next: 'Continue', change: 'Change name or contact details', need: { first_name: 'Enter a first name.', last_name: 'Enter a last name.', date_of_birth: 'Enter a date of birth.', reach: 'Enter a phone number or an email so we can reach you.', email: 'Enter an email address like name@example.com.', sent_by: 'Enter your name.' }, emergency: 'In an emergency, call 911.', notice: 'Privacy notice', gone: 'This form is not open now', wrong: 'This link is not working', failed: 'This didn’t open', retry: 'Try again', offline: 'Your answers could not be sent. Check your connection and send again.', language: 'Language' },
  es: { who: '¿De quién trata este formulario?', first: 'Nombre', last: 'Apellido', birth: 'Fecha de nacimiento', phone: 'Teléfono', email: 'Correo electrónico', other: 'Lo lleno por otra persona', mine: 'Su nombre', relation: 'Su relación con esa persona', next: 'Continuar', change: 'Cambiar el nombre o los datos de contacto', need: { first_name: 'Escriba el nombre.', last_name: 'Escriba el apellido.', date_of_birth: 'Escriba la fecha de nacimiento.', reach: 'Escriba un teléfono o un correo para poder comunicarnos con usted.', email: 'Escriba un correo como nombre@ejemplo.com.', sent_by: 'Escriba su nombre.' }, emergency: 'En una emergencia, llame al 911.', notice: 'Aviso de privacidad', gone: 'Este formulario no está abierto ahora', wrong: 'Este enlace no funciona', failed: 'No se pudo abrir', retry: 'Reintentar', offline: 'No se pudieron enviar sus respuestas. Revise su conexión y envíe otra vez.', language: 'Idioma' },
};
const wordsOf = (lang: Lang) => WORDS[lang === 'es' ? 'es' : 'en'];
const browserLang = (): string => (/^zh-(TW|HK|MO)/i.test(navigator.language) ? 'zh-Hant' : /^zh/i.test(navigator.language) ? 'zh-Hans' : navigator.language.split('-')[0]!.toLowerCase());

export function OpenFormPage() {
  const { token = '' } = useParams(); const [params] = useSearchParams(); const embedded = window.self !== window.top || params.get('embed') === '1';
  const [chosen, setChosen] = useState<Lang | null>(null); const [who, setWho] = useState<Who | null>(null); const [step, setStep] = useState<'who' | 'form' | 'sent'>('who'); const [refusal, setRefusal] = useState<Refused[]>([]);
  const q = useQuery({ queryKey: ['open-form', token], queryFn: () => api<OpenView>(`/api/public/open-forms/${token}`), retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status > 0 && e.status < 500), staleTime: Infinity });
  const view = q.data; const langs = view?.definition.languages ?? []; const lang: Lang = chosen ?? langs.find((l) => l === browserLang()) ?? 'en'; const t = wordsOf(view ? lang : navigator.language.startsWith('es') ? 'es' : 'en');
  // Worked out while the person is typing, so that sending never waits for it.
  const sum = useRef<ReturnType<typeof solving> | null>(null);
  useEffect(() => { if (view && !sum.current) sum.current = solving(view.challenge); }, [view]);
  const save = useCallback(async (answers: Answers, submit: boolean): Promise<Sent> => {
    // Nothing is kept on the server before it is sent.
    if (!submit || !who) return { saved: true, submitted: false };
    const { other, sent_by, relation, website, ...person } = who;
    const send = async () => api<Sent>(`/api/public/open-forms/${token}`, { json: { who: { ...person, phone: person.phone ?? '', email: person.email ?? '', sent_by: other ? sent_by ?? '' : '', relation: other ? relation ?? '' : '' }, website, answers, language: lang, challenge: await sum.current } });
    try {
      try { return await send(); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'challenge') throw e;
        // The page was open for longer than its sum is good for: it takes a new one and sends again by itself.
        sum.current = solving((await api<OpenView>(`/api/public/open-forms/${token}`)).challenge); return await send();
      }
    } catch (e) {
      const mine = e instanceof ApiError ? e.fields.map((f) => ({ ...f, path: f.path.replace(/^who\./, '') })).filter((f) => WHO.includes(f.path)) : [];
      if (mine.length) { setRefusal(mine); setStep('who'); }
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) throw new ApiError(499, 'offline', t.offline);
      throw e;
    }
  }, [token, who, lang, t]);
  const assets = useMemo(() => { const file = (field: string) => `${API_URL}/api/public/open-forms/${token}/pdf/${field}`; return { pdf: file, captions: (field: string) => `${file(field)}?part=captions` }; }, [token]);
  const status = q.error instanceof ApiError ? q.error.status : 0;
  return (
    <PublicFrame sheet agency={{ name: view?.agency ?? '', branding: view?.theme?.logo ? { logoUrl: view.theme.logo } : null }} embedded={embedded} lang={lang === 'es' ? 'es' : 'en'} tools={langs.length > 1 && step !== 'sent' && <LanguageChoice langs={langs} value={lang} onChange={setChosen} label={t.language} />}>
      <div className={`cl-public ${themeClass(view?.theme)}`}>
        {q.isPending ? <Skeleton active />
          : !view ? <LinkStopped title={status === 410 ? t.gone : status === 404 ? t.wrong : t.failed} action={status === 410 || status === 404 ? undefined : <Button onClick={() => void q.refetch()}>{t.retry}</Button>} />
            : <>
              <h1 className="cl-fill-title" lang={languageTag(lang)} dir={directionOf(lang)}>{memberTitle(tr(view.definition.title, lang))}</h1>
              {step === 'who' && <WhoForm lang={lang} notice={view.noticeUrl} value={who} refusal={refusal} onDone={(v) => { setWho(v); setRefusal([]); setStep('form'); window.scrollTo({ top: 0 }); }} />}
              {/* Kept while the name is changed, so that no answer is lost. */}
              {who && <div hidden={step === 'who'}>
                {step === 'form' && <Button type="text" className="cl-no-print" icon={<Icon name="back" />} onClick={() => setStep('who')}>{t.change}</Button>}
                <Filling view={view} storageKey="" transient lang={lang} save={save} assets={assets} onSent={() => setStep('sent')} />
              </div>}
            </>}
      </div>
    </PublicFrame>
  );
}

function WhoForm({ lang, notice, value, refusal, onDone }: { lang: Lang; notice: string | null; value: Who | null; refusal: Refused[]; onDone: (who: Who) => void }) {
  const [form] = Form.useForm<Who>(); const t = wordsOf(lang); const other = Form.useWatch('other', form) ?? value?.other;
  // What the server would not take comes back beside its question.
  useEffect(() => { if (refusal.length) form.setFields(refusal.map((f) => ({ name: f.path as keyof Who, errors: [f.message] }))); }, [form, refusal]);
  const needed = (message: string) => [{ required: true, whitespace: true, message }];
  return (
    <Form form={form} layout="vertical" size="large" requiredMark={false} scrollToFirstError={{ focus: true }} initialValues={value ?? {}} className="cl-who" onFinish={(v) => onDone(v)}>
      <h2>{t.who}</h2>
      <div className="cl-who-pair">
        <Form.Item name="first_name" label={t.first} rules={needed(t.need.first_name)}><Input autoComplete="given-name" maxLength={100} /></Form.Item>
        <Form.Item name="last_name" label={t.last} rules={needed(t.need.last_name)}><Input autoComplete="family-name" maxLength={100} /></Form.Item>
      </div>
      <Form.Item name="date_of_birth" label={t.birth} rules={[{ required: true, message: t.need.date_of_birth }]}><BirthDate lang={lang === 'es' ? 'es' : 'en'} /></Form.Item>
      <div className="cl-who-pair">
        <Form.Item name="phone" label={t.phone} dependencies={['email']} rules={[({ getFieldValue }) => ({ validator: (_, v?: string) => (v?.trim() || (getFieldValue('email') as string | undefined)?.trim() ? Promise.resolve() : Promise.reject(new Error(t.need.reach))) })]}><Input type="tel" autoComplete="tel" maxLength={30} /></Form.Item>
        <Form.Item name="email" label={t.email} rules={[{ type: 'email', message: t.need.email }]}><Input type="email" autoComplete="email" maxLength={200} /></Form.Item>
      </div>
      <Form.Item name="other" valuePropName="checked"><Checkbox>{t.other}</Checkbox></Form.Item>
      {other && <div className="cl-who-pair">
        <Form.Item name="sent_by" label={t.mine} rules={needed(t.need.sent_by)}><Input maxLength={200} /></Form.Item>
        <Form.Item name="relation" label={t.relation}><Input maxLength={100} /></Form.Item>
      </div>}
      <Form.Item name="website" className="ss-honeypot" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
      <p className="cl-who-foot">{t.emergency}{notice && <> <a href={notice} target="_blank" rel="noreferrer">{t.notice}</a></>}</p>
      <div className="cl-fill-nav"><span className="ss-toolbar-spacer" /><Button type="primary" htmlType="submit">{t.next}</Button></div>
    </Form>
  );
}
