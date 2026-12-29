// An upload link: a person outside the agency sends the document asked for. They see what is asked and nothing on file.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { hearSpanish } from '../../../lib/spanish';
import { setPageTitle } from '../../../lib/title';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { LinkStopped } from '../../../ui/heading';
import '../../../styles/documents-files.css';
import { dayWords, useLinkWords } from './words';

/** The server's own sentence about a link it refused (ended, taken back, never there); nothing when it did not answer at all. */
const said = (error: unknown) => (error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : undefined);

export function UploadRequestPage() {
  const { token } = useParams();
  const { t, lang, setLang } = useLinkWords(); setPageTitle(t.sendDocument);
  const info = useQuery({
    queryKey: ['upload-request', token], retry: false,
    queryFn: async () => {
      const response = await fetch(`${API_URL}/api/public/uploads/${token}`, { headers: { 'x-language': lang } }); hearSpanish(response);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message ?? '');
      return body as { agency: string; title: string; expires_at: string; max_bytes: number };
    },
  });
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    setBusy(true); setProblem(null);
    try {
      const form = new FormData();
      for (const file of files) form.append('file', file, file.name);
      const response = await fetch(`${API_URL}/api/public/uploads/${token}`, { method: 'POST', headers: { 'x-language': lang }, body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message ?? t.failed);
      setSent(body.received); setFiles([]);
    } catch (error) { setProblem(error instanceof Error ? error.message : t.failed); }
    finally { setBusy(false); }
  };
  return (
    <PublicFrame agency={{ name: info.data?.agency ?? '' }} lang={lang} tools={<LanguageSwitch lang={lang} setLang={setLang} />} sheet="narrow">
      <div className="dx-public">
        {info.isLoading ? <Skeleton active /> : info.error || !info.data ? <LinkStopped title={said(info.error) || !info.error ? t.ended : t.notLoaded} why={said(info.error)} /> : (
          <>
            <h1>{info.data.title}</h1>
            <p>{t.asks.replace('{agency}', info.data.agency).replace('{date}', dayWords(info.data.expires_at, lang))}</p>
            {sent > 0 && <p role="status"><b>{t.received}</b></p>}
            {problem && <p className="dx-problem" role="alert">{problem}</p>}
            <div className="dx-public-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles([...e.dataTransfer.files]); }}>
              <input ref={input} type="file" multiple hidden onChange={(e) => { setFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
              <Button type={files.length ? 'default' : 'primary'} onClick={() => input.current?.click()}>{t.choose}</Button>
              {files.map((f) => <span key={f.name}>{f.name}</span>)}
              <small>{t.upTo.replace('{size}', String(Math.round(info.data.max_bytes / 1024 / 1024)))}</small>
            </div>
            {files.length > 0 && <Button type="primary" size="large" loading={busy} onClick={() => void send()}>{t.send}</Button>}
          </>
        )}
      </div>
    </PublicFrame>
  );
}
