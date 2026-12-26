// Who may open records with a sensitive tag, decided by the privacy officer per role and per person, and the tags that staff asked for.
// Precedent: the table of roles and labels in Box Shield; a decision for one person counts before the one for the role.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Radio, Select, Tag } from 'antd';
import { Fragment, useState } from 'react';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';

type State = 'approved' | 'refused' | 'proposed' | 'none';
interface Line { id: string; name: string; note?: string | null; tags: Record<string, { state: State; by?: string; at?: string; note?: string | null; ends_on?: string | null }> }
interface Asked { id: string; kind: string; member_name: string | null; asked_by_name: string; asked_at: string; reason: string }
interface Answer { ready: boolean; part2: boolean; tags: Array<{ key: string; label: string }>; staff: Array<{ id: string; name: string }>; roles: Line[]; people: Line[]; requests: Asked[]; ai: Array<{ tag: string; allowed_by_name: string; allowed_at: string; lawyer: string | null }> }
const STATE: Record<State, [string, string | undefined]> = { approved: ['Approved', 'green'], refused: ['Not approved', 'red'], proposed: ['Proposed', 'gold'], none: ['No', undefined] };
const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function TagApprovals({ me }: { me: string }) {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useQuery({ queryKey: ['tag-approvals'], queryFn: () => act<Answer>('list_tag_approvals', {}) });
  const [picked, setPicked] = useState<{ kind: 'role' | 'person'; line: Line } | null>(null); const [adding, setAdding] = useState(false); const [asked, setAsked] = useState<Asked | null>(null); const [aiTag, setAiTag] = useState<{ key: string; label: string } | null>(null); const [ai] = Form.useForm(); const aiOf = (key: string) => q.data?.ai.find((a) => a.tag === key); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [form] = Form.useForm(); const [who] = Form.useForm(); const [answer] = Form.useForm(); const decision = Form.useWatch('decision', answer) as string | undefined;
  const chosen = Form.useWatch('tags', form) as Record<string, string> | undefined;
  const d = q.data; const tags = d?.tags ?? []; const close = () => { setPicked(null); setAdding(false); setAsked(null); setAiTag(null); setError(null); ai.resetFields(); form.resetFields(); who.resetFields(); answer.resetFields(); };
  const run = async (work: () => Promise<unknown>, said: string) => { setBusy(true); setError(null); try { await work(); void message.success(said); close(); } catch (e) { setError(text(e)); } finally { setBusy(false); void client.invalidateQueries({ queryKey: ['tag-approvals'] }); } };
  const until = (l: Line, key: string) => l.tags[key]?.ends_on ?? null;
  const value = (s: State | undefined) => (s === 'approved' ? 'yes' : s === 'refused' ? 'no' : 'none');
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !picked) return;
    await run(async () => { for (const t of tags) if (v.tags[t.key] !== value(picked.line.tags[t.key]?.state) || (v.tags[t.key] === 'yes' && (v.ends?.[t.key] ?? null) !== until(picked.line, t.key))) await act('decide_tag_approval', { tag: t.key, [picked.kind === 'role' ? 'role_id' : 'user_id']: picked.line.id, approved: v.tags[t.key] === 'none' ? null : v.tags[t.key] === 'yes', ...(v.tags[t.key] === 'yes' && v.ends?.[t.key] ? { ends_on: v.ends[t.key] } : {}), ...(v.note ? { note: v.note } : {}) }); }, 'Decision saved');
  };
  const next = async () => { const v = await who.validateFields().catch(() => null); const p = v && d?.staff.find((s) => s.id === v.person); if (p) { setAdding(false); setPicked({ kind: 'person', line: { id: p.id, name: p.name, tags: {} } }); } };
  const decide = async () => { const v = await answer.validateFields().catch(() => null); if (v && asked) await run(() => act('decide_tag_request', { request_id: asked.id, tags: v.decision === 'add' ? v.tags : [], ...(v.note ? { note: v.note } : {}) }), v.decision === 'add' ? 'Sensitive tag added' : 'Request closed'); };
  const columns = (kind: 'role' | 'person') => [
    { title: kind === 'role' ? 'Role' : 'Staff', key: 'name', render: (_: unknown, l: Line) => <><strong>{l.name}</strong>{l.note && <div className="sec-aside">{l.note}</div>}</> },
    ...tags.map((t) => ({ title: t.label, key: t.key, render: (_: unknown, l: Line) => { const s = STATE[l.tags[t.key]?.state ?? 'none']; const end = until(l, t.key); return s[1] ? <><Tag color={s[1]}>{s[0]}</Tag>{end && <div className="sec-aside">Through {formatDate(end)}</div>}</> : kind === 'person' ? 'Same as role' : s[0]; } })),
  ];
  return (
    <>
      {q.isError && <Alert type="error" showIcon className="ss-gap-bottom" title="The list could not be loaded. Try again." />}
      <Notice of={[d && !d.ready && { tone: 'warn', title: 'Sensitive tags are not set up on this server yet.' }, { tone: 'info', title: 'No one can open a record with a sensitive tag until you approve the role or the person.', why: 'Proposed is a suggestion. It gives no access.' }, d && !d.part2 && { tone: 'info', title: 'Substance use treatment (Part 2) can be chosen after Part 2 mode is on in Compliance settings.' }]} />
      {d && d.requests.length > 0 && <Section title="Tag requests" count={d.requests.length}>
        <DataTable<Asked> rowKey="id" dataSource={d.requests} cards={['kind', 'asked_by_name']} opens={{ run: (r) => setAsked(r) }} pagination={false} scroll={{ x: 'max-content' }} columns={[{ title: 'Record', key: 'kind', render: (_, r) => <strong>{r.kind}</strong> }, { title: 'Member', key: 'member', dataIndex: 'member_name' }, { title: 'Staff', key: 'asked_by_name', dataIndex: 'asked_by_name' }, { title: 'Date', key: 'at', render: (_, r) => formatDate(r.asked_at) }]} />
      </Section>}
      <Section title="Roles"><DataTable<Line> rowKey="id" loading={q.isLoading} dataSource={d?.roles ?? []} cards={['name']} opens={{ run: (l) => setPicked({ kind: 'role', line: l }) }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No roles' }} columns={columns('role')} /></Section>
      <Section title="Staff with individual approvals" extra={<Button onClick={() => setAdding(true)}>Add staff member</Button>}><DataTable<Line> rowKey="id" loading={q.isLoading} dataSource={d?.people ?? []} cards={['name']} opens={{ run: (l) => setPicked({ kind: 'person', line: l }) }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No staff members' }} columns={columns('person')} /></Section>
      <Section title="AI on opened records"><DataTable<{ key: string; label: string }> rowKey="key" loading={q.isLoading} dataSource={tags} cards={['label']} opens={{ run: (t) => setAiTag(t) }} pagination={false} locale={{ emptyText: 'No sensitive tags' }} columns={[{ title: 'Sensitive tag', key: 'label', render: (_, t) => <strong>{t.label}</strong> }, { title: 'Writing help and summaries', key: 'ai', render: (_, t) => (aiOf(t.key) ? <Tag color="gold">Allowed</Tag> : 'Off') }, { title: 'Decided by', key: 'by', render: (_, t) => { const a = aiOf(t.key); return a ? `${a.allowed_by_name}, ${formatDate(a.allowed_at)}` : ''; } }]} /></Section>
      {aiTag && <Modal open title={aiOf(aiTag.key) ? `Turn AI off: ${aiTag.label}` : `Allow AI: ${aiTag.label}`} okText={aiOf(aiTag.key) ? 'Turn off' : 'Allow AI'} okButtonProps={{ loading: busy }} onOk={() => void (async () => { const v = await ai.validateFields().catch(() => null); if (v) await run(() => act('decide_ai_for_tag', { tag: aiTag.key, allowed: !aiOf(aiTag.key), ...v }), 'Decision saved'); })()} onCancel={close} width={480} destroyOnHidden>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}{!aiOf(aiTag.key) && <p>Approved staff can use writing help and summaries on a note or conversation with this tag after they open it with a reason. Its text is then sent to the AI service.</p>}
        <Form form={ai} layout="vertical" requiredMark={false}>{aiTag.key === 'part2' && !aiOf(aiTag.key) && <Form.Item name="lawyer" label="Confirming attorney" rules={[{ required: true, whitespace: true, message: 'Confirming attorney is required.' }]}><Input maxLength={160} /></Form.Item>}<Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item></Form>
      </Modal>}
      {adding && <Modal open title="Add staff member" okText="Continue" onOk={() => void next()} onCancel={close} width={480} destroyOnHidden>
        <Form form={who} layout="vertical" requiredMark={false}><Form.Item name="person" label="Staff member" rules={[{ required: true, message: 'Staff member is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={(d?.staff ?? []).filter((s) => s.id !== me && !d?.people.some((p) => p.id === s.id)).map((s) => ({ value: s.id, label: s.name }))} /></Form.Item></Form>
      </Modal>}
      {picked && <Modal open title={`Sensitive records: ${picked.line.name}`} okText="Save decision" okButtonProps={{ loading: busy, disabled: picked.line.id === me }} onOk={() => void save()} onCancel={close} width={560} destroyOnHidden>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}{picked.line.id === me && <Alert type="info" showIcon className="ss-gap-bottom" title="Someone else must decide your own access." />}
        <Form form={form} layout="vertical" requiredMark={false} disabled={picked.line.id === me} initialValues={{ tags: Object.fromEntries(tags.map((t) => [t.key, value(picked.line.tags[t.key]?.state)])), ends: Object.fromEntries(tags.map((t) => [t.key, until(picked.line, t.key)])) }}>
          {tags.map((t) => { const s = picked.line.tags[t.key]; return <Fragment key={t.key}><Form.Item name={['tags', t.key]} label={t.label} extra={s?.by ? `${s.by}, ${formatDateTime(s.at!)}${s.note ? `. ${s.note}` : ''}` : s?.state === 'proposed' ? 'Proposed: approved' : undefined}><Radio.Group options={[{ value: 'yes', label: 'Approved' }, { value: 'no', label: 'Not approved' }, { value: 'none', label: picked.kind === 'role' ? 'No decision' : 'Same as role' }]} /></Form.Item>{chosen?.[t.key] === 'yes' && <Form.Item name={['ends', t.key]} label={`${t.label}: end date`} extra="Optional. Access ends automatically after this day."><DateInput allowClear disabledDate={(day) => day.format('YYYY-MM-DD') < agencyToday()} /></Form.Item>}</Fragment>; })}
          <Form.Item name="note" label="Comments"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>}
      {asked && <Modal open title="Requested sensitive tag" okText="Save decision" okButtonProps={{ loading: busy }} onOk={() => void decide()} onCancel={close} width={560} destroyOnHidden>
        {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
        <dl className="sec-facts"><dt>Record</dt><dd>{asked.kind}</dd><dt>Member</dt><dd>{asked.member_name}</dd><dt>Staff</dt><dd>{asked.asked_by_name}, {formatDateTime(asked.asked_at)}</dd><dt>Reason</dt><dd>{asked.reason}</dd></dl>
        <Form form={answer} layout="vertical" requiredMark={false}>
          <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: 'add', label: 'Add sensitive tags' }, { value: 'leave', label: 'No tag. The record stays restricted' }]} /></Form.Item>
          {decision === 'add' && <Form.Item name="tags" label="Sensitive tags" rules={[{ required: true, message: 'Choose at least one tag.' }]}><Checkbox.Group className="l-grid l-g8" options={tags.map((t) => ({ value: t.key, label: t.label }))} /></Form.Item>}
          <Form.Item name="note" label="Comments" rules={decision === 'leave' ? [{ required: true, whitespace: true, message: 'Comments are required.' }] : []}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>}
    </>
  );
}
