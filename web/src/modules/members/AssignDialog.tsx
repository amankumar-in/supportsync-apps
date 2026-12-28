// Changing who leads or backs up a case: the choice says what each person already carries, their languages and whether they work in the program (MEMB-158, 162).
import { AiTextItem } from '../ai/AiTextItem';
import { App, Form, Input, Modal, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';


const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
interface Person { user_id: string; name: string; title: string | null; languages: string[]; cases: number; backup: number; limit: number | null; in_program: boolean; not_cleared: string | null }

export function AssignDialog({ episodeId, member, onClose }: { episodeId: string; member: string; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp(); const { option } = useMeta(); const client = useQueryClient();
  const q = useQuery({ queryKey: ['care-manager-choices', episodeId], queryFn: () => act<{ people: Person[]; lead: string | null; backup: string | null }>('list_care_manager_choices', { episode_id: episodeId }) });
  const [form] = Form.useForm<{ role: 'lead' | 'backup'; user_id: string; note?: string }>(); const [busy, setBusy] = useState(false);
  const role = Form.useWatch('role', form) ?? 'lead';
  // Whoever holds the role already, and the lead as their own backup, would only be refused.
  const holds = (id: string) => (role === 'lead' ? id === q.data?.lead : id === q.data?.backup || id === q.data?.lead);
  const language = (v: string) => option('language', v)?.label ?? v;
  const about = (p: Person) => [`${many(p.cases, 'open case')}${p.limit ? ` of ${p.limit}` : ''}`, p.languages.map(language).join(', '), p.user_id === q.data?.lead ? 'leads now' : p.user_id === q.data?.backup ? 'backup now' : '', p.not_cleared ? 'not cleared' : '', p.in_program ? '' : 'not in this program'].filter(Boolean).join(', ');
  const choices = (q.data?.people ?? []).map((p) => ({ value: p.user_id, label: p.name, note: about(p), disabled: !p.in_program || Boolean(p.not_cleared) || holds(p.user_id) }));
  const save = async () => {
    const values = await form.validateFields().catch(() => null); if (!values) return;
    setBusy(true);
    try {
      const r = await act<{ name: string; moved: number }>('assign_case', { episode_id: episodeId, ...values, note: values.note?.trim() || null });
      void message.success(`${r.name} is assigned.${r.moved ? ` ${many(r.moved, 'open task')} moved.` : ''}`); await client.invalidateQueries(); onClose(true);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The care team could not be changed.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Change care manager: ${member}`} okText="Assign" confirmLoading={busy} onOk={() => void save()} onCancel={() => onClose(false)} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ role: 'lead' }}>
        <Form.Item name="role" label="Role"><Choose onChange={() => form.resetFields(['user_id'])} options={[{ value: 'lead', label: 'Lead care manager' }, { value: 'backup', label: 'Backup' }]} /></Form.Item>
        <Form.Item name="user_id" label="Person" rules={[{ required: true, message: 'Person is required.' }]}>
          {choices.length > 0 && choices.length <= 8 ? <Choose options={choices} /> : <Select showSearch={{ optionFilterProp: 'label' }} loading={q.isLoading} options={choices.map((c) => ({ value: c.value, disabled: c.disabled, label: `${c.label}, ${c.note}` }))} />}
        </Form.Item>
        <AiTextItem name="note" label="Handoff note" extra="Required when the care manager changes. The new care manager gets it with a task, and the case’s open tasks move to them." rows={3} maxLength={2000} />
      </Form>
    </Modal>
  );
}

export function ChangeRequestDialog({ episodeId, onClose }: { episodeId: string; onClose: (sent: boolean) => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<{ wants: 'care_manager' | 'provider'; note: string }>(); const [busy, setBusy] = useState(false);
  const save = async () => {
    const values = await form.validateFields().catch(() => null); if (!values) return;
    setBusy(true);
    try { await act('request_care_manager_change', { episode_id: episodeId, ...values }); void message.success('Sent to the supervisor.'); onClose(true); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The request could not be saved.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Member asked for a change" okText="Send to supervisor" confirmLoading={busy} onOk={() => void save()} onCancel={() => onClose(false)} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ wants: 'care_manager' }}>
        <Form.Item name="wants" label="Requested change"><Choose options={[{ value: 'care_manager', label: 'Their care manager' }, { value: 'provider', label: 'Their ECM provider' }]} /></Form.Item>
        <Form.Item name="note" label="Request" rules={[{ required: true, whitespace: true, message: 'Member’s request is required.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}
