// The route register: for each payer and kind of transaction, how it travels, who owns it and (for an electronic route)
// the onboarding evidence. A real claim cannot go out without an approved route. Below it, the readiness check says what
// each payer and program still needs before billing. No password is asked for anywhere on this screen.
import { CheckCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Drawer, Form, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { useBilling } from './data';
import { Loaded, errorText } from './shared';

interface Step { key: string; label: string; help: string; required: boolean }
interface Route {
  id: string; number: string; payer_id: string; transaction: string; route_type: string; status: string; owner_user_id: string | null; backup_user_id: string | null; clearinghouse_name: string | null;
  portal_users: string[] | null; enrollment_evidence: string | null; agreement_reference: string | null; test_evidence: string | null; payer_identifiers: string | null; notes: string | null;
  onboarding: Record<string, { done: boolean; on?: string | null; reference?: string | null }> | null; approved_at: string | null; last_used_at: string | null; status_reason: string | null;
  gaps: string[]; electronic: boolean; _labels?: Record<string, string | null>;
}
interface Register { payers: Array<{ id: string; name: string }>; routes: Route[]; onboarding: Step[]; can_edit: boolean; can_approve: boolean; two_people: boolean }
interface Readiness { contracts: Array<{ contract_id: string; name: string; payer: string; program: string | null; ready: boolean; missing: Array<{ item: string; why: string; where: string }> }> }

const call = <T,>(path: string, method: 'POST' | 'PATCH', json: unknown) => api<T>(`/api/billing${path}`, { method, json });

export function SetupRoutes({ readOnly }: { readOnly: boolean }) {
  const { option, personName } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const query = useBilling<Register>(['routes'], '/routes');
  const ready = useBilling<Readiness>(['readiness'], '/readiness');
  const [openId, setOpenId] = useState<string | null>(null);
  const [payer, setPayer] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  const [form] = Form.useForm();
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['billing'] }); };
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => { setBusy(key); try { await work(); await refresh(); if (done) void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const name = (list: string, value: string) => option(list, value)?.label ?? value;

  return (
    <Loaded query={query} rows={8} title="Could not load the route register">
      {(data) => {
        const canEdit = data.can_edit && !readOnly;
        const routes = data.routes.filter((r) => !payer || r.payer_id === payer);
        const open = data.routes.find((r) => r.id === openId) ?? null;
        const payerName = (id: string) => data.payers.find((p) => p.id === id)?.name ?? '';
        const openRoute = (r: Route) => { setOpenId(r.id); form.setFieldsValue({ route_type: r.route_type, owner_user_id: r.owner_user_id, backup_user_id: r.backup_user_id, clearinghouse_name: r.clearinghouse_name ?? '', portal_users: (r.portal_users ?? []).join('\n'), enrollment_evidence: r.enrollment_evidence ?? '', agreement_reference: r.agreement_reference ?? '', test_evidence: r.test_evidence ?? '', payer_identifiers: r.payer_identifiers ?? '', notes: r.notes ?? '' }); };
        const save = () => run('save', async () => {
          const v = await form.validateFields().catch(() => null);
    if (!v) return;
          await call(`/routes/${open!.id}`, 'PATCH', { ...v, portal_users: String(v.portal_users ?? '').split('\n').map((s: string) => s.trim()).filter(Boolean) });
        }, 'Route saved');
        const step = (s: Step, done: boolean) => {
          if (!done) { void run(`s-${s.key}`, () => call(`/routes/${open!.id}/onboarding`, 'POST', { key: s.key, done: false })); return; }
          let on: string | null = null; let reference = '';
          modal.confirm({
            title: s.label, okText: 'Mark as done',
            content: (
              <div className="bl-stack">
                <Typography.Text type="secondary">{s.help}</Typography.Text>
                <label>Date<DateInput onChange={(d) => { on = (d as string | null) ?? null; }} /></label>
                <label>Where the proof is kept<Input maxLength={300} placeholder="For example: signed agreement in Documents, DOC-000123" onChange={(e) => { reference = e.target.value; }} /></label>
              </div>
            ),
            onOk: () => run(`s-${s.key}`, () => call(`/routes/${open!.id}/onboarding`, 'POST', { key: s.key, done: true, on, reference })),
          });
        };
        return (
          <div className="bl-stack">
            <Alert type="info" showIcon title="How each transaction travels, payer by payer" description="A real claim file is made, and a submission is recorded, only when the payer has an approved route for it here. Test files need none. A route where a person uses the payer’s website names those people; SupportSync never signs in to a payer’s website and stores no sign-in details." />
            <Card size="small" title="Route register" extra={<Select allowClear className="bl-route-payer" placeholder="Every payer" aria-label="Payer" value={payer} onChange={setPayer} options={data.payers.map((p) => ({ value: p.id, label: p.name }))} />}>
              <Table<Route>
                size="small" rowKey="id" dataSource={routes} pagination={false} scroll={{ x: 'max-content' }} onRow={(r) => ({ onClick: () => openRoute(r) })} rowClassName={() => 'bl-row-click'}
                columns={[
                  { title: 'Payer', render: (_, r) => payerName(r.payer_id) },
                  { title: 'Transaction', render: (_, r) => name('route_transaction', r.transaction) },
                  { title: 'How it travels', render: (_, r) => name('route_type', r.route_type) },
                  { title: 'Owner', render: (_, r) => (r.owner_user_id ? personName(r.owner_user_id) : <Typography.Text type="secondary">Not named</Typography.Text>) },
                  { title: 'Backup', render: (_, r) => (r.backup_user_id ? personName(r.backup_user_id) : <Typography.Text type="secondary">Not named</Typography.Text>) },
                  { title: 'Status', render: (_, r) => <Tag color={option('route_status', r.status)?.color} variant="filled">{name('route_status', r.status)}</Tag> },
                  { title: 'Still needed', render: (_, r) => (r.status === 'approved' ? '' : r.gaps.length ? `${r.gaps.length} thing${r.gaps.length === 1 ? '' : 's'}` : 'Ready to approve') },
                  { title: 'Last used', render: (_, r) => (r.last_used_at ? formatDateTime(r.last_used_at) : <Typography.Text type="secondary">Never</Typography.Text>) },
                ]}
              />
            </Card>
            <Card size="small" title="Ready to bill?">
              <Loaded query={ready} rows={3} title="Could not load the readiness check">
                {(r) => (r.contracts.length ? (
                  <div className="bl-stack">
                    {r.contracts.map((c) => (
                      <div key={c.contract_id} className="bl-ready">
                        <div className="bl-ready-head">{c.ready ? <CheckCircleFilled className="bl-ok" /> : <ExclamationCircleFilled className="bl-warn" />} <strong>{c.payer}{c.program ? ` · ${c.program}` : ''}</strong> <Typography.Text type="secondary">{c.name}</Typography.Text></div>
                        {c.ready ? <Typography.Text>Ready for a dry run: a fictional claim can be made end to end.</Typography.Text> : (
                          <ul className="bl-ready-list">{c.missing.map((m) => <li key={m.item}><strong>{m.item}.</strong> {m.why} <Typography.Text type="secondary">Fix it under {m.where}.</Typography.Text></li>)}</ul>
                        )}
                      </div>
                    ))}
                  </div>
                ) : <Typography.Text type="secondary">No active payer contract yet. Add one under Payer contracts and rates.</Typography.Text>)}
              </Loaded>
            </Card>
            <Drawer open={Boolean(open)} onClose={() => setOpenId(null)} size={640} destroyOnHidden title={open ? `${open.number} · ${payerName(open.payer_id)} · ${name('route_transaction', open.transaction)}` : ''}
              extra={open && <Tag color={option('route_status', open.status)?.color} variant="filled">{name('route_status', open.status)}</Tag>}>
              {open && (
                <div className="bl-stack">
                  {open.status_reason && <Alert type="warning" showIcon title={open.status_reason} />}
                  {open.status !== 'approved' && open.gaps.length > 0 && <Alert type="info" showIcon title="Before this route can be approved" description={<ul className="bl-ready-list">{open.gaps.map((g) => <li key={g}>{g}</li>)}</ul>} />}
                  {open.status === 'approved' && <Alert type="success" showIcon title={`Approved ${open.approved_at ? formatDate(open.approved_at) : ''}`} description="Changing how it travels or its evidence takes the approval off until it is approved again." />}
                  <Form form={form} layout="vertical" requiredMark={false} disabled={!canEdit || open.status === 'retired'}>
                    <Form.Item name="route_type" label="How it travels"><Select options={['portal', 'paper', 'invoice', 'direct_edi', 'clearinghouse'].map((v) => ({ value: v, label: name('route_type', v) }))} /></Form.Item>
                    <div className="bl-two">
                      <Form.Item name="owner_user_id" label="Owner"><UserInput /></Form.Item>
                      <Form.Item name="backup_user_id" label="Backup"><UserInput /></Form.Item>
                    </div>
                    <Form.Item noStyle shouldUpdate={(a, b) => a.route_type !== b.route_type}>
                      {({ getFieldValue }) => {
                        const t = getFieldValue('route_type') as string;
                        if (t === 'portal') return <Form.Item name="portal_users" label="People who use the payer’s website" extra="One name on each line. No sign-in name and no password: those stay in the agency’s own password manager."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>;
                        if (t === 'direct_edi' || t === 'clearinghouse') return (
                          <>
                            {t === 'clearinghouse' && <Form.Item name="clearinghouse_name" label="Clearinghouse"><Input maxLength={120} /></Form.Item>}
                            <Form.Item name="enrollment_evidence" label="Enrollment evidence" extra="For example the payer’s enrollment confirmation and its date."><Input maxLength={500} /></Form.Item>
                            <Form.Item name="agreement_reference" label="Trading partner agreement"><Input maxLength={500} placeholder="Where the signed agreement is kept, and its date" /></Form.Item>
                            <Form.Item name="test_evidence" label="Test evidence"><Input maxLength={500} placeholder="For example the accepted test file and its date" /></Form.Item>
                            <Form.Item name="payer_identifiers" label="Identifiers the payer issued" extra="Submitter or trading partner IDs only. Never a password."><Input maxLength={500} /></Form.Item>
                          </>
                        );
                        return null;
                      }}
                    </Form.Item>
                    <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>
                  </Form>
                  {canEdit && open.status !== 'retired' && <Button type="primary" loading={busy === 'save'} onClick={() => void save()}>Save</Button>}
                  {open.electronic && (
                    <section aria-label="Onboarding with the payer">
                      <Typography.Title level={5}>Onboarding with the payer</Typography.Title>
                      <ul className="bl-onboard">
                        {data.onboarding.map((s) => {
                          const state = open.onboarding?.[s.key];
                          return (
                            <li key={s.key}>
                              <Checkbox checked={Boolean(state?.done)} disabled={!canEdit || busy === `s-${s.key}`} onChange={(e) => step(s, e.target.checked)}>{s.label}{s.required ? '' : ' (optional)'}</Checkbox>
                              {state?.done && <Typography.Text type="secondary" className="bl-onboard-proof">{state.on ? formatDate(state.on) : ''}{state.reference ? ` · ${state.reference}` : ''}</Typography.Text>}
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}
                  <Space wrap>
                    {data.can_approve && !readOnly && ['draft'].includes(open.status) && <Button type="primary" disabled={open.gaps.length > 0} loading={busy === 'approve'} onClick={() => void run('approve', () => call(`/routes/${open.id}/approve`, 'POST', {}), 'Route approved')}>Approve this route</Button>}
                    {canEdit && open.status === 'approved' && <Button loading={busy === 'suspend'} onClick={() => { let why = ''; modal.confirm({ title: 'Suspend this route?', content: <Input placeholder="Why" maxLength={300} onChange={(e) => { why = e.target.value; }} />, okText: 'Suspend', onOk: () => run('suspend', () => call(`/routes/${open.id}/status`, 'POST', { status: 'suspended', reason: why })) }); }}>Suspend</Button>}
                    {canEdit && open.status === 'suspended' && <Button loading={busy === 'reopen'} onClick={() => void run('reopen', () => call(`/routes/${open.id}/status`, 'POST', { status: 'draft', reason: '' }))}>Reopen for approval</Button>}
                  </Space>
                  {data.two_people && open.electronic && <Typography.Text type="secondary">An electronic route is approved by someone other than the person who prepared its evidence.</Typography.Text>}
                </div>
              )}
            </Drawer>
          </div>
        );
      }}
    </Loaded>
  );
}
