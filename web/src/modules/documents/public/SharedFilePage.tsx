// A document someone shared by link. No account; the page names the agency and the document and nobody else.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { setPageTitle } from '../../../lib/title';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { Nothing } from '../../../ui/Page';
import { LinkStopped } from '../../../ui/heading';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { saveBytes } from '../api';
import { KEPT } from '../files/Preview';
import { PdfPages } from '../PdfPages';
import { hearSpanish } from '../../../lib/spanish';
import { useLinkWords, type Lang, type Words } from './words';

/** The server's own sentence about a link it refused (ended, taken back, never there); nothing when it did not answer at all. */
const said = (error: unknown) => (error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : undefined);

interface Info { agency: string; name: string; mime: string; can_download: boolean; expires_at: string; /** The invited address that was confirmed. */ for: string | null }
async function call(path: string, lang: Lang, body: { password?: string; guest?: string; email?: string; code?: string }): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-language': lang }, body: JSON.stringify(body) });
  hearSpanish(response); if (response.ok) return response;
  const said = await response.json().catch(() => null);
  throw Object.assign(new Error(said?.message ?? ''), { code: said?.code as string | undefined });
}

export function SharedFilePage() {
  const { token } = useParams();
  const { t, lang, setLang } = useLinkWords(); setPageTitle(t.shared);
  const [password, setPassword] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  // Kept until the tab closes, so that a reload does not ask for another code.
  const [guest, setGuest] = useState<string | null>(() => sessionStorage.getItem(`ss.shared.${token}`));
  const open = { password: password ?? undefined, guest: guest ?? undefined };
  const info = useQuery({ queryKey: ['shared', token, password, guest], retry: false, queryFn: async () => (await (await call(`/api/public/files/${token}`, lang, open)).json()) as Info });
  const file = useQuery({ queryKey: ['shared-content', token, password, guest], retry: false, enabled: Boolean(info.data), gcTime: 0, queryFn: async () => (await call(`/api/public/files/${token}/content`, lang, open)).arrayBuffer() });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.data || !info.data) return undefined;
    const made = URL.createObjectURL(new Blob([file.data], { type: info.data.mime }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file.data, info.data]);
  const code = (info.error as { code?: string } | null)?.code;
  const agency = { name: info.data?.agency ?? '' };
  return (
    <PublicFrame sheet agency={agency} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />}>
      <div className={`dx-public${info.data && !info.data.can_download ? ' is-kept' : ''}`} {...(info.data && !info.data.can_download ? KEPT : {})}>
        {info.isLoading ? <Skeleton active /> : code === 'email_needed' ? <Confirm t={t} lang={lang} token={token!} onDone={(key) => { sessionStorage.setItem(`ss.shared.${token}`, key); setGuest(key); }} /> : code === 'password_needed' || code === 'wrong_password' ? (
          <form className="dx-public-ask" onSubmit={(e) => { e.preventDefault(); setPassword(typed); }}>
            <h1>{t.passwordNeeded}</h1>
            <Input.Password value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t.password} autoFocus />
            {code === 'wrong_password' && <p className="dx-problem" role="alert">{info.error!.message}</p>}
            <Button type="primary" htmlType="submit" disabled={!typed}>{t.open}</Button>
          </form>
        ) : info.error || !info.data ? <LinkStopped title={said(info.error) || !info.error ? t.ended : t.notLoaded} why={said(info.error)} /> : (
          <>
            <div className="l-flex l-wrap l-mid l-between l-g12 ss-gap-bottom"><h1>{info.data.name}</h1>{info.data.can_download && file.data && <Button onClick={() => saveBytes(file.data!.slice(0), info.data!.mime, info.data!.name)}>{t.download}</Button>}</div>
            {file.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : file.error || !file.data ? <Nothing title={file.error?.message || t.notOpened} /> :
              info.data.mime === 'application/pdf' ? <PdfPages data={file.data} /> :
              info.data.mime.startsWith('image/') && url ? <img src={url} alt={info.data.name} className="ss-full" /> :
              <Nothing title={t.noPreview}>{info.data.can_download ? t.getIt : t.askSender}</Nothing>}
          </>
        )}
      </div>
    </PublicFrame>
  );
}

/** An invited person proves the address with a code from an email. The page never says whether an address was invited. */
function Confirm({ t, lang, token, onDone }: { t: Words; lang: Lang; token: string; onDone: (guest: string) => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => { setBusy(true); setProblem(null); try { await work(); } catch (error) { setProblem((error as Error).message || t.notLoaded); } finally { setBusy(false); } };
  const send = () => run(async () => { await call(`/api/public/files/${token}/code`, lang, { email }); setCode(''); });
  const check = () => run(async () => onDone(((await (await call(`/api/public/files/${token}/confirm`, lang, { email, code: code ?? '' })).json()) as { guest: string }).guest));
  return (
    <form className="dx-public-ask" onSubmit={(e) => { e.preventDefault(); void (code === null ? send() : check()); }}>
      {code === null ? (
        <>
          <h1>{t.confirmEmail}</h1>
          <p>{t.confirmWhy}</p>
          <Input key="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={t.email} placeholder={t.email} autoFocus />
        </>
      ) : (
        <>
          <h1>{t.enterCode}</h1>
          <p>{t.codeSent.replace('{email}', email)}</p>
          <Input key="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label={t.code} autoFocus />
        </>
      )}
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <Button type="primary" htmlType="submit" loading={busy} disabled={code === null ? !email.includes('@') : code.length !== 6}>{code === null ? t.sendCode : t.open}</Button>
      {code !== null && <Button type="link" onClick={() => { setCode(null); setProblem(null); }}>{t.otherEmail}</Button>}
    </form>
  );
}
