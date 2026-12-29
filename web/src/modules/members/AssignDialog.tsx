// "Hand over" of a case, as drawn (design/member-pages, hand over): the new care manager with what each person already carries, their languages and whether they work in the program
// (MEMB-158, 162), the first day, what of the lead's work goes along, and what the new person should know. A later first day leaves the case as it is until then. Below it, the short
// question for a member who asked for a change. Precedent: the reassignment panel of Salesforce Health Cloud's care team, and Asana's handoff of a person's tasks.
import { App, Button, Checkbox, Drawer, Form, Input, Modal, Radio, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { act } from '../../lib/act';
import { agencyToday, formatDate, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Face } from '../../ui/Face';
import { useSize } from '../../ui/size';
import { WriteWithAi } from '../ai/WriteWithAi';
import '../../styles/member.css';

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
interface Person { user_id: string; name: string; title: string | null; languages: string[]; cases: number; backup: number; limit: number | null; in_program: boolean; not_cleared: string | null }
interface Goes { tasks: Array<{ id: string; subject: string; due: string | null; assessment: boolean }>; visits: Array<{ id: string; title: string; start_at: string }> }
interface Choices { people: Person[]; lead: string | null; backup: string | null; goes?: Goes; planned?: { on: string; role: 'lead' | 'backup'; name: string } | null }
interface Values { role: 'lead' | 'backup'; user_id: string; from_date: string | null; note?: string }
/** A subject in the middle of a list starts small; one that starts with a short form in capitals stays. */
const lower = (words: string) => (/^[A-Z]{2}/.test(words) ? words : words.charAt(0).toLowerCase() + words.slice(1));

export function AssignDialog({ episodeId, member, onClose }: { episodeId: string; member: string; onClose: (changed: boolean) => void }) {
  const { message, modal } = App.useApp(); const { option, meta, personName } = useMeta(); const client = useQueryClient(); const phone = useSize() === 'phone';
  // On the member's own pages the person stands beside the panel; elsewhere the title says whose case this is.
  const onMember = useLocation().pathname.startsWith('/o/member/');
  const q = useQuery({ queryKey: ['care-manager-choices', episodeId], queryFn: () => act<Choices>('list_care_manager_choices', { episode_id: episodeId }) });
  const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const today = agencyToday();
  const role = Form.useWatch('role', form) ?? 'lead'; const chosen = Form.useWatch('user_id', form); const note = Form.useWatch('note', form);
  // What is not ticked is what stays, or what moves, so that a list that arrives late starts as drawn.
  const [tasksStay, setTasksStay] = useState(false); const [moved, setMoved] = useState<Record<string, boolean>>({}); const [visitStays, setVisitStays] = useState<Record<string, boolean>>({});
  // Whoever holds the role already, and the lead as their own backup, would only be refused.
  const holds = (id: string) => (role === 'lead' ? id === q.data?.lead : id === q.data?.backup || id === q.data?.lead);
  const language = (v: string) => option('language', v)?.label ?? v;
  const about = (p: Person) => [`${many(p.cases, 'member')}${p.limit ? ` of ${p.limit}` : ''}`, p.languages.map(language).join(', '), p.user_id === q.data?.lead ? 'leads now' : p.user_id === q.data?.backup ? 'backup now' : '', p.not_cleared ? 'not cleared' : '', p.in_program ? '' : 'not in this program'].filter(Boolean).join(', ');
  const people = q.data?.people ?? []; const byId = new Map(people.map((p) => [p.user_id, p]));
  const lead = q.data?.lead ?? null; const whose = lead === meta.user.id ? 'Your' : lead ? `${personName(lead).split(' ')[0]}’s` : '';
  const goes = role === 'lead' && lead ? q.data?.goes : undefined; const tasks = goes?.tasks.filter((t) => !t.assessment) ?? []; const assessments = goes?.tasks.filter((t) => t.assessment) ?? [];
  const first = chosen ? byId.get(chosen)?.name.split(' ')[0] : undefined; const noteName = first ? `What ${first} should know` : 'What they should know';
  const planned = q.data?.planned;
  const save = async () => {
    const values = await form.validateFields().catch(() => null); if (!values) return;
    setBusy(true);
    try {
      const r = await act<{ name: string; moved: number; visits?: number; visits_left?: number; on?: string }>('assign_case', {
        episode_id: episodeId, role: values.role, user_id: values.user_id, note: values.note?.trim() || null, from_date: values.from_date && values.from_date > today ? values.from_date : null,
        keep_task_ids: [...(tasksStay ? tasks.map((t) => t.id) : []), ...assessments.filter((t) => !moved[t.id]).map((t) => t.id)],
        visit_ids: (goes?.visits ?? []).filter((v) => !visitStays[v.id]).map((v) => v.id),
      });
      if (r.on) void message.success(`${r.name} takes over on ${formatDate(r.on)}.`);
      else void message.success(`${r.name} is assigned.${r.moved ? ` ${many(r.moved, 'open task')} moved.` : ''}${r.visits ? ` ${many(r.visits, 'visit')} moved.` : ''}`);
      if (r.visits_left) modal.warning({ title: `${many(r.visits_left, 'visit')} did not move`, content: `They clash with the calendar or working hours of ${r.name}. Move them in the calendar.` });
      await client.invalidateQueries(); onClose(true);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The care team could not be changed.'); } finally { setBusy(false); }
  };
  const drop = async () => {
    try { await act('cancel_handover', { episode_id: episodeId }); void message.success('The planned change is canceled.'); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The planned change could not be canceled.'); }
  };
  const person = (p: Person, words: string) => <span className="ho-person"><Face name={p.name} size="small" /><span>{p.name}</span><small>{words}</small></span>;
  const tick = (checked: boolean, set: (on: boolean) => void, title: string, under?: string) => (
    <Checkbox checked={checked} onChange={(e) => set(e.target.checked)}><span>{title}</span>{under && <small>{under}</small>}</Checkbox>
  );
  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} title={onMember ? 'Hand over' : `Hand over: ${member}`} onClose={() => onClose(false)} destroyOnHidden
      footer={<div className="sec-foot"><Button onClick={() => onClose(false)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Hand over</Button></div>}>
      {planned && <p className="ho-planned">{planned.name} {planned.role === 'lead' ? 'takes over' : 'becomes the backup'} on {formatDate(planned.on)}. <Button type="link" onClick={() => void drop()}>Cancel this change</Button></p>}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ role: 'lead', from_date: today }}>
        <Form.Item name="role" label="Role"><Radio.Group className="sec-pick" optionType="button" onChange={() => form.resetFields(['user_id'])} options={[{ value: 'lead', label: 'Lead care manager' }, { value: 'backup', label: 'Backup' }]} /></Form.Item>
        <Form.Item name="user_id" label={role === 'lead' ? 'New lead care manager' : 'New backup'} rules={[{ required: true, message: 'Person is required.' }]}>
          <Select showSearch={{ optionFilterProp: 'search' }} loading={q.isLoading} placeholder="Choose a person"
            labelRender={({ value }) => { const p = byId.get(String(value)); return p ? person(p, many(p.cases, 'member')) : null; }}
            options={people.map((p) => ({ value: p.user_id, search: p.name, label: person(p, about(p)), disabled: !p.in_program || Boolean(p.not_cleared) || holds(p.user_id) }))} />
        </Form.Item>
        <Form.Item name="from_date" label="From" rules={[{ required: true, message: 'First day is required.' }]}>
          <DateInput min="today" what="First day" aria-label="From" />
        </Form.Item>
        {goes && (tasks.length > 0 || goes.visits.length > 0 || assessments.length > 0) && (
          <Form.Item label="Goes with the case">
            <div className="ho-goes">
              {tasks.length > 0 && tick(!tasksStay, (on) => setTasksStay(!on), `${whose} ${tasks.length === 1 ? 'open task' : `${tasks.length} open tasks`}`, `${tasks.slice(0, 2).map((t, n) => (n ? lower(t.subject) : t.subject)).join(', ')}${tasks.length > 2 ? `, and ${tasks.length - 2} more` : ''}`)}
              {goes.visits.map((v) => <span key={v.id}>{tick(!visitStays[v.id], (on) => setVisitStays((was) => ({ ...was, [v.id]: !on })), `${v.title} on ${zoned(v.start_at).format('MMMM D')}`)}</span>)}
              {assessments.map((t) => <span key={t.id}>{tick(Boolean(moved[t.id]), (on) => setMoved((was) => ({ ...was, [t.id]: on })), t.subject, [t.due && `Due ${dayjs(t.due).format('MMM D')}`, !moved[t.id] && (lead === meta.user.id ? 'you finish it' : `${personName(lead!).split(' ')[0]} finishes it`)].filter(Boolean).join(', '))}</span>)}
            </div>
          </Form.Item>
        )}
        <WriteWithAi textOnly place="form" field="note" name={noteName} value={note ?? ''} onChange={(v) => form.setFieldValue('note', v)} label={<span className="sec-said">{noteName}</span>}>
          <Form.Item name="note" rules={role === 'lead' && lead ? [{ required: true, whitespace: true, message: `${noteName} is required.` }] : []}><Input.TextArea aria-label={noteName} autoSize={{ minRows: 4, maxRows: 10 }} maxLength={2000} /></Form.Item>
        </WriteWithAi>
      </Form>
    </Drawer>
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
