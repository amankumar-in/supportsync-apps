// What a person sees who opens the link of a secure email: their password, then the words and files. English and Spanish.
import { FileOutlined } from '@ant-design/icons';
import { Button, ConfigProvider, Form, Input, Skeleton } from 'antd';
import esES from 'antd/locale/es_ES';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { tappable } from '../../../lib/tel';
import { fileSize } from '../data';
import { Nothing } from '../../../ui/Page';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import '../../../styles/messaging.css';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { API_URL } from '../../../config';
import { picturesIn, RichText } from '../rich';
import { useSpanish } from '../../../lib/spanish';

const W = {
  en: { title: 'You have a secure email', why: (a: string) => `Type the password ${a} gave you. It was not sent by email.`, help: (p: string) => `No password? Call ${p}.`, password: 'Password', unsaved: 'The file could not be downloaded. Try again.', open: 'Open', wrong: 'Incorrect password.', left: (n: number) => (n === 1 ? '1 try left.' : `${n} tries left.`), many: 'Too many wrong passwords. Try again in 15 minutes.', gone: 'This link has expired or was withdrawn', callAt: (a: string, p: string) => `Call ${a} at ${p} and ask for a new one.`, busy: 'Too many tries. Wait a minute, then try again.', again: 'Try again', call: 'Open the message that sent you here and call the office named in it to ask for a new one.', from: (n: string) => `From ${n}`, ends: (d: string) => `You can read this until ${d}.`, files: 'Files', reply: (p: string) => `To reply, call${p ? ` ${p}` : ' the office'}. Do not reply to the email.` },
  es: { title: 'Tiene un correo seguro', why: (a: string) => `Escriba la contraseña que le dio ${a}. No se envió por correo.`, help: (p: string) => `¿No tiene la contraseña? Llame al ${p}.`, password: 'Contraseña', unsaved: 'No se pudo descargar el archivo. Pruebe otra vez.', open: 'Abrir', wrong: 'Contraseña incorrecta.', left: (n: number) => (n === 1 ? 'Queda 1 intento.' : `Quedan ${n} intentos.`), many: 'Demasiados intentos. Pruebe otra vez en 15 minutos.', gone: 'Este enlace venció o fue retirado', callAt: (a: string, p: string) => `Llame a ${a} al ${p} y pida uno nuevo.`, busy: 'Demasiados intentos. Espere un minuto y pruebe otra vez.', again: 'Probar otra vez', call: 'Abra el mensaje que le trajo aquí y llame a la oficina que aparece en él para pedir uno nuevo.', from: (n: string) => `De ${n}`, ends: (d: string) => `Puede leerlo hasta el ${d}.`, files: 'Archivos', reply: (p: string) => `Para contestar, llame${p ? ` al ${p}` : ' a la oficina'}. No responda al correo.` },
};
type Lang = keyof typeof W;
type Who = { agency: string; phone: string | null; branding: { logoUrl: string; logoNamed: boolean } | null };
type Shown = (Who & { locked: true }) | (Who & { locked: false; from: string; subject: string | null; body: string; doc: never; ends: string; zone: string; files: Array<{ id: string; name: string; size: number; mime: string | null }> });

export function SecureEmailPage() {
  const { token = '' } = useParams(); const dark = useDark(); const [wanted, setLang] = useState<Lang>(navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'); const lang = useSpanish('messages', wanted); const t = W[lang];
  const base = `/api/public/secure-email/${token}`; const [typed, setTyped] = useState('');
  // Who it is from is read once. Opening it is a try of its own, so that a wrong password leaves that in place.
  const q = useQuery({ queryKey: ['secure-email', token], queryFn: () => api<Shown>(base, { json: {} }), retry: false, staleTime: Infinity });
  const opening = useMutation({ mutationFn: (password: string) => api<Shown>(base, { json: { password } }) });
  const failed = opening.error instanceof ApiError ? opening.error.status : null; const password = opening.variables ?? '';
  const [unsaved, setUnsaved] = useState(false); const load = (id: string) => fetch(`${API_URL}${base}/file`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, file_id: id }) });
  const save = async (id: string, name: string) => {
    const r = await load(id).catch(() => null); setUnsaved(!r?.ok);
    if (!r?.ok) return;
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  };
  const p = opening.data ?? q.data;
  // Pictures in the words are read with the same password as the files, and are not listed a second time.
  const doc = p && !p.locked ? p.doc : null; const inWords = picturesIn(doc); const loose = p && !p.locked ? p.files.filter((f) => !inWords.includes(f.id)) : []; const pics = inWords.join(' ');
  const seen = useQuery({ queryKey: ['secure-email-pictures', token, pics], enabled: pics !== '', staleTime: Infinity, retry: false, queryFn: async () => Object.fromEntries(await Promise.all(pics.split(' ').map(async (id) => { const r = await load(id); return [id, r.ok ? URL.createObjectURL(await r.blob()) : ''] as const; }))) });
  const pictures: Record<string, string> = seen.data ?? {};
  // A link that has ended still says who to call, when it was one we made.
  const ended = (q.error instanceof ApiError ? q.error.details : opening.error instanceof ApiError ? opening.error.details : {}) as { agency?: string; phone?: string | null };
  const left = opening.error instanceof ApiError ? Number(opening.error.details.left ?? 10) : 10;
  const kind = (mime: string | null, name: string) => (mime === 'application/pdf' ? 'PDF' : (name.includes('.') ? name.split('.').pop()!.toUpperCase() : ''));
  return (
    <ConfigProvider theme={buildTheme(undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame sheet="narrow" agency={{ name: p?.agency ?? ended.agency ?? '', branding: p?.branding ?? null }} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
        {q.isPending ? <Skeleton active /> : !p && q.error instanceof ApiError && q.error.status === 429 ? <Nothing sign="clock" title={t.busy} action={<Button onClick={() => void q.refetch()}>{t.again}</Button>} /> : failed === 404 || !p ? <Nothing sign="link" title={t.gone}>{ended.agency && ended.phone ? tappable(t.callAt(ended.agency, ended.phone), ended.phone) : t.call}</Nothing> : p.locked ? (
          <div className="calb-checkin calb-intro se-ask">
            <h1>{t.title}</h1><p>{t.why(p.agency)}</p>
            <Form layout="vertical" requiredMark={false} onFinish={() => { if (typed) opening.mutate(typed); }}>
              <Form.Item label={t.password} htmlFor="secure-password" {...(failed ? { validateStatus: 'error' as const, help: failed === 429 ? t.many : `${t.wrong}${left <= 3 ? ` ${t.left(left)}` : ''}` } : {})}>
                <Input.Password id="secure-password" size="large" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
              </Form.Item>
              <Button type="primary" htmlType="submit" size="large" block loading={opening.isPending}>{t.open}</Button>
            </Form>
            {p.phone && <p className="ss-gap-top">{tappable(t.help(p.phone), p.phone)}</p>}
          </div>
        ) : (
          <article className="calb-checkin calb-intro se-read">
            <h1>{p.subject || t.title}</h1><p>{t.from(p.from)}</p>
            {p.doc ? <RichText doc={p.doc} picture={(id) => pictures[id]} /> : <p className="ss-longtext">{p.body}</p>}
            {loose.length > 0 && <><h2>{t.files}</h2>{unsaved && <p role="alert">{t.unsaved}</p>}<ul className="se-files">{loose.map((f) => <li key={f.id}><Button block size="large" className="se-file" icon={<FileOutlined />} onClick={() => void save(f.id, f.name)}><span className="se-file-name">{f.name}</span><span className="se-file-fact">{[kind(f.mime, f.name), fileSize(f.size)].filter(Boolean).join(' · ')}</span></Button></li>)}</ul></>}
            <p>{t.ends(new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'long', timeZone: p.zone }).format(new Date(p.ends)))}</p>
            <p>{tappable(t.reply(p.phone ?? ''), p.phone)}</p>
          </article>
        )}
      </PublicFrame>
    </ConfigProvider>
  );
}
