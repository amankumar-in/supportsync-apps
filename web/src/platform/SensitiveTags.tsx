// "Add sensitive tag" in the menu of a record. A person approved for a tag puts it on; everybody else asks the privacy officer, and the record is restricted
// at once. Taking a tag off is on the page of restricted records. Precedent: labels in Box Shield, where who may use a label is decided per role.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Checkbox, Form, Input, Modal, Radio, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';

interface Choices { ready: boolean; tags: Array<{ key: string; label: string; approved: boolean }> }

/** Kinds that can be closed without naming a member (a referral before there is one, a group session), and where the person stands afterwards. */
const ALONE: Record<string, string> = { referral: '/referrals', calendar_event: '/calendar' };
/** Kinds without a plain "restricted" mark: only a person approved for a tag can close one. */
const noMark = (object: string, fields: Array<{ key: string }> | undefined) => !fields?.some((f) => f.key === 'sensitive' || f.key === 'restricted') || ['referral', 'calendar_event', 'outreach_attempt', 'consent'].includes(object);
/** The menu line and its dialog. Nothing for a record without a member (a referral needs none), for a kind that has no tags, and for people who cannot edit it. */
export function useSensitiveTags(object: string, record: { id: string; memberId: unknown; tags?: unknown } | null, mayEdit = true): { items: Array<{ key: string; icon: ReactNode; label: string; onClick: () => void }>; dialog: ReactNode } {
  const { object: objectOf, can } = useMeta(); const [open, setOpen] = useState(false);
  const fits = Boolean(record && (record.memberId || ALONE[object]) && mayEdit && can(`${object}.${object === 'legacy_record' ? 'view' : 'edit'}`) && objectOf(object)?.fields.some((f) => f.key === 'sensitive_tags'));
  return fits && record ? { items: [{ key: 'sensitive-tag', icon: <Icon name="shield" />, label: 'Add sensitive tag', onClick: () => setOpen(true) }], dialog: open ? <TagDialog object={object} id={record.id} home={ALONE[object] ?? `/o/member/${String(record.memberId)}`} has={Array.isArray(record.tags) ? record.tags as string[] : []} onClose={() => setOpen(false)} /> : null } : { items: [], dialog: null };
}

function TagDialog({ object, id, home, has, onClose }: { object: string; id: string; home: string; has: string[]; onClose: () => void }) {
  const { message } = App.useApp(); const { object: objectOf } = useMeta(); const plain = noMark(object, objectOf(object)?.fields); const go = useNavigate(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['tag-choices'], queryFn: () => api<Choices>('/api/actions/get_tag_choices', { json: {} }) });
  const mine = (q.data?.tags ?? []).filter((t) => t.approved && !has.includes(t.key)); const picked = Form.useWatch('how', form) as string | undefined; const how = mine.length ? (plain ? 'add' : picked ?? 'add') : 'ask'; const none = plain && !mine.length;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try {
      if (how === 'add') { await api('/api/actions/add_sensitive_tags', { json: { object, record_id: id, tags: v.tags } }); void message.success('Sensitive tag added'); }
      else { await api('/api/actions/ask_for_sensitive_tag', { json: { object, record_id: id, reason: v.reason } }); void message.success('Restricted, and the privacy officer was asked'); }
      onClose(); if (how === 'add') go(home);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Not saved. Try again.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Add sensitive tag" okText={how === 'add' ? 'Add tag' : 'Ask privacy officer'} okButtonProps={{ loading: busy, disabled: !q.data?.ready || none }} footer={none ? (_, { CancelBtn }) => <CancelBtn /> : undefined} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      {(error || q.isError) && <Alert type="error" showIcon className="ss-gap-bottom" title={error ?? 'The tags could not be loaded. Try again.'} />}
      {q.data && !q.data.ready && <Alert type="warning" showIcon title="Sensitive tags are not set up on this server yet. Mark the record as restricted." />}
      {q.data?.ready && none && <Alert type="info" showIcon title={has.length ? 'It has every tag you’re approved to add.' : 'You are not approved for a sensitive tag. Ask the privacy officer to add one.'} />}
      {q.isLoading ? <Skeleton active /> : q.data?.ready && !none && <Form form={form} layout="vertical" requiredMark={false} initialValues={{ how: 'add' }}>
        {mine.length > 0 && !plain && <Form.Item name="how"><Radio.Group className="l-grid l-g8" options={[{ value: 'add', label: 'Add a tag' }, { value: 'ask', label: 'Ask the privacy officer for another tag' }]} /></Form.Item>}
        {how === 'add' ? <>
          <Form.Item name="tags" label="Sensitive tags" rules={[{ required: true, message: 'Choose at least one tag.' }]}><Checkbox.Group className="l-grid l-g8" options={mine.map((t) => ({ value: t.key, label: t.label }))} /></Form.Item>
          <Alert type="info" showIcon title="Only people approved for these tags can open the record, with a reason. Only the privacy officer can take a tag off." />
        </> : <>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
          <Alert type="info" showIcon title="The record is restricted now. The privacy officer decides on the tag." />
        </>}
      </Form>}
    </Modal>
  );
}
