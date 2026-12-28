// One message template: its words in each language, what waits for approval, and every wording it has had. Precedent: a template's page in a business texting console, with the approval beside the words.
import { historyItem } from '../../platform/FieldValue';
import { App, Button, Checkbox, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord, useSaveRecord } from '../../lib/records';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { PersonPicker, type PersonChoice } from './Bits';
import { errorText, PURPOSE_LABELS, useBootstrap, useRefreshMessaging } from './data';
import { TemplateForm, type FormStart } from './TemplateForm';
import { States } from '../../platform/Views';
import { DateInput } from '../../platform/FieldInput';
import { CHANNEL_NAME, needsApproval, standing, STATE, type TemplateRow, useSample, useTemplateOverview, useTemplates, useTemplateVersions, type Version, type Versions } from './templates';
import { EmailSheet } from './EmailSheet';
import { Letter, ShownWords } from './Words';
import '../../styles/messaging.css';

type Decision = 'approve' | 'return' | 'withdraw';
const TITLE: Record<Decision, string> = { approve: 'Approve wording', return: 'Return wording', withdraw: 'Withdraw approval' };

function DecideDialog({ template: t, decision, versions, language, onClose, onDone }: { template: TemplateRow; decision: Decision; versions: Versions; language: string; onClose: () => void; onDone: () => Promise<void> }) {
  const { message } = App.useApp(); const [form] = Form.useForm<Record<string, unknown>>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const translated = (t.language ?? 'english') !== 'english'; const before = versions.versions.find((v) => v.translator_name);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await act('decide_message_template', { template_id: t.id, decision, ...v }); void message.success({ approve: 'Wording approved', return: 'Wording returned', withdraw: 'Approval withdrawn' }[decision]); await onDone(); onClose(); }
    catch (e) { const known = e instanceof ApiError ? e.fields.filter((f) => f.path in form.getFieldsValue(true)) : []; if (known.length) form.setFields(known.map((f) => ({ name: f.path, errors: [f.message] }))); else setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={TITLE[decision]} okText={TITLE[decision]} okButtonProps={{ danger: decision === 'withdraw' }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden width={480}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {decision === 'withdraw' && <p>{t.used_for ? 'The standard wording is used again.' : 'It can’t be sent by text or email until it is approved again.'}</p>}
      <Form form={form} layout="vertical" initialValues={{ translator_name: before?.translator_name ?? undefined, translator_qualification: before?.translator_qualification ?? undefined, note: undefined, offers_checked: false, counsel_name: undefined, starts_on: undefined }} onFinish={(v) => void save(v)}>
        {decision === 'approve' && <>
          {versions.offers.length > 0 && <Form.Item name="offers_checked" valuePropName="checked" extra={`Offers something of value: “${versions.offers.join('”, “')}”.`} rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that the offer was checked.'))) }]}><Checkbox>Checked against the rules on gifts to Medi-Cal members</Checkbox></Form.Item>}
          {translated && <><Form.Item name="translator_name" label={`Translator (${language})`} rules={[{ required: true, whitespace: true, message: 'Translator is required.' }]}><Input maxLength={160} autoComplete="off" /></Form.Item><Form.Item name="translator_qualification" label="Qualification" rules={[{ required: true, whitespace: true, message: 'Qualification is required.' }]}><Input maxLength={200} placeholder="ATA certified" /></Form.Item></>}
          {t.used_for === 'text_warning' && <Form.Item name="counsel_name" label="Reviewed by counsel" rules={[{ required: true, whitespace: true, message: 'Counsel reviewer is required.' }]}><Input maxLength={160} placeholder="Name and firm" autoComplete="off" /></Form.Item>}
          {versions.versions.some((x) => x.state === 'approved') && <Form.Item name="starts_on" label="In use from (optional)" extra="Until then the earlier wording is sent. Leave it empty to start now."><DateInput /></Form.Item>}
        </>}
        <Form.Item name="note" label={decision === 'return' ? 'Requested changes' : decision === 'withdraw' ? 'Reason' : 'Note'} rules={decision === 'return' ? [{ required: true, whitespace: true, message: 'Describe what needs to change.' }] : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

/** The message as it arrives, with a made-up person or with somebody's own details, and a test to oneself. Precedent: the preview and "Send test" of an email product. */
function Preview({ id, channel, draft, stamp, mayTest, onlySample }: { id: string; channel: string; draft: boolean; stamp: string; mayTest: boolean; onlySample: boolean }) {
  const { message } = App.useApp(); const [who, setWho] = useState<'sample' | 'person'>('sample'); const sample = useSample(id, draft, stamp); const [busy, setBusy] = useState(false); const s = sample.data;
  const test = async () => { setBusy(true); try { const { sent_to } = await act<{ sent_to: string }>('send_template_test', { template_id: id, draft }); void message.success(`Test sent to ${sent_to}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Side title="Preview" extra={!onlySample && <Choose view label="Whose details" value={who} onChange={setWho} options={[{ value: 'sample', label: 'Sample' }, { value: 'person', label: 'A person' }]} />}>
      {who === 'person' && !onlySample ? <ForPerson id={id} channel={channel} /> : sample.error ? <p className="msg-late" role="alert">{errorText(sample.error)}</p> : !s ? <Skeleton active /> : <>
        {s.shown.html ? <><p className="msg-quiet">{s.shown.subject}</p><EmailSheet html={s.shown.html} /></> : <Letter channel={channel === 'any' ? 'sms' : channel} subject={s.shown.subject}>{s.shown.body}</Letter>}
        {s.shown.characters !== null && <p className="msg-quiet">{s.shown.characters} characters, {s.shown.segments === 1 ? '1 text' : `${s.shown.segments} texts`}</p>}
        {mayTest && !['secure', 'todo'].includes(channel) && <div className="ss-gap-top"><Button data-saves onClick={() => void test()} loading={busy}>Send me a test</Button>{s.test_to && <p className="msg-quiet">To {s.test_to}</p>}</div>}
      </>}
    </Side>
  );
}

/** What one person would get, with their own details filled in. */
function ForPerson({ id, channel }: { id: string; channel: string }) {
  const [person, setPerson] = useState<PersonChoice | null>(null); const [shown, setShown] = useState<{ body: string; subject: string | null; missing: string[]; usedFallback: boolean } | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const look = async (p: PersonChoice | null) => { setPerson(p); setShown(null); setProblem(null); if (p) try { setShown(await api('/api/messaging/templates/render', { json: { templateId: id, person: { object: p.object, id: p.id } } })); } catch (e) { setProblem(errorText(e)); } };
  return (
    <>
      <PersonPicker value={person} onChange={(p) => void look(p)} placeholder="Search by name" />
      {problem && <p className="msg-late" role="alert">{problem}</p>}
      {shown && <div className="ss-gap-top"><Letter channel={channel} subject={shown.subject}>{shown.body}</Letter>{shown.usedFallback && <p className="msg-quiet">Not written in this person’s language.</p>}{shown.missing.length > 0 && <p className="msg-late">Not on file: {shown.missing.length === 1 ? 'one detail' : `${shown.missing.length} details`}. This message could not be sent.</p>}</div>}
    </>
  );
}

function History({ versions, fields }: { versions: Version[]; fields: Parameters<typeof ShownWords>[0]['fields'] }) {
  return (
    <ol className="msg-history">{versions.map((v) => (
      <li key={v.id}>
        <div><b>Version {v.number}</b> <Status tone={STATE[v.state].tone}>{STATE[v.state].label}</Status></div>
        <Letter channel="email" subject={v.subject && <ShownWords text={v.subject} fields={fields} />}><ShownWords text={v.body} fields={fields} /></Letter>
        <div className="msg-quiet">{[`Written${v.written_by_name ? ` by ${v.written_by_name}` : ''}, ${formatDateTime(v.written_at)}`, v.decided_by_name && v.decided_at && `${v.state === 'returned' ? 'Returned' : 'Approved'} by ${v.decided_by_name}, ${formatDateTime(v.decided_at)}`, v.translator_name && `Translated by ${v.translator_name}${v.translator_qualification ? `, ${v.translator_qualification}` : ''}`, v.counsel_name && `Counsel: ${v.counsel_name}`].filter(Boolean).join(' · ')}</div>
        {v.note && <div>{v.note}</div>}
      </li>
    ))}</ol>
  );
}

export function TemplatePage() {
  const { id = '' } = useParams(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const { can, option, meta } = useMeta(); const { message, modal } = App.useApp(); const mayView = can('message_template.view');
  const list = useTemplates(mayView); const overview = useTemplateOverview(mayView); const { data: boot } = useBootstrap(can('conversation.view')); const refresh = useRefreshMessaging(); const save = useSaveRecord('message_template'); const remove = useDeleteRecord('message_template');
  const opened = list.data?.find((t) => t.id === id); const root = opened?.variant_of_id ? list.data?.find((t) => t.id === opened.variant_of_id) ?? opened : opened; const all = root ? [root, ...(list.data ?? []).filter((t) => t.variant_of_id === root.id)] : [];
  // A link to a translation opens on that language.
  const t = all.find((x) => x.id === (params.get('version') ?? id)) ?? root; const versions = useTemplateVersions(t?.id); const [form, setForm] = useState<FormStart | null>(null); const [deciding, setDeciding] = useState<Decision | null>(null); const fields = boot?.mergeFields ?? [];
  const back = { to: root?.used_for ? '/messages/templates?tab=appointments' : root?.channel === 'todo' ? '/messages/templates?tab=todo' : '/messages/templates', label: 'Message templates' };
  const v = versions.data; const waiting = v?.versions.find((x) => x.state === 'waiting'); const last = v?.versions[0];
  const stamp = `${t?.updated_at ?? ''}:${last?.id ?? ''}:${last?.state ?? ''}`; const sample = useSample(t?.id, Boolean(waiting), stamp).data;
  if (!mayView) return <Page cards parts className="msg-ground"><Nothing title="Your role cannot see message templates" /></Page>;
  const failed = list.error ?? overview.error ?? versions.error; if (failed) return <Page cards parts className="msg-ground"><Head title="Message template" back={back} /><Nothing title="The template could not load" action={<Button onClick={() => { void list.refetch(); void overview.refetch(); void versions.refetch(); }}>Try again</Button>}>{errorText(failed)}</Nothing></Page>;
  if (!list.data || !overview.data) return <Page cards parts className="msg-ground"><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!root || !t) return <Page cards parts className="msg-ground"><Head title="Message template" back={back} /><Nothing title="This template was deleted" /></Page>;

  const done = async () => { await Promise.all([list.refetch(), overview.refetch(), versions.refetch()]); void refresh(); }; const language = (x: TemplateRow) => option('language', x.language ?? 'english')?.label ?? 'English'; const edit = can('message_template.edit');
 const inUse = v?.versions.find((x) => x.state === 'approved'); const place = standing(t, overview.data); const off = root.active === false;
  const planned = v?.versions.find((x) => x.state === 'scheduled'); const failing = waiting || !t.approved ? sample?.checks.filter((c) => !c.ok) ?? [] : [];
  const mayDecide = Boolean(v?.may_approve) && !off; const words = (x: { subject: string | null; body: string }) => <Letter channel={t.channel} subject={x.subject && t.channel !== 'sms' && <ShownWords text={x.subject} fields={fields} />}><ShownWords text={x.body} fields={fields} /></Letter>;
  const change = async (values: Record<string, unknown>, said: string) => { try { await save.mutateAsync({ id: root.id, values }); void message.success(said); await done(); } catch (e) { void message.error(errorText(e)); } };
  const erase = (x: TemplateRow) => modal.confirm({ title: x === root ? 'Delete this template?' : `Delete the ${language(x)} wording?`, content: x === root && sample?.uses.length ? `${sample.uses.length === 1 ? 'One place uses' : `${sample.uses.length} places use`} it: ${sample.uses.slice(0, 5).map((u) => u.name).join(', ')}. They stop sending it.` : x === root && all.length > 1 ? 'Its other languages are deleted too. Messages already sent stay.' : 'Messages already sent stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => {
    try { if (x === root) for (const y of all.slice(1)) await remove.mutateAsync(y.id); await remove.mutateAsync(x.id); void refresh(); if (x === root) navigate(back.to); else { setParams({}, { replace: true }); await done(); } } catch (e) { void message.error(errorText(e)); }
  } });
  const missingLanguage = edit && !off && <Button type="text" icon={<Icon name="plus" />} onClick={() => setForm({ variantOf: root, taken: all.map((x) => x.language ?? 'english') })}>Add language</Button>;
  const wait = needsApproval(t) && (waiting ?? (!t.approved && last?.state !== 'returned' ? { written_by_name: null, written_at: null, subject: t.subject, body: t.body } : undefined));
  return (
    <Page cards parts className="msg-ground">
      <Head back={back} tab="Message template" title={root.name} status={<Status tone={place.tone}>{place.label}</Status>} about={[CHANNEL_NAME[root.channel], root.used_for ? `Sent for: ${option('template_use', root.used_for)?.label ?? ''}` : root.channel === 'todo' ? option('todo_kind', root.todo_kind ?? '')?.label : PURPOSE_LABELS[root.purpose]].filter(Boolean).join(' · ')} actions={<>
        <MoreActions items={[
          ...(edit ? [off ? { key: 'on', label: 'Put in use', onClick: () => void change({ active: true }, 'Template in use') } : { key: 'off', label: 'Retire', onClick: () => void change({ active: false }, 'Template retired') }] : []),
          ...(mayDecide && t.approved && !waiting ? [{ key: 'withdraw', label: 'Withdraw approval', onClick: () => setDeciding('withdraw') }] : []),
          historyItem('message_template', t.id),
          ...(can('message_template.delete') ? [...(t !== root ? [{ key: 'language', label: `Delete ${language(t)}`, danger: true, onClick: () => erase(t) }] : []), { key: 'delete', label: 'Delete template', danger: true, onClick: () => erase(root) }] : []),
        ]}>{edit && <Button onClick={() => setForm({ record: t })}>Edit</Button>}</MoreActions>
        {wait && mayDecide && !v?.written_by_me && <><Button onClick={() => setDeciding('return')} disabled={!waiting}>Return</Button><Button type="primary" onClick={() => setDeciding('approve')}>Approve</Button></>}
      </>} />
      {(all.length > 1 || missingLanguage) && <div className="l-flex l-mid l-g8 l-wrap msg-languages">{all.length > 1 && <States value={t.id} go={(key) => setParams(key === root.id && id === root.id ? {} : { version: key }, { replace: true })} options={all.map((x) => ({ value: x.id, label: language(x) }))} />}{missingLanguage}</div>}
      <Notice of={[
        off && { tone: 'info', title: root.used_for ? 'Not in use: the standard wording is sent' : 'Inactive: can’t be selected' },
        !off && last?.state === 'returned' && { tone: 'bad', title: `Returned${last.decided_by_name ? ` by ${last.decided_by_name}` : ''}`, why: last.note },
        !off && wait && { tone: 'warn', title: 'Pending approval', why: [wait.written_by_name && `Written by ${wait.written_by_name}, ${formatDateTime(wait.written_at!)}.`, v?.written_by_me ? 'Another person has to approve your wording.' : '', inUse || t.approved ? 'The approved wording stays in use until then.' : root.used_for && root.used_for !== 'text_warning' ? 'The standard wording is sent until then.' : ''].filter(Boolean).join(' ') },
        !off && planned && { tone: 'info', title: `New wording starts on ${formatDate(planned.starts_on)}`, why: planned.decided_by_name && `Approved by ${planned.decided_by_name}.` },
        ...(!off && wait ? failing.map((c) => ({ tone: 'bad' as const, title: `Cannot be approved yet: ${c.label.toLowerCase()}`, why: c.why })) : []),
        !off && wait && Boolean(v?.offers.length) && { tone: 'warn', title: `Offers something of value: “${v!.offers.join('”, “')}”`, why: 'Federal rules limit gifts and rewards to Medi-Cal members.' },
      ]} />
      <Columns side={<>
        <Preview key={t.id} id={t.id} channel={t.channel} draft={Boolean(waiting)} stamp={stamp} mayTest={edit} onlySample={t.channel === 'todo' || t.channel === 'push' || Boolean(root.used_for)} />
        {sample && <Side title="Where it is used">{sample.uses.length ? <ul className="msg-uses">{sample.uses.map((u, i) => <li key={i}><span className="msg-quiet">{u.kind}</span> {u.to ? <Link to={u.to}>{u.name}</Link> : u.name}</li>)}</ul> : <p className="msg-quiet">{root.used_for ? 'Sent by itself for its event.' : 'No rule, workflow or broadcast uses it.'}</p>}</Side>}
        <Side title="About"><Facts items={[
          v?.longest && ['Longest text', `${v.longest.length} characters, ${v.longest.segments === 1 ? '1 text' : `${v.longest.segments} texts`}`], root.shortcut && ['Shortcut', `/${root.shortcut}`], root.folder && ['Folder', option('template_folder', root.folder)?.label ?? root.folder], root.scope === 'personal' ? ['Visibility', 'Private'] : root.scope === 'group' && ['Visibility', meta.teams.find((x) => x.id === root.team_id)?.name ?? 'One team'], ['Used', String(t.use_count ?? 0)],
          inUse?.decided_by_name && ['Approved by', `${inUse.decided_by_name}${inUse.decided_at ? `, ${formatDateTime(inUse.decided_at)}` : ''}`], inUse?.translator_name && ['Translator', [inUse.translator_name, inUse.translator_qualification].filter(Boolean).join(', ')], inUse?.counsel_name && ['Counsel', inUse.counsel_name],
        ]} /></Side>
      </>}>
        {versions.isPending ? <Skeleton active /> : <>
          {planned && <Section title={`From ${formatDate(planned.starts_on)}`}>{words(planned)}</Section>}
          {waiting && <Section title={t.approved ? 'New wording' : root.channel === 'todo' ? 'To-do' : 'Message'}>{words(waiting)}</Section>}
          {(!waiting || t.approved) && <Section title={waiting ? 'In use' : root.channel === 'todo' ? 'To-do' : 'Message'}>{words(t)}</Section>}
          {(v?.versions.length ?? 0) > 1 && <Folds><Fold title="Earlier wording" summary={`${v!.versions.length} versions`}><History versions={v!.versions} fields={fields} /></Fold></Folds>}
        </>}
      </Columns>
      {form && <TemplateForm start={form} fields={fields} onClose={() => setForm(null)} onSaved={async (saved) => { await done(); if (form.variantOf) setParams({ version: saved }, { replace: true }); }} />}
      {deciding && v && <DecideDialog template={t} decision={deciding} versions={v} language={language(t)} onClose={() => setDeciding(null)} onDone={done} />}
    </Page>
  );
}
