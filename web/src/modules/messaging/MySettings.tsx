// A person's own messaging settings: email signature and time away (who covers their conversations).
import { useMeta } from '../../lib/meta';
import { fromAgencyWall, toAgencyWall } from '../../lib/agencyTime';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Head, Section, Status } from '../../ui/Page';
import type { JSONContent } from '@tiptap/core';
import { EmailEditor } from './EmailEditor';
import { docOf } from './rich';
import { errorText, useBootstrap, useRefreshMessaging } from './data';
import { DATE_FORMATS } from '../../lib/dates-input';
import { fillAround, savedNow } from '../../lib/fill-around';
import '../../styles/messaging.css';

interface Mine { signature: string | null; signatureDoc: JSONContent | null; replySignatureDoc: JSONContent | null; signatures: Array<{ name: string; doc: JSONContent }>; undoSeconds: number; outOfOffice: { autoReply?: string | null; from: string | null; until: string | null; coverUserId?: string | null; coverQueueId?: string | null; note?: string | null } }

const SignatureField = ({ value, onChange, id }: { value?: JSONContent | null; onChange?: (v: JSONContent | null) => void; id?: string }) => <EmailEditor id={id} label="Signature" doc={value ?? null} onChange={(v) => onChange?.(v)} />;

export function MySettings() {
  const tz = useMeta().meta.agency.timezone;
  const { message } = App.useApp();
  const { data: boot } = useBootstrap();
  const refresh = useRefreshMessaging();
  const { data, refetch, isLoading } = useQuery({ queryKey: ['messaging', 'me'], queryFn: () => api<Mine>('/api/messaging/me') });
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false); const [dirty, setDirty] = useState(false); const [ownReply, setOwnReply] = useState(false);
  useEffect(() => { if (data) fillAround(form, { signatureDoc: data.signatureDoc ?? (data.signature ? docOf(data.signature) : null), replySignatureDoc: data.replySignatureDoc, signatures: data.signatures, note: data.outOfOffice?.note ?? undefined, autoReply: data.outOfOffice.autoReply ?? '', undoSeconds: data.undoSeconds, range: data.outOfOffice.from || data.outOfOffice.until ? [data.outOfOffice.from ? toAgencyWall(data.outOfOffice.from, tz) : null, data.outOfOffice.until ? toAgencyWall(data.outOfOffice.until, tz) : null] : null, coverUserId: data.outOfOffice.coverUserId ?? undefined, coverQueueId: data.outOfOffice.coverQueueId ?? undefined }); }, [data, form, tz]);
  const away = Boolean(data && (data.outOfOffice.from || data.outOfOffice.until) && (!data.outOfOffice.from || dayjs(data.outOfOffice.from).isBefore(dayjs())) && (!data.outOfOffice.until || dayjs(data.outOfOffice.until).isAfter(dayjs())));
  const save = async (v: { signatures?: Array<{ name: string; doc: JSONContent | null }>; signatureDoc?: JSONContent | null; replySignatureDoc?: JSONContent | null; autoReply?: string; note?: string; undoSeconds?: number; range?: [dayjs.Dayjs | null, dayjs.Dayjs | null] | null; coverUserId?: string; coverQueueId?: string }) => {
    setSaving(true);
    try {
      await api('/api/messaging/me', { method: 'PATCH', json: { signatures: v.signatures ?? [], signatureDoc: v.signatureDoc ?? null, replySignatureDoc: v.replySignatureDoc ?? null, undoSeconds: v.undoSeconds, outOfOffice: { autoReply: v.autoReply?.trim() || null, note: v.note?.trim() || null, from: v.range?.[0] ? fromAgencyWall(v.range[0].startOf('day'), tz) : null, until: v.range?.[1] ? fromAgencyWall(v.range[1].endOf('day'), tz) : null, coverUserId: v.coverUserId ?? null, coverQueueId: v.coverQueueId ?? null } } });
      message.success('Saved'); savedNow(form); setDirty(false); await refetch(); void refresh();
    } catch (e) { message.error(errorText(e, 'Could not save.')); } finally { setSaving(false); }
  };
  if (isLoading) return <><Head title="Signature" tab="Signature" /><Skeleton active /></>;
  return (<>
    <Head title="Signature" tab="Signature" save={dirty && <Button type="primary" htmlType="submit" form="my-signature" loading={saving}>Save</Button>} />
    <Form form={form} id="my-signature" layout="vertical" onValuesChange={() => setDirty(true)} onFinish={(v) => void save(v)}>
        <Section title="In emails">
          <Form.Item name="signatureDoc" label="New emails" extra="Added to emails only, not texts or secure messages. A team inbox with its own signature uses that one."><SignatureField /></Form.Item>
          {ownReply || data?.replySignatureDoc ? <Form.Item name="replySignatureDoc" label="Replies" extra="Leave empty to use the signature for new emails."><SignatureField /></Form.Item>
            : <div className="ss-gap-bottom"><b>Replies</b><p className="l-quiet">Replies use the signature for new emails.</p><Button type="link" className="st-link" onClick={() => setOwnReply(true)}>Write another one for replies</Button></div>}
          <Form.List name="signatures">{(list, ops) => (
            <>
              {list.map((f) => (
                <div key={f.key} className="msg-signature-row">
                  <Form.Item name={[f.name, 'name']} label="Signature name" rules={[{ required: true, message: 'Signature name is required.' }]}><Input maxLength={40} /></Form.Item>
                  <Form.Item name={[f.name, 'doc']} label="Words" rules={[{ required: true, message: 'Signature text is required.' }]}><SignatureField /></Form.Item>
                  <Button type="link" onClick={() => ops.remove(f.name)}>Remove signature</Button>
                </div>
              ))}
              {list.length < 10 && <div><b>Named signatures</b><p className="l-quiet">Pick one by name while you write an email.</p><Button type="link" className="st-link" onClick={() => ops.add({ name: '', doc: null })}>Add named signature</Button></div>}
            </>
          )}</Form.List>
        </Section>
        <Section title="Sending">
          <div className="pg-asks is-all-optional"><Form.Item name="undoSeconds" required label="Time to undo sending" extra="Delay before texts and emails are sent."><Choose options={[{ value: 0, label: 'Off' }, ...[5, 10, 20, 30].map((n) => ({ value: n, label: `${n} seconds` }))]} /></Form.Item></div>
        </Section>
        <Section title="Time away" extra={away && <Status tone="info">Away now</Status>}>
          <p className="l-quiet">{away ? 'New replies go to your backup.' : 'While you are away, new replies go to your backup.'}</p>
          <div className="pg-asks is-all-optional">
          <Form.Item name="range" label="Away dates" extra="With no backup, conversations return to the team inbox unassigned."><DatePicker.RangePicker format={DATE_FORMATS} allowEmpty={[true, true]} /></Form.Item>
          <Form.Item name="coverUserId" label="Backup"><UserInput /></Form.Item>
          <Form.Item name="coverQueueId" label="Cover team inbox"><Select allowClear placeholder="Conversation’s team inbox" options={(boot?.queues ?? []).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>
          <Form.Item name="autoReply" label="Automatic reply to people outside" extra="Sent once to a person who emails you while you are away. No health details."><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
          <Form.Item name="note" label="Note for colleagues" extra="Shown to whoever writes to you or passes you work while you are away."><Input maxLength={300} /></Form.Item>
          </div>
        </Section>
    </Form>
  </>);
}
