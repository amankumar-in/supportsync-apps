// A file of the member website opens on the page, and saving a copy asks first.
// Precedent: MyChart shows a visit note and a letter in the page; a copy on the device is a step the person chooses
// and is warned about (PORT-152). Documents did it this way already; visit notes, files in messages, bills and
// copies of consents saved to the device without a word.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button } from 'antd';
import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { portalDownload, portalFile } from './api';
import { usePortal } from './context';
import { Loading, Trouble } from './pages';
import { BackLink } from './parts';
import { PdfFile } from './pdf';
import { say } from './say';

/** Saves a copy on the device, after the person was told that it leaves the protection of this website. */
export function useSaveCopy() {
  const { t } = usePortal(); const { message, modal } = App.useApp();
  return (path: string) => void modal.confirm({ title: t.saveCopy, content: t.saveCopyWarning, okText: t.download, cancelText: t.cancel, onOk: () => portalDownload(path).catch((e: unknown) => void message.error(say(e, t))) });
}

const PATHS: Record<string, (id: string) => string> = { note: (id) => `/api/portal/notes/${id}/file`, message: (id) => `/api/portal/messages/files/${id}` };

/** One file, shown on the page: /my/file/note/<id> and /my/file/message/<id>. The link that leads here gives the title. */
export function FilePage() {
  const { t } = usePortal(); const { kind = '', id = '' } = useParams(); const navigate = useNavigate(); const save = useSaveCopy();
  const title = (useLocation().state as { title?: string } | null)?.title ?? (kind === 'note' ? t.notes : t.documents);
  const path = PATHS[kind]?.(id);
  const file = useQuery({ queryKey: ['portal-file', kind, id], enabled: Boolean(path), staleTime: Infinity, gcTime: 0, queryFn: () => portalFile(path!) });
  const url = file.data?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const image = file.data?.type.startsWith('image/'); const pdf = file.data?.type === 'application/pdf';
  return (
    <>
      <BackLink label={t.backStep} onClick={() => void navigate(-1)} />
      <h1 className="pt-hello">{title}</h1>
      {path && <Button type="primary" size="large" block onClick={() => save(path)}>{t.download}</Button>}
      {file.isLoading && <Loading />}
      {file.error && <Trouble error={file.error} retry={() => void file.refetch()} />}
      {url && image && <img className="pt-doc-image" src={url} alt={title} />}
      {url && pdf && <><PdfFile url={url} pageLabel={t.pageOf} problem={t.docNoPreview} /><a className="pt-link" href={url} target="_blank" rel="noreferrer">{t.openFull}</a></>}
      {url && !image && !pdf && <Alert type="info" showIcon title={t.docNoPreview} />}
    </>
  );
}
