// A file's small picture in the grid. The server draws pictures and scanned pages; for a PDF made of text the first
// browser that shows it draws the first page and hands it back, so it is drawn once.
import { restrictedHeader } from '../../../lib/restricted';
import { useEffect, useState } from 'react';
import { API_URL } from '../../../config';
import { activeAgency } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { contentPath, fetchBytes, type DocumentRow } from '../api';
import { FileIcon } from './FileIcon';

const headers = (): Record<string, string> => { const id = activeAgency.get(); return { ...(id ? { 'x-agency-id': id } : {}), ...restrictedHeader() }; };

async function firstPage(id: string): Promise<Blob | null> {
  const [{ getDocument }, file] = await Promise.all([import('pdfjs-dist'), fetchBytes(contentPath(id))]);
  const task = getDocument({ data: new Uint8Array(file.data) });
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: 400 / page.getViewport({ scale: 1 }).width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.75));
  } finally { void task.destroy(); }
}

export function Thumb({ doc }: { doc: DocumentRow }) {
  const { can } = useMeta();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false; let made = '';
    const show = (blob: Blob) => { if (!cancelled) { made = URL.createObjectURL(blob); setUrl(made); } };
    setUrl(null);
    if (!doc.sensitive && (doc.mime === 'application/pdf' || doc.mime?.startsWith('image/'))) {
      void fetch(`${API_URL}/api/documents/${doc.id}/thumbnail`, { credentials: 'include', headers: headers() }).then(async (r) => {
        if (r.status === 200) show(await r.blob());
        else if (r.headers.get('x-thumbnail-wanted') === '1' && can('document.edit') && Number(doc.size) < 8_000_000 && !cancelled) {
          const picture = await firstPage(doc.id);
          if (!picture) return;
          show(picture);
          const form = new FormData(); form.append('picture', picture, 'page.jpg');
          await fetch(`${API_URL}/api/documents/${doc.id}/thumbnail`, { method: 'PUT', credentials: 'include', headers: headers(), body: form });
        }
      }).catch(() => { /* The file type icon stays. */ });
    }
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [doc.id, doc.sha256, doc.sensitive, doc.mime, doc.size, can]);
  return <span className="dx-thumb">{url ? <img src={url} alt="" /> : <FileIcon doc={doc} size="large" />}</span>;
}
