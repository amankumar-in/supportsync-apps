// One connection to a plan or payer: what is missing before files can leave, the sign-in, the server's fingerprint, encryption and the log.
// Precedent: the SFTP connection page of the leading integration tools: test first, the fingerprint is approved by a person, the secret is never shown.
import { historyItem } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Space } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Notice, Page, Section, Side, Status } from '../../ui/Page';
import '../../styles/exchange.css';
import { count, errorText, FormDialog, LoadError, NoAccess, PickTag, required } from '../billing/shared';
import { act } from '../cards/data';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { useExchangeRefresh, useOptions } from './data';
import { PROOF_KINDS } from './FileParts';
import { Known, paths } from './shared';

interface Shown {
  connection: RecordRow; credential: { set: boolean; on_server: boolean; at: string | null; by: string | null }; sending: { gaps: string[]; by: string | null; at: string | null };
  log: Array<{ id: string; at: string; user_name: string | null; action: string; ok: boolean; summary: string }>;
}
const text = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

export function ConnectionPage() {
  const { id } = useParams(); const { can, option } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useExchangeRefresh(); const options = useOptions(); const [ask, setAsk] = useState<'edit' | 'secret' | 'key' | 'sending' | null>(null); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['exchange', 'connection', id], enabled: can('exchange_connection.view'), queryFn: () => act<Shown>('show_plan_connection', { connection_id: id }) }); const back = { to: paths.setupTab('connections'), label: 'File setup' };
  if (!can('exchange_connection.view')) return <Page cards parts><NoAccess what="see connections" /></Page>;
  if (query.error) return <Page cards parts><Head title="Connection" back={back} /><LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the connection" /></Page>;
  if (!query.data) return <Page cards parts><Head title="Connection" back={back} /></Page>;
  const { connection: c, credential, sending, log } = query.data; const edit = can('exchange_connection.edit'); const manage = edit && Boolean(options.data?.can.manage); const sftp = ['sftp', 'ftps', 'availity'].includes(String(c.route)); const signs = sftp || ['core', 'https'].includes(String(c.route)); const mode = String(c.send_plan_files ?? 'off'); const offered = text(c.offered_fingerprint);
  const run = async (key: string, fn: () => Promise<string | null>) => { setBusy(key); setError(null); try { const words = await fn(); if (words) message.success(words); } catch (e) { setError(errorText(e)); } finally { setBusy(null); refresh(); } };
  const remove = () => modal.confirm({ title: `Remove the ${c.auth === 'key' ? 'private key' : 'password'}?`, content: 'Nothing can be sent or collected through this connection until a new one is added.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run('remove', async () => { await api(`/api/exchange/connections/${id}/secret`, { method: 'DELETE' }); refresh(); return c.auth === 'key' ? 'Private key removed' : 'Password removed'; }) });
  const makeKey = () => modal.confirm({ title: c.our_public_key ? 'Replace our key?' : 'Make our key?', content: c.our_public_key ? 'Files the plan encrypts to the old key can no longer be opened. Give the plan the new public key.' : 'Give the public key to the plan, so that it can encrypt the files it sends.', okText: c.our_public_key ? 'Replace key' : 'Make key', onOk: () => run('key', async () => { await act('make_our_file_key', { connection_id: id }); return 'Key made'; }) });
  const downloadKey = () => { const url = URL.createObjectURL(new Blob([String(c.our_public_key)], { type: 'application/pgp-keys' })); const a = document.createElement('a'); a.href = url; a.download = 'our-public-key.asc'; a.click(); URL.revokeObjectURL(url); };
  const test = () => run('test', async () => { const r = await api<{ ok: boolean }>(`/api/exchange/connections/${id}/test`, { method: 'POST' }); /* The page shows a failed test with its reason. */ return r.ok ? 'Test passed' : null; });
  const collectX12 = () => run('x12', async () => { const r = await api<{ files: unknown[] }>(`/api/edi/connections/${id}/collect`, { method: 'POST' }); return r.files.length ? `${count(r.files.length, 'file')} collected` : 'No new files'; });
  const collectPlan = () => run('plan', async () => { const r = await api<{ found: number; notRecognized: string[]; problems: string[] }>(`/api/exchange/connections/${id}/pull`, { json: {} }); const left = [...r.problems, ...r.notRecognized.map((n) => `${n}: the name matches no file setup`)]; if (left.length) setError(left.join(' ')); if (r.found) void navigate(paths.tab('files')); return r.found ? `${count(r.found, 'file')} collected` : left.length ? null : 'No new files'; });
  const items = [edit && (sftp || signs) && { key: 'edit', label: 'Edit', onClick: () => setAsk('edit') }, sftp && options.data?.can.receive && { key: 'plan', label: 'Collect plan files', onClick: () => void collectPlan() }, sftp && edit && (c.transactions as string[] | null)?.length && { key: 'x12', label: 'Collect X12 files', onClick: () => void collectX12() }].filter(Boolean) as Array<{ key: string; label: string; onClick: () => void }>;
  const lacks = edit && signs && !credential.set; const tested = [c.last_tested_at, c.last_plan_pull_at, c.last_pull_at].some(Boolean); const wordFor = c.auth === 'key' ? 'key' : 'password';
  const status = !sftp && c.status !== 'inactive' ? undefined : c.status === 'inactive' ? <Status tone="none">Inactive</Status> : c.last_test_ok ? <Status tone="good">Test passed</Status> : c.last_tested_at ? <Status tone="bad">Test failed</Status> : <Status tone="none">Not tested</Status>;
  return (
    <Page cards parts>
      <Head back={back} title={String(c.name)} tab="Connection" status={status} about={options.data?.payers.find((p) => p.id === c.payer_id)?.name} actions={<><MoreActions items={[...items, historyItem('exchange_connection', c.id)]} />{lacks ? <Button type="primary" onClick={() => setAsk('secret')}>Add {wordFor}</Button> : edit && !sftp ? <Button onClick={() => setAsk('edit')}>Edit</Button> : null}{edit && sftp && !lacks && <Button type={mode === 'off' ? 'primary' : 'default'} loading={busy === 'test'} onClick={() => void test()}>Test connection</Button>}</>} />
      <Notice of={[
        error && { tone: 'bad', title: error },
        offered && { tone: 'bad', title: c.host_fingerprint ? 'The server shows another fingerprint' : 'The server’s fingerprint needs approval', why: 'Files don’t move until it matches the one the plan gave you.', action: manage && <Button size="small" onClick={() => setAsk('key')}>Compare</Button> },
        c.last_test_ok === false && { tone: 'warn', title: 'The last test failed', why: text(c.last_test_message) },
        c.last_plan_pull_ok === false && { tone: 'warn', title: 'The last collection had a problem', why: text(c.last_plan_pull_message) },
      ]} />
      <Columns side={<>
        {tested && <Side title="Tests and collection"><Known none="Not tested" items={[['Last test', formatDateTime(text(c.last_tested_at))], ['Plan files collected', formatDateTime(text(c.last_plan_pull_at))], ['X12 files collected', formatDateTime(text(c.last_pull_at))]]} /></Side>}
        {[c.submitter_id, c.receiver_id, c.ids_confirmed_by, c.ids_confirmed_on, c.agreement_signed_on].some(Boolean) && <Side title="IDs"><Known items={[['Submitter ID', text(c.submitter_id)], ['Receiver ID', text(c.receiver_id)], ['Confirmed by', text(c.ids_confirmed_by)], ['Confirmed on', formatDate(text(c.ids_confirmed_on))], ['Agreement signed', formatDate(text(c.agreement_signed_on))]]} /></Side>}
      </>}>
        {sftp && <Section title="Sending from SupportSync" extra={manage && (mode !== 'off' || !sending.gaps.length) && <Button onClick={() => setAsk('sending')}>Change</Button>}>
          <Known items={[['Status', <PickTag key="m" list="exchange_plan_send" value={mode} />], ...(sending.gaps.length ? [['Missing', <ul key="g" className="l-list">{sending.gaps.map((g) => <li key={g}>{g[0]!.toUpperCase() + g.slice(1)}</li>)}</ul>] as [string, React.ReactNode]] : []), ['Plan’s written approval', c.plan_approval_id ? <ProofLink key="p" id={String(c.plan_approval_id)} label={formatDate(text(c.plan_approved_on))} /> : null], ['Agency’s authorization', c.agency_authorization_id ? <ProofLink key="a" id={String(c.agency_authorization_id)} label={formatDate(text(c.agency_authorized_on))} /> : null], ['Turned on by', mode !== 'off' && sending.by ? `${sending.by}, ${formatDateTime(sending.at)}` : null]]} />
        </Section>}
        <Section title="Connection"><Known items={[['Submission method', option('edi_route', c.route)?.label], ['Mode', option('x12_usage', c.usage)?.label], ['Address', c.host ? `${String(c.host)}:${String(c.port ?? (c.route === 'ftps' ? 21 : 22))}` : text(c.endpoint_url)], ['Username', text(c.username)], ['Folder for received files', text(c.inbound_folder)], ['Folder for sent files', text(c.outbound_folder)], ['Collect plan files', option('exchange_plan_collect', c.collect_plan_files)?.label]]} /></Section>
        <Section title="Security" extra={edit && signs && credential.set && <Space wrap><Button type="text" danger onClick={remove}>Remove {wordFor}</Button><Button onClick={() => setAsk('secret')}>Replace {wordFor}</Button></Space>}>
          <Known items={[(signs || credential.set) && [c.auth === 'key' ? 'Private key' : 'Password', credential.set ? <span key="s">{credential.by ? `Saved by ${credential.by}, ${formatDateTime(credential.at)}` : credential.on_server ? 'Saved on the server' : 'Saved'}</span> : <Status key="s" tone="warn">Missing</Status>], sftp && ['Server fingerprint', c.host_fingerprint ? <span key="h" className="bl-code bl-break">{String(c.host_fingerprint)}</span> : c.route === 'ftps' ? 'Certificate of a public authority' : <Status key="h" tone="warn">Not approved</Status>], ['File encryption', <PickTag key="e" list="exchange_file_encryption" value={c.file_encryption ?? 'not_confirmed'} />], ['Encryption confirmed by', [text(c.encryption_confirmed_by), formatDate(text(c.encryption_confirmed_on))].filter(Boolean).join(', ')], ...(c.file_encryption === 'pgp' || c.our_public_key ? [['Our public key', <span key="o">{c.our_public_key ? <Button type="link" size="small" onClick={downloadKey}>Download</Button> : 'Not made'}{edit && <Button type="link" size="small" loading={busy === 'key'} onClick={makeKey}>{c.our_public_key ? 'Replace' : 'Make our key'}</Button>}</span>] as [string, React.ReactNode]] : [])]} />
        </Section>
        {log.length > 0 && <Folds><Fold title="History" summary={count(log.length, 'entry', 'entries')}><ul className="exch-lines">{log.map((e) => <li key={e.id}><span className={e.ok ? undefined : 'bl-attention'}>{e.summary}</span><span className="ss-quiet">{e.user_name ?? 'System'}, {formatDateTime(e.at)}</span></li>)}</ul></Fold></Folds>}
      </Columns>
      {ask === 'edit' && <RecordForm object="exchange_connection" open record={c} title="Edit connection" onClose={() => setAsk(null)} onSaved={() => { setAsk(null); refresh(); }} />}
      {ask === 'secret' && <FormDialog<{ secret: string }> title={c.auth === 'key' ? 'Private key' : 'Password'} ok="Save" about="It is stored encrypted and never shown again." onClose={() => setAsk(null)} onSave={async (v) => { await api(`/api/exchange/connections/${id}/secret`, { method: 'PUT', json: { secret: v.secret } }); message.success('Saved'); refresh(); }}>
        <Form.Item name="secret" label={c.auth === 'key' ? 'Private key' : 'Password'} rules={[required(c.auth === 'key' ? 'Private key' : 'Password')]}>{c.auth === 'key' ? <Input.TextArea autoSize={{ minRows: 5, maxRows: 12 }} autoComplete="off" spellCheck={false} /> : <Input.Password autoComplete="new-password" />}</Form.Item>
      </FormDialog>}
      {ask === 'key' && offered && <FormDialog<{ how: string }> title="Approve server fingerprint" ok="Approve" wide onClose={() => setAsk(null)} onSave={async (v) => { await act('approve_plan_host_key', { connection_id: id, fingerprint: offered, how: v.how }); message.success('Fingerprint approved'); refresh(); }}>
        <Facts items={[['Shown by the server', <span key="o" className="bl-code bl-break">{offered}</span>], ['Approved before', c.host_fingerprint ? <span key="h" className="bl-code bl-break">{String(c.host_fingerprint)}</span> : 'None']]} />
        <Form.Item name="how" label="Confirmed by the plan" extra="Who confirmed it, how and when." rules={[required('Confirmed by the plan')]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
      </FormDialog>}
      {ask === 'sending' && <FormDialog<{ mode: string; plan_approved_on?: string; plan?: ProofFile; agency_authorized_on?: string; agency?: ProofFile }> title="Sending from SupportSync" ok="Save" wide initial={{ mode, plan_approved_on: text(c.plan_approved_on)?.slice(0, 10), agency_authorized_on: text(c.agency_authorized_on)?.slice(0, 10) }} onClose={() => setAsk(null)} onSave={async (v) => {
        await act('set_plan_file_sending', { connection_id: id, mode: v.mode, ...(v.mode === 'off' ? {} : { plan_approved_on: v.plan_approved_on ?? null, plan_approval_id: v.plan?.id ?? null, agency_authorized_on: v.agency_authorized_on ?? null, agency_authorization_id: v.agency?.id ?? null }) }); message.success('Saved'); refresh();
      }}>
        {(form) => <><Form.Item name="mode" label="Approved files" rules={[required('Approved files')]}><Choose options={[{ value: 'off', label: 'Sent by staff outside SupportSync' }, { value: 'ask', label: 'Sent when a person selects Send' }, { value: 'made', label: 'Sent as soon as they are made' }]} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.mode !== b.mode}>{() => (form.getFieldValue('mode') === 'off' ? null : <>
            <div className="bl-form-row"><Form.Item name="plan_approved_on" label="Plan’s approval date" rules={[required('Plan’s approval date')]}><DateInput what="Plan’s approval date" max="today" /></Form.Item><Form.Item name="plan" label="Plan’s written approval" rules={c.plan_approval_id ? [] : [required('Plan’s written approval')]}><FileField accept={PROOF_KINDS} label={c.plan_approval_id ? 'Replace file' : 'Select file'} /></Form.Item></div>
            <div className="bl-form-row"><Form.Item name="agency_authorized_on" label="Agency’s authorization date" rules={[required('Agency’s authorization date')]}><DateInput what="Agency’s authorization date" max="today" /></Form.Item><Form.Item name="agency" label="Agency’s written authorization" rules={c.agency_authorization_id ? [] : [required('Agency’s written authorization')]}><FileField accept={PROOF_KINDS} label={c.agency_authorization_id ? 'Replace file' : 'Select file'} /></Form.Item></div>
          </>)}</Form.Item></>}
      </FormDialog>}
    </Page>
  );
}
