// The Operator's own support access: ask an agency, open what it approved with a passkey, end it. Precedent: Microsoft Customer Lockbox requests.
import { Alert, App, Button, Checkbox, Form, Input, Modal, Radio, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { activeAgency } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { askPasskey, passkeysWork, type PasskeyRequest } from '../../lib/passkey';
import { SUPPORT_MINUTES, SUPPORT_STATE, type SupportRow } from '../../modules/security/SupportAccess';
import { DataTable } from '../../platform/DataTable';
import { Page, Status } from '../../ui/Page';
import { capi, errorText, useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import type { Tenant } from './AgenciesPage';

type Mine = SupportRow & { mine: boolean; can_renew: boolean };
interface Answer { problem: string | null; tags: Array<{ value: string; label: string }>; accesses: Mine[] }
export function SupportAccessPage() {
  const query = useConsole<Answer>(['support-access'], '/api/console/support-access', { refetchInterval: 15_000 }); const [asking, setAsking] = useState(false); const [opening, setOpening] = useState<string | null>(null); const { message, modal } = App.useApp(); const { save, busy } = useSave();
  const go = (a: Mine) => { activeAgency.set(a.agency_id); location.assign(a.purpose === 'setup' ? '/admin' : '/'); };
  const open = async (a: Mine) => {
    setOpening(a.id);
    try {
      const { passkey } = await capi<{ passkey: PasskeyRequest | null }>('/api/console/support-access/passkey');
      if (!passkey || !passkeysWork()) { modal.info({ title: 'Passkey needed', content: 'Support access opens only with a passkey. Add one under Settings, Password and security, in the sales workspace.' }); return; }
      const answer = await askPasskey(passkey); if (!answer) return; await capi(`/api/console/support-access/${a.id}/open`, { json: { passkey: answer } }); go(a);
    } catch (e) { void message.error(errorText(e, (e as Error).message)); } finally { setOpening(null); }
  };
  return (
    <Page>
      <PageHead title="Support access" actions={<Button type="primary" disabled={!query.data || Boolean(query.data.problem)} onClick={() => setAsking(true)}>Request access</Button>} />
      <QueryState query={query}>{(d) => <>
        {d.problem && <Alert type="warning" showIcon className="ss-gap-bottom" title={d.problem} />}
        <DataTable<Mine> rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} opens={null} dataSource={d.accesses} cards={['Agency', 'Access to', 'Status']} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No support access' }} columns={[
          { title: 'Agency', render: (_, a) => <><strong>{a.agency_name}</strong><br /><Typography.Text type="secondary">{a.name}</Typography.Text></> }, { title: 'Access to', render: (_, a) => a.what }, { title: 'Ticket', dataIndex: 'reference' },
          { title: 'Requested', render: (_, a) => <>{a.operator_name}<br /><Typography.Text type="secondary">{formatDateTime(a.requested_at)}</Typography.Text></> },
          { title: 'Status', render: (_, a) => <><Status tone={SUPPORT_STATE[a.state][1]}>{SUPPORT_STATE[a.state][0]}</Status>{a.decision_note && <><br /><Typography.Text type="secondary">{a.decision_note}</Typography.Text></>}</> },
          { title: '', key: 'do', render: (_, a) => (!a.mine ? null : <Space>
            {a.state === 'approved' && <Button type="primary" size="small" loading={opening === a.id} onClick={() => void open(a)}>{a.purpose === 'setup' ? 'Open setup' : 'Open records'}</Button>}{a.state === 'open' && <><Button size="small" onClick={() => go(a)}>Continue</Button><Button size="small" disabled={busy} onClick={() => void save(`/api/console/support-access/${a.id}/end`, 'POST', {}, 'Support access ended')}>End access</Button></>}
            {['waiting', 'approved'].includes(a.state) && <Button size="small" disabled={busy} onClick={() => void save(`/api/console/support-access/${a.id}/withdraw`, 'POST', {}, 'Request withdrawn')}>Withdraw</Button>}{a.can_renew && ['ended', 'reviewed', 'open'].includes(a.state) && <Button size="small" disabled={busy} onClick={() => void save(`/api/console/support-access/${a.id}/renew`, 'POST', {}, 'Renewal requested').then((ok) => { if (!ok) void message.error('The renewal could not be requested.'); })}>Renew once</Button>}
          </Space>) },
        ]} />
        {asking && <Ask tags={d.tags} onClose={() => setAsking(false)} />}
      </>}</QueryState>
    </Page>
  );
}

function Ask({ tags, onClose }: { tags: Answer['tags']; onClose: () => void }) {
  const [form] = Form.useForm(); const agency = Form.useWatch('agency', form) as string | undefined; const scope = Form.useWatch('scope', form) as string | undefined; const setup = Form.useWatch('purpose', form) === 'setup'; const { save, busy, problem } = useSave();
  const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? []; const programs = useConsole<{ programs: Array<{ value: string; label: string }> }>(['support-programs', agency], `/api/console/agencies/${agency}/support-programs`, { enabled: Boolean(agency) && scope === 'program' }).data?.programs ?? [];
  const send = async ({ agency: to, ...v }: Record<string, unknown>) => { if (await save(`/api/console/agencies/${String(to)}/support-access`, 'POST', v, 'Request sent to the agency')) onClose(); };
  return (
    <Modal open title="Request support access" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={560} destroyOnHidden>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} preserve={false} initialValues={{ purpose: 'look', scope: 'records', minutes: 60 }} onFinish={(v) => void send(v)}>
        <Form.Item name="agency" label="Agency" rules={[{ required: true, message: 'Agency is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={agencies.map((a) => ({ value: a.id, label: a.name }))} onChange={() => form.setFieldValue('program_id', undefined)} /></Form.Item>
        <Form.Item name="reference" label="Ticket" rules={[{ required: true, whitespace: true, message: 'Ticket is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="reason" label="Reason" extra="The agency reads this. Leave out member names." rules={[{ required: true, whitespace: true, min: 10, message: 'Describe the reason in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        <Form.Item name="purpose" label="Purpose"><Radio.Group options={[{ value: 'look', label: 'Look at records' }, { value: 'setup', label: 'Set up the agency' }]} /></Form.Item>
        {!setup && <Form.Item name="scope" label="Records"><Radio.Group options={[{ value: 'records', label: 'Named members' }, { value: 'program', label: 'One program' }, { value: 'agency', label: 'Whole agency' }]} /></Form.Item>}
        {!setup && scope === 'records' && <Form.Item name="member_numbers" label="Member numbers" rules={[{ required: true, message: 'Member number is required.' }]}><Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ' ']} maxCount={20} /></Form.Item>}
        {!setup && scope === 'program' && <Form.Item name="program_id" label="Program" rules={[{ required: true, message: 'Program is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={programs} /></Form.Item>}
        <Form.Item name="minutes" label="Time" rules={[{ required: true, message: 'Time is required.' }]}><Select options={SUPPORT_MINUTES} /></Form.Item>
        {!setup && <Form.Item name="tags" label="Restricted records needed"><Checkbox.Group className="pc-modules" options={tags} /></Form.Item>}
      </Form>
    </Modal>
  );
}
