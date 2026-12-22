// One agency: its record, onboarding, questionnaire, health plans, legal drafts, package and history.
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Descriptions, Empty, Form, Input, Modal, Row, Select, Space, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { LegalList } from '../../onboarding/Legal';
import { Comments, PlanBoard, PlanSummary } from '../../onboarding/PlanBoard';
import { Blockers, Questionnaire } from '../../onboarding/Questionnaire';
import type { Cell, LegalTemplate, ProjectView, Question, QuestionnaireView } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import { capi, useConsole, useOperator, useOptions } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { AuditTable } from './AuditPage';
import { CopyLink } from './NewAgencyPage';
import { CellTable } from './ReadinessPage';
import { DayInput } from '../DayInput';

interface Grant { on: boolean; from?: string | null; to?: string | null; orderRef?: string | null }
interface Detail {
  agency: { id: string; name: string; slug: string; legal_name: string | null; npi: string | null; timezone: string; phone: string | null; status: string; created_at: string };
  info: { kind: string; baaReference: string | null; baaRecordedBy: string | null; baaRecordedAt: string | null; orderReference: string | null; trialEndsOn: string | null; suspendedReason: string | null };
  entitlements: { packageKey?: string | null; packageVersion?: string | null; modules: Record<string, Grant> } | null;
  admins: Array<{ user_id: string; name: string; email: string; status: string; two_factor: boolean; invitation_expires: string | null }>;
  counts: { staff: number; members: number; claims: number };
}

export function AgencyPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const query = useConsole<Detail>(['agency', id], `/api/console/agencies/${id}`);
  const keys = useOperator().data?.keys ?? [];
  return (
    <div className="ss-page">
      <QueryState query={query}>
        {(d) => (
          <>
            <PageHead title={<>{d.agency.name} <Tag color={d.agency.status === 'active' ? 'green' : 'red'}>{d.agency.status === 'active' ? 'Active' : 'Suspended'}</Tag></>} />
            {d.agency.status !== 'active' && d.info.suspendedReason && <Alert type="warning" showIcon className="ss-gap-bottom" title={d.info.suspendedReason} />}
            <Tabs activeKey={params.get('tab') ?? 'overview'} onChange={(tab) => setParams(tab === 'overview' ? {} : { tab }, { replace: true })} destroyOnHidden items={[
              { key: 'overview', label: 'Overview', children: <Overview d={d} manage={keys.includes('tenants.manage')} /> },
              { key: 'onboarding', label: 'Onboarding', children: <Onboarding id={id} manage={keys.includes('readiness.manage')} onQuestionnaire={() => setParams({ tab: 'questionnaire' })} /> },
              { key: 'questionnaire', label: 'Questionnaire', children: <Questions id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'plans', label: 'Health plans', children: <Plans id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'legal', label: 'Notices and consents', children: <Legal id={id} manage={keys.includes('readiness.manage')} /> },
              { key: 'package', label: 'Package', children: <Package d={d} manage={keys.includes('entitlements.edit')} /> },
              ...(keys.includes('audit.view') ? [{ key: 'history', label: 'History', children: <AuditTable agencyId={id} /> }] : []),
            ]} />
          </>
        )}
      </QueryState>
    </div>
  );
}

type Dialog = 'edit' | 'status' | 'reset' | null;
function Overview({ d, manage }: { d: Detail; manage: boolean }) {
  const options = useOptions().data;
  const { save, busy, problem, clear } = useSave();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [form] = Form.useForm();
  const path = `/api/console/agencies/${d.agency.id}`;
  const active = d.agency.status === 'active';
  const kindName = options?.kinds.find((k) => k.value === d.info.kind)?.label ?? d.info.kind;
  const open = (next: Dialog) => { clear(); setDialog(next); };
  const submit = async (v: Record<string, unknown>) => {
    const blank = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : x]));
    const ok = dialog === 'reset' ? await save(`${path}/reset`, 'POST', v, 'Demo data reset') : await save(path, 'PATCH', dialog === 'status' ? { ...blank, status: active ? 'suspended' : 'active' } : blank, 'Agency saved');
    if (ok) setDialog(null);
  };
  const title = { edit: 'Edit agency', status: active ? 'Suspend agency' : 'Reactivate agency', reset: 'Reset demo data' };
  return (
    <>
      {manage && <Space wrap className="ss-gap-bottom"><Button icon={<EditOutlined />} onClick={() => open('edit')}>Edit</Button><Button danger={active} onClick={() => open('status')}>{active ? 'Suspend' : 'Reactivate'}</Button>{d.info.kind === 'demo' && <Button onClick={() => open('reset')}>Reset demo data</Button>}</Space>}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Card size="small" title="Details">
            <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
              { key: 'k', label: 'Type', children: kindName }, { key: 's', label: 'Web address name', children: d.agency.slug }, { key: 'l', label: 'Legal name', children: d.agency.legal_name || 'Not recorded' }, { key: 'n', label: 'NPI', children: d.agency.npi || 'Not recorded' },
              { key: 'z', label: 'Time zone', children: d.agency.timezone.replace('_', ' ') }, { key: 'c', label: 'Created', children: formatDate(d.agency.created_at) }, { key: 'o', label: 'Order', children: d.info.orderReference ?? 'Not recorded' }, { key: 'b', label: 'Business associate agreement', children: d.info.baaReference ?? 'Not on file' },
              ...(d.info.trialEndsOn ? [{ key: 'e', label: 'End date', children: formatDate(d.info.trialEndsOn) }] : []),
            ]} />
          </Card>
        </Col>
        <Col xs={24} lg={10}><Card size="small" title="Use"><Descriptions size="small" column={1} items={[{ key: 's', label: 'Active staff', children: d.counts.staff }, { key: 'm', label: 'Members', children: d.counts.members }, { key: 'c', label: 'Claims', children: d.counts.claims }]} /></Card></Col>
        <Col span={24}>
          <Card size="small" title="Administrators" className="ob-flush">
            <DataTable<Detail['admins'][number]> rowKey="user_id" size="small" pagination={false} opens={null} dataSource={d.admins} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No administrators' }} columns={[
              { title: 'Name', dataIndex: 'name' }, { title: 'Email', dataIndex: 'email' },
              { title: 'Status', render: (_, a) => <Tag color={a.status === 'active' ? 'green' : 'blue'}>{a.status === 'active' ? 'Active' : 'Invited'}</Tag> },
              { title: 'Two-factor sign-in', render: (_, a) => (a.two_factor ? 'On' : 'Off') }, { title: 'Invitation expires', render: (_, a) => (a.invitation_expires ? formatDateTime(a.invitation_expires) : '') },
              ...(manage ? [{ key: 'do', render: (_: unknown, a: Detail['admins'][number]) => (a.status !== 'active' ? <Button size="small" loading={busy} onClick={async () => { const r = await save<{ url: string }>(`${path}/invitations/${a.user_id}`, 'POST', undefined, 'Invitation sent'); if (r) setInvite(r.url); }}>Resend invitation</Button> : null) }] : []),
            ]} />
          </Card>
        </Col>
      </Row>
      {invite && <Card size="small" className="ss-gap-top"><CopyLink label="Administrator invitation" url={invite} /></Card>}
      {!dialog && <Problem error={problem} />}
      <Modal open={Boolean(dialog)} title={dialog ? title[dialog] : ''} okText={dialog === 'status' ? (active ? 'Suspend' : 'Reactivate') : dialog === 'reset' ? 'Reset' : 'Save'} okButtonProps={{ danger: dialog === 'reset' || (dialog === 'status' && active) }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDialog(null)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void submit(v)} initialValues={dialog === 'edit' ? { name: d.agency.name, kind: d.info.kind, orderReference: d.info.orderReference ?? '', baaReference: d.info.baaReference ?? '', endsOn: d.info.trialEndsOn ?? '' } : {}}>
          {dialog === 'edit' && <>
            <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name="kind" label="Type"><Select options={options?.kinds} /></Form.Item>
            <Form.Item name="orderReference" label="Signed order reference"><Input maxLength={200} /></Form.Item>
            <Form.Item name="baaReference" label="Business associate agreement reference"><Input maxLength={200} /></Form.Item>
            <Form.Item name="endsOn" label="End date"><DayInput /></Form.Item>
            <Form.Item name="reason" label="Reason for the change"><Input maxLength={1000} /></Form.Item>
          </>}
          {dialog === 'status' && <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>}
          {dialog === 'reset' && <><Typography.Paragraph>Every record in {d.agency.name} is deleted and replaced with new fictional records.</Typography.Paragraph><Form.Item name="name" label={`Type ${d.agency.name} to confirm`} rules={[{ validator: (_, v) => (v === d.agency.name ? Promise.resolve() : Promise.reject(new Error('The name does not match.'))) }]}><Input autoComplete="off" /></Form.Item></>}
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
            {!p && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No onboarding plan">{manage && <Button type="primary" onClick={() => open('start')}>Start onboarding</Button>}</Empty>}
            {p && (
              <>
                {manage && (
                  <Space wrap className="ss-gap-bottom">
                    <Button icon={<EditOutlined />} onClick={() => open('edit')}>Edit plan</Button>
                    {p.status !== 'complete' && <Button onClick={() => open('shift')}>Move due dates</Button>}
                    {p.status === 'active' && <Button onClick={() => open('hold')}>Put on hold</Button>}
                    {p.status !== 'active' && <Button onClick={() => void save(base, 'PATCH', { status: 'active' }, 'Plan reopened')}>Resume</Button>}
                    {p.status !== 'complete' && <Button loading={busy} onClick={() => void save(base, 'PATCH', { status: 'complete' }, 'Onboarding complete')}>Mark complete</Button>}
                  </Space>
                )}
                {!dialog && <Problem error={problem} />}
                {p.status === 'on_hold' && <Alert type="warning" showIcon className="ss-gap-bottom" title={`On hold${p.hold_reason ? `: ${p.hold_reason}` : ''}`} />}
                <PlanSummary view={data as ProjectView} />
                {(data as ProjectView).link && <Card size="small" className="ss-gap-bottom"><CopyLink label="Onboarding link for the client" url={(data as ProjectView).link!} />{manage && <Button type="link" size="small" onClick={() => void save(base, 'PATCH', { new_link: true }, 'New link created')}>Replace link</Button>}</Card>}
                <PlanBoard view={data as ProjectView} side="supportsync" onQuestionnaire={onQuestionnaire} actions={{ changeTask: (task, patch) => direct(`/tasks/${task}`, 'PATCH', patch), addNote: (n) => direct('/notes', 'POST', n), ...(manage ? { addTask: (t) => direct('/tasks', 'POST', t), removeTask: (t) => direct(`/tasks/${t}`, 'DELETE') } : {}) }} />
                <Card size="small" title="Comments"><Comments staff notes={(data as ProjectView).notes.filter((n) => !n.task_id)} onAdd={(body, internal) => direct('/notes', 'POST', { body, internal })} /></Card>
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
          <Questionnaire view={view} readOnly={!manage} onAnswer={(q, value) => put(q, { value })} onPlans={(plans) => put('plans', { plans })} onHistory={setAsked} />
          <Modal open={Boolean(asked)} title={asked?.text} footer={null} onCancel={() => setAsked(null)}>
            {history.data?.history.map((h, i) => <div key={i} className="ob-comment"><Typography.Text type="secondary">{h.byName ?? h.by_name}, {formatDateTime(h.at)}</Typography.Text><div className="ob-comment-body">{typeof h.value === 'string' || typeof h.value === 'number' ? String(h.value) : h.value === null ? 'Cleared' : JSON.stringify(h.value, null, 1)}</div></div>)}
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
      {manage && <Button className="ss-gap-bottom" icon={<PlusOutlined />} onClick={() => { clear(); setAdding(true); }}>Add health plan</Button>}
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

function Package({ d, manage }: { d: Detail; manage: boolean }) {
  const options = useOptions().data;
  const { save, busy, problem, clear } = useSave();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const held = d.entitlements;
  const pack = options?.packages.find((p) => p.key === held?.packageKey);
  const rows = (options?.modules ?? []).filter((m) => m.scope === 'tenant').map((m) => ({ ...m, grant: held?.modules[m.key] }));
  const submit = async (v: Record<string, unknown>) => { if (await save(`/api/console/agencies/${d.agency.id}/package`, 'POST', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || null])), 'Package changed')) setOpen(false); };
  return (
    <>
      <Card size="small" className="ss-gap-bottom" title={pack ? `${pack.name}, version ${held?.packageVersion ?? ''}` : 'No package assigned'} extra={manage && <Button size="small" onClick={() => { clear(); setOpen(true); }}>Change package</Button>}>
        {pack && String(pack.version) !== held?.packageVersion ? <Typography.Text>Version {pack.version} is available.</Typography.Text> : <Typography.Text type="secondary">{held ? 'Current version' : 'All modules are available'}</Typography.Text>}
      </Card>
      <DataTable rowKey="key" size="small" pagination={false} opens={null} dataSource={rows} columns={[
        { title: 'Module', dataIndex: 'name' }, { title: 'Included', width: 140, render: (_, r) => (r.neverGated || !held || r.grant?.on ? <Tag color="green">Included</Tag> : <Tag>Not included</Tag>) },
        { title: 'Starts', width: 140, responsive: ['md'], render: (_, r) => formatDate(r.grant?.from) }, { title: 'Ends', width: 140, responsive: ['md'], render: (_, r) => formatDate(r.grant?.to) },
      ]} />
      <Modal open={open} title="Change package" okText="Change" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(false)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} initialValues={{ packageKey: held?.packageKey ?? undefined }} onFinish={(v) => void submit(v)}>
          <Form.Item name="packageKey" label="Package" rules={[{ required: true, message: 'Package is required.' }]}><Select options={options?.packages.filter((p) => p.active).map((p) => ({ value: p.key, label: `${p.name}, version ${p.version}` }))} /></Form.Item>
          <Row gutter={16}><Col span={12}><Form.Item name="from" label="Starts"><DayInput /></Form.Item></Col><Col span={12}><Form.Item name="to" label="Ends"><DayInput /></Form.Item></Col></Row>
          <Form.Item name="orderRef" label="Order reference"><Input maxLength={200} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={held ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
