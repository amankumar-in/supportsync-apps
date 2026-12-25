// The order form and BAA of a sale (SCRM-234, 235). Each is a PDF that both sides sign here; a sale is won only when both are signed.
import { UploadOutlined } from '@ant-design/icons';
import { App, Button, Card, Space, Tag, Upload } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { errorText } from '../../console/api';
import { isCompany, useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { uploadFile } from '../documents/api';
import { StartSigningButton } from '../documents/sign/StartSigning';

type State = 'none' | 'not_sent' | 'draft' | 'waiting' | 'one_side' | 'declined' | 'expired' | 'signed';
interface Paper { category: 'order_form' | 'baa'; signed: boolean; state: State; request_id: string | null; file: { document_id: string; name: string } | null; who: string[] }
const STATE: Record<State, [color: string | undefined, words: string]> = { none: [undefined, 'No file'], not_sent: [undefined, 'Not sent'], draft: [undefined, 'Draft, not sent'], waiting: ['blue', 'Waiting for'], one_side: ['orange', 'Signed by one side only'], declined: ['red', 'Declined'], expired: ['red', 'Expired'], signed: ['green', 'Signed'] };
/** The states from which the same file can go out again. */
const CAN_SEND: State[] = ['not_sent', 'one_side', 'declined', 'expired'];
const WORDS = { order_form: 'Order form', baa: 'Business associate agreement' } as const;

export function OpportunityPapers({ opportunity }: { opportunity: RecordRow }) {
  const { meta, can } = useMeta();
  const company = isCompany(meta) && opportunity.pipeline === 'new_agency';
  const client = useQueryClient();
  const { message } = App.useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['sales-papers', opportunity.id], enabled: company, queryFn: () => api<{ papers: Paper[] }>(`/api/sales/papers?opportunity=${opportunity.id}`) });
  if (!company || !query.data?.papers.length) return null;
  const add = async (category: string, file: File) => {
    setBusy(category);
    try {
      await uploadFile('/api/documents/upload', file, { object: 'opportunity', record_id: opportunity.id, category, on_duplicate: 'keep_both' }, () => undefined).done;
      await client.invalidateQueries({ queryKey: ['sales-papers', opportunity.id] });
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <Card size="small" title="Order and BAA" className="ss-full ss-gap-bottom">
      <Space orientation="vertical" className="ss-full">
        {query.data.papers.map((p) => (
          <Space key={p.category} wrap>
            <strong>{WORDS[p.category]}</strong>
            <Tag color={STATE[p.state][0]}>{p.state === 'waiting' && p.who.length ? `${STATE.waiting[1]} ${p.who.join(', ')}` : STATE[p.state][1]}</Tag>
            {p.file && <Link to={p.state === 'signed' || !p.request_id ? `/documents/${p.file.document_id}` : `/documents/signing/${p.request_id}`}>{p.file.name}</Link>}
            {p.file && CAN_SEND.includes(p.state) && <StartSigningButton documentId={p.file.document_id} object="opportunity" recordId={opportunity.id} size="small">{p.state === 'not_sent' ? 'Send for signature' : 'Send again'}</StartSigningButton>}
            {!p.signed && can('document.create') && <Upload accept="application/pdf" showUploadList={false} beforeUpload={(file) => { void add(p.category, file); return false; }}><Button size="small" icon={<UploadOutlined />} loading={busy === p.category}>{p.file ? 'Add new PDF' : 'Add PDF'}</Button></Upload>}
          </Space>
        ))}
      </Space>
    </Card>
  );
}
