// A saved page or record, read where it stands. Its address needs the person's sign-in, so it is never a link that could be passed on.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { download, fileBytes } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { PdfPages } from '../../documents/PdfPages';
import { failure } from './OfficialPage';

export function SavedFile({ path, name, note, mime, open: first = false }: { path: string; name: string; note?: string; mime: string; open?: boolean }) {
  const [open, setOpen] = useState(first); const [zoom, setZoom] = useState(1); const q = useQuery({ queryKey: ['saved-file', path], queryFn: () => fileBytes(path), enabled: open, staleTime: 300_000 });
  const picture = useMemo(() => (q.data && mime !== 'application/pdf' ? URL.createObjectURL(new Blob([q.data], { type: mime })) : null), [q.data, mime]); useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
  return (
    <div className="wf-saved">
      <div className="l-flex l-mid l-g8"><Icon name="file" /><span className="l-grow l-min0"><b className="l-any">{name}</b>{note && <span className="l-block l-quiet l-small">{note}</span>}</span><Button type="text" size="small" icon={<Icon name="download" />} aria-label={`Download ${name}`} onClick={() => void download(path)} /><Button type="link" size="small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</Button></div>
      {open && (q.error ? <p className="l-bad" role="alert">{failure(q.error)}</p> : !q.data ? <Skeleton active paragraph={{ rows: 6 }} /> : <div className="wf-saved-pages" tabIndex={0} aria-label={name}>{picture ? <img src={picture} alt={name} /> : <PdfPages data={q.data} zoom={zoom} onZoom={setZoom} />}</div>)}
    </div>
  );
}
