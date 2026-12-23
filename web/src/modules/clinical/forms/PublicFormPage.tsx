// A form, or a short list of forms, that a member opens from a private link: no sign-in, a date of birth or a code first where the form asks for it,
// and nothing from their record shown. A handed-over device uses the same page and returns to staff with their password or PIN.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { API_URL } from '../../../config';
import { BirthDate } from '../../../platform/BirthDate';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import type { FileValue } from '../FormRenderer';
import type { Answers, Lang } from '../forms-eval';
import { Filling, themeClass, type FillView, type FormTheme, type Sent } from './Filling';
import '../../../styles/calendar-public.css';
import '../../../styles/clinical.css';

interface ListView { list: { title: string; agency: string; language: Lang; theme: FormTheme; items: Array<{ index: number; kind: string; name: string; state: string; required: boolean }> } }

const WORDS = {
  en: { birth: 'Date of birth', needBirth: 'Enter your date of birth.', needCode: 'Enter the code.', code: 'Code', open: 'Open', back: 'All forms', done: 'Done', started: 'Started', todo: 'To do', signature: 'Waiting for signature', consent: 'Sent to you separately', optional: 'Optional', gone: 'This link is not working', failed: 'This didn’t open', thanks: 'Thank you', retry: 'Try again', ret: 'Return to staff', secret: 'Password or PIN', cancel: 'Cancel', confirm: 'Return', allDone: 'All done. Thank you.' },
  es: { birth: 'Fecha de nacimiento', needBirth: 'Escriba su fecha de nacimiento.', needCode: 'Escriba el código.', code: 'Código', open: 'Abrir', back: 'Todos los formularios', done: 'Listo', started: 'Empezado', todo: 'Pendiente', signature: 'Falta la firma', consent: 'Se le envió por separado', optional: 'Opcional', gone: 'Este enlace no funciona', failed: 'No se pudo abrir', thanks: 'Gracias', retry: 'Reintentar', ret: 'Devolver al personal', secret: 'Contraseña o PIN', cancel: 'Cancelar', confirm: 'Devolver', allDone: 'Todo listo. Gracias.' },
};

export function PublicFormPage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const kiosk = params.get('kiosk') === '1';
  const [item, setItem] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Lang | null>(null);
  const [proof, setProof] = useState(() => sessionStorage.getItem(`ss-form-proof:${token}`) ?? '');
  const client = useQueryClient();
  const address = item === null ? token : `${token}.${item}`;
  // Refusals come back in the reader's language.
  const speaks = chosen ?? (navigator.language.startsWith('es') ? 'es' : 'en');
  const headers: Record<string, string> = { ...(proof ? { 'x-form-proof': proof } : {}), 'x-language': speaks };
  const q = useQuery({ queryKey: ['public-clinical-form', address, proof], queryFn: () => api<FillView | ListView>(`/api/public/forms/${address}`, { headers }),
    // A server that was restarting is asked again; a refusal is not.
    retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status > 0 && e.status < 500), staleTime: Infinity, gcTime: 0 });
  const data = q.data;
  const lang: Lang = chosen ?? (data ? ('list' in data ? data.list.language : data.language) : speaks);
  const t = WORDS[lang];
  const needs = q.error instanceof ApiError && (q.error.code === 'needs_birth_date' || q.error.code === 'needs_code') ? q.error.code : null;
  const list = data && 'list' in data ? data.list : null;
  const form = data && !('list' in data) ? data : null;
  const theme = list?.theme ?? form?.theme;
  const languages = list ? (['en', 'es'] as Lang[]) : form?.definition.languages ?? ['en', 'es'];
  const save = (answers: Answers, submit: boolean, confirmed: string[]) => api<Sent>(`/api/public/forms/${address}`, { json: { answers, submit, confirmed }, headers });
  const upload = async (field: string, file: File): Promise<FileValue> => {
    const body = new FormData(); body.append('file', file, file.name);
    return api<FileValue>(`/api/public/forms/${address}/files/${field}`, { method: 'POST', body, headers });
  };
  const assets = { pdf: (field: string) => `${API_URL}/api/public/forms/${address}/pdf/${field}${proof ? `?proof=${proof}` : ''}` };
  const prove = async (v: { date_of_birth?: string; code?: string }, fail: (message: string) => void) => {
    try { const r = await api<{ proof: string }>(`/api/public/forms/${token}/identity`, { json: v, headers }); sessionStorage.setItem(`ss-form-proof:${token}`, r.proof); setProof(r.proof); }
    catch (e) { if (e instanceof ApiError && e.code === 'link_locked') void q.refetch(); fail(e instanceof Error ? e.message : t.gone); }
  };
  return (
    <PublicFrame agency={{ name: list?.agency ?? form?.agency ?? '', branding: theme?.logo ? { logoUrl: theme.logo } : null }} lang={lang} tools={<>{languages.length > 1 && <LanguageSwitch lang={lang} setLang={(next) => { setChosen(next); if (!data) window.setTimeout(() => void q.refetch(), 0); }} />}{kiosk && <ReturnToStaff lang={lang} />}</>}>
      <div className={`cl-public ${themeClass(theme)}`}>
        {q.isPending ? <Skeleton active />
          : needs ? <Check kind={needs} lang={lang} onDone={prove} />
            : !data ? <Gone error={q.error} lang={lang} retry={() => void q.refetch()} />
              : list ? (
                <>
                  <h1 className="cl-fill-title">{list.title}</h1>
                  <ul className="cl-todo">
                    {list.items.map((x) => (
                      <li key={x.index}>
                        <span className="cl-todo-name">{x.name}{!x.required && <small>{t.optional}</small>}</span>
                        <Status tone={x.state === 'done' ? 'good' : x.state === 'open' ? 'none' : 'warn'}>{x.state === 'done' ? t.done : x.state === 'started' ? t.started : x.state === 'waiting_signature' ? t.signature : x.kind === 'consent' ? t.consent : t.todo}</Status>
                        {x.kind === 'form' && (x.state === 'open' || x.state === 'started') && <Button size="large" onClick={() => setItem(x.index)}>{t.open}</Button>}
                      </li>
                    ))}
                  </ul>
                  {list.items.every((x) => x.state === 'done' || !x.required) && <Nothing title={t.allDone} />}
                </>
              ) : form && (
                <>
                  {item !== null && <Button type="text" className="cl-no-print" icon={<Icon name="back" />} onClick={() => { setItem(null); void client.invalidateQueries({ queryKey: ['public-clinical-form', token] }); }}>{t.back}</Button>}
                  <h1 className="cl-fill-title">{form.title}</h1>
                  <Filling key={address} view={form} storageKey={address.slice(-24)} lang={lang} save={save} upload={upload} assets={assets} onSign={(url) => window.location.assign(url)} />
                </>
              )}
      </div>
    </PublicFrame>
  );
}

/** Why nothing opened: already sent in, a link that no longer works, or a server that didn't answer and can be asked again. */
function Gone({ error, lang, retry }: { error: unknown; lang: Lang; retry: () => void }) {
  const t = WORDS[lang];
  const said = error instanceof ApiError && error.status > 0 && error.status < 500 ? error : null;
  return <Nothing title={said?.code === 'already_submitted' ? t.thanks : said ? t.gone : t.failed} action={said ? undefined : <Button onClick={retry}>{t.retry}</Button>}>{error instanceof ApiError ? error.message : ''}</Nothing>;
}

function Check({ kind, lang, onDone }: { kind: 'needs_birth_date' | 'needs_code'; lang: Lang; onDone: (v: { date_of_birth?: string; code?: string }, fail: (m: string) => void) => Promise<void> }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const t = WORDS[lang];
  const field = kind === 'needs_code' ? 'code' : 'date_of_birth';
  return (
    <Form form={form} layout="vertical" size="large" requiredMark={false} className="cl-check" onFinishFailed={() => document.querySelector<HTMLInputElement>('.cl-check input')?.focus()} onFinish={async (v) => { setBusy(true); await onDone(v, (m) => form.setFields([{ name: field, errors: [m] }])); setBusy(false); }}>
      {kind === 'needs_code'
        ? <Form.Item name="code" label={t.code} rules={[{ required: true, message: <span role="alert">{t.needCode}</span> }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} /></Form.Item>
        : <Form.Item name="date_of_birth" label={t.birth} rules={[{ required: true, message: <span role="alert">{t.needBirth}</span> }]}><BirthDate lang={lang} /></Form.Item>}
      <Button type="primary" htmlType="submit" loading={busy}>{t.open}</Button>
    </Form>
  );
}

/** Coming back from a handed-over device needs the staff member's own password or PIN. */
function ReturnToStaff({ lang }: { lang: Lang }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const t = WORDS[lang];
  const check = async (v: { secret: string }) => {
    setBusy(true);
    try { await api('/api/security/signing/check', { json: v }); navigate('/forms?tab=assigned'); }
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
