// A file as it went to or came from a payer: one segment to a line, to read, copy or download.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Notice } from '../../ui/Page';
import { fetchText } from './data';
import { copyText, LoadError, saveText } from './shared';

export interface PayerFileRow { source: string; id: string; kind: string; direction: 'out' | 'in'; name: string | null; number: string | null; at: string; who: string | null; payer: string | null; result: string | null; attention: number; about: string | null; about_id: string | null }
export const FILE_KIND: Record<string, string> = {
  '837': 'Claims (837)', ta1: 'Envelope acknowledgment (TA1)', '999': 'File acknowledgment (999)', '277ca': 'Claim acknowledgment (277CA)', '835': 'Remittance (835)',
  '276': 'Claim status request (276)', '277': 'Claim status answer (277)', '270': 'Eligibility request (270)', '271': 'Eligibility answer (271)',
};
export const fileName = (f: Pick<PayerFileRow, 'name' | 'number' | 'kind'>) => f.name ?? `${f.number}-${f.kind}.edi`;
/** Segments end with the character that stands last in the ISA segment. */
const inLines = (text: string) => { const end = text.startsWith('ISA') ? text.charAt(105) : '~'; return /[\r\n]/.test(end) ? text : text.replace(/[\r\n]+/g, '').split(end).join(`${end}\n`).trim(); };
const hashOf = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function PayerFileDrawer({ file, onClose }: { file: PayerFileRow | null; onClose: () => void }) { return file ? <Viewer key={`${file.source}-${file.id}`} file={file} onClose={onClose} /> : null; }
function Viewer({ file, onClose }: { file: PayerFileRow; onClose: () => void }) {
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['billing', 'payer-file', file.source, file.id], staleTime: Infinity, queryFn: async () => { const f = await fetchText(`/payer-files/${file.source}/${file.id}`); return { ...f, changed: Boolean(f.sha256) && (await hashOf(f.text)) !== f.sha256 }; } });
  return (
    <Drawer open size={960} onClose={onClose} title={fileName(file)} footer={<div className="bl-dialog-foot"><span /><Button onClick={onClose}>Close</Button>{q.data && <><Button onClick={() => void copyText(q.data.text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button><Button type="primary" onClick={() => saveText(fileName(file), q.data.text)}>Download</Button></>}</div>}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the file" /> : !q.data ? <Skeleton active paragraph={{ rows: 12 }} /> : <>
        <Notice of={[q.data.changed && { tone: 'bad', title: 'This file doesn’t match the stored original', why: 'Its fingerprint does not match. Do not use it, and tell your administrator.' }]} />
        <pre className="bl-file">{inLines(q.data.text)}</pre>
      </>}
    </Drawer>
  );
}
