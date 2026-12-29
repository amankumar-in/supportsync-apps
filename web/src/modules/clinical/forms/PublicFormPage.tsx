// A form, or a short list of forms, that a member opens from a private link: no sign-in, a date of birth or a code first where the form asks for it,
// and nothing from their record shown. A handed-over device uses the same page and returns to staff with their password or PIN.
import { handedBack } from '../../../lib/handed';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Skeleton } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { API_URL } from '../../../config';
import { BirthDate } from '../../../platform/BirthDate';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { LinkStopped } from '../../../ui/heading';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { LanguageChoice } from '../LanguageChoice';
import type { FileValue, FoundAddress } from '../FormRenderer';
import type { Answers, Lang } from '../forms-eval';
import { Filling, themeClass, type FillView, type FormTheme, type Sent } from './Filling';
import '../../../styles/calendar-public.css';
import '../../../styles/clinical.css';
import { useSpanish } from '../../../lib/spanish';
import { memberTitle } from './member-title';

interface ListView { list: { title: string; agency: string; language: Lang; theme: FormTheme; items: Array<{ index: number; kind: string; name: string; state: string; required: boolean }> } }

const WORDS = {
  en: { handBack: 'Please hand this device back.', stillThere: 'Are you still there?', stillWhy: 'This page will close soon so no one else sees your answers. Your answers are saved.', keepGoing: 'Continue', birth: 'Date of birth', needBirth: 'Enter your date of birth.', needCode: 'Enter the code.', code: 'Code', open: 'Open', back: 'All forms', done: 'Done', started: 'Started', todo: 'To do', signature: 'Waiting for signature', consent: 'Sent to you separately', optional: 'Optional', gone: 'This link is not working', failed: 'This page didn’t open', thanks: 'Thank you', retry: 'Try again', ret: 'Return to staff', secret: 'Password or PIN', cancel: 'Cancel', confirm: 'Return', allDone: 'All done. Thank you.' },
  es: { handBack: 'Por favor, devuelva este aparato.', stillThere: '¿Sigue ahí?', stillWhy: 'Esto se cerrará pronto para que nadie más vea sus respuestas. Lo que escribió está guardado.', keepGoing: 'Continuar', birth: 'Fecha de nacimiento', needBirth: 'Escriba su fecha de nacimiento.', needCode: 'Escriba el código.', code: 'Código', open: 'Abrir', back: 'Todos los formularios', done: 'Listo', started: 'Empezado', todo: 'Pendiente', signature: 'Falta la firma', consent: 'Se le envió por separado', optional: 'Opcional', gone: 'Este enlace no funciona', failed: 'No se pudo abrir', thanks: 'Gracias', retry: 'Reintentar', ret: 'Devolver al personal', secret: 'Contraseña o PIN', cancel: 'Cancelar', confirm: 'Devolver', allDone: 'Todo listo. Gracias.' },
};

/** The page around the form speaks English and Spanish; the form itself speaks every language it was written in. */
const wordsOf = (lang: Lang) => WORDS[lang === 'es' ? 'es' : 'en'];

export function PublicFormPage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const kiosk = params.get('kiosk') === '1';
  const [item, setItem] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Lang | null>(params.get('lang') === 'es' ? 'es' : null); // The page it was opened from was in Spanish.
  const [proof, setProof] = useState(() => sessionStorage.getItem(`ss-form-proof:${token}`) ?? '');
  const client = useQueryClient();
  const address = item === null ? token : `${token}.${item}`;
  // Refusals come back in the reader's language.
  const speaks = chosen ?? (navigator.language.startsWith('es') ? 'es' : 'en');
  const headers: Record<string, string> = { ...(proof ? { 'x-form-proof': proof } : {}), 'x-language': speaks };
  const q = useQuery({ queryKey: ['public-clinical-form', address, proof], queryFn: () => api<FillView | ListView>(`/api/public/forms/${address}`, { headers }),
    // A server that was restarting is asked again; a refusal is not.
    retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status > 0 && e.status < 500), staleTime: Infinity, gcTime: 0 });
  // A handed-over device: the turn ends when everything is sent or when nobody touches it, and the link ends with it.
  const [over, setOver] = useState(false);
  const end = useCallback(() => { // If it cannot be told, the screen is cleared all the same and the link runs out on its own within two hours.
    void api(`/api/public/forms/${token}/end`, { json: {} }).catch(() => undefined); sessionStorage.removeItem(`ss-form-proof:${token}`); handedBack(); setOver(true); client.removeQueries({ queryKey: ['public-clinical-form'] }); }, [client, token]);
  const [idle, stay] = useIdle(kiosk && !over, end);
  const data = q.data;
  const lang: Lang = useSpanish('forms', chosen ?? (data ? ('list' in data ? data.list.language : data.language) : speaks));
  const t = wordsOf(lang);
  const needs = q.error instanceof ApiError && (q.error.code === 'needs_birth_date' || q.error.code === 'needs_code') ? q.error.code : null;
  const list = data && 'list' in data ? data.list : null;
  const form = data && !('list' in data) ? data : null;
  const theme = list?.theme ?? form?.theme;
  // A list of one form is that form. On a handed-over device a list with nothing left to do ends the turn.
  const [only, setOnly] = useState(false);
  useEffect(() => {
    if (!list || over) return;
    if (kiosk && list.items.every((x) => x.state === 'done' || x.state === 'waiting_signature' || !x.required)) end();
    else if (list.items.length === 1 && list.items[0]!.kind === 'form' && ['open', 'started'].includes(list.items[0]!.state)) { setOnly(true); setItem(list.items[0]!.index); }
  }, [kiosk, list, over, end]);
  const languages = list ? (['en', 'es'] as Lang[]) : form?.definition.languages ?? ['en', 'es'];
  const save = (answers: Answers, submit: boolean, confirmed: string[]) => api<Sent>(`/api/public/forms/${address}`, { json: { answers, submit, confirmed }, headers });
  const upload = async (field: string, file: File): Promise<FileValue> => {
    const body = new FormData(); body.append('file', file, file.name);
    return api<FileValue>(`/api/public/forms/${address}/files/${field}`, { method: 'POST', body, headers });
  };
  const file = (field: string, part?: string) => { const q = new URLSearchParams({ ...(proof ? { proof } : {}), ...(part ? { part } : {}) }).toString(); return `${API_URL}/api/public/forms/${address}/pdf/${field}${q ? `?${q}` : ''}`; };
  const assets = { pdf: (field: string) => file(field), captions: (field: string) => file(field, 'captions') };
  const prove = async (v: { date_of_birth?: string; code?: string }, fail: (message: string) => void) => {
    try { const r = await api<{ proof: string }>(`/api/public/forms/${token}/identity`, { json: v, headers }); sessionStorage.setItem(`ss-form-proof:${token}`, r.proof); setProof(r.proof); }
    catch (e) { if (e instanceof ApiError && e.code === 'link_locked') void q.refetch(); fail(e instanceof Error ? e.message : t.gone); }
  };
  return (
    <PublicFrame sheet agency={{ name: list?.agency ?? form?.agency ?? '', branding: theme?.logo ? { logoUrl: theme.logo } : null }} lang={lang === 'es' ? 'es' : 'en'} tools={<>{languages.some((l) => l !== 'en' && l !== 'es') ? <LanguageChoice langs={languages} value={lang} onChange={setChosen} label={lang === 'es' ? 'Idioma' : 'Language'} /> : languages.length > 1 && <LanguageSwitch lang={lang === 'es' ? 'es' : 'en'} setLang={(next) => { setChosen(next); if (!data) window.setTimeout(() => void q.refetch(), 0); }} />}{kiosk && <ReturnToStaff lang={lang} />}</>}>
      <div className={`cl-public ${themeClass(theme)}`}>
        {over ? <Nothing title={t.handBack} />
          : q.isPending ? <Skeleton active />
          : needs ? <Check kind={needs} lang={lang} onDone={prove} />
            : !data ? <Gone error={q.error} lang={lang} retry={() => void q.refetch()} />
              : list ? (
                <>
                  <h1 className="cl-fill-title">{list.title}</h1>
                  <ul className="cl-todo">
                    {list.items.map((x) => (
                      <li key={x.index}>
                        <span className="cl-todo-name">{memberTitle(x.name)}{!x.required && <small>{t.optional}</small>}</span>
                        <Status tone={x.state === 'done' ? 'good' : x.state === 'open' ? 'none' : 'warn'}>{x.state === 'done' ? t.done : x.state === 'started' ? t.started : x.state === 'waiting_signature' ? t.signature : x.kind === 'consent' ? t.consent : t.todo}</Status>
                        {x.kind === 'form' && (x.state === 'open' || x.state === 'started') && <Button size="large" onClick={() => setItem(x.index)}>{t.open}</Button>}
                      </li>
                    ))}
                  </ul>
                  {list.items.every((x) => x.state === 'done' || !x.required) && <Nothing title={t.allDone} />}
                </>
              ) : form && (
                <>
                  {item !== null && !only && <Button type="text" className="cl-no-print" icon={<Icon name="back" />} onClick={() => { setItem(null); void client.invalidateQueries({ queryKey: ['public-clinical-form', token] }); }}>{t.back}</Button>}
                  <h1 className="cl-fill-title">{memberTitle(form.title)}</h1>
                  <Filling key={address} view={form} shared={kiosk} storageKey={kiosk ? '' : address.slice(-24)} lang={lang} save={save} upload={upload} findAddress={(q) => api<{ found: FoundAddress[] }>(`/api/public/forms/${address}/addresses?q=${encodeURIComponent(q)}`, { headers }).then((r) => r.found)} assets={assets} onSent={kiosk ? (sent) => { if (!sent.sign) window.setTimeout(item === null ? end : () => setItem(null), THANKS_MS); } : undefined} onSign={(url) => window.location.assign(url)} />
                </>
              )}
      </div>
      <Modal open={idle} title={t.stillThere} onCancel={stay} footer={<Button type="primary" size="large" onClick={stay}>{t.keepGoing}</Button>}>{t.stillWhy}</Modal>
    </PublicFrame>
  );
}

/** How long the thank-you stays, how long without a touch before asking, and how long the question waits. */
const THANKS_MS = 20_000; const ASK_MS = 120_000; const END_MS = 30_000;
/** Watches a handed-over device for being left: it asks first, then ends. */
function useIdle(on: boolean, end: () => void): [boolean, () => void] {
  const [asking, setAsking] = useState(false);
  const [touched, setTouched] = useState(0);
  const stay = useCallback(() => { setAsking(false); setTouched((n) => n + 1); }, []);
  useEffect(() => {
    if (!on) return undefined;
    let ask = 0; let over = 0;
    const start = () => { window.clearTimeout(ask); window.clearTimeout(over); setAsking(false); ask = window.setTimeout(() => { setAsking(true); over = window.setTimeout(end, END_MS); }, ASK_MS); };
    const events = ['pointerdown', 'keydown', 'input', 'scroll'] as const;
    // A touch while it is asking answers the question too.
    events.forEach((name) => window.addEventListener(name, start, true));
    start();
    return () => { window.clearTimeout(ask); window.clearTimeout(over); events.forEach((name) => window.removeEventListener(name, start, true)); };
  }, [on, end, touched]);
  return [on && asking, stay];
}

/** Why nothing opened: already sent in, a link that no longer works, or a server that didn't answer and can be asked again. */
function Gone({ error, lang, retry }: { error: unknown; lang: Lang; retry: () => void }) {
  const t = wordsOf(lang);
  const said = error instanceof ApiError && error.status > 0 && error.status < 500 ? error : null;
  return <LinkStopped title={said?.code === 'already_submitted' ? t.thanks : said ? t.gone : t.failed} why={error instanceof ApiError && error.status !== 404 ? error.message : undefined} action={said ? undefined : <Button onClick={retry}>{t.retry}</Button>} />;
}

function Check({ kind, lang, onDone }: { kind: 'needs_birth_date' | 'needs_code'; lang: Lang; onDone: (v: { date_of_birth?: string; code?: string }, fail: (m: string) => void) => Promise<void> }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const t = wordsOf(lang);
  const field = kind === 'needs_code' ? 'code' : 'date_of_birth';
  return (
    <Form form={form} layout="vertical" size="large" requiredMark={false} className="cl-check" onFinishFailed={() => document.querySelector<HTMLInputElement>('.cl-check input')?.focus()} onFinish={async (v) => { setBusy(true); await onDone(v, (m) => form.setFields([{ name: field, errors: [m] }])); setBusy(false); }}>
      {kind === 'needs_code'
        ? <Form.Item name="code" label={t.code} rules={[{ required: true, message: <span role="alert">{t.needCode}</span> }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} /></Form.Item>
        : <Form.Item name="date_of_birth" label={t.birth} rules={[{ required: true, message: <span role="alert">{t.needBirth}</span> }]}><BirthDate lang={lang === 'es' ? 'es' : 'en'} /></Form.Item>}
      <Button type="primary" htmlType="submit" loading={busy}>{t.open}</Button>
    </Form>
  );
}

/** Coming back from a handed-over device needs the staff member's own password or PIN. */
function ReturnToStaff({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const t = wordsOf(lang);
  const check = async (v: { secret: string }) => {
    setBusy(true);
    try { await api('/api/esign/unlock', { json: v }); handedBack(); window.location.assign('/forms?tab=assigned'); }
    catch (e) { form.setFields([{ name: 'secret', errors: [e instanceof Error ? e.message : t.gone] }]); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Button type="text" className="cl-return" onClick={() => setOpen(true)}>{t.ret}</Button>
      <Modal open={open} title={t.ret} okText={t.confirm} cancelText={t.cancel} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark={false} onFinish={check}><Form.Item name="secret" label={t.secret} rules={[{ required: true, message: '' }]}><Input.Password autoFocus autoComplete="off" /></Form.Item></Form>
      </Modal>
    </>
  );
}
