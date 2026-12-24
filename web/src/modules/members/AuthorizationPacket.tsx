// The files to upload to a plan's form or portal (ELIG-180). The person picks the clinical attachments; the sheet of request details is made from the record.
import { useQuery } from '@tanstack/react-query';
import { Checkbox, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { api, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Notice } from '../../ui/Page';

interface Doc { id: string; name: string; sensitive: boolean | null; document_date: string | null; category_name?: string | null }

export function PacketDialog({ authorizationId, memberId, onClose }: { authorizationId: string; memberId: string; onClose: () => void }) {
  const docs = useQuery({ queryKey: ['packet-documents', memberId], queryFn: () => api<{ documents: Doc[] }>(`/api/documents?member=${memberId}&pageSize=200`) });
  const [chosen, setChosen] = useState<string[]>([]); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const rows = docs.data?.documents ?? []; const sensitive = rows.some((d) => d.sensitive && chosen.includes(d.id));
  const make = async () => {
    setBusy(true); setProblem(null);
    try { await download(`/api/authorizations/${authorizationId}/packet`, { documentIds: chosen, reason: sensitive ? reason : undefined }); onClose(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not make the packet.'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title="Request packet" okText="Download packet" confirmLoading={busy} onOk={() => void make()} onCancel={onClose}>
      <Notice of={[problem && { tone: 'bad', title: problem }, docs.error && { tone: 'bad', title: 'The documents could not be loaded' }]} />
      <Form layout="vertical">
        <Form.Item label="Files to include" extra="A sheet with the request details is always included.">
          {docs.isLoading ? <Skeleton active title={false} paragraph={{ rows: 3 }} /> : rows.length
            ? <Checkbox.Group className="cs-auth-files" value={chosen} onChange={(v) => setChosen(v as string[])} options={rows.map((d) => ({ value: d.id, label: [d.name, d.document_date && formatDate(d.document_date)].filter(Boolean).join(' · ') }))} />
            : 'No documents on this member'}
        </Form.Item>
        {sensitive && <Form.Item label="Why these sensitive documents go to the plan" required><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></Form.Item>}
      </Form>
    </Modal>
  );
}
