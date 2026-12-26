// What stands between the agency and an organization: the agreements that allow sharing, the confirmed ways to send a referral, and the people who may sign in to the partner page.
// Precedents: the partner network of Unite Us, the account's contracts in Salesforce Health Cloud.
import { App, Button, Drawer, Form, Input } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord, useInvalidateRecords, useRecords, useSaveRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { EnteredInError, MarkInError } from '../../platform/EnteredInError';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Section, Status } from '../../ui/Page';
import { FormError, placeError, required } from '../billing/shared';
import { act } from '../cards/data';
import { usePickLabel } from '../clinical/shared';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { useRoutesOf } from '../clinical/referrals/data';
import '../../styles/partners.css';

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const of = (id: string) => ({ filters: [{ field: 'organization_id', op: 'eq' as const, value: id }], pageSize: 200 });

function stateOf(a: RecordRow, today: string, days: number): { tone: 'good' | 'warn' | 'bad' | 'none'; words: string } {
  const ends = day(a.expires_on); const early = day(a.ended_on); const starts = day(a.starts_on) ?? day(a.signed_on)!;
  if (early && early <= today) return { tone: 'none', words: 'Ended' }; if (ends && ends < today) return { tone: 'bad', words: 'Expired' }; if (starts > today) return { tone: 'none', words: 'Not started' };
  const left = ends ? Math.round((Date.parse(ends) - Date.parse(today)) / 86_400_000) : null; return left !== null && left <= days ? { tone: 'warn', words: left === 0 ? 'Ends today' : `Ends in ${left} ${left === 1 ? 'day' : 'days'}` } : { tone: 'good', words: 'Current' };
}

function AgreementPanel({ org, agreement, onClose }: { org: RecordRow; agreement: RecordRow | null; onClose: () => void }) {
  const { message, modal } = App.useApp(); const [form] = Form.useForm(); const save = useSaveRecord('partner_agreement'); const invalidate = useInvalidateRecords(); const client = useQueryClient(); const [error, setError] = useState<string | null>(null);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const submit = async () => {
    const v = await form.validateFields().catch(() => null) as (Record<string, string | undefined> & { file?: ProofFile }) | null; if (!v) return; setError(null);
    const input = { organization_id: org.id, type: v.type, title: v.title?.trim() || null, signed_on: v.signed_on, starts_on: v.starts_on ?? null, expires_on: v.expires_on ?? null, ended_on: v.ended_on ?? null, notes: v.notes?.trim() || null, ...(v.file ? { document_id: v.file.id } : {}) };
    try { await save.mutateAsync({ id: agreement?.id, values: input }); invalidate(); void client.invalidateQueries({ queryKey: ['partners'] }); message.success('Agreement saved'); onClose(); } catch (e) { setError(placeError(form, e)); }
  };
  const start = agreement ? Object.fromEntries(['type', 'title', 'signed_on', 'starts_on', 'expires_on', 'ended_on', 'notes'].map((k) => [k, (k.endsWith('_on') ? day(agreement[k]) : agreement[k]) ?? undefined])) : { signed_on: undefined };
  return (
    <Drawer open size={640} title={agreement ? 'Edit agreement' : 'New agreement'} onClose={close} rootClassName="bl-phone-drawer" destroyOnHidden footer={<div className="bl-dialog-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={save.isPending} onClick={() => void submit()}>Save agreement</Button></div>}>
      <Form form={form} layout="vertical" initialValues={start}>
        <Form.Item name="type" label="Agreement" rules={[required('Agreement')]}><PicklistInput picklist="partner_agreement_type" /></Form.Item>
        <Form.Item name="title" label="Title"><Input maxLength={200} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="signed_on" label="Signed date" rules={[required('Signed date')]}><DateInput what="Signed date" max="today" /></Form.Item><Form.Item name="starts_on" label="Start date, if later"><DateInput /></Form.Item></div>
        <div className="bl-form-row"><Form.Item name="expires_on" label="Expiration date" extra="Empty when it has no end date"><DateInput /></Form.Item>{agreement && <Form.Item name="ended_on" label="Ended early on"><DateInput what="Ended early on" max="today" /></Form.Item>}</div>
        <Form.Item name="file" label="Signed agreement"><FileField object="organization" record={org.id} label={agreement?.document_id ? 'Replace file' : 'Select file'} /></Form.Item>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}

export function PartnerAgreements({ record: org }: { record: RecordRow }) {
  const { can, personName } = useMeta(); const { message, modal } = App.useApp(); const label = usePickLabel(); const invalidate = useInvalidateRecords(); const client = useQueryClient(); const edit = can('partners.manage'); const today = agencyToday();
  const agreements = useRecords('partner_agreement', { ...of(org.id), sort: [{ field: 'expires_on', dir: 'desc' }] }); const routes = useRecords('partner_route', { ...of(org.id), sort: [{ field: 'confirmed_on', dir: 'desc' }] }); const users = useRecords('partner_user', { ...of(org.id), sort: [{ field: 'name', dir: 'asc' }] }, can('partner_user.view'));
  const state = useRoutesOf(org.id).data; const days = useQuery({ queryKey: ['directory', 'referral-settings'], queryFn: () => act<{ agreement_days: number }>('get_referral_settings', {}) }).data?.agreement_days ?? 60; const page = useQuery({ queryKey: ['partners', 'page'], queryFn: () => act<{ url: string }>('get_partner_page', {}) }).data;
  const [wrong, setWrong] = useState<string | null>(null); const [agreement, setAgreement] = useState<RecordRow | 'new' | null>(null); const [route, setRoute] = useState<RecordRow | 'new' | null>(null); const [user, setUser] = useState<RecordRow | 'new' | null>(null); const removeAgreement = useDeleteRecord('partner_agreement'); const saveRoute = useSaveRecord('partner_route'); const saveUser = useSaveRecord('partner_user');
  const refresh = () => { invalidate(); void client.invalidateQueries({ queryKey: ['partners'] }); }; const done = (words: string) => { refresh(); message.success(words); }; const run = (work: Promise<unknown>, words: string) => work.then(() => done(words), (e: Error) => { message.error(e.message); }); const off = org.status === 'inactive';
  const invite = (u: RecordRow) => modal.confirm({ title: `Email an invitation to ${String(u.name)}?`, content: String(u.email), okText: 'Send invitation', onOk: () => run(act('invite_partner_user', { partner_user_id: u.id }), 'Invitation sent') });
  const more = (label_: string, items: Array<{ key: string; label: string; danger?: boolean; onClick: () => void } | false>) => (edit ? <MoreActions items={items.filter((x): x is Exclude<typeof x, false> => Boolean(x))} label={label_} /> : null); const add = (words: string, run_: () => void) => edit && !off && <Button icon={<Icon name="plus" />} onClick={run_}>{words}</Button>;
  return (
    <>
      <Notice of={[off ? { tone: 'warn', title: 'This organization is inactive', why: 'Secure links and partner access are turned off.' } : state?.problem && { tone: 'warn', title: state.agreement.state === 'expired' ? 'The agreement ended' : 'No agreement on file', why: 'Record referrals to this organization as Phone or In person.' }]} />
      <Section title="Agreements" count={agreements.data?.total} extra={<>{can('partner_agreement.view') && <EnteredInError object="partner_agreement" />}{add('New agreement', () => setAgreement('new'))}</>} className="crm-tab">
        {agreements.data?.records.length === 0 ? <Nothing title="No agreements" /> : <DataTable<RecordRow> rowKey="id" size="small" pagination={false} loading={agreements.isLoading} dataSource={agreements.data?.records} opens={edit ? { run: setAgreement } : null} cards={['s', 'e', 'd']} columns={[
          { title: 'Agreement', key: 'a', render: (_, a) => <><b>{label('partner_agreement_type', a.type)}</b>{Boolean(a.title) && <small className="l-quiet l-block l-small l-any">{String(a.title)}</small>}</> }, { title: 'Status', key: 's', render: (_, a) => { const s = stateOf(a, today, days); return <Status tone={s.tone}>{s.words}</Status>; } },
          { title: 'Signed', key: 'g', render: (_, a) => formatDate(day(a.signed_on)) }, { title: 'Expires', key: 'e', render: (_, a) => (a.ended_on ? `Ended ${formatDate(day(a.ended_on))}` : a.expires_on ? formatDate(day(a.expires_on)) : 'No end date') }, { title: 'Document', key: 'd', render: (_, a) => (a.document_id ? <ProofLink id={String(a.document_id)} label="Signed copy" /> : 'Not attached') },
          ...(edit ? [{ title: '', key: 'm', width: 56, render: (_: unknown, a: RecordRow) => more('Actions of the agreement', [{ key: 'e', label: 'Edit', onClick: () => setAgreement(a) }, can('partner_agreement.delete') && { key: 'w', label: 'Mark as entered in error', danger: true, onClick: () => setWrong(String(a.id)) }, !a.signed_on && { key: 'd', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: 'Delete this agreement?', content: 'Delete it only when it was added by mistake. An agreement that is over gets its end date.', okText: 'Delete agreement', okButtonProps: { danger: true }, onOk: () => run(removeAgreement.mutateAsync(a.id), 'Agreement deleted') }) }]) }] : [])]} />}
      </Section>
      <Section title="Referral routes" count={routes.data?.total} extra={add('New route', () => setRoute('new'))} className="crm-tab">
        {routes.data?.records.length === 0 ? <Nothing title="No confirmed routes" /> : <DataTable<RecordRow> rowKey="id" size="small" pagination={false} loading={routes.isLoading} dataSource={routes.data?.records} opens={edit ? { run: setRoute } : null} cards={['v', 'c', 's']} columns={[
          { title: 'Route', key: 'k', render: (_, r) => <b>{label('partner_route_kind', r.kind)}</b> }, { title: 'Address or number', key: 'v', render: (_, r) => <span className="l-any">{['fax', 'phone'].includes(String(r.kind)) ? formatPhone(String(r.value)) : String(r.value)}</span> }, { title: 'Confirmed', key: 'c', render: (_, r) => <>{formatDate(day(r.confirmed_on))}<small className="l-quiet l-block l-small l-any">{`with ${String(r.confirmed_with)}${r.confirmed_by ? `, by ${personName(String(r.confirmed_by))}` : ''}`}</small></> }, { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'inactive' ? 'none' : 'good'}>{r.status === 'inactive' ? 'Inactive' : 'Active'}</Status> },
          ...(edit ? [{ title: '', key: 'm', width: 56, render: (_: unknown, r: RecordRow) => more('Actions of the route', [{ key: 'e', label: 'Edit', onClick: () => setRoute(r) }, r.status === 'inactive' ? { key: 'a', label: 'Make active', onClick: () => void run(saveRoute.mutateAsync({ id: r.id, values: { status: 'active' } }), 'Route is active') } : { key: 'i', label: 'Make inactive', onClick: () => void run(saveRoute.mutateAsync({ id: r.id, values: { status: 'inactive' } }), 'Route is inactive') }]) }] : [])]} />}
      </Section>
      {can('partner_user.view') && <Section title="Partner users" count={users.data?.total} extra={add('New partner user', () => setUser('new'))} className="crm-tab">
        {page && Boolean(users.data?.records.length) && <p className="pn-page"><span>Partner page</span><a href={page.url} target="_blank" rel="noreferrer">{page.url.replace(/^https?:\/\//, '')}</a><Button size="small" onClick={() => void navigator.clipboard.writeText(page.url).then(() => message.success('Link copied'))}>Copy link</Button></p>}
        {users.data?.records.length === 0 ? <Nothing title="No partner users" /> : <DataTable<RecordRow> rowKey="id" size="small" pagination={false} loading={users.isLoading} dataSource={users.data?.records} opens={edit ? { run: setUser } : null} cards={['e', 'l', 's']} columns={[
          { title: 'Name', key: 'n', render: (_, u) => <><b>{String(u.name)}</b>{Boolean(u.job_title) && <small className="l-quiet l-block l-small l-any">{String(u.job_title)}</small>}</> }, { title: 'Email', key: 'e', render: (_, u) => <span className="l-any">{String(u.email)}</span> }, { title: 'Last sign-in', key: 'l', render: (_, u) => (u.last_sign_in_at ? formatDateTime(String(u.last_sign_in_at)) : u.invited_at ? `Invited ${formatDate(day(u.invited_at))}` : 'Not invited') }, { title: 'Status', key: 's', render: (_, u) => <Status tone={u.status === 'inactive' ? 'none' : 'good'}>{u.status === 'inactive' ? 'Inactive' : 'Active'}</Status> },
          ...(edit ? [{ title: '', key: 'm', width: 56, render: (_: unknown, u: RecordRow) => more('Actions of the partner user', [{ key: 'e', label: 'Edit', onClick: () => setUser(u) }, u.status !== 'inactive' && !off && { key: 'i', label: u.invited_at ? 'Send invitation again' : 'Send invitation', onClick: () => invite(u) }, u.status === 'inactive' ? { key: 'a', label: 'Make active', onClick: () => void run(saveUser.mutateAsync({ id: u.id, values: { status: 'active' } }), 'Access is open again') } : { key: 'o', label: 'End access', danger: true, onClick: () => modal.confirm({ title: `End the access of ${String(u.name)}?`, okText: 'End access', okButtonProps: { danger: true }, onOk: () => run(saveUser.mutateAsync({ id: u.id, values: { status: 'inactive' } }), 'Access ended') }) }]) }] : [])]} />}
      </Section>}
      {wrong && <MarkInError object="partner_agreement" id={wrong} onDone={refresh} onClose={() => setWrong(null)} />}
      {agreement && <AgreementPanel org={org} agreement={agreement === 'new' ? null : agreement} onClose={() => setAgreement(null)} />}
      <RecordForm object="partner_route" open={Boolean(route)} record={route && route !== 'new' ? route : undefined} defaults={{ organization_id: org.id, kind: 'secure_link' }} defaultLabels={{ organization_id: String(org._name ?? '') }} title={route === 'new' ? 'New referral route' : 'Edit referral route'} onClose={() => setRoute(null)} onSaved={() => { setRoute(null); refresh(); }} />
      <RecordForm object="partner_user" open={Boolean(user)} record={user && user !== 'new' ? user : undefined} defaults={{ organization_id: org.id }} defaultLabels={{ organization_id: String(org._name ?? '') }} title={user === 'new' ? 'New partner user' : 'Edit partner user'} onClose={() => setUser(null)} onSaved={(saved: RecordRow) => { const fresh = user === 'new'; setUser(null); refresh(); if (fresh) invite(saved); }} />
    </>
  );
}
