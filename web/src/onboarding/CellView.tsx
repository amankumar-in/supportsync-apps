// One health plan and program: what is confirmed, the go-live checklist with its evidence, and the two approvals.
// The agency and SupportSync use the same view; the server decides who may do each step.
import { CheckCircleFilled, CloseCircleOutlined, MinusCircleOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Drawer, Form, Input, Modal, Space, Spin, Steps, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorText } from '../console/api';
import { formatDateTime } from '../lib/format';
import { DataTable } from '../platform/DataTable';
import type { Call, Cell, CellDetail, FactKey, Side } from './types';

export const FACTS: Record<FactKey, string> = { contract: 'Signed contract', route: 'Approved sending method', users: 'Named portal users' };
const OWNER = (owner: string, agency: string) => (owner === 'agency' ? agency : owner === 'supportsync' ? 'SupportSync' : 'Both');
type Ask = { kind: 'fact'; key: FactKey } | { kind: 'check'; id: string; title: string; hint: string } | { kind: 'approve' } | { kind: 'production' } | { kind: 'reopen' };

export const LevelTag = ({ cell }: { cell: Pick<Cell, 'level' | 'levelName'> }) => <Tag color={cell.level === 3 ? 'green' : cell.level === 0 ? undefined : 'blue'}>{cell.level} · {cell.levelName}</Tag>;
export const GoLiveTag = ({ cell }: { cell: Cell }) => (cell.goLive.live ? <Tag color="green">Live</Tag> : <Tag color={cell.goLive.status === 'reopened' ? 'gold' : cell.goLive.status === 'approved' ? 'blue' : undefined}>{cell.goLive.statusLabel}</Tag>);

export function CellDrawer({ id, base, call, side, can, onClose }: { id: string; base: string; call: Call; side: Side; can: (key: string) => boolean; onClose: () => void }) {
  const client = useQueryClient();
  const { message } = App.useApp();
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
          {cell.capped && <Alert type="info" showIcon className="ss-gap-bottom" title={cell.capped} />}
          <Steps size="small" className="ss-gap-bottom" current={cell.level} items={[{ title: 'By hand' }, ...cell.steps.map((s) => ({ title: s.name }))]} />
          {cell.steps.filter((s) => !s.met).slice(0, 1).map((s) => <Card key={s.level} size="small" title={`To reach ${s.name}`} className="ss-gap-bottom"><ul className="ob-list">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul></Card>)}
          <Card size="small" title="Confirmations" className="ss-gap-bottom ob-flush">
            <DataTable<{ key: FactKey }> size="small" pagination={false} rowKey="key" opens={frozen ? null : { run: (r) => setAsk({ kind: 'fact', key: r.key }) }} dataSource={(Object.keys(FACTS) as FactKey[]).map((key) => ({ key }))}
              columns={[
                { title: 'Item', render: (_, r) => <Space>{cell.facts[r.key].status === 'confirmed' && cell.facts[r.key].documentRef ? <CheckCircleFilled className="ob-auto-done" aria-label="Confirmed" /> : <MinusCircleOutlined aria-label="Not confirmed" />}{FACTS[r.key]}</Space> },
                { title: 'Document reference', render: (_, r) => cell.facts[r.key].documentRef ?? '' },
                { title: 'Confirmed by', responsive: ['md'], render: (_, r) => (cell.facts[r.key].status === 'confirmed' ? cell.facts[r.key].by ?? '' : '') },
              ]} />
          </Card>
          <Card size="small" title={`Go-live checklist (${cell.goLive.checked} of ${cell.goLive.total})`} className="ss-gap-bottom ob-flush">
            <DataTable<CellDetail['items'][number]> size="small" pagination={false} rowKey="id" dataSource={d.items} opens={frozen ? null : { run: (r) => setAsk({ kind: 'check', id: r.id, title: r.item, hint: r.evidence }) }}
              columns={[
                { key: 'c', width: 40, render: (_, r) => (r.check ? <CheckCircleFilled className="ob-auto-done" aria-label="Done" /> : <CloseCircleOutlined className="ob-open" aria-label="Open" />) },
                { title: 'Item', dataIndex: 'item' },
                { title: 'Owner', width: 150, responsive: ['md'], render: (_, r) => OWNER(r.owner, cell.agencyName) },
                { title: 'Evidence', width: 210, responsive: ['sm'], render: (_, r) => (r.check ? <span>{r.check.evidenceRef}<br /><Typography.Text type="secondary">{r.check.by}, {formatDateTime(r.check.at)}</Typography.Text></span> : null) },
              ]} />
          </Card>
          <Card size="small" title="Approval" className="ss-gap-bottom">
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
            {side === 'supportsync' && (
              <Space className="ss-gap-top">
                {frozen && cell.goLive.production === 'hold' && can('production.switch') && <Button type="primary" onClick={() => setAsk({ kind: 'production' })}>Turn on production</Button>}
                {frozen && can('readiness.manage') && <Button onClick={() => setAsk({ kind: 'reopen' })}>Reopen</Button>}
              </Space>
            )}
          </Card>
          {d.levels.length > 0 && <Card size="small" title="History">{d.levels.map((l, i) => <div key={i} className="ob-comment"><Typography.Text type="secondary">{formatDateTime(l.at)} · {l.by_name}</Typography.Text><div>Level {l.from_level} to {l.to_level}. {l.reason}</div></div>)}</Card>}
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
