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
import { PdfPages } from '../PdfPages';

interface Info { agency: string; name: string; mime: string; can_download: boolean; expires_at: string }
async function call(path: string, password: string | null): Promise<Response> {
  const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: password ?? undefined }) });
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  throw Object.assign(new Error(body?.message ?? 'This page could not be loaded.'), { code: body?.code as string | undefined });
}

export function SharedFilePage() {
  const { token } = useParams();
  setPageTitle('Shared document');
  const [password, setPassword] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const info = useQuery({ queryKey: ['shared', token, password], retry: false, queryFn: async () => (await (await call(`/api/public/files/${token}`, password)).json()) as Info });
  const file = useQuery({ queryKey: ['shared-content', token, password], retry: false, enabled: Boolean(info.data), gcTime: 0, queryFn: async () => (await call(`/api/public/files/${token}/content`, password)).arrayBuffer() });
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
      <div className="dx-public">
        {info.isLoading ? <Skeleton active /> : code === 'password_needed' || code === 'wrong_password' ? (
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
