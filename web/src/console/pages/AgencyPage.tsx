// One agency: its record, onboarding, questionnaire, health plans, legal drafts, package and history.
import { fetchBytes, saveBytes } from '../../modules/documents/api';
import { Alert, Button, Card, Col, Descriptions, Form, Input, InputNumber, Modal, Row, Select, Space, Tabs, Typography, Popconfirm } from 'antd';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, setDisplayTimeZone } from '../../lib/format';
import { LegalList } from '../../onboarding/Legal';
import { Comments, PlanBoard, PlanSummary } from '../../onboarding/PlanBoard';
import { Blockers, Questionnaire } from '../../onboarding/Questionnaire';
import type { Cell, LegalTemplate, ProjectView, Question, QuestionnaireView } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import { capi, useConsole, useOperator, useOptions } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { ServiceList } from './ServicesPage';
import { AuditTable } from './AuditPage';
import { CopyLink } from './NewAgencyPage';
import { CellTable } from './ReadinessPage';
import { STATUS } from '../status';
import { PackageTab, type Entitlements } from './AgencyPackage';
import { UsageTab } from './AgencyUsage';
import { AdminRecovery } from './AdminRecovery';
import { ClosingTab, SetupTab } from './AgencyLife';
import { SetupClock } from './SetupClock';
import { SetupPractice } from './SetupPractice';
import { SetupReceipt } from './SetupReceipt';
import { HealthTab } from './HealthPage';
import { AgencySignals } from './SignalsPage';
import { SendingTab } from './AgencySending';
import { DayInput } from '../DayInput';
import { Nothing, Page, Section, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';
import { zoneName } from '../../modules/calendar/time';

interface Detail {
  agency: { id: string; name: string; slug: string; legal_name: string | null; npi: string | null; timezone: string; phone: string | null; status: string; created_at: string };
  emailHeld: boolean;
  info: { kind: string; baaReference: string | null; baaRecordedBy: string | null; baaRecordedAt: string | null; agreements: Record<'baaSignedOn' | 'baaExhibits' | 'servicesReference' | 'servicesSignedOn' | 'part2Reference' | 'part2SignedOn' | 'textVendorSignedOn' | 'textRegisteredOn' | 'textReviewedOn' | 'emailVendorSignedOn', string | null>; orderReference: string | null; trialEndsOn: string | null; graceDays: number | null; suspendedReason: string | null };
  entitlements: Entitlements | null;
  admins: Array<{ user_id: string; name: string; email: string; status: string; two_factor: boolean; passkey?: boolean; invitation_expires: string | null }>;
  counts: { staff: number; members: number; claims: number; message_templates: number; document_templates: number };
}

export function AgencyPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const query = useConsole<Detail>(['agency', id], `/api/console/agencies/${id}`);
  const keys = useOperator().data?.keys ?? [];
  const all = useConsole<{ agencies: Array<{ id: string; name: string; status: string }> }>(['agencies'], '/api/console/agencies').data?.agencies ?? [];
  return (
    <Page>
      <QueryState query={query}>
        {(d) => { setDisplayTimeZone(d.agency.timezone, true); return (
          <>
            <PageHead back={{ to: '/console/agencies', label: 'Agencies' }} title={d.agency.name} status={<Tag tone={toneOf(STATUS[d.agency.status]?.[1])}>{STATUS[d.agency.status]?.[0] ?? d.agency.status}</Tag>} />
            {d.agency.status !== 'active' && d.info.suspendedReason && <Alert type="warning" showIcon className="ss-gap-bottom" title={d.info.suspendedReason} />}
            <Tabs activeKey={params.get('tab') ?? 'overview'} onChange={(tab) => setParams(tab === 'overview' ? {} : { tab }, { replace: true })} destroyOnHidden items={[
              { key: 'overview', label: 'Overview', children: <Overview d={d} manage={keys.includes('tenants.manage')} /> },
              { key: 'onboarding', label: 'Onboarding', children: <Onboarding id={id} manage={keys.includes('readiness.manage')} onQuestionnaire={() => setParams({ tab: 'questionnaire' })} /> },
              { key: 'questionnaire', label: 'Questionnaire', children: <Questions id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'plans', label: 'Health plans', children: <Plans id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'legal', label: 'Notices and consents', children: <Legal id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'package', label: 'Package', children: <PackageTab id={d.agency.id} held={d.entitlements} manage={keys.includes('entitlements.edit')} /> },
              { key: 'usage', label: 'Usage and order', children: <UsageTab id={id} manage={keys.includes('entitlements.edit')} /> },
              { key: 'sending', label: 'Sending', children: <SendingTab id={id} manage={keys.includes('production.switch')} /> },
              { key: 'health', label: 'Health', children: <><AgencySignals id={id} may={keys.includes('tenants.manage') || keys.includes('operations.manage')} /><HealthTab id={id} /></> },
              { key: 'setup', label: 'Setup', children: <><SetupReceipt id={id} /><SetupPractice id={id} />{keys.includes('packs.manage') && keys.includes('tenants.manage') && <SetupTab id={id} name={d.agency.name} agencies={all} />}</> },
              ...(keys.includes('tenants.manage') ? [{ key: 'closing', label: 'Closing', children: <ClosingTab id={id} name={d.agency.name} status={d.agency.status} /> }] : []),
              ...(keys.includes('audit.view') ? [{ key: 'history', label: 'History', children: <AuditTable agencyId={id} /> }] : []),
            ]} />
          </>
        ); }}
      </QueryState>
    </Page>
  );
}

type Dialog = 'edit' | 'agreements' | 'status' | 'reset' | null;
const signed = (reference: string | null, on: string | null) => (reference ? `${reference}${on ? `, signed ${formatDate(on)}` : ', date not recorded'}` : 'Not on file');
function Overview({ d, manage }: { d: Detail; manage: boolean }) {
  const keys = useOperator().data?.keys ?? [];
  const options = useOptions().data;
  const { save, busy, problem, clear } = useSave();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [invite, setInvite] = useState<{ url: string; code: string | null } | null>(null); const [password, setPassword] = useState<{ url: string; code: string } | null>(null);
  const [form] = Form.useForm();
  // Another type, or taking the agreement's reference away, needs a reason (tenants/provision.ts).
  const kind = Form.useWatch('kind', form) as string | undefined; const baa = Form.useWatch('baaReference', form) as string | undefined; const a = d.info.agreements; const now = Form.useWatch([], form) as Record<string, string | null | undefined> | undefined;
  const taken = dialog === 'agreements' && (Object.keys(a) as Array<keyof typeof a>).some((k) => a[k] && now && k in now && !now[k]?.trim());
  const reasonNeeded = Boolean((dialog === 'edit' && kind && kind !== d.info.kind) || (d.info.baaReference && baa !== undefined && !baa.trim()) || taken);
  const path = `/api/console/agencies/${d.agency.id}`;
  const kindName = options?.kinds.find((k) => k.value === d.info.kind)?.label ?? d.info.kind;
  const open = (next: Dialog) => { clear(); setDialog(next); };
  const submit = async (v: Record<string, unknown>) => {
    const blank = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : x]));
    if (dialog === 'agreements') { const { baaReference, reason, ...agreements } = blank; if (await save(path, 'PATCH', { baaReference, reason, agreements }, 'Agreements saved')) setDialog(null); return; }
    const ok = dialog === 'reset' ? await save(`${path}/reset`, 'POST', v, 'Demo data reset') : await save(path, 'PATCH', blank, 'Agency saved');
    if (ok) setDialog(null);
  };
  const title = { edit: 'Edit agency', agreements: 'Agreements', status: 'Change status', reset: 'Reset demo data' };
  return (
    <>
      {manage && <Space wrap className="ss-gap-bottom"><Button icon={<Icon name="edit" />} onClick={() => open('edit')}>Edit</Button><Button onClick={() => open('status')}>Change status</Button>{d.info.kind === 'demo' && <Button onClick={() => open('reset')}>Reset demo data</Button>}</Space>}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Section title="Details">
            <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
              { key: 'k', label: 'Type', children: kindName }, { key: 's', label: 'Web address name', children: d.agency.slug }, { key: 'l', label: 'Legal name', children: d.agency.legal_name || 'Not recorded' }, { key: 'n', label: 'NPI', children: d.agency.npi || 'Not recorded' },
              { key: 'z', label: 'Time zone', children: zoneName(d.agency.timezone) }, { key: 'c', label: 'Created', children: formatDate(d.agency.created_at) }, { key: 'o', label: 'Order', children: d.info.orderReference ?? 'Not recorded' },
              ...(d.info.trialEndsOn ? [{ key: 'e', label: 'End date', children: formatDate(d.info.trialEndsOn) }] : []),
            ]} />
          </Section>
        </Col>
        <Col xs={24} lg={10}><Section title="Use"><Descriptions size="small" column={1} items={[{ key: 's', label: 'Active staff', children: d.counts.staff }, { key: 'mt', label: 'Message templates', children: d.counts.message_templates }, { key: 'dt', label: 'Document and letter templates', children: d.counts.document_templates }, { key: 'm', label: 'Members', children: d.counts.members }, { key: 'c', label: 'Claims', children: d.counts.claims }]} /></Section></Col>
        <Col span={24}>
          <Section title="Agreements" extra={manage && <Button size="small" onClick={() => open('agreements')}>Edit agreements</Button>}>
            <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
              { key: 'b', label: 'Business associate agreement', children: signed(d.info.baaReference, a.baaSignedOn) }, { key: 'x', label: 'Its exhibits', children: a.baaExhibits ?? 'Not recorded' },
              { key: 's', label: 'Services agreement', children: signed(a.servicesReference, a.servicesSignedOn) }, { key: 'p', label: 'Service organization clause (42 CFR Part 2)', children: signed(a.part2Reference, a.part2SignedOn) },
              { key: 'tv', label: 'Texting vendor agreement', children: a.textVendorSignedOn ? formatDate(a.textVendorSignedOn) : 'Not recorded' }, { key: 'tr', label: 'Texting number registered', children: a.textRegisteredOn ? formatDate(a.textRegisteredOn) : 'Not recorded' },
              { key: 'tl', label: 'Legal review of texting', children: a.textReviewedOn ? formatDate(a.textReviewedOn) : 'Not recorded' }, { key: 'ev', label: 'Email vendor agreement', children: a.emailVendorSignedOn ? formatDate(a.emailVendorSignedOn) : 'Not recorded' },
            ]} />
          </Section>
        </Col>
        {d.info.kind === 'production' && <Col span={24}><ServiceList id={d.agency.id} manage={keys.includes('operations.manage')} /></Col>}
        {manage && <Col span={24}><AdminRecovery id={d.agency.id} /></Col>}
        <Col span={24}>
          <Section title="Administrators" >
            <DataTable<Detail['admins'][number]> rowKey="user_id" size="small" pagination={false} opens={null} dataSource={d.admins} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No administrators' }} columns={[
              { title: 'Name', render: (_, a) => <strong>{a.name}</strong> }, { title: 'Email', dataIndex: 'email' },
              { title: 'Status', render: (_, a) => <Tag tone={a.status === 'active' ? 'good' : 'info'}>{a.status === 'active' ? 'Active' : 'Invited'}</Tag> },
              { title: 'Two-step verification', render: (_, a) => (a.passkey ? 'Passkey' : a.two_factor ? 'On' : 'Off') }, { title: 'Invitation expires', render: (_, a) => (a.invitation_expires ? formatDateTime(a.invitation_expires) : '') },
              ...(manage ? [{ key: 'do', render: (_: unknown, a: Detail['admins'][number]) => (a.status === 'active' && d.emailHeld ? <Button size="small" loading={busy} onClick={async () => { const r = await save<{ url: string; code: string }>(`${path}/password-links/${a.user_id}`, 'POST', undefined, 'Password link made'); if (r) setPassword(r); }}>Password link</Button> : a.status !== 'active' ? <Space><Button size="small" loading={busy} onClick={async () => { const r = await save<{ url: string; code: string | null }>(`${path}/invitations/${a.user_id}`, 'POST', undefined, 'Invitation sent'); if (r) setInvite(r); }}>Resend invitation</Button>{a.invitation_expires ? <Popconfirm title={`Revoke the invitation for ${a.name}?`} description="The link stops working." okText="Revoke" onConfirm={async () => { await save(`${path}/invitations/${a.user_id}`, 'DELETE', undefined, 'Invitation revoked'); }}><Button size="small" danger>Revoke</Button></Popconfirm> : null}</Space> : null) }] : []),
            ]} />
          </Section>
        </Col>
      </Row>
      <Modal open={Boolean(invite)} title="Administrator invitation" footer={<Button onClick={() => setInvite(null)}>Close</Button>} maskClosable={false} onCancel={() => setInvite(null)} destroyOnHidden>{invite && <><CopyLink label="Administrator invitation" url={invite.url} />{invite.code && <Alert type="info" showIcon className="ss-gap-top" title={<>Enrollment code: <strong className="ss-num">{invite.code}</strong></>} description="Read it to the administrator by phone. It works once, for 72 hours, and is not shown again." />}</>}</Modal>
      <Modal open={Boolean(password)} title="Password link" footer={<Button onClick={() => setPassword(null)}>Close</Button>} maskClosable={false} onCancel={() => setPassword(null)} destroyOnHidden>{password && <><CopyLink label="Password link, works once for 30 minutes" url={password.url} /><Alert type="info" showIcon className="ss-gap-top" title={<>Recovery code: <strong className="ss-num">{password.code}</strong></>} description="The link asks for it. It works once and is not shown again." /></>}</Modal>
      {!dialog && <Problem error={problem} />}
      <Modal open={Boolean(dialog)} title={dialog ? title[dialog] : ''} okText={dialog === 'status' ? 'Change' : dialog === 'reset' ? 'Reset' : 'Save'} okButtonProps={{ danger: dialog === 'reset' }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDialog(null)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void submit(v)} initialValues={dialog === 'edit' ? { name: d.agency.name, kind: d.info.kind, orderReference: d.info.orderReference ?? '', endsOn: d.info.trialEndsOn ?? '', graceDays: d.info.graceDays } : dialog === 'agreements' ? { baaReference: d.info.baaReference ?? '', ...a } : dialog === 'status' ? { status: d.agency.status } : {}}>
          {dialog === 'edit' && <>
            <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name="kind" label="Type" required><Select options={options?.kinds} /></Form.Item>
            <Form.Item name="orderReference" label="Signed order reference"><Input maxLength={200} /></Form.Item>
            <Form.Item name="graceDays" label="Days an ended package stays readable" extra="Not confirmed. Use what the contract says. Empty: it stays readable."><InputNumber min={0} max={3650} precision={0} className="ss-full" /></Form.Item>
            <Form.Item name="endsOn" label="End date"><DayInput /></Form.Item>
            <Form.Item name="reason" label="Reason for the change" dependencies={['kind']} rules={reasonNeeded ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input maxLength={1000} /></Form.Item>
          </>}
          {dialog === 'agreements' && <>
            <Form.Item name="baaReference" label="Business associate agreement reference"><Input maxLength={200} /></Form.Item>
            <Form.Item name="baaSignedOn" label="Business associate agreement date signed"><DayInput /></Form.Item>
            <Form.Item name="baaExhibits" label="Exhibits of the business associate agreement" extra="For example: A and B signed, C open."><Input maxLength={300} /></Form.Item>
            <Form.Item name="servicesReference" label="Services agreement reference"><Input maxLength={200} /></Form.Item>
            <Form.Item name="servicesSignedOn" label="Services agreement date signed"><DayInput /></Form.Item>
            <Form.Item name="part2Reference" label="Service organization clause reference (42 CFR Part 2)" extra="Needed before the agency can use Part 2 mode with real records."><Input maxLength={200} /></Form.Item>
            <Form.Item name="part2SignedOn" label="Service organization clause date signed"><DayInput /></Form.Item>
            <Form.Item name="textVendorSignedOn" label="Texting vendor agreement date signed" extra="With a business associate agreement."><DayInput /></Form.Item>
            <Form.Item name="textRegisteredOn" label="Texting number registration date"><DayInput /></Form.Item>
            <Form.Item name="textReviewedOn" label="Legal review of texting date"><DayInput /></Form.Item>
            <Form.Item name="emailVendorSignedOn" label="Email vendor agreement date signed" extra="With a business associate agreement."><DayInput /></Form.Item>
            <Form.Item name="reason" label="Reason for the change" rules={reasonNeeded ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input maxLength={1000} /></Form.Item>
          </>}
          {dialog === 'status' && <Form.Item name="status" label="Status" required extra="Suspended: members’ records, consent, records requests and export keep working. Read-only: everything can be read. Closed: no one can open the agency."><Select options={Object.entries(STATUS).map(([value, [label]]) => ({ value, label }))} /></Form.Item>}
          {dialog === 'status' && <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>}
          {dialog === 'reset' && <><Typography.Paragraph>Every record in {d.agency.name} is deleted and replaced with new fictional records.</Typography.Paragraph><Form.Item name="name" label={`Type ${d.agency.name} to confirm`} required rules={[{ validator: (_, v) => (v === d.agency.name ? Promise.resolve() : Promise.reject(new Error('The name does not match.'))) }]}><Input autoComplete="off" /></Form.Item></>}
        </Form>
      </Modal>
    </>
  );
}

function Onboarding({ id, manage, onQuestionnaire }: { id: string; manage: boolean; onQuestionnaire: () => void }) {
  const query = useConsole<ProjectView | { project: null }>(['agency', id, 'onboarding'], `/api/console/agencies/${id}/onboarding`);
  const operators = useOptions().data?.operators ?? [];
  const { save, busy, problem, clear } = useSave();
  const [dialog, setDialog] = useState<'start' | 'edit' | 'hold' | 'shift' | null>(null);
  const [form] = Form.useForm();
  const base = `/api/console/agencies/${id}/onboarding`;
  const open = (d: typeof dialog) => { clear(); setDialog(d); };
  // Errors from a step are shown on the step, so these throw instead of filling the page's own message.
  const direct = async (path: string, method: string, json?: unknown) => { await capi(`${base}${path}`, { method, ...(json === undefined ? {} : { json }) }); await query.refetch(); };
  const submit = async (v: Record<string, unknown>) => {
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : x]));
    const ok = dialog === 'start' ? await save(base, 'POST', body, 'Onboarding started') : await save(base, 'PATCH', dialog === 'hold' ? { ...body, status: 'on_hold' } : dialog === 'shift' ? { shift_days: Number(v.shift_days) } : body, 'Plan saved');
    if (ok) setDialog(null);
  };
  return (
    <QueryState query={query}>
      {(data) => {
        const p = data.project;
        return (
          <>
            {!p && <Nothing title="No onboarding plan">{manage && <Button type="primary" onClick={() => open('start')}>Start onboarding</Button>}</Nothing>}
            {p && (
              <>
                {manage && (
                  <Space wrap className="ss-gap-bottom">
                    <Button icon={<Icon name="edit" />} onClick={() => open('edit')}>Edit plan</Button>
                    {p.status !== 'complete' && <Button onClick={() => open('shift')}>Move due dates</Button>}
                    {p.status === 'active' && <Button onClick={() => open('hold')}>Put on hold</Button>}
                    {p.status !== 'active' && <Button onClick={() => void save(base, 'PATCH', { status: 'active' }, 'Plan reopened')}>Resume</Button>}
                    {p.status !== 'complete' && <Button loading={busy} onClick={() => void save(base, 'PATCH', { status: 'complete' }, 'Onboarding complete')}>Mark complete</Button>}
                  </Space>
                )}
                {!dialog && <Problem error={problem} />}
                {p.status === 'on_hold' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`On hold${p.hold_reason ? `: ${p.hold_reason}` : ''}`} />}
                <PlanSummary view={data as ProjectView} />
                <SetupClock id={id} />
                {(data as ProjectView).handover && <Card size="small" title="From sales" className="ss-gap-bottom"><Descriptions size="small" column={1} items={(data as ProjectView).handover!.items.map(([label, said]) => ({ key: label, label, children: said }))} /></Card>}
                {(data as ProjectView).link && <Card size="small" className="ss-gap-bottom"><CopyLink label="Onboarding link for the client" url={(data as ProjectView).link!} />{manage && <Button type="link" size="small" onClick={() => void save(base, 'PATCH', { new_link: true }, 'New link created')}>Replace link</Button>}</Card>}
                <PlanBoard view={data as ProjectView} side="supportsync" onQuestionnaire={onQuestionnaire} actions={{ changeTask: (task, patch) => direct(`/tasks/${task}`, 'PATCH', patch), addNote: (n) => direct('/notes', 'POST', n), ...(manage ? { addTask: (t) => direct('/tasks', 'POST', t), removeTask: (t) => direct(`/tasks/${t}`, 'DELETE') } : {}) }} />
                <Section title="Comments"><Comments staff notes={(data as ProjectView).notes.filter((n) => !n.task_id)} onAdd={(body, internal) => direct('/notes', 'POST', { body, internal })} /></Section>
              </>
            )}
            <Modal open={Boolean(dialog)} title={dialog ? { start: 'Start onboarding', edit: 'Edit plan', hold: 'Put on hold', shift: 'Move due dates' }[dialog] : ''} okText={dialog === 'start' ? 'Start' : 'Save'} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDialog(null)} destroyOnHidden>
              <Problem error={problem} />
              <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void submit(v)} initialValues={dialog === 'edit' && p ? { target_on: p.target_on ?? '', owner_id: p.owner_id ?? undefined, contact_name: p.contact_name ?? '', contact_email: p.contact_email ?? '' } : { shift_days: 5 }}>
                {dialog === 'start' && <><Form.Item name="startOn" label="Start date"><DayInput /></Form.Item><Form.Item name="targetOn" label="Go-live date"><DayInput /></Form.Item><Form.Item name="contactName" label="Client contact"><Input maxLength={120} /></Form.Item><Form.Item name="contactEmail" label="Contact email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item></>}
                {dialog === 'edit' && <><Form.Item name="target_on" label="Go-live date"><DayInput /></Form.Item><Form.Item name="owner_id" label="SupportSync contact"><Select allowClear options={operators.map((o) => ({ value: o.id, label: o.name }))} /></Form.Item><Form.Item name="contact_name" label="Client contact"><Input maxLength={120} /></Form.Item><Form.Item name="contact_email" label="Contact email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item></>}
                {dialog === 'hold' && <Form.Item name="hold_reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>}
                {dialog === 'shift' && <Form.Item name="shift_days" label="Days later (use a minus sign for earlier)" rules={[{ required: true, message: 'Days are required.' }]}><Input type="number" min={-60} max={60} /></Form.Item>}
              </Form>
            </Modal>
          </>
        );
      }}
    </QueryState>
  );
}

function Questions({ id, manage }: { id: string; manage: boolean }) {
  const base = `/api/console/agencies/${id}/questionnaire`;
  const query = useConsole<QuestionnaireView & { link: string | null }>(['agency', id, 'questionnaire'], base);
  const { save, busy, problem } = useSave();
  const [asked, setAsked] = useState<Question | null>(null);
  const history = useConsole<{ history: Array<{ value: unknown; byName?: string; by_name?: string; at: string }> }>(['agency', id, 'questionnaire', asked?.id], `${base}/${asked?.id}/history`, { enabled: Boolean(asked) });
  const put = async (path: string, json: unknown) => { await capi(`${base}/${path}`, { method: 'PUT', json }); await query.refetch(); };
  return (
    <QueryState query={query}>
      {(view) => (
        <>
          <Problem error={problem} />
          <Card size="small" className="ss-gap-bottom">
            {view.link ? <><CopyLink label="Questionnaire link" url={view.link} />{manage && <Button type="link" danger size="small" loading={busy} onClick={() => void save(`/api/console/agencies/${id}/questionnaire-link`, 'DELETE', undefined, 'Link turned off')}>Turn off link</Button>}</>
              : <Space><Typography.Text>No questionnaire link</Typography.Text>{manage && <Button size="small" loading={busy} onClick={() => void save(`/api/console/agencies/${id}/questionnaire-link`, 'POST', {}, 'Link created')}>Create link</Button>}</Space>}
          </Card>
          <Blockers view={view} />
          <div className="ss-gap-bottom"><Button size="small" onClick={() => void fetchBytes(`/api/console/agencies/${id}/scorecard.csv`).then((f) => saveBytes(f.data, f.type, f.name || 'scorecard.csv'))}>Export scorecard</Button></div>
          <Section title="Settings from the answers">
            {/* Each setting with the question, the answer, the person and the date behind it (CONS-231). */}
            <DataTable cards={['Setting', 'Answer']} rowKey="key" pagination={false} opens={null} dataSource={view.compliance} columns={[
              { title: 'Setting', render: (_, c) => <><strong>{c.label}</strong><br /><Typography.Text type="secondary">{c.note}</Typography.Text></> },
              { title: 'State', render: (_, c) => (c.on ? <Tag tone="info">On</Tag> : <Tag tone="none">Off</Tag>) },
              { title: 'Question', render: (_, c) => `${c.questionId}: ${view.questions.find((q) => q.id === c.questionId)?.text ?? ''}` },
              { title: 'Answer', render: (_, c) => (c.answer === null || c.answer === undefined || c.answer === '' ? 'Not answered' : String(c.answer)) },
              { title: 'Answered by', render: (_, c) => { const a = view.answers[c.questionId]; return a ? `${a.byName}, ${formatDateTime(a.at)}` : ''; } },
            ]} />
          </Section>
          <Questionnaire view={view} readOnly={!manage} onAnswer={(q, value) => put(q, { value })} onPlans={(plans) => put('plans', { plans })} onHistory={setAsked} />
          <Modal open={Boolean(asked)} title={asked?.text} footer={null} onCancel={() => setAsked(null)}>
            {history.data?.history.map((h, i) => <div key={i} className="ob-comment"><Typography.Text type="secondary">{h.byName ?? h.by_name}, {formatDateTime(h.at)}</Typography.Text><div className="l-any l-pre">{typeof h.value === 'string' || typeof h.value === 'number' ? String(h.value) : h.value === null ? 'Cleared' : JSON.stringify(h.value, null, 1)}</div></div>)}
          </Modal>
        </>
      )}
    </QueryState>
  );
}

function Plans({ id, manage }: { id: string; manage: boolean }) {
  const query = useConsole<{ cells: Cell[] }>(['agency', id, 'cells'], `/api/console/agencies/${id}/cells`);
  const options = useOptions().data;
  const { save, busy, problem, clear } = useSave();
  const [adding, setAdding] = useState(false);
  const [form] = Form.useForm();
  return (
    <>
      {manage && <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => { clear(); setAdding(true); }}>Add health plan</Button>}
      <QueryState query={query}>{({ cells }) => <CellTable cells={cells} agency={false} />}</QueryState>
      <Modal open={adding} title="Add health plan" okText="Add" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAdding(false)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/agencies/${id}/cells`, 'POST', v, 'Health plan added')) setAdding(false); }}>
          <Form.Item name="planId" label="Health plan" rules={[{ required: true, message: 'Health plan is required.' }]}><Select options={options?.plans} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Form.Item name="program" label="Program" rules={[{ required: true, message: 'Program is required.' }]}><Select options={options?.programs} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function Legal({ id, manage }: { id: string; manage: boolean }) {
  const query = useConsole<{ templates: LegalTemplate[] }>(['agency', id, 'legal'], `/api/console/agencies/${id}/legal`);
  return <QueryState query={query}>{({ templates }) => <LegalList templates={templates} onRecord={manage ? async (key, input) => { await capi(`/api/console/agencies/${id}/legal/${key}`, { json: input }); await query.refetch(); } : undefined} />}</QueryState>;
}
