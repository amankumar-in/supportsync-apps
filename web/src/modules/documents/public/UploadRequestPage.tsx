// An upload link: a person outside the agency sends the document asked for. They see what is asked and nothing on file.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { formatDate } from '../../../lib/format';
import { setPageTitle } from '../../../lib/title';
import { PublicFrame } from '../../calendar/public/PublicFrame';
import { Nothing } from '../../../ui/Page';
import '../../../styles/documents-files.css';

export function UploadRequestPage() {
  const { token } = useParams();
  setPageTitle('Send a document');
  const info = useQuery({
    queryKey: ['upload-request', token], retry: false,
    queryFn: async () => {
      const response = await fetch(`${API_URL}/api/public/uploads/${token}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message ?? 'This page could not be loaded.');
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
      const response = await fetch(`${API_URL}/api/public/uploads/${token}`, { method: 'POST', body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message ?? 'The upload failed. Try again.');
      setSent(body.received); setFiles([]);
    } catch (error) { setProblem(error instanceof Error ? error.message : 'The upload failed. Try again.'); }
    finally { setBusy(false); }
  };
  return (
    <PublicFrame agency={{ name: info.data?.agency ?? '' }}>
      <div className="dx-public">
        {info.isLoading ? <Skeleton active /> : info.error || !info.data ? <Nothing title={info.error?.message ?? 'This link is not valid anymore'} /> : (
          <>
            <h1>{info.data.title}</h1>
            <p>{info.data.agency} asks you to send this. The link works until {formatDate(info.data.expires_at)}.</p>
            {sent > 0 && <p role="status"><b>Received. You can close this page.</b></p>}
            {problem && <p className="dx-problem" role="alert">{problem}</p>}
            <div className="dx-public-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles([...e.dataTransfer.files]); }}>
              <input ref={input} type="file" multiple hidden onChange={(e) => { setFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
              <Button onClick={() => input.current?.click()}>Choose files</Button>
              {files.map((f) => <span key={f.name}>{f.name}</span>)}
              <small>Up to {Math.round(info.data.max_bytes / 1024 / 1024)} MB each</small>
            </div>
            <Button type="primary" size="large" disabled={!files.length} loading={busy} onClick={() => void send()}>Send</Button>
          </>
        )}
      </div>
    </PublicFrame>
  );
}
