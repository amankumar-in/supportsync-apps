// One file on screen as it is: a PDF page by page, a picture, or plain text. Anything else is downloaded.
import { useQuery } from '@tanstack/react-query';
import { Alert, Image, Skeleton, Typography } from 'antd';
import { useEffect, useMemo } from 'react';
import { fetchBytes, previewKind } from '../documents/api';
import { PdfPages } from '../documents/PdfPages';
import { errorText } from '../imports/data';

export function FileView({ path, mime }: { path: string; mime: string }) {
  const kind = previewKind({ mime }); const shown = ['pdf', 'image', 'text'].includes(kind); const file = useQuery({ queryKey: ['file-view', path], queryFn: () => fetchBytes(path), enabled: shown, staleTime: Infinity, gcTime: 0, retry: false });
  const url = useMemo(() => (file.data && kind === 'image' ? URL.createObjectURL(new Blob([file.data.data], { type: file.data.type })) : null), [file.data, kind]); useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!shown) return <Alert type="info" showIcon title="Preview not available" />; if (file.error) return <Alert type="error" showIcon title={errorText(file.error)} />; if (!file.data) return <Skeleton active />;
  if (kind === 'pdf') return <PdfPages data={file.data.data} />; if (url) return <Image src={url} alt="" width="100%" />;
  return <Typography.Paragraph><pre>{new TextDecoder().decode(file.data.data)}</pre></Typography.Paragraph>;
}
