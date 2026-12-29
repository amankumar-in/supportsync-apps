// "Mark as entered in error" and the list of what was marked, one way for every kind of locked record. Precedent: Epic's "mark as erroneous".
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useMeta } from '../lib/meta';
import type { RecordRow } from '../lib/types';
import { DataTable } from './DataTable';

export const ERROR_TYPES = ['consent', 'referral_out', 'care_plan', 'form_response', 'abn_notice', 'partner_agreement'];

/** For a list, where each row has its own menu: the item sets which record, and the dialog stands once beside the list. */
export function MarkInError({ object, id, onDone, onClose }: { object: string; id: string; onDone: () => void; onClose: () => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const save = async (v: { reason: string }) => {
    setBusy(true); setProblem(null);
    try { await act('mark_entered_in_error', { object, record_id: id, reason: v.reason }); onClose(); message.success('Marked as entered in error'); onDone(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return <Modal open title="Mark as entered in error" okText="Mark as entered in error" okButtonProps={{ danger: true }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    <p>It no longer counts anywhere and leaves the lists and the member website. It stays under “Entered in error”, where it can be read with its papers, and cannot be brought back.</p>
    <Form form={form} layout="vertical" onFinish={(v) => void save(v as { reason: string })}>
      <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]} validateStatus={problem ? 'error' : undefined} help={problem ?? undefined}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
    </Form>
  </Modal>;
}

/** The menu item of a record that may have been made by mistake, and its question. */
export function useMarkInError(object: string, id: string, onDone: () => void) {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  const items = ERROR_TYPES.includes(object) && can(`${object}.delete`) ? [{ key: 'in_error', danger: true, label: 'Mark as entered in error', onClick: () => setOpen(true) }] : [];
  const dialog = open && <MarkInError object={object} id={id} onDone={onDone} onClose={() => setOpen(false)} />;
  return { items, dialog };
}

/** The "Entered in error" list of one kind of record: who marked each, when and why. As an entry of "…" (`items`), with its dialog (`modal`) to stand in the page. */
export function useEnteredInError(object: string) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['in-error', object], enabled: open, queryFn: () => api<{ records: RecordRow[] }>(`/api/o/${object}/query`, { json: { inError: true, pageSize: 200 } }) });
  const known = ERROR_TYPES.includes(object);
  const labels = (r: RecordRow) => (r._labels ?? {}) as Record<string, string | null>;
  return {
    show: () => setOpen(true),
    items: known ? [{ key: 'in-error', label: 'Entered in error', onClick: () => setOpen(true) }] : [],
    modal: known && <Modal open={open} width={900} title="Entered in error" footer={null} onCancel={() => setOpen(false)} destroyOnHidden>
      <DataTable<RecordRow> rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} opens={{ to: (r) => `/entered-in-error/${object}/${r.id}` }} cards={['Member', 'Marked', 'Reason']} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'No records' }} columns={[
        { title: 'Record', key: 'name', render: (_, r) => <strong>{String(r._name ?? r.number ?? '')}</strong> },
        { title: 'Member', key: 'member', render: (_, r) => labels(r).member_id ?? labels(r).organization_id ?? '' },
        { title: 'Marked', key: 'at', render: (_, r) => <>{formatDateTime(String(r.error_at))}<br />{String(r.error_by_name ?? '')}</> },
        { title: 'Reason', key: 'why', render: (_, r) => String(r.error_reason ?? '') },
      ]} />
    </Modal>,
  };
}

export function EnteredInError({ object }: { object: string }) {
  const list = useEnteredInError(object);
  if (!list.items.length) return null;
  return <><Button onClick={list.show}>Entered in error</Button>{list.modal}</>;
}
