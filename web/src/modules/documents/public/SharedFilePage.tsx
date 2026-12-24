// A document someone shared by link. No account; the page names the agency and the document and nobody else.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { setPageTitle } from '../../../lib/title';
import { PublicFrame } from '../../calendar/public/PublicFrame';
import { Nothing } from '../../../ui/Page';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { saveBytes } from '../api';
import { KEPT } from '../files/Preview';
import { PdfPages } from '../PdfPages';

interface Info { agency: string; name: string; mime: string; can_download: boolean; expires_at: string; /** The invited address that was confirmed. */ for: string | null }
async function call(path: string, body: { password?: string; guest?: string; email?: string; code?: string }): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.ok) return response;
  const said = await response.json().catch(() => null);
  throw Object.assign(new Error(said?.message ?? 'This page could not be loaded.'), { code: said?.code as string | undefined });
}

export function SharedFilePage() {
  const { token } = useParams();
  setPageTitle('Shared document');
  const [password, setPassword] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  // Kept until the tab closes, so that a reload does not ask for another code.
  const [guest, setGuest] = useState<string | null>(() => sessionStorage.getItem(`ss.shared.${token}`));
  const open = { password: password ?? undefined, guest: guest ?? undefined };
  const info = useQuery({ queryKey: ['shared', token, password, guest], retry: false, queryFn: async () => (await (await call(`/api/public/files/${token}`, open)).json()) as Info });
  const file = useQuery({ queryKey: ['shared-content', token, password, guest], retry: false, enabled: Boolean(info.data), gcTime: 0, queryFn: async () => (await call(`/api/public/files/${token}/content`, open)).arrayBuffer() });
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
    <PublicFrame agency={agency} tools={info.data?.can_download && file.data ? <Button onClick={() => saveBytes(file.data!.slice(0), info.data!.mime, info.data!.name)}>Download</Button> : undefined}>
      <div className={`dx-public${info.data && !info.data.can_download ? ' is-kept' : ''}`} {...(info.data && !info.data.can_download ? KEPT : {})}>
        {info.isLoading ? <Skeleton active /> : code === 'email_needed' ? <Confirm token={token!} onDone={(key) => { sessionStorage.setItem(`ss.shared.${token}`, key); setGuest(key); }} /> : code === 'password_needed' || code === 'wrong_password' ? (
          <form className="dx-public-drop" onSubmit={(e) => { e.preventDefault(); setPassword(typed); }}>
            <h1>Password required</h1>
            <Input.Password value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Password" autoFocus />
            {code === 'wrong_password' && <p className="dx-problem" role="alert">{info.error!.message}</p>}
            <Button type="primary" htmlType="submit" disabled={!typed}>Open document</Button>
          </form>
        ) : info.error || !info.data ? <Nothing title={info.error?.message ?? 'This link is not valid anymore'} /> : (
          <>
            <h1>{info.data.name}</h1>
            {file.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : file.error || !file.data ? <Nothing title={file.error?.message ?? 'The document could not be opened'} /> :
              info.data.mime === 'application/pdf' ? <PdfPages data={file.data} /> :
              info.data.mime.startsWith('image/') && url ? <img src={url} alt={info.data.name} className="dx-wide" /> :
              <Nothing title="No preview for this file type">{info.data.can_download ? 'Download it to open it.' : 'Ask the sender for another form of it.'}</Nothing>}
          </>
        )}
      </div>
    </PublicFrame>
  );
}

/** An invited person proves the address with a code from an email. The page never says whether an address was invited. */
function Confirm({ token, onDone }: { token: string; onDone: (guest: string) => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => { setBusy(true); setProblem(null); try { await work(); } catch (error) { setProblem((error as Error).message); } finally { setBusy(false); } };
  const send = () => run(async () => { await call(`/api/public/files/${token}/code`, { email }); setCode(''); });
  const check = () => run(async () => onDone(((await (await call(`/api/public/files/${token}/confirm`, { email, code: code ?? '' })).json()) as { guest: string }).guest));
  return (
    <form className="dx-public-drop" onSubmit={(e) => { e.preventDefault(); void (code === null ? send() : check()); }}>
      {code === null ? (
        <>
          <h1>Confirm your email</h1>
          <p>Type the address the invitation came to. We will send a code to it.</p>
          <Input key="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" placeholder="Email" autoFocus />
        </>
      ) : (
        <>
          <h1>Enter the code</h1>
          <p>If {email} was invited, a code is on its way. It works for 15 minutes.</p>
          <Input key="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="Code" autoFocus />
        </>
      )}
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <Button type="primary" htmlType="submit" loading={busy} disabled={code === null ? !email.includes('@') : code.length !== 6}>{code === null ? 'Send code' : 'Open document'}</Button>
      {code !== null && <Button type="link" onClick={() => { setCode(null); setProblem(null); }}>Use another email or ask for a new code</Button>}
    </form>
  );
}
