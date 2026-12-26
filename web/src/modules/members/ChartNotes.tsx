// What sits on top of a member's chart: the photo and the sticky notes. Precedent: the Epic Storyboard and its sticky note.
import { Face } from '../../ui/Face';
import { CloseOutlined, PushpinOutlined, UserOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Avatar, Button, Checkbox, Dropdown, Form, Input, Modal, Segmented, Select, Tooltip, Upload } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { act, usePhoto } from '../cards/data';
import { contentPath, errorText, uploadFile } from '../documents/api';

interface Sticky { id: string; text: string; category: string | null; is_alert: boolean; visibility: 'staff' | 'me'; show_until: string | null; created_at: string; author: string | null; mine: boolean }

export function MemberPhoto({ member, size = 48, canEdit }: { member: RecordRow; size?: number; canEdit?: boolean }) {
  const { message } = App.useApp(); const client = useQueryClient();
  const [busy, setBusy] = useState(false); const [big, setBig] = useState(false);
  const id = member.photo_id ? String(member.photo_id) : null; const photo = usePhoto(id ? contentPath(id) : null);
  const name = `${String(member.first_name ?? '')} ${String(member.last_name ?? '')}`.trim();
  const save = async (document_id: string | null) => { await act('set_member_photo', { member_id: member.id, document_id }); void client.invalidateQueries({ queryKey: ['record', 'member'] }); void client.invalidateQueries(); };
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const done = await uploadFile('/api/documents/upload', file, { object: 'member', record_id: String(member.id), description: 'Member photo', on_duplicate: 'keep_both' }, () => undefined).done;
      const doc = done.results?.[0]?.document; if (!doc) throw new Error(done.results?.[0]?.message ?? 'The picture was not saved.');
      await save(doc.id);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  // Without a photo: the person's initials, as everywhere else.
  const face = photo.url ? <Avatar size={size} src={photo.url} alt={`Photo of ${name}`} /> : size >= 48 ? <Face name={name} size="head" /> : <Avatar size={size} icon={<UserOutlined />} alt="" />;
  if (!canEdit) return face;
  return (
    <>
      <Dropdown trigger={['click']} menu={{ items: [
        ...(photo.url ? [{ key: 'view', label: 'View photo', onClick: () => setBig(true) }] : []),
        { key: 'new', label: <Upload accept="image/jpeg,image/png" showUploadList={false} beforeUpload={(file) => { void upload(file); return false; }}>{id ? 'Replace photo' : 'Add photo'}</Upload> },
        ...(id ? [{ key: 'off', label: 'Remove photo', danger: true, onClick: () => void save(null).catch((e: unknown) => message.error(errorText(e))) }] : []),
      ] }}><button type="button" className="mb-photo" aria-label={id ? 'Member photo' : 'Add photo'} aria-busy={busy}>{face}</button></Dropdown>
      <Modal open={big} footer={null} title={name} onCancel={() => setBig(false)} width={420}>{photo.url && <img className="mb-photo-big" src={photo.url} alt={`Photo of ${name}`} />}</Modal>
    </>
  );
}

const key = (memberId: string) => ['sticky-notes', memberId];
/** The alerts on a chart, for every screen about the member. */
export const useAlerts = (memberId?: string) => (useQuery({ queryKey: key(memberId ?? ''), enabled: Boolean(memberId), queryFn: () => act<{ notes: Sticky[] }>('list_sticky_notes', { member_id: memberId }) }).data?.notes ?? []).filter((n) => n.is_alert);
export function StickyNotes({ memberId }: { memberId: string }) {
  const { can, picklist } = useMeta(); const canEdit = can('member.edit'); const { message } = App.useApp(); const client = useQueryClient();
  const { data } = useQuery({ queryKey: key(memberId), queryFn: () => act<{ notes: Sticky[] }>('list_sticky_notes', { member_id: memberId }) });
  const [editing, setEditing] = useState<Sticky | null>(null);
  if (!data?.notes.length) return null;
  const remove = async (n: Sticky) => { try { await act('delete_sticky_note', { note_id: n.id }); void client.invalidateQueries({ queryKey: key(memberId) }); } catch (e) { void message.error(errorText(e)); } };
  return (
    <ul className="mb-stickies" aria-label="Sticky notes">
      {data.notes.map((n) => (
        <li key={n.id} className={n.is_alert ? 'mb-sticky is-alert' : 'mb-sticky'}>
          {n.is_alert ? <WarningOutlined aria-hidden /> : <PushpinOutlined aria-hidden />}
          <span className="mb-sticky-text">{n.mine ? <button type="button" className="mb-sticky-edit" onClick={() => setEditing(n)}>{n.text}</button> : n.text}<small>{n.category ? `${picklist('sticky_note_category')?.options.find((o) => o.value === n.category)?.label ?? ''} · ` : ''}{n.visibility === 'me' ? 'Only you' : n.author}{n.show_until ? `, until ${formatDate(n.show_until)}` : ''}</small></span>
          {(n.mine || (n.is_alert && canEdit)) && <Tooltip title={n.is_alert ? 'Dismiss' : 'Remove'}><Button type="text" size="small" icon={<CloseOutlined />} aria-label={n.is_alert ? 'Dismiss alert' : 'Remove sticky note'} onClick={() => void remove(n)} /></Tooltip>}
        </li>
      ))}
      {editing && <StickyDialog memberId={memberId} note={editing} onClose={() => setEditing(null)} />}
    </ul>
  );
}
export function AddStickyNote({ memberId }: { memberId: string }) {
  const [open, setOpen] = useState(false);
  return <><Button icon={<PushpinOutlined />} onClick={() => setOpen(true)}>Add sticky note</Button>{open && <StickyDialog memberId={memberId} onClose={() => setOpen(false)} />}</>;
}
function StickyDialog({ memberId, note, onClose }: { memberId: string; note?: Sticky; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const { picklist } = useMeta();
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await act('save_sticky_note', { member_id: memberId, ...(note ? { note_id: note.id } : {}), text: v.text, visibility: v.visibility, show_until: v.show_until ?? null, category: v.category ?? null, is_alert: v.is_alert ?? false }); void client.invalidateQueries({ queryKey: key(memberId) }); onClose(); }
    catch (e) { void message.error(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title="Sticky note" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={440} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ text: note?.text, category: note?.category ?? undefined, is_alert: note?.is_alert ?? false, visibility: note?.visibility ?? 'staff', show_until: note?.show_until?.slice(0, 10) }}>
        <Form.Item name="text" label="Text" rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea rows={3} maxLength={500} showCount autoFocus /></Form.Item>
        <Form.Item name="category" label="Category"><Select allowClear options={picklist('sticky_note_category')?.options.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="is_alert" valuePropName="checked"><Checkbox>Alert</Checkbox></Form.Item>
        <Form.Item name="visibility" label="Visible to"><Segmented options={[{ value: 'staff', label: 'All staff' }, { value: 'me', label: 'Only me' }]} /></Form.Item>
        <Form.Item name="show_until" label="Show until"><DateInput /></Form.Item>
      </Form>
    </Modal>
  );
}
export const useCanEditMember = () => useMeta().can('member.edit');
