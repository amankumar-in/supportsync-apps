import { useMeta } from '../../lib/meta';
// Clinical › Immunization registry: every vaccine to report to the state, what is missing, and what the registry answered.
// Precedent: the registry submission queues of athenaOne and Office Practicum.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Switch, Tag } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { PartsFrame } from '../../platform/PartsFrame';
import { States } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/immunizations.css';
import { STATE, useReports, type Report, type State } from './data';
import { SharingDialog } from './Sharing';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
const NONE: Record<State, string> = { needs: 'No vaccine is missing information', ready: 'No vaccines to send', rejected: 'No rejected vaccines', warning: 'No vaccines with warnings', accepted: 'No accepted vaccines' };
const ORDER: State[] = ['needs', 'ready', 'rejected', 'warning', 'accepted'];
export function RegistryPage() {
  const { data, isLoading, error, refetch } = useReports(); const [params, setParams] = useSearchParams(); const { message, modal } = App.useApp(); const client = useQueryClient(); const go = useNavigate();
  const [settings, setSettings] = useState(false); const [open, setOpen] = useState<Report | null>(null); const [busy, setBusy] = useState(false);
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  const tab = (ORDER.includes(params.get('tab') as State) ? params.get('tab') : 'needs') as State; const refresh = () => client.invalidateQueries({ queryKey: ['immunization-registry'] }); const n = data?.counts;
  const send = () => modal.confirm({ title: `Send ${n!.ready} ${n!.ready === 1 ? 'vaccine' : 'vaccines'} to the registry?`, okText: 'Send', onOk: async () => { setBusy(true); try { const r = await act<{ sent: number; rejected: number; failed: number }>('send_registry_reports', {}); if (r.failed) void message.error(`${r.failed} not sent. The registry could not be reached.`); else void message.success(`${r.sent} accepted${r.rejected ? `, ${r.rejected} rejected` : ''}`); void refresh(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } } });
  return (
    <PartsFrame title="Immunization registry" actions={<>{data?.can_set && data.on && <MoreActions items={[{ key: 'settings', label: 'Registry settings', icon: <Icon name="settings" />, onClick: () => setSettings(true) }]} />}{data?.on && data.can_send && <Button type="primary" loading={busy} disabled={!data.connected || !n?.ready} onClick={send}>Send vaccines that are ready</Button>}</>}
      between={<States value={tab} go={(k) => setParams({ tab: k }, { replace: true })} options={ORDER.map((k) => ({ value: k, label: STATE[k][0], count: n?.[k], late: k === 'rejected' }))} />}
      notice={data && <Notice of={[!data.on && { tone: 'info', title: 'Reporting is off', why: 'Turn it on in the registry settings after the state registry (CAIR2) confirms your enrollment.', action: data.can_set ? <Button onClick={() => setSettings(true)}>Registry settings</Button> : undefined }, data.on && !data.connected && { tone: 'warn', title: 'Not connected', why: 'Vaccines wait here until the registry’s web address and sign-in are set.' }]} />}>
      <DataTable<Report> className="pg-rows" rowKey="id" loading={isLoading} dataSource={(data?.reports ?? []).filter((r) => r.state === tab)} opens={{ run: (r) => setOpen(r) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Vaccine', 'Given']} locale={{ emptyText: <Nothing sign="check" title={NONE[tab]} /> }} columns={[
        { title: 'Member', render: (_, r) => <strong>{r.member_name}</strong> }, { title: 'Vaccine', render: (_, r) => <>{r.vaccine}{r.action === 'D' && <> <Status tone="bad">Removal</Status></>}{r.action === 'U' && <> <Status tone="none">Correction</Status></>}</> }, { title: 'Given', render: (_, r) => formatDate(r.given_on) },
        ...(['needs', 'rejected', 'warning', 'ready'].includes(tab) ? [{ title: tab === 'needs' ? 'Missing' : 'Message', key: 'm', render: (_: unknown, r: Report) => <ul className="ir-list">{r.messages.filter((m) => tab !== 'needs' || m.level === 'needed').map((m) => <li key={m.message}>{m.message}</li>)}</ul> }] : []),
        ...(['accepted', 'warning', 'rejected'].includes(tab) ? [{ title: 'Sent', key: 's', render: (_: unknown, r: Report) => (r.sent_at ? formatDateTime(r.sent_at) : '') }] : []),
      ]} />
      {open && <ReportDialog report={open} canSend={Boolean(data?.can_send)} onOpenMember={() => go(`/o/member/${open.member_id}?tab=care&sub=chart-health&section=immunizations`)} onClose={() => { setOpen(null); void refresh(); }} />}
      {settings && <SettingsDialog onClose={() => { setSettings(false); void refresh(); }} />}
    </PartsFrame>
  );
}

function ReportDialog({ report, canSend, onOpenMember, onClose }: { report: Report; canSend: boolean; onOpenMember: () => void; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const [sharing, setSharing] = useState(false);
  const { data } = useQuery({ queryKey: ['immunization-registry', 'message', report.id, report.state], queryFn: () => act<{ sent: boolean; message: string; answer: string | null; sent_at: string | null }>('get_registry_message', { immunization_id: report.id }) });
  const again = async () => { try { await act('retry_registry_report', { immunization_id: report.id }); void message.success('Requeue'); onClose(); } catch (e) { void message.error(errorText(e)); } };
  const lines = (t: string) => t.split(/\r\n|\r|\n/).filter(Boolean).join('\n'); const needsChoice = report.messages.some((m) => m.message.startsWith('Sharing choice'));
  return (
    <Modal open title={`${report.vaccine}, ${report.member_name}`} width={760} onCancel={onClose} footer={<>{canSend && ['rejected', 'warning'].includes(report.state) && <Button onClick={() => void again()}>Check again</Button>}{needsChoice && can('member.edit') && <Button data-saves onClick={() => setSharing(true)}>Record sharing choice</Button>}<Button type="primary" onClick={onOpenMember}>Open immunizations</Button></>}>
      <p><Tag color={STATE[report.state][1]}>{STATE[report.state][0]}</Tag>{data?.sent_at && formatDateTime(data.sent_at)}</p>
      {report.messages.length > 0 && <ul className="ir-problems">{report.messages.map((m) => <li key={m.message}>{m.message}</li>)}</ul>}
      {data && <><h4 className="ir-h">{data.sent ? 'Message sent' : 'Message to send'}</h4><pre className="ir-hl7">{lines(data.message)}</pre>{data.answer && <><h4 className="ir-h">Registry’s answer</h4><pre className="ir-hl7">{lines(data.answer)}</pre></>}</>}
      {sharing && <SharingDialog memberId={report.member_id} onClose={(saved) => { setSharing(false); if (saved) onClose(); }} />}
    </Modal>
  );
}

interface Settings { on: boolean; facility: string | null; enrolled_on: string | null; endpoint: string | null; credential: string | null; orgs: Record<string, string>; auto: boolean; historical: boolean }
function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['immunization-registry', 'settings'], queryFn: () => act<{ settings: Settings; connected: boolean; signed_in: boolean; sites: Array<{ id: string; name: string }> }>('get_registry_settings', {}) });
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const on = Form.useWatch('on', form);
  if (!data) return null;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); const blank = (x: string | undefined | null) => x?.trim() || null;
    try { await act('save_registry_settings', { on: v.on === true, enrolled_on: v.enrolled_on ?? null, facility: blank(v.facility), endpoint: blank(v.endpoint), credential: blank(v.credential), orgs: Object.fromEntries(Object.entries((v.orgs ?? {}) as Record<string, string | undefined>).filter(([, x]) => x?.trim()).map(([k, x]) => [k, x!.trim()])), auto: v.auto === true, historical: v.historical === true }); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  const places = data.sites.length ? data.sites : [{ id: 'default', name: 'Agency' }];
  return (
    <Modal open title="Registry settings" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={560} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" initialValues={{ ...data.settings, enrolled_on: data.settings.enrolled_on ?? undefined }}>
        <Form.Item name="on" required label="Report vaccines to CAIR2" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="enrolled_on" label="Enrollment date" rules={on ? [{ required: true, message: 'Enrollment date is required.' }] : []}><DateInput /></Form.Item>
        <Form.Item name="facility" label="Sending facility ID" rules={on ? [{ required: true, message: 'Sending facility ID is required.' }] : []}><Input maxLength={60} /></Form.Item>
        <div className="ir-orgs"><strong>Site</strong><strong>CAIR2 Org Code</strong>{places.map((s) => [<span key={`${s.id}a`}>{s.name}</span>, <Form.Item key={`${s.id}b`} name={['orgs', s.id]} noStyle><Input maxLength={60} aria-label={`CAIR2 Org Code of ${s.name}`} /></Form.Item>])}</div>
        <Form.Item name="endpoint" label="Web service address" rules={[{ pattern: /^https:\/\//, message: 'Enter an address that starts with https://.' }]}><Input /></Form.Item>
        <Form.Item name="credential" label="Sign-in name on the server" extra={data.settings.credential ? (data.signed_in ? 'The sign-in is set on the server.' : 'The sign-in is not set on the server yet.') : 'Enter a name, not a password. SupportSync keeps the password on the server.'}><Input maxLength={40} /></Form.Item>
        <Form.Item name="auto" valuePropName="checked" noStyle><Checkbox>Send automatically every few minutes</Checkbox></Form.Item>
        <div><Form.Item name="historical" valuePropName="checked" noStyle><Checkbox>Also report vaccines given elsewhere</Checkbox></Form.Item></div>
      </Form>
    </Modal>
  );
}
