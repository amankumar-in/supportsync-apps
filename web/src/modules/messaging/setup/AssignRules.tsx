// Rules that give a new conversation to somebody. They run in order and the first that fits applies. Precedent: Front's inbox rules (when, then, in words).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice, Section, Status } from '../../../ui/Page';
import { errorText, useBootstrap } from '../data';

interface Rule { id: string; name: string; position: number; active: boolean; when: { channels?: string[]; categories?: string[]; languages?: string[]; trigger?: 'new' | 'every' | 'unanswered' | 'sent' | 'assigned' | 'tagged'; tags?: string[]; kinds?: string[]; fromTime?: string | null; toTime?: string | null; minutes?: number | null; fromContains?: string[]; subjectContains?: string[]; office?: 'open' | 'closed' | null; keywords?: string[]; hasMember?: boolean | null; unmatched?: boolean | null }; then: { replyTemplateId?: string | null; assign?: 'care_manager' | 'user' | 'queue' | null; userId?: string | null; queueId?: string | null; priority?: string | null; tags?: string[]; replyMinutes?: number | null }; matched_count: number; last_matched_at: string | null }
type Who = 'any' | 'member' | 'unknown';
interface Values { addedTags?: string[]; kinds?: string[]; fromTime?: string; toTime?: string; replyMinutes?: number | null; trigger: 'new' | 'every' | 'unanswered' | 'sent' | 'assigned' | 'tagged'; minutes?: number; fromContains?: string[]; subjectContains?: string[]; office: 'any' | 'open' | 'closed'; replyTemplateId?: string; name: string; position: number; channels?: string[]; keywords?: string[]; languages?: string[]; who: Who; assign: 'care_manager' | 'user' | 'queue' | 'nobody'; userId?: string; queueId?: string; priority?: string; tags?: string[]; active: boolean }
const CHANNELS = [{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure message' }];

function RuleForm({ rule: r, next, onClose, onSaved }: { rule: Rule | null; next: number; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const { modal } = App.useApp(); const { picklist } = useMeta(); const { data: boot } = useBootstrap(); const [form] = Form.useForm<Values>(); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const assign = Form.useWatch('assign', form) ?? r?.then.assign; const trigger = Form.useWatch('trigger', form) ?? r?.when.trigger ?? 'new';
  const asked = useQuery({ queryKey: ['messaging', 'templates', 'rules'], queryFn: () => api<{ templates: Array<{ id: string; name: string; approved?: boolean | null; active?: boolean | null }> }>('/api/messaging/templates') });
  const templates = (asked.data?.templates ?? []).filter((t) => t.approved === true && t.active !== false).map((t) => ({ value: t.id, label: t.name })); const languages = (picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const queues = (boot?.queues ?? []).filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }));
  const close = () => { if (dirty) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const submit = async (v: Values) => {
    setBusy(true); setProblem(null);
    const body = { name: v.name, position: v.position, active: v.active, when: { ...r?.when, trigger: v.trigger, minutes: v.trigger === 'unanswered' ? v.minutes : null, fromContains: v.fromContains ?? [], subjectContains: v.subjectContains ?? [], tags: v.trigger === 'tagged' ? v.addedTags ?? [] : [], kinds: v.kinds ?? [], fromTime: v.fromTime || null, toTime: v.toTime || null, office: v.office === 'any' ? null : v.office, channels: v.channels ?? [], keywords: v.keywords ?? [], languages: v.languages ?? [], hasMember: v.who === 'member' ? true : null, unmatched: v.who === 'unknown' ? true : null }, then: { replyTemplateId: v.replyTemplateId ?? null, assign: v.assign === 'nobody' ? null : v.assign, userId: v.assign === 'user' ? v.userId : null, queueId: v.assign === 'queue' ? v.queueId : null, priority: v.priority ?? null, tags: v.tags ?? [], replyMinutes: v.replyMinutes ?? null } };
    try { await api(r ? `/api/messaging/rules/${r.id}` : '/api/messaging/rules', { method: r ? 'PATCH' : 'POST', json: body }); await onSaved(r ? 'Rule saved' : 'Rule created'); onClose(); } catch (e) { setProblem(errorText(e, 'The rule could not be saved.')); } finally { setBusy(false); }
  };
  const start: Partial<Values> = r ? { trigger: r.when.trigger ?? 'new', minutes: r.when.minutes ?? undefined, fromContains: r.when.fromContains, subjectContains: r.when.subjectContains, addedTags: r.when.tags, kinds: r.when.kinds, fromTime: r.when.fromTime ?? undefined, toTime: r.when.toTime ?? undefined, replyMinutes: r.then.replyMinutes, office: r.when.office ?? 'any', replyTemplateId: r.then.replyTemplateId ?? undefined, name: r.name, position: r.position, active: r.active, channels: r.when.channels, keywords: r.when.keywords, languages: r.when.languages, who: r.when.hasMember ? 'member' : r.when.unmatched ? 'unknown' : 'any', assign: r.then.assign ?? 'nobody', userId: r.then.userId ?? undefined, queueId: r.then.queueId ?? undefined, priority: r.then.priority ?? undefined, tags: r.then.tags } : { trigger: 'new', office: 'any', position: next, active: true, who: 'any', assign: 'queue', queueId: queues.length === 1 ? queues[0]!.value : undefined };
  return (
    <Drawer open size={640} className="ss-form-drawer" title={r ? r.name : 'New rule'} onClose={close} footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{r ? 'Save rule' : 'Create rule'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={start} onValuesChange={() => setDirty(true)} onFinish={(v) => void submit(v)} scrollToFirstError>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
        <Section title="When">
          <Form.Item name="trigger" label="Runs when" rules={[{ required: true, message: 'Choose when it runs.' }]}><Choose options={[{ value: 'new', label: 'A new conversation arrives' }, { value: 'every', label: 'Any message arrives' }, { value: 'unanswered', label: 'No one has replied' }, { value: 'sent', label: 'Staff send a message' }, { value: 'assigned', label: 'Staff assign it' }, { value: 'tagged', label: 'Staff add a label' }]} /></Form.Item>
          {trigger === 'unanswered' && <Form.Item name="minutes" label="After this many minutes" rules={[{ required: true, message: 'Minutes is required.' }]}><InputNumber min={5} max={43200} precision={0} /></Form.Item>}
          {trigger === 'tagged' && <Form.Item name="addedTags" label="The label" rules={[{ required: true, message: 'The label is required.' }]}><Select mode="tags" tokenSeparators={[',']} options={(boot?.tags ?? []).map((t) => ({ value: t, label: t }))} placeholder="Choose or type labels" /></Form.Item>}
          <Form.Item name="channels" label="Channel"><Checkbox.Group options={CHANNELS} /></Form.Item>
          <Form.Item name="who" label="Sender" rules={[{ required: true, message: 'Choose who it is from.' }]}><Choose options={[{ value: 'any', label: 'Anyone' }, { value: 'member', label: 'A member or helper' }, { value: 'unknown', label: 'Someone unknown' }]} /></Form.Item>
          <Form.Item name="kinds" label="Kind of contact"><Select mode="multiple" allowClear placeholder="Any" options={[{ value: 'member', label: 'Member' }, { value: 'helper', label: 'Helper' }, { value: 'contact', label: 'Contact' }, { value: 'lead', label: 'Lead' }]} /></Form.Item>
          <Form.Item name="fromTime" label="Time of day from" extra="Agency time. Leave both empty for any time." rules={[{ pattern: /^([01]\d|2[0-3]):[0-5]\d$/, message: 'Type a time such as 17:00.' }]}><Input placeholder="17:00" maxLength={5} /></Form.Item>
          <Form.Item name="toTime" label="Time of day to" rules={[{ pattern: /^([01]\d|2[0-3]):[0-5]\d$/, message: 'Type a time such as 08:00.' }]}><Input placeholder="08:00" maxLength={5} /></Form.Item>
          <Form.Item name="keywords" label="Has one of these words"><Select mode="tags" open={false} suffix={null} tokenSeparators={[',']} placeholder="Type a word and press Enter" /></Form.Item>
          <Form.Item name="fromContains" label="Sender contains"><Select mode="tags" open={false} suffix={null} tokenSeparators={[',']} placeholder="Part of a number or address" /></Form.Item>
          <Form.Item name="subjectContains" label="Subject contains"><Select mode="tags" open={false} suffix={null} tokenSeparators={[',']} placeholder="Type a word and press Enter" /></Form.Item>
          <Form.Item name="office" label="Office" rules={[{ required: true, message: 'Choose the office hours.' }]}><Choose options={[{ value: 'any', label: 'Any time' }, { value: 'open', label: 'During office hours' }, { value: 'closed', label: 'Outside office hours' }]} /></Form.Item>
          <Form.Item name="languages" label="Person’s language"><Select mode="multiple" allowClear showSearch={searchBox(languages.length)} placeholder="Any language" options={languages} /></Form.Item>
        </Section>
        <Section title="Then">
          <Form.Item name="assign" label="Assign to" ><Choose options={[{ value: 'care_manager', label: 'The care manager' }, { value: 'user', label: 'One person' }, { value: 'queue', label: 'A team inbox' }, { value: 'nobody', label: 'No change' }]} /></Form.Item>
          {assign === 'user' && <Form.Item name="userId" label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>}
          {assign === 'queue' && <Form.Item name="queueId" label="Team inbox" rules={[{ required: true, message: 'Team inbox is required.' }]}><Choose options={queues} /></Form.Item>}
          <Form.Item name="replyTemplateId" label="Reply with" extra="An approved template. Consent, hours and limits still apply."><Select allowClear placeholder="No reply" options={templates} /></Form.Item>
          <Form.Item name="replyMinutes" label="Reply target (minutes)" extra="Counts only while the office is open."><InputNumber min={1} max={43200} precision={0} /></Form.Item>
          <Form.Item name="priority" label="Priority"><PicklistInput picklist="priority" /></Form.Item>
          <Form.Item name="tags" label="Labels"><Select mode="tags" tokenSeparators={[',']} options={(boot?.tags ?? []).map((t) => ({ value: t, label: t }))} placeholder="Add labels" /></Form.Item>
        </Section>
        <Form.Item name="position" label="Order" extra="The lowest number runs first." rules={[{ required: true, message: 'Order is required.' }]}><InputNumber min={0} max={1000} precision={0} /></Form.Item>
        <Form.Item name="active" valuePropName="checked"><Checkbox>On</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}

export function AssignRules({ adding, onAdded, said }: { adding: boolean; onAdded: () => void; said: (text: string) => void }) {
  const { can, option, personName } = useMeta(); const { message, modal } = App.useApp(); const { data: boot } = useBootstrap(); const list = useQuery({ queryKey: ['messaging', 'rules'], queryFn: () => api<{ rules: Rule[] }>('/api/messaging/rules') }); const [open, setOpen] = useState<Rule | null>(null); const edit = can('setup.customize');
  const or = (x: string[]) => x.join(' or '); const label = (list_: string, v: string) => option(list_, v)?.label ?? v;
  const when = (r: Rule) => [r.when.trigger === 'every' ? 'Any message' : r.when.trigger === 'unanswered' ? `No reply for ${r.when.minutes} min` : r.when.trigger === 'sent' ? 'Staff send' : r.when.trigger === 'assigned' ? 'Staff assign' : r.when.trigger === 'tagged' ? `Label added: ${(r.when.tags ?? []).join(', ')}` : '', r.when.kinds?.length ? or(r.when.kinds) : '', r.when.fromTime && r.when.toTime ? `${r.when.fromTime} to ${r.when.toTime}` : '', r.when.office === 'closed' ? 'Outside office hours' : r.when.office === 'open' ? 'During office hours' : '', r.when.fromContains?.length ? `From ${r.when.fromContains.join(' or ')}` : '', r.when.subjectContains?.length ? `Subject has ${r.when.subjectContains.join(' or ')}` : '', r.when.hasMember ? 'From a member or helper' : r.when.unmatched ? 'From someone unknown' : '', r.when.channels?.length ? or(r.when.channels.map((c) => CHANNELS.find((x) => x.value === c)?.label ?? c)) : '', r.when.keywords?.length ? `Has ${or(r.when.keywords.map((k) => `“${k}”`))}` : '', r.when.languages?.length ? or(r.when.languages.map((l) => label('language', l))) : '', r.when.categories?.length ? or(r.when.categories.map((c) => label('conversation_category', c))) : ''].filter(Boolean).join(', ') || 'Every new conversation';
  const then = (r: Rule) => [r.then.replyTemplateId ? 'Sends a reply' : '', r.then.assign === 'care_manager' ? 'Care manager' : r.then.assign === 'user' ? personName(r.then.userId) : r.then.assign === 'queue' ? boot?.queues.find((q) => q.id === r.then.queueId)?.name ?? 'Deleted inbox' : '', r.then.priority && `${label('priority', r.then.priority)} priority`, r.then.tags?.length && `Label ${r.then.tags.join(', ')}`, r.then.replyMinutes && `Reply in ${r.then.replyMinutes} min`].filter(Boolean).join(', ');
  const run = async (what: () => Promise<unknown>, text: string) => { try { await what(); said(text); await list.refetch(); } catch (e) { void message.error(errorText(e)); } };
  if (list.error) return <Nothing title="The rules could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  return (
    <>
      <DataTable<Rule> opens={edit ? { run: setOpen } : null} rowKey="id" pagination={false} dataSource={list.data?.rules ?? []} loading={list.isPending} scroll={{ x: 'max-content' }} cards={['When', 'Goes to', 'Status']} locale={{ emptyText: 'No assignment rules' }} columns={[
        { title: 'Rule', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'When', render: (_, r) => when(r) }, { title: 'Goes to', render: (_, r) => then(r) },
        { title: 'Used', dataIndex: 'matched_count', align: 'right' }, { title: 'Last used', dataIndex: 'last_matched_at', render: (v: string | null) => (v ? formatDateTime(v) : 'Never') }, { title: 'Status', dataIndex: 'active', render: (v: boolean) => <Status tone={v ? 'good' : 'none'}>{v ? 'On' : 'Off'}</Status> },
        ...(edit ? [{ title: '', key: 'more', width: 48, render: (_: unknown, r: Rule) => <Dropdown trigger={['click']} menu={{ items: [
          { key: 'on', label: r.active ? 'Turn off' : 'Turn on', onClick: () => void run(() => api(`/api/messaging/rules/${r.id}`, { method: 'PATCH', json: { active: !r.active } }), r.active ? 'Rule turned off' : 'Rule turned on') },
          { key: 'delete', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: `Delete ${r.name}?`, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => run(() => api(`/api/messaging/rules/${r.id}`, { method: 'DELETE' }), 'Rule deleted') }) },
        ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${r.name}`} /></Dropdown> }] : []),
      ]} />
      {(open || adding) && <RuleForm key={open?.id ?? 'new'} rule={open} next={Math.max(0, ...(list.data?.rules ?? []).map((r) => r.position)) + 10} onClose={() => { setOpen(null); onAdded(); }} onSaved={async (text) => { said(text); await list.refetch(); }} />}
    </>
  );
}
