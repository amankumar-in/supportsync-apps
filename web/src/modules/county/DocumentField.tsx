// The county's document in a form: drop or choose a file, or pick one that is already on file. And the document itself, page by page, beside the values that are compared with it.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton, Upload } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { LookupInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { contentPath, errorText, fetchBytes } from '../documents/api';
import { PdfPages } from '../documents/PdfPages';
import { storeCountyDocument } from './types';

export function DocumentField({ value, name, onChange, lead }: { /** On a page that waits for it: what the document is for, in a field as tall as the document will be. */ lead?: string;  value?: string | null; name?: string | null; onChange?: (id: string | null, name?: string) => void }) {
  const [busy, setBusy] = useState<number | null>(null); const [problem, setProblem] = useState<string | null>(null); const [stored, setStored] = useState(false);
  const send = async (file: File) => { setBusy(0); setProblem(null); try { const d = await storeCountyDocument(file, setBusy); onChange?.(d.id, d.name); } catch (e) { setProblem(errorText(e)); } finally { setBusy(null); } };
  if (value) return <div className="cy-file"><Icon name="file" /><span>{name ?? 'Document attached'}</span><Button type="text" size="small" icon={<Icon name="close" />} aria-label="Remove document" onClick={() => onChange?.(null)} /></div>;
  return (
    <>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {stored ? <LookupInput object="document" value={undefined} onChange={(id) => onChange?.(id)} placeholder="Search documents" />
        : <Upload.Dragger className={lead ? 'cy-drop is-tall' : 'cy-drop'} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" multiple={false} showUploadList={false} disabled={busy !== null} beforeUpload={(f) => { void send(f as unknown as File); return false; }}>{lead && <Icon name="file" />}<p>{busy === null ? 'Choose or drop the county’s document' : `Uploading, ${busy}%`}</p>{lead && <p className="l-quiet">{lead}</p>}</Upload.Dragger>}
      <Button type="link" size="small" className="cy-other" onClick={() => setStored(!stored)}>{stored ? 'Upload a file' : 'Choose a stored document'}</Button>
    </>
  );
}

export function DocumentView({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['county', 'document', id], queryFn: () => fetchBytes(contentPath(id, { reason: 'Comparing a county referral with its document' })), staleTime: 300_000 }); const [zoom, setZoom] = useState(1);
  const picture = useMemo(() => (q.data?.type.startsWith('image/') ? URL.createObjectURL(new Blob([q.data.data], { type: q.data.type })) : null), [q.data]); useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 12 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The document could not be opened." description={errorText(q.error)} action={<Button size="small" onClick={() => void q.refetch()}>Try again</Button>} />;
  const pdf = q.data.type.includes('pdf');
  return (
    <div className="cy-doc">
      {pdf && <div className="l-flex l-end l-mb8"><Button type="text" size="small" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>Smaller</Button><Button type="text" size="small" disabled={zoom >= 2.5} onClick={() => setZoom(zoom + 0.5)}>Larger</Button></div>}
      <div className="cy-doc-pages" tabIndex={0} aria-label="County’s document">{pdf ? <PdfPages data={q.data.data} zoom={zoom} onZoom={setZoom} /> : picture ? <img src={picture} alt="County’s document" /> : <pre>{new TextDecoder().decode(q.data.data)}</pre>}</div>
    </div>
  );
}
