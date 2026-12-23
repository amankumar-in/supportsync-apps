// A PDF drawn page by page, because many phone browsers leave a PDF inside a frame blank. The drawing library loads only when a
// PDF is opened, so the other pages stay light on a slow phone.
import { lazy, Suspense, useEffect, useState } from 'react';
import { Spin } from 'antd';
import '../styles/documents.css';

const PdfPages = lazy(() => import('../modules/documents/PdfPages').then((m) => ({ default: m.PdfPages })));

export function PdfFile({ url, pageLabel, problem }: { url: string; pageLabel?: (page: number, of: number) => string; problem?: string }) {
  const [data, setData] = useState<ArrayBuffer | null>(null);
  useEffect(() => {
    let gone = false; setData(null);
    void fetch(url).then((r) => r.arrayBuffer()).then((d) => { if (!gone) setData(d); });
    return () => { gone = true; };
  }, [url]);
  const wait = <div className="ss-center-block"><Spin /></div>;
  return <Suspense fallback={wait}>{data ? <PdfPages data={data} pageLabel={pageLabel} problemText={problem} /> : wait}</Suspense>;
}
