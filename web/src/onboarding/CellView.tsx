// One health plan and program: what is confirmed, the go-live checklist with its evidence, and the two approvals.
// The agency and SupportSync use the same view; the server decides who may do each step.
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Modal, Space, Spin, Steps, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { errorText } from '../console/api';
import { formatDateTime } from '../lib/format';
import { DataTable } from '../platform/DataTable';
import type { Call, Cell, CellDetail, FactKey, PlanRoute, PlanTerm, Side } from './types';
import { Section, Status as Tag } from '../ui/Page';
import { Icon } from '../ui/Icon';

export const FACTS: Record<FactKey, string> = { contract: 'Signed contract', route: 'Approved sending method', users: 'Named portal users' };
const OWNER = (owner: string, agency: string) => (owner === 'agency' ? agency : owner === 'supportsync' ? 'SupportSync' : 'Both');
type Ask = { kind: 'fact'; key: FactKey } | { kind: 'check'; id: string; title: string; hint: string } | { kind: 'approve' } | { kind: 'production' } | { kind: 'reopen' };

export const LevelTag = ({ cell }: { cell: Pick<Cell, 'level' | 'levelName'> }) => <Tag tone={cell.level === 3 ? 'good' : cell.level === 0 ? 'none' : 'info'}>{cell.level} · {cell.levelName}</Tag>;
export const GoLiveTag = ({ cell }: { cell: Cell }) => (cell.goLive.live ? <Tag tone="good">Live</Tag> : <Tag tone={cell.goLive.status === 'reopened' ? 'warn' : cell.goLive.status === 'approved' ? 'info' : 'none'}>{cell.goLive.statusLabel}</Tag>);

export function CellDrawer({ id, base, call, side, can, onClose }: { id: string; base: string; call: Call; side: Side; can: (key: string) => boolean; onClose: () => void }) {
  const client = useQueryClient();
  const { message } = App.useApp(); const navigate = useNavigate();
  const query = useQuery({ queryKey: ['cell', base, id], queryFn: () => call<CellDetail>(`${base}/${id}`) });
  const [ask, setAsk] = useState<Ask | null>(null);
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['cell', base, id] }); void client.invalidateQueries({ queryKey: ['console'] }); void client.invalidateQueries({ queryKey: ['readiness'] }); void client.invalidateQueries({ queryKey: ['onboarding'] }); };
  const d = query.data;
  const cell = d?.cell;
  const frozen = cell?.goLive.status === 'approved';
  return (
    <Drawer open size={760} onClose={onClose} title={cell ? `${cell.planName} · ${cell.programName}` : 'Health plan'}
      extra={cell && <Space><LevelTag cell={cell} /><GoLiveTag cell={cell} /></Space>}>
      {query.isLoading && <div className="ss-center-block"><Spin /></div>}
      {query.error && <Alert type="error" showIcon title={errorText(query.error)} />}
      {d && cell && (
        <>
          {!d.intact && <Alert type="error" showIcon className="ss-gap-bottom" title="The approval record was changed outside the product" />}
          {d.formsReview && <Alert type="warning" showIcon className="ss-gap-bottom" title="Check the plan’s forms again" description={d.formsReview} />}
          {cell.capped && <Alert type="info" showIcon className="ss-gap-bottom" title={cell.capped} />}
          <Steps size="small" className="ss-gap-bottom" initial={-1} current={cell.level - 1} items={[{ title: 'By hand' }, ...cell.steps.map((s) => ({ title: s.name }))]} />
          {cell.steps.filter((s) => !s.met).slice(0, 1).map((s) => <Section key={s.level}  title={`Requirements for ${s.name}`} ><ul className="ob-list">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul></Section>)}
          <Section title="What the plan confirmed">
            <DataTable<PlanTerm> size="small" pagination={false} rowKey="key" cards={['Answer', 'Locked until confirmed']} opens={{ run: (r) => { if (r.key in FACTS) { if (!frozen) setAsk({ kind: 'fact', key: r.key as FactKey }); } else if (side === 'client' && r.path) navigate(r.path); } }} dataSource={d.terms}
              columns={[
                { title: 'Item', render: (_, r) => <Space>{r.confirmed ? <Icon name="ok" on className="ob-auto-done" label="Confirmed" /> : <Icon name="clock" label="Not confirmed" />}{r.label}</Space> },
                { title: 'Answer', render: (_, r) => <>{r.value ?? (r.confirmed ? 'Confirmed' : 'Not confirmed')}{r.documentRef && <small className="l-quiet l-block l-small">{r.documentRef}</small>}</> },
                { title: 'Locked until confirmed', responsive: ['md'], render: (_, r) => (r.confirmed ? '' : r.locks) },
              ]} />
            {d.openRules > 0 && <p className="ob-note">{d.openRules === 1 ? '1 program rule is' : `${d.openRules} program rules are`} not confirmed by the plan.{side === 'client' && d.rulesPath && <> <Link to={`${d.rulesPath}&show=open`}>Show the rules</Link></>}</p>}
          </Section>
          {d.routes.length > 0 && <Section title="Routes">
            <DataTable<PlanRoute> size="small" pagination={false} rowKey="transaction" cards={['Goes by', 'Step']} opens={side === 'client' ? { to: (r) => r.path ?? '/billing/setup/routes' } : null} dataSource={d.routes}
              columns={[{ title: 'What', dataIndex: 'label' }, { title: 'Goes by', render: (_, r) => r.way ?? 'Not chosen' }, { title: 'Step', render: (_, r) => <Tag tone={r.active ? 'good' : r.stage === 'Suspended' ? 'bad' : 'none'}>{r.stage}</Tag> }]} />
          </Section>}
          <Section title={`Go-live checklist (${cell.goLive.checked} of ${cell.goLive.total})`} >
            <DataTable<CellDetail['items'][number]> size="small" pagination={false} rowKey="id" dataSource={d.items} opens={frozen ? null : { run: (r) => setAsk({ kind: 'check', id: r.id, title: r.item, hint: r.evidence }) }}
              columns={[
                { key: 'c', width: 40, render: (_, r) => (r.check ? <Icon name="ok" on className="ob-auto-done" label="Done" /> : <Icon name="clock" className="ob-open" label="Open" />) },
                { title: 'Item', dataIndex: 'item' },
                { title: 'Owner', width: 150, responsive: ['md'], render: (_, r) => OWNER(r.owner, cell.agencyName) },
                { title: 'Evidence', width: 210, responsive: ['sm'], render: (_, r) => (r.check ? <span>{r.check.evidenceRef}<br /><Typography.Text type="secondary">{r.check.by}, {formatDateTime(r.check.at)}</Typography.Text></span> : null) },
              ]} />
          </Section>
          <Section title="Approval" >
            {(['agency', 'supportsync'] as const).map((who) => {
              const a = cell.goLive.approvals[who];
              const mine = who === 'agency' ? side === 'client' : side === 'supportsync' && can('golive.approve');
              return (
                <div key={who} className="ob-approval">
                  <div><strong>{who === 'agency' ? cell.agencyName : 'SupportSync'}</strong><br /><Typography.Text type="secondary">{a ? `Approved by ${a.name}, ${formatDateTime(a.at)}` : who === 'agency' ? `Approver: ${d.approver ?? 'not named in the questionnaire'}` : 'Not approved'}</Typography.Text></div>
                  {!a && mine && <Button type="primary" onClick={() => setAsk({ kind: 'approve' })}>Approve go-live</Button>}
                </div>
              );
            })}
            {side === 'supportsync' && (<>
              {Boolean(d.spanish_missing?.length) && cell.goLive.production === 'hold' && <Alert type="warning" showIcon className="ss-gap-top" title="Spanish wording is not approved yet" description={d.spanish_missing!.join(', ')} action={<Button size="small" onClick={() => navigate('/console/wording')}>Open Spanish wording</Button>} />}
              <Space className="ss-gap-top">
                {frozen && cell.goLive.production === 'hold' && !d.spanish_missing?.length && can('production.switch') && <Button type="primary" onClick={() => setAsk({ kind: 'production' })}>Turn on production</Button>}
                {frozen && can('readiness.manage') && <Button onClick={() => setAsk({ kind: 'reopen' })}>Reopen</Button>}
              </Space>
            </>)}
          </Section>
          {d.levels.length > 0 && <Section title="History">{d.levels.map((l, i) => <div key={i} className="ob-comment"><Typography.Text type="secondary">{formatDateTime(l.at)} · {l.by_name}</Typography.Text><div>Level {l.from_level} to {l.to_level}. {l.reason}</div></div>)}</Section>}
          {ask && <AskModal ask={ask} detail={d} onClose={() => setAsk(null)} onSend={async (path, method, json) => { const done = await call<{ alreadyLive?: boolean }>(`${base}/${id}/${path}`, { method, json }); await refresh(); void message.success('Saved'); return done; }} />}
        </>
      )}
    </Drawer>
  );
}

function AskModal({ ask, detail, onClose, onSend }: { ask: Ask; detail: CellDetail; onClose: () => void; onSend: (path: string, method: string, json: unknown) => Promise<unknown> }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fact = ask.kind === 'fact' ? detail.cell.facts[ask.key] : null;
  const check = ask.kind === 'check' ? detail.items.find((i) => i.id === ask.id)?.check : null;
  const title = { fact: ask.kind === 'fact' ? FACTS[ask.key] : '', check: ask.kind === 'check' ? ask.title : '', approve: 'Approve go-live', production: 'Turn on production', reopen: 'Reopen go-live' }[ask.kind];
  const submit = async (v: Record<string, string | boolean>) => {
    setBusy(true); setProblem(null);
    try {
      if (ask.kind === 'fact') await onSend(`facts/${ask.key}`, 'PUT', { status: v.confirmed ? 'confirmed' : 'unknown', documentRef: v.documentRef || null, note: v.note || null, reason: v.reason || null });
      if (ask.kind === 'check') await onSend(`checks/${ask.id}`, 'POST', { evidenceRef: v.evidenceRef });
      if (ask.kind === 'approve') await onSend('approve', 'POST', { name: v.name });
      if (ask.kind === 'production') await onSend('production', 'POST', { goAheadRef: v.goAheadRef, confirmed: v.confirmed === true });
      if (ask.kind === 'reopen') await onSend('reopen', 'POST', { reason: v.reason });
      onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const need = (message: string) => [{ required: true, whitespace: true, message }];
  return (
    <Modal open title={title} onCancel={onClose} onOk={() => form.submit()} okText={ask.kind === 'approve' ? 'Approve' : ask.kind === 'production' ? 'Turn on' : ask.kind === 'reopen' ? 'Reopen' : 'Save'} confirmLoading={busy} destroyOnHidden>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ confirmed: ask.kind === 'fact' ? fact?.status === 'confirmed' : false, documentRef: fact?.documentRef ?? '', note: fact?.note ?? '', evidenceRef: check?.evidenceRef ?? '' }}>
        {ask.kind === 'fact' && <>
          <Form.Item name="confirmed" valuePropName="checked"><Checkbox>Confirmed in writing</Checkbox></Form.Item>
          <Form.Item name="documentRef" label="Document reference"><Input maxLength={200} /></Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
          {fact?.status === 'confirmed' && <Form.Item name="reason" label="Reason for the change"><Input maxLength={1000} /></Form.Item>}
        </>}
        {ask.kind === 'check' && <Form.Item name="evidenceRef" label="Evidence" extra={ask.hint} rules={need('Evidence is required.')}><Input maxLength={300} /></Form.Item>}
        {ask.kind === 'approve' && <Form.Item name="name" label="Type your full name to approve" rules={need('Your name is required.')}><Input maxLength={120} autoComplete="off" /></Form.Item>}
        {ask.kind === 'production' && <>
          <Form.Item name="goAheadRef" label="Reference of the written go-ahead" rules={need('The reference is required.')}><Input maxLength={300} /></Form.Item>
          <Form.Item name="confirmed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm to continue.'))) }]}><Checkbox>Real submissions to {detail.cell.planName} can start</Checkbox></Form.Item>
        </>}
        {ask.kind === 'reopen' && <Form.Item name="reason" label="Reason" rules={need('Reason is required.')}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>}
      </Form>
    </Modal>
  );
}
