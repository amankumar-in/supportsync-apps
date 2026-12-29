// The agency's own domain for its emails and its own address for the member website: add it, copy the records to the domain's DNS, check them, turn it on.
// Precedent: the sender domains of Postmark and the custom domains of Shopify (one table of records, each with its state).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../data';

type Kind = 'email' | 'website'; type State = 'ok' | 'missing' | 'wrong' | 'unknown';
interface Check { key: string; label: string; type: string; host: string; value: string; state: State | null; found: string | null; optional?: boolean }
interface Domain { kind: Kind; domain: string; mailbox: string | null; checks: Check[]; checked_at: string | null; prepared: boolean; reached: boolean; can_turn_on: boolean; is_on: boolean; healthy: boolean; neutral_name: boolean }
const STATE: Record<State, [string, 'good' | 'warn' | 'bad' | 'none']> = { ok: ['Correct', 'good'], missing: ['Missing', 'warn'], wrong: ['Wrong', 'bad'], unknown: ['No answer', 'none'] };
const TITLE: Record<Kind, string> = { email: 'Email domain', website: 'Member website address' };

function Copy({ text, label }: { text: string; label: string }) {
  const { message } = App.useApp();
  return <span className="msg-dns-record"><code>{text}</code><Button type="text" size="small" icon={<Icon name="copy" />} aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(text).then(() => message.success('Copied'))} /></span>;
}
function DomainForm({ kind, domain: d, onClose, onSaved }: { kind: Kind; domain: Domain | undefined; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [form] = Form.useForm<{ domain: string; mailbox?: string }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const submit = async (v: { domain: string; mailbox?: string }) => {
    setBusy(true); setProblem(null);
    try { await act('save_own_domain', { kind, domain: v.domain, mailbox: kind === 'email' ? v.mailbox : null }); await onSaved(); onClose(); }
    catch (e) { const fields = e instanceof ApiError ? e.fields.filter((f) => f.path === 'domain' || f.path === 'mailbox') : []; if (fields.length) form.setFields(fields.map((f) => ({ name: f.path as 'domain', errors: [f.message] }))); else setProblem(errorText(e, 'The domain could not be saved.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title={TITLE[kind]} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}>
      <Notice of={[problem && { tone: 'bad', title: problem }, d?.is_on && { tone: 'warn', title: 'A different domain is off until its records are correct' }]} />
      <Form form={form} layout="vertical" initialValues={{ domain: d?.domain, mailbox: d?.mailbox ?? 'notices' }} onFinish={(v) => void submit(v)}>
        <Form.Item name="domain" label={kind === 'email' ? 'Domain' : 'Address'} rules={[{ required: true, whitespace: true, message: `${kind === 'email' ? 'Domain' : 'Address'} is required.` }]}><Input maxLength={200} placeholder={kind === 'email' ? 'example.org' : 'members.example.org'} autoCapitalize="none" spellCheck={false} /></Form.Item>
        {kind === 'email' && <Form.Item name="mailbox" label="Sender address" extra="The part before the @" rules={[{ required: true, whitespace: true, message: 'Sender address is required.' }]}><Input maxLength={62} autoCapitalize="none" spellCheck={false} /></Form.Item>}
      </Form>
    </Modal>
  );
}
function One({ kind, domain: d, canManage, refetch, said }: { kind: Kind; domain: Domain | undefined; canManage: boolean; refetch: () => Promise<unknown>; said: (text: string) => void }) {
  const { modal } = App.useApp(); const [editing, setEditing] = useState(false); const [busy, setBusy] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const run = async (key: string, work: () => Promise<unknown>) => { setBusy(key); setProblem(null); try { await work(); await refetch(); } catch (e) { setProblem(errorText(e, 'That did not work. Try again.')); await refetch(); } finally { setBusy(null); } };
  // Opening the address from here shows that it leads to the member website. The answer itself is not read.
  const check = () => run('check', async () => { if (kind === 'website' && d?.prepared) await fetch(`https://${d.domain}/api/public/own-address`, { mode: 'no-cors', credentials: 'omit' }).catch(() => undefined); await act('check_own_domain', { kind }); });
  const turn = (on: boolean) => modal.confirm({ title: on ? `Turn on ${d!.domain}?` : `Turn off ${d!.domain}?`, okText: on ? 'Turn on' : 'Turn off',
    content: on ? (kind === 'email' ? `Emails will be sent from ${d!.mailbox}@${d!.domain}.` : 'New links to the member website will use this address. Members sign in there with their password.') : kind === 'email' ? 'Emails will be sent from the SupportSync address.' : 'Links already sent with this address will stop working.', onOk: () => run('turn', async () => { await act('turn_own_domain', { kind, on }); said(on ? 'Domain turned on' : 'Domain turned off'); }) });
  const remove = () => modal.confirm({ title: `Remove ${d!.domain}?`, content: kind === 'email' ? 'Emails will be sent from the SupportSync address.' : 'Links already sent with this address will stop working.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run('remove', async () => { await act('remove_own_domain', { kind }); said('Domain removed'); }) });
  if (!d) return <Section title={TITLE[kind]} extra={canManage && <Button onClick={() => setEditing(true)}>{kind === 'email' ? 'Add domain' : 'Add address'}</Button>}><Nothing title={kind === 'email' ? 'Emails are sent from the SupportSync address' : 'The member website uses the SupportSync address'} />{editing && <DomainForm kind={kind} domain={d} onClose={() => setEditing(false)} onSaved={refetch} />}</Section>;
  const state: [string, 'good' | 'warn' | 'bad' | 'none'] = d.is_on ? (d.healthy ? ['On', 'good'] : ['Needs attention', 'bad']) : ['Off', 'none'];
  return (
    <Section title={<>{TITLE[kind]} <Status tone={state[1]}>{state[0]}</Status></>} extra={canManage && <span className="msg-inline"><Button onClick={() => setEditing(true)}>Change</Button><Button loading={busy === 'check'} onClick={() => void check()}>Check records</Button>{(d.is_on || d.can_turn_on) && <Button type={d.is_on ? 'default' : 'primary'} loading={busy === 'turn'} onClick={() => turn(!d.is_on)}>{d.is_on ? 'Turn off' : 'Turn on'}</Button>}</span>}>
      <Notice of={[problem && { tone: 'bad', title: problem },
        d.is_on && !d.healthy && { tone: 'bad', title: kind === 'email' ? 'Emails use the SupportSync address until the records are correct' : 'Links use the SupportSync address until the records are correct' },
        !d.prepared && { tone: 'info', title: 'SupportSync is preparing the remaining records', why: 'They appear here when they are ready.' },
        d.prepared && kind === 'website' && !d.reached && { tone: 'info', title: 'The address does not open the member website yet', why: 'Add the records, and then select Check records.' },
        d.neutral_name && { tone: 'warn', title: 'Not used while the agency sends under a different name', why: 'The domain would show which agency a message is from.' }]} />
      <p><strong>{kind === 'email' ? `${d.mailbox}@${d.domain}` : `https://${d.domain}`}</strong></p>
      <DataTable<Check> className="pg-rows" rowKey="key" pagination={false} opens={null} dataSource={d.checks} cards={['State', 'Host', 'Value']} scroll={{ x: 'max-content' }} columns={[
        { title: 'DNS record', render: (_, c) => <><strong>{c.label}</strong>{c.optional && ' (recommended)'}</> }, { title: 'Type', dataIndex: 'type' }, { title: 'Host', render: (_, c) => <Copy text={c.host} label={`host of ${c.label}`} /> },
        { title: 'Value', render: (_, c) => <Copy text={c.value} label={`value of ${c.label}`} /> }, { title: 'State', render: (_, c) => (c.state ? <><Status tone={c.optional && c.state !== 'ok' ? 'none' : STATE[c.state][1]}>{STATE[c.state][0]}</Status>{c.state === 'wrong' && c.found && <div className="msg-found">Found: {c.found}</div>}</> : <Status tone="none">Not checked</Status>) },
      ]} />
      <p className="msg-foot">{d.checked_at ? `Checked ${formatDateTime(d.checked_at)}` : 'Not checked yet'}{canManage && <Button type="text" size="small" danger loading={busy === 'remove'} onClick={remove}>Remove</Button>}</p>
      {editing && <DomainForm kind={kind} domain={d} onClose={() => setEditing(false)} onSaved={refetch} />}
    </Section>
  );
}
export function Domains({ canManage, said }: { canManage: boolean; said: (text: string) => void }) {
  const { data, error, refetch } = useQuery({ queryKey: ['messaging', 'domains'], queryFn: () => act<{ domains: Domain[] }>('list_own_domains', {}) });
  if (error) return <Nothing title="Domains could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing>; if (!data) return <Skeleton active />;
  return <>{(['email', 'website'] as const).map((kind) => <One key={kind} kind={kind} domain={data.domains.find((d) => d.kind === kind)} canManage={canManage} refetch={refetch} said={said} />)}</>;
}
