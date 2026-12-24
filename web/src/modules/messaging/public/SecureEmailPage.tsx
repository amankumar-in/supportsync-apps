// What a person sees who opens the link of a secure email: their password, then the words and files. English and Spanish.
import { Button, ConfigProvider, Form, Input, Result, Skeleton } from 'antd';
import esES from 'antd/locale/es_ES';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import '../../../styles/messaging.css';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { RichText } from '../rich';

const W = {
  en: { title: 'You have a secure email', why: 'Type the password you got from the sender. It was not sent by email.', password: 'Password', open: 'Open', wrong: 'That password is not right.', many: 'Too many wrong passwords. Try again in 15 minutes.', gone: 'This link is not valid anymore', call: 'Ask the person who sent it for a new one.', from: (n: string) => `From ${n}`, ends: (d: string) => `You can read this until ${d}.`, files: 'Files', reply: 'To answer, call us. Do not reply to the email.' },
  es: { title: 'Tiene un correo seguro', why: 'Escriba la contraseña que le dio quien lo envió. No se envió por correo.', password: 'Contraseña', open: 'Abrir', wrong: 'La contraseña no es correcta.', many: 'Demasiados intentos. Pruebe otra vez en 15 minutos.', gone: 'Este enlace ya no sirve', call: 'Pida uno nuevo a quien lo envió.', from: (n: string) => `De ${n}`, ends: (d: string) => `Puede leerlo hasta el ${d}.`, files: 'Archivos', reply: 'Para contestar, llámenos. No responda al correo.' },
};
type Lang = keyof typeof W;
type Shown = { agency: string; locked: true } | { agency: string; locked: false; from: string; subject: string | null; body: string; doc: never; ends: string; zone: string; files: Array<{ id: string; name: string; size: number }> };

export function SecureEmailPage() {
  const { token = '' } = useParams(); const dark = useDark(); const [lang, setLang] = useState<Lang>(navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'); const t = W[lang];
  const base = `/api/public/secure-email/${token}`; const [password, setPassword] = useState<string | null>(null); const [typed, setTyped] = useState('');
  const q = useQuery({ queryKey: ['secure-email', token, password], queryFn: () => api<Shown>(base, { json: password ? { password } : {} }), retry: false, staleTime: Infinity, placeholderData: (before) => before });
  const failed = q.error instanceof ApiError ? q.error.status : null;
  const save = async (id: string, name: string) => {
    const r = await fetch(`${base}/file`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, file_id: id }) });
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  };
  const p = q.data;
  return (
    <ConfigProvider theme={buildTheme(undefined, dark, false)} {...(lang === 'es' ? { locale: esES } : {})}>
      <PublicFrame agency={{ name: p?.agency ?? '' }} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
        {q.isPending ? <Skeleton active /> : failed === 404 || !p ? <Result status="warning" title={t.gone} subTitle={t.call} /> : p.locked || failed ? (
          <div className="calb-checkin calb-intro">
            <h1>{t.title}</h1><p>{t.why}</p>
            <Form layout="vertical" requiredMark={false} onFinish={() => { if (typed) { setPassword(typed); if (typed === password) void q.refetch(); } }}>
              <Form.Item label={t.password} htmlFor="secure-password" {...(failed ? { validateStatus: 'error' as const, help: failed === 429 ? t.many : t.wrong } : {})}>
                <Input.Password id="secure-password" size="large" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
              </Form.Item>
              <Button type="primary" htmlType="submit" size="large" block loading={q.isFetching}>{t.open}</Button>
            </Form>
          </div>
        ) : (
          <article className="calb-checkin calb-intro">
            <h1>{p.subject || t.title}</h1><p>{t.from(p.from)}</p>
            {p.doc ? <RichText doc={p.doc} /> : <p className="ss-longtext">{p.body}</p>}
            {p.files.length > 0 && <><h2>{t.files}</h2>{p.files.map((f) => <Button key={f.id} type="link" onClick={() => void save(f.id, f.name)}>{f.name}</Button>)}</>}
            <p>{t.ends(new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: 'long', timeZone: p.zone }).format(new Date(p.ends)))}</p>
            <p>{t.reply}</p>
          </article>
        )}
      </PublicFrame>
    </ConfigProvider>
  );
}
