// The source document beside the keyed form, so that the two can be compared (research CM-S04). Precedent: Kofax and Hyland's keying screen: the image on
// one side, the fields on the other. The file itself is never changed; all of them are listed under Referral documents.
import { useQuery } from '@tanstack/react-query';
import { Skeleton, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { contentPath, errorText, fetchBytes, previewKind, type ListResult } from '../documents/api';
import { PdfPages } from '../documents/PdfPages';

export function Original({ referralId }: { referralId: string }) {
  const { can } = useMeta();
  const list = useQuery({ queryKey: ['referral-original', referralId], enabled: can('document.view'), queryFn: () => api<ListResult>(`/api/documents?object=referral&record=${referralId}&pageSize=50`) });
  const doc = [...(list.data?.documents ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)).find((d) => ['pdf', 'image'].includes(previewKind(d)));
  const [file, setFile] = useState<{ data: ArrayBuffer; url: string } | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!doc) return;
    let url = ''; let gone = false;
    setFile(null); setProblem('');
    fetchBytes(contentPath(doc.id)).then((f) => { if (gone) return; url = URL.createObjectURL(new Blob([f.data], { type: f.type })); setFile({ data: f.data, url }); }).catch((e) => setProblem(errorText(e)));
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!doc) return null;
  return (
    <section className="ri-card ri-original" aria-label="Original document">
      <Typography.Title level={5}>{doc.name}</Typography.Title>
      {problem ? <p role="alert">{problem}</p> : !file ? <Skeleton active />
        : previewKind(doc) === 'pdf' ? <PdfPages data={file.data} className="ri-original-pages" /> : <img src={file.url} alt={doc.name} className="ri-original-image" />}
    </section>
  );
}
