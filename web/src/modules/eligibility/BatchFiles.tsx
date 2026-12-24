// The files of a batch that went by file: where each one stands, what came back, and what a person can still do about it. Precedent: Waystar's batch eligibility file list.
import { useMeta } from '../../lib/meta';
import { App, Button, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Section, Status } from '../../ui/Page';
import { count, errorText } from './shared';
import type { BatchFile, BatchMessage } from './types';

const FILE_STATE: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'none' }> = {
  built: { label: 'Built, not sent', tone: 'none' }, sent: { label: 'Sent', tone: 'none' }, envelope_acknowledged: { label: 'Envelope accepted', tone: 'none' }, format_accepted: { label: 'Format accepted', tone: 'none' },
  partly_answered: { label: 'Partly answered', tone: 'none' }, answered: { label: 'Answered', tone: 'good' }, rejected_envelope: { label: 'Rejected at envelope', tone: 'bad' }, rejected: { label: 'Rejected', tone: 'bad' }, failed: { label: 'Not sent', tone: 'bad' },
};
const KIND: Record<string, string> = { '270': 'Questions (270)', TA1: 'Envelope receipt (TA1)', '999': 'Format receipt (999)', '271': 'Answers (271)' };
export const fileHref = (id: string) => `/api/eligibility/messages/${id}/file`;

/** The last step a file reached, with its time. */
const reached = (f: BatchFile) => f.answered_at ? ['Answered', f.answered_at] : f.format_at ? ['Format receipt', f.format_at] : f.envelope_at ? ['Envelope receipt', f.envelope_at] : f.sent_at ? ['Sent', f.sent_at] : ['Built', f.built_at];

export function BatchFiles({ batchId, files, messages, mayRun, onChanged }: { batchId: string; files: BatchFile[]; messages: BatchMessage[]; mayRun: boolean; onChanged: () => void }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const [adding, setAdding] = useState(false);
  if (!files.length) return null;
  const payers = [...new Map(files.map((f) => [f.payer_id, f.payer_name])).keys()];
  const out = (file: BatchFile) => messages.find((m) => m.file_id === file.id && m.direction === 'out');
  const add = async (file: File, payerId: string) => {
    setAdding(true);
    try {
      const taken = await api<{ message: string }>(`/api/eligibility/batches/${batchId}/answers`, { json: { content: await file.text(), file_name: file.name, payer_id: payerId } });
      void message.success(taken.message); onChanged();
    } catch (e) { void message.error(errorText(e, 'The file was not read.')); } finally { setAdding(false); }
  };
  const sent = (file: BatchFile) => modal.confirm({
    title: 'Mark this file as uploaded?', content: `Do this after you uploaded ${file.file_name} on the payer’s website.`, okText: 'Mark as uploaded',
    onOk: async () => { try { await api(`/api/eligibility/batches/${batchId}/files/${file.id}/sent`, { json: {} }); onChanged(); } catch (e) { void message.error(errorText(e, 'The file was not marked.')); } },
  });
  const byHand = files.some((f) => f.route === 'manual' || f.state !== 'answered');
  return (
    <>
      <Section title="Files">
        <DataTable<BatchFile> opens={null} cards={['Status', 'Last step']} size="small" rowKey="id" dataSource={files} pagination={false}
          columns={[
            { title: 'File', render: (_, f) => <><strong>{f.file_name}</strong><div>{f.payer_name} · {count(f.inquiries, 'member')}{f.test_file ? ' · Test file' : ''}{f.simulated ? ' · Simulated' : ''}</div></> },
            { title: 'Status', render: (_, f) => <><Status tone={FILE_STATE[f.state]?.tone ?? 'none'}>{FILE_STATE[f.state]?.label ?? f.state}</Status>{f.overdue_at && <> <Status tone="warn">Answer overdue</Status></>}{f.problem && <div>{f.problem}</div>}</> },
            { title: 'Last step', render: (_, f) => { const [label, at] = reached(f); return <>{label}<div>{formatDateTime(at as string)}</div></>; } },
            ...(mayRun ? [{ title: '', key: 'more', align: 'right' as const, render: (_: unknown, f: BatchFile) => <MoreActions items={[
              ...(out(f) && can('eligibility.messages') ? [{ key: 'download', label: 'Download the file', onClick: () => { window.location.assign(fileHref(out(f)!.id)); } }] : []),
              ...(f.route === 'manual' && f.state === 'built' ? [{ key: 'sent', label: 'Mark as uploaded', onClick: () => sent(f) }] : []),
            ]} /> }] : []),
          ]} />
        {mayRun && byHand && <div className="ss-gap-top">{payers.map((payerId) => (
          <Upload key={payerId} accept=".x12,.edi,.txt,.dat,.271,.999,.ta1" showUploadList={false} beforeUpload={(file) => { void add(file, payerId); return false; }}>
            <Button loading={adding}>{payers.length > 1 ? `Add a file from ${files.find((f) => f.payer_id === payerId)!.payer_name}` : 'Add a file from the payer'}</Button>
          </Upload>
        ))}</div>}
      </Section>
      <Section title="Sent and received">
        <DataTable<BatchMessage> opens={mayRun ? { run: (m) => { window.location.assign(fileHref(m.id)); } } : null} cards={['File', 'Time']} size="small" rowKey="id" dataSource={messages} pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
          columns={[
            { title: 'Kind', render: (_, m) => <><strong>{KIND[m.kind] ?? m.kind}</strong>{m.unmatched && <> <Status tone="warn">Matched no question</Status></>}</> },
            { title: 'File', dataIndex: 'file_name' },
            { title: 'Time', render: (_, m) => <>{m.direction === 'out' ? 'Sent' : 'Received'} {formatDateTime(m.at)}</> },
          ]} />
      </Section>
    </>
  );
}
