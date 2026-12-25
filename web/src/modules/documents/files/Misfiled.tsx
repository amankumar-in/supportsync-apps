// "Filed under the wrong person": the one way to put right a file that is about somebody else, also when a signed or finished record holds it.
// The file goes to the right member or back to the unfiled ones, and its record keeps one line about it. Precedent: moving a misfiled scan in Epic and athenahealth.
import { useQuery } from '@tanstack/react-query';
import { App, Form, Input, Modal, Radio } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { ERROR_TYPES } from '../../../platform/EnteredInError';
import { LookupInput } from '../../../platform/FieldInput';
import { act, errorText } from '../api';
import { documentsKey } from './data';

export interface RemovedFile { at: string; by: string }
interface Fileable { id: string; member_id?: string | null; kind?: string | null; locked?: boolean | null; error_at?: string | null; deleted_at?: string | null }

/** Whoever may mark a record as entered in error may also move the file it holds. The server decides (documents/misfiled.ts). */
export function useMisfiled(onDone: () => void) {
  const { can } = useMeta(); const [doc, setDoc] = useState<Fileable | null>(null);
  const may = can('document.edit') && (can('notes.amend_signed') || ERROR_TYPES.some((t) => can(`${t}.delete`)));
  const items = (d: Fileable) => (may && !d.locked && d.kind !== 'record_copy' && (d.member_id || d.error_at) && (!d.deleted_at || d.error_at) ? [{ key: 'misfiled', label: 'Filed under the wrong person', onClick: () => setDoc(d) }] : []);
  return { items, dialog: doc && <Misfiled doc={doc} onClose={() => setDoc(null)} onDone={() => { setDoc(null); onDone(); }} /> };
}

function Misfiled({ doc, onClose, onDone }: { doc: Fileable; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const whose = Form.useWatch('whose', form) ?? 'member';
  const save = async (v: { member_id?: string; reason: string }) => {
    setBusy(true); setProblem(null);
    try { const r = await act<{ unfiled: boolean }>('move_misfiled_document', { document_id: doc.id, member_id: whose === 'member' ? v.member_id : null, reason: v.reason }); message.success(r.unfiled ? 'Moved to the unfiled documents' : 'Moved to the right member'); onDone(); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Filed under the wrong person" okText="Move file" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <p>The file leaves this member’s documents and every record of this member. A signed record keeps one line that a file was removed.</p>
      <Form form={form} layout="vertical" initialValues={{ whose: 'member' }} onFinish={(v) => void save(v as { member_id?: string; reason: string })}>
        <Form.Item name="whose" label="Who the file is about"><Radio.Group options={[{ value: 'member', label: 'Another member' }, { value: 'unknown', label: 'Not known' }]} /></Form.Item>
        {whose === 'member' && <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput purpose="filing" object="member" placeholder="Search members" /></Form.Item>}
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]} validateStatus={problem ? 'error' : undefined} help={problem ?? undefined}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

/** What stays on the record: when and by whom, never whose file it was. */
export const RemovedLines = ({ files }: { files: RemovedFile[] | undefined }) => <>{(files ?? []).map((f) => <p key={f.at + f.by} className="dx-removed">{`A file was removed on ${formatDate(f.at)} by ${f.by}, filed under the wrong person.`}</p>)}</>;
export function RemovedFiles({ object, id }: { object: string; id: string }) {
  const q = useQuery({ queryKey: [...documentsKey, 'removed', object, id], queryFn: () => act<{ removed: RemovedFile[] }>('list_removed_files', { object, record_id: id }), enabled: !['member', 'task'].includes(object) });
  return <RemovedLines files={q.data?.removed} />;
}
