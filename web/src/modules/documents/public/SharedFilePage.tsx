// A document someone shared by link. No account; the page names the agency and the document and nobody else.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { setPageTitle } from '../../../lib/title';
import { LanguageSwitch, PublicFrame } from '../../calendar/public/PublicFrame';
import { Nothing } from '../../../ui/Page';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { saveBytes } from '../api';
import { PdfPages } from '../PdfPages';
import { hearSpanish } from '../../../lib/spanish';
import { useLinkWords, type Lang } from './words';

interface Info { agency: string; name: string; mime: string; can_download: boolean; expires_at: string }
async function call(path: string, password: string | null, lang: Lang): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-language': lang }, body: JSON.stringify({ password: password ?? undefined }) });
  hearSpanish(response); if (response.ok) return response;
  const body = await response.json().catch(() => null);
  throw Object.assign(new Error(body?.message ?? ''), { code: body?.code as string | undefined });
}

export function SharedFilePage() {
  const { token } = useParams();
  const { t, lang, setLang } = useLinkWords(); setPageTitle(t.shared);
  const [password, setPassword] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const info = useQuery({ queryKey: ['shared', token, password], retry: false, queryFn: async () => (await (await call(`/api/public/files/${token}`, password, lang)).json()) as Info });
  const file = useQuery({ queryKey: ['shared-content', token, password], retry: false, enabled: Boolean(info.data), gcTime: 0, queryFn: async () => (await call(`/api/public/files/${token}/content`, password, lang)).arrayBuffer() });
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
    <PublicFrame agency={agency} lang={lang} tools={<><LanguageSwitch lang={lang} setLang={setLang} />{info.data?.can_download && file.data && <Button onClick={() => saveBytes(file.data!.slice(0), info.data!.mime, info.data!.name)}>{t.download}</Button>}</>}>
      <div className="dx-public">
        {info.isLoading ? <Skeleton active /> : code === 'password_needed' || code === 'wrong_password' ? (
          <form className="dx-public-drop" onSubmit={(e) => { e.preventDefault(); setPassword(typed); }}>
            <h1>{t.passwordNeeded}</h1>
            <Input.Password value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t.password} autoFocus />
            {code === 'wrong_password' && <p className="dx-problem" role="alert">{info.error!.message}</p>}
            <Button type="primary" htmlType="submit" disabled={!typed}>{t.open}</Button>
          </form>
        ) : info.error || !info.data ? <Nothing title={info.error ? info.error.message || t.notLoaded : t.ended} /> : (
          <>
            <h1>{info.data.name}</h1>
            {file.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : file.error || !file.data ? <Nothing title={file.error?.message || t.notOpened} /> :
              info.data.mime === 'application/pdf' ? <PdfPages data={file.data} /> :
              info.data.mime.startsWith('image/') && url ? <img src={url} alt={info.data.name} className="dx-wide" /> :
              <Nothing title={t.noPreview}>{info.data.can_download ? t.getIt : t.askSender}</Nothing>}
          </>
        )}
      </div>
    </PublicFrame>
  );
}
