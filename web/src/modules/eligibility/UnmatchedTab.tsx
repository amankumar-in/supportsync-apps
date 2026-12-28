// Answers a payer sent that match no question asked here. A person looks at each one; none is ever put on a member by name.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Nothing } from '../../ui/Page';
import { States } from '../billing/PaymentsFrame';
import { fileHref } from './BatchFiles';
import { errorText } from './shared';
import type { UnmatchedAnswer } from './types';

export const useUnmatched = (on: boolean, reviewed = false) => useQuery({ queryKey: ['eligibility', 'unmatched', reviewed], enabled: on, queryFn: () => api<{ answers: UnmatchedAnswer[] }>(`/api/eligibility/unmatched?reviewed=${reviewed}`) });

export function UnmatchedTab() {
  const { message } = App.useApp(); const client = useQueryClient();
  const [reviewed, setReviewed] = useState(false); const [at, setAt] = useState<UnmatchedAnswer | null>(null); const [busy, setBusy] = useState(false); const [form] = Form.useForm();
  const list = useUnmatched(true, reviewed);
  const save = async (v: { note: string }) => {
    setBusy(true);
    try { await api(`/api/eligibility/unmatched/${at!.id}/review`, { json: v }); void message.success('Marked as reviewed'); setAt(null); void client.invalidateQueries({ queryKey: ['eligibility'] }); }
    catch (e) { void message.error(errorText(e, 'Not saved.')); } finally { setBusy(false); }
  };
  return (
    <>
      <States value={reviewed ? 'all' : 'open'} go={(v) => setReviewed(v === 'all')} options={[{ value: 'open', label: 'To review' }, { value: 'all', label: 'All' }]} />
      {list.error ? <Nothing title="The list could not be loaded" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{errorText(list.error, '')}</Nothing> : <DataTable<UnmatchedAnswer> className="pg-rows" opens={{ run: (a) => { window.location.assign(fileHref(a.id)); } }} cards={['Why', 'Received']} size="middle" rowKey="id" loading={list.isLoading} dataSource={list.data?.answers ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }}
        locale={{ emptyText: <Nothing sign="check" title="No unmatched answers" /> }}
        columns={[
          { title: 'File', render: (_, a) => <><strong>{a.file_name}</strong><span className="bl-under">{a.payer_name ?? 'Unknown payer'}</span></> },
          { title: 'Why', render: (_, a) => <>{a.unmatched}{a.review_note && <div>Reviewed: {a.review_note}</div>}</> },
          { title: 'Received', render: (_, a) => formatDateTime(a.at) },
          { title: '', key: 'do', align: 'right', render: (_, a) => (a.reviewed_at ? null : <Button size="small" onClick={() => { form.resetFields(); setAt(a); }}>Mark as reviewed</Button>) },
        ]} />}
      <Modal title="Mark as reviewed" open={Boolean(at)} onCancel={() => setAt(null)} okText="Mark as reviewed" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v: { note: string }) => void save(v)}><Form.Item name="note" label="What you did" rules={[{ required: true, whitespace: true, message: 'What you did is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form>
      </Modal>
    </>
  );
}
