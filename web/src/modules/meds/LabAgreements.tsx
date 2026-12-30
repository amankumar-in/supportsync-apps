// The labs the agency has a signed interface agreement with. A lab gets an electronic connection only after one is on file; no
// connection exists yet, so every lab reads Not connected and orders go by requisition (CLIN-242).
import { useOpened } from '../../lib/opened';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Status } from '../../ui/Page';
import { uploadFile } from '../documents/api';
import { problem, useFile } from './parts';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const labelOf = (r: RecordRow, k: string) => (r._labels as Record<string, string> | undefined)?.[k] ?? '';

export function Agreements({ onOpen, onAdd }: { onOpen: ((r: RecordRow) => void) | null; onAdd: () => void }) {
  const file = useFile();
  const q = useQuery({ queryKey: ['meds', 'lab-agreements'], queryFn: () => listRecords('lab_agreement', { pageSize: 200 }) });
  const ended = (r: RecordRow) => Boolean(r.ends_on) && String(r.ends_on).slice(0, 10) < agencyToday();
  return <DataTable<RecordRow> rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} opens={onOpen ? { run: onOpen } : null} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Electronic connection', 'Date signed']} locale={{ emptyText: q.error ? problem(q.error, 'Agreements could not be loaded.') : <Nothing sign="flask" title="No lab agreements" action={onOpen && <Button type="primary" icon={<Icon name="plus" />} onClick={onAdd}>New agreement</Button>}>Orders are sent to the lab and results are filed by hand. Add the signed agreement with a lab before results can arrive electronically.</Nothing> }} columns={[
    { title: 'Lab', render: (_, r) => <strong>{labelOf(r, 'organization_id')}</strong> },
    { title: 'Electronic connection', render: () => <Status tone="none">Not connected</Status> },
    { title: 'Date signed', render: (_, r) => formatDate(r.signed_on) },
    { title: 'Signed by', render: (_, r) => String(r.signed_by ?? '') },
    { title: 'End date', render: (_, r) => (ended(r) ? <span className="md-tags">{formatDate(r.ends_on)} <Status tone="warn">Ended</Status></span> : formatDate(r.ends_on)) },
    { title: 'Agreement file', render: (_, r) => <Button type="link" className="md-link" onClick={() => file(`/api/documents/${String(r.document_id)}/content`)}>{labelOf(r, 'document_id') || 'Open file'}</Button> },
  ]} />;
}

export function AgreementDialog({ record, onClose }: { record: RecordRow | null; onClose: () => void }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null); const [picked, setPicked] = useState<File | null>(null); const asOpened = useOpened(record);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setFailed(null);
    try {
      let document_id = (record?.document_id as string | undefined) ?? null;
      if (picked) {
        const sent = await uploadFile('/api/documents/upload', picked, { on_duplicate: 'keep_both', description: 'Lab interface agreement' }, () => undefined).done;
        document_id = (sent.results?.[0] as { document?: { id: string } } | undefined)?.document?.id ?? null;
        if (!document_id) throw new Error('The file could not be saved.');
      }
      const body = { ...v, document_id };
      if (record) await api(`/api/o/lab_agreement/${record.id}`, { method: 'PATCH', json: asOpened(body) }); else await api('/api/o/lab_agreement', { json: body });
      void message.success('Agreement saved'); onClose();
    } catch (e) { setFailed(problem(e, e instanceof Error ? e.message : undefined)); } finally { setBusy(false); }
  };
  const remove = () => modal.confirm({ title: 'Delete this agreement?', content: 'The lab then reads as having no agreement. The file stays in Documents.', okText: 'Delete agreement', okButtonProps: { danger: true }, cancelText: 'Keep agreement', onOk: async () => { try { await api(`/api/o/lab_agreement/${record!.id}`, { method: 'DELETE' }); void message.success('Agreement deleted'); onClose(); } catch (e) { setFailed(problem(e)); } } });
  return (
    <Modal open title={record ? 'Edit agreement' : 'New agreement'} width={640} onCancel={onClose} destroyOnHidden footer={<div className="md-foot">{record && <Button danger className="md-left" onClick={remove}>Delete agreement</Button>}<Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save agreement</Button></div>}>
      <Form form={form} layout="vertical" initialValues={record ? { organization_id: record.organization_id, signed_on: record.signed_on, signed_by: record.signed_by, ends_on: record.ends_on, notes: record.notes } : undefined} onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Notice of={[failed && { tone: 'bad', title: failed }]} />
        <Form.Item name="organization_id" label="Lab" rules={need('Lab')}><LookupInput object="organization" initialLabel={record ? labelOf(record, 'organization_id') : undefined} /></Form.Item>
        <div className="md-two"><Form.Item name="signed_on" label="Date signed" rules={need('Date signed')}><DateInput /></Form.Item><Form.Item name="signed_by" label="Signed by" rules={need('Signed by')}><Input maxLength={160} /></Form.Item></div>
        <Form.Item name="file" label="Agreement file" required rules={[{ validator: () => (picked || record?.document_id ? Promise.resolve() : Promise.reject(new Error('Agreement file is required.'))) }]} extra={!picked && record?.document_id ? `On file: ${labelOf(record, 'document_id')}` : undefined}>
          <Upload maxCount={1} beforeUpload={(f) => { setPicked(f); void form.validateFields(['file']).catch(() => undefined); return false; }} onRemove={() => setPicked(null)} fileList={picked ? [{ uid: '1', name: picked.name }] : []}><Button icon={<Icon name="upload" />}>{record ? 'Replace file' : 'Select file'}</Button></Upload>
        </Form.Item>
        <Form.Item name="ends_on" label="End date"><DateInput /></Form.Item>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}
