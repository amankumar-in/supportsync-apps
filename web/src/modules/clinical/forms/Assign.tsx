// Asking a member for a form or a packet, and handing over or sending the link. Precedent: Phreesia's "send intake" and Jotform's assignments.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, InputNumber, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { RecordSelect } from '../../calendar/shared';
import { errorText, useClinical, useMemberEpisodes, useOnlyCase, useRefreshClinical, type FormRow } from '../api';
import { LinkBox, withQr, type Made } from './ResponseParts';

export interface Packet { id: string; name: string; description: string | null; status: string; names: string[]; items: Array<{ kind: 'form' | 'consent'; form_id?: string; consent_key?: string; required: boolean }>; program_id: string | null; triggers: { case_opened?: boolean; every_days?: number | null } | null; due_days: number | null; reminder_days: number | null; schedule: { points?: Array<{ label: string; months: number }> } | null }
export const usePackets = (open = true) => useQuery({ queryKey: ['clinical', 'packets'], queryFn: () => api<{ packets: Packet[] }>('/api/forms/packets'), enabled: open });

const SEND = [{ value: 'portal', label: 'Member website' }, { value: 'link', label: 'Copy a link' }, { value: 'email', label: 'Email a link' }, { value: 'text', label: 'Text a link' }, { value: 'kiosk', label: 'Fill in on this device' }, { value: 'none', label: 'Don’t send' }];

export function AssignDrawer({ open, onClose, memberId, memberName }: { open: boolean; onClose: () => void; memberId?: string; memberName?: string }) {
  return (
    <>{open && <AssignForm title={memberName ? `Assign forms: ${memberName}` : 'Assign forms'} memberId={memberId} onClose={onClose} />}</>
  );
}

function AssignForm({ title, memberId, onClose }: { title: string; memberId?: string; onClose: () => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const navigate = useNavigate();
  const refresh = useRefreshClinical();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const packets = usePackets(can('form_packet.view'));
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published');
  const chosen = Form.useWatch('memberId', form) ?? memberId;
  const episodes = useMemberEpisodes(chosen); useOnlyCase(episodes.data, form);
  // A packet kept for one program is offered to the members of that program.
  const fits = (p: Packet) => !p.program_id || !chosen || !episodes.data || episodes.data.some((e) => e.program_id === p.program_id);
  const options = [
    { label: 'Packets', options: (packets.data?.packets ?? []).filter((p) => p.status === 'active' && fits(p)).map((p) => ({ value: `packet:${p.id}`, label: p.name })) },
    { label: 'Forms', options: (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template').map((f) => ({ value: `form:${f.id}`, label: f.name })) },
  ].filter((g) => g.options.length);
  const submit = async (v: { memberId?: string; what: string; episodeId?: string; due?: string; remind?: number; send: string }) => {
    setBusy(true);
    const [kind, id] = v.what.split(':');
    try {
      const r = await api<{ link: { path: string; code: string | null } | null; problems: string[] }>('/api/actions/assign_forms', { json: { member_id: v.memberId ?? memberId, [kind === 'packet' ? 'packet_id' : 'form_id']: id, episode_id: v.episodeId ?? null, due_date: v.due ?? null, reminder_days: v.remind ?? null, send: v.send } });
      refresh(); void client.invalidateQueries({ queryKey: ['clinical', 'assignments'] });
      for (const p of r.problems) void message.warning(p, 8);
      if (v.send === 'kiosk' && r.link) { navigate(`${r.link.path}?kiosk=1`); return; }
      if (v.send === 'link' && r.link?.path) { setMade(await withQr(r.link.path, r.link.code)); return; }
      void message.success(r.link?.code ? `Forms assigned. Code: ${r.link.code}` : 'Forms assigned', r.link?.code ? 15 : 3);
      onClose();
    } catch (e) { void message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const panel = (body: ReactNode, footer: ReactNode) => <Drawer title={title} open onClose={onClose} size={640} destroyOnHidden className="ss-form-drawer" footer={<div className="cl-foot">{footer}</div>}>{body}</Drawer>;
  if (made) return panel(<LinkBox made={made} />, <Button onClick={onClose}>Close</Button>);
  return panel(
    <Form form={form} layout="vertical" requiredMark={false} initialValues={{ send: 'portal' }} onFinish={(v) => void submit(v)}>
      {!memberId && <Form.Item name="memberId" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><RecordSelect object="member" placeholder="Search members" /></Form.Item>}
      <Form.Item name="what" label="Form or packet" rules={[{ required: true, message: 'Form or packet is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" loading={forms.isLoading} options={options} /></Form.Item>
      {(episodes.data?.length ?? 0) > 0 && <Form.Item name="episodeId" label="Episode"><Select allowClear placeholder="No episode" options={(episodes.data ?? []).map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} /></Form.Item>}
      <div className="cl-pair">
        <Form.Item name="due" label="Due date"><DateInput aria-label="Due date" /></Form.Item>
        <Form.Item name="remind" label="Remind every (days)"><InputNumber className="cl-days" min={1} max={90} placeholder="No reminders" /></Form.Item>
      </div>
      <Form.Item name="send" label="Delivery method"><Choose options={SEND} /></Form.Item>
    </Form>,
    <><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Assign forms</Button></>,
  );
}
