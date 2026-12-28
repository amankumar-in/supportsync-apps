// Authorizations a plan's file lists, for a person to confirm. Precedent: the bank feed of QuickBooks: tick the right lines and
// confirm them together; a line that disagrees with the books shows both values.
import { App, Button, Form, Input, Modal, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { MemberLink } from '../clinical/shared';
import { Face } from '../../ui/Face';
import { Nothing, Status } from '../../ui/Page';

type Fact = 'status' | 'plan_reference' | 'start_date' | 'end_date' | 'decision_on' | 'denial_reason';
type Facts = Record<Fact, string | null>;
export interface Proposed { id: string; number: string; member_id: string; member: string; payer: string; type: string | null; fresh: boolean; proposal: Facts & { file_id: string; file: string; row: number }; now: Facts | null; changed: Fact[] }
const NAME: Record<Fact, string> = { status: 'Status', plan_reference: 'Number', start_date: 'Start', end_date: 'End', decision_on: 'Decision date', denial_reason: 'Denial reason' };
export const usePlanFileAuthorizations = () => useQuery({ queryKey: ['authorizations', 'plan-file'], enabled: useMeta().can('feature.agency_pages'), queryFn: () => act<{ rows: Proposed[]; may_edit: boolean }>('list_plan_file_authorizations', {}) });

export function PlanFileAuthorizations({ find }: { find: string }) {
  const { message } = App.useApp(); const { option } = useMeta(); const client = useQueryClient(); const q = usePlanFileAuthorizations(); const [picked, setPicked] = useState<string[]>([]); const [confirming, setConfirming] = useState(false); const [wrong, setWrong] = useState<Proposed | null>(null); const [busy, setBusy] = useState(false); const [form] = Form.useForm();
  const rows = (q.data?.rows ?? []).filter((r) => !find || [r.member, r.payer, r.number, r.proposal.plan_reference].some((x) => String(x ?? '').toLowerCase().includes(find))); const word = (k: Fact, v: string | null) => (v === null ? 'None' : k === 'status' ? option('auth_status', v)?.label ?? v : k === 'plan_reference' || k === 'denial_reason' ? v : formatDate(v));
  const noDate = rows.some((r) => picked.includes(r.id) && !r.proposal.decision_on && ['approved', 'denied'].includes(String(r.proposal.status)));
  const done = () => { setPicked([]); setConfirming(false); setWrong(null); void client.invalidateQueries(); };
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); done(); } catch (e) { message.error((e as Error).message); } finally { setBusy(false); } };
  const confirm = (v: { decision_on?: string }) => run(async () => { const r = await act<{ confirmed: number; failed: Array<{ why: string }> }>('confirm_plan_file_authorizations', { authorization_ids: picked, decision_on: v.decision_on ?? null }); if (r.failed.length) message.warning(`${r.confirmed} confirmed, ${r.failed.length} not: ${r.failed[0]!.why}`); else message.success(`${r.confirmed} confirmed`); });
  const dismiss = (v: { reason: string }) => run(async () => { await act('dismiss_plan_file_authorization', { authorization_id: wrong!.id, reason: v.reason }); message.success('Dismissed'); });
  if (q.error) return <Nothing title="Authorizations could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  return (
    <>
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected authorizations"><b aria-live="polite">{picked.length} selected</b><Button size="small" type="text" onClick={() => setPicked([])}>Clear</Button><Button size="small" type="primary" onClick={() => { form.resetFields(); setConfirming(true); }}>Confirm</Button></div>}
      <DataTable<Proposed> rowKey="id" loading={q.isLoading} dataSource={rows} opens={{ to: (r) => `/o/authorization/${r.id}` }} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true }} className="ml-people" locale={{ emptyText: <Nothing title={find ? 'No authorizations found' : 'Nothing to confirm'}>{find ? undefined : 'When a health plan’s file names an authorization that is new or differs from yours, it waits here until somebody confirms it.'}</Nothing> }}
        rowSelection={q.data?.may_edit ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]) } : undefined}
        columns={[
          { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <span className="lk-who"><Face name={r.member} /><span className="lk-words"><strong><MemberLink id={r.member_id} name={r.member} /></strong><small>{r.payer}</small></span></span> },
          { title: 'In the plan’s file', key: 'p', render: (_, r) => (r.fresh ? <><strong>{word('status', r.proposal.status)}</strong>{r.proposal.plan_reference ? ` · ${r.proposal.plan_reference}` : ''}<div><Typography.Text type="secondary">{r.proposal.start_date ? formatDate(r.proposal.start_date) : 'No start date'} to {r.proposal.end_date ? formatDate(r.proposal.end_date) : 'no end date'}</Typography.Text></div></>
            : <>{r.changed.map((k) => <div key={k}>{NAME[k]}: <Typography.Text delete type="secondary">{word(k, r.now![k])}</Typography.Text> <strong>{word(k, r.proposal[k])}</strong></div>)}</>) },
          { title: 'Type', key: 't', render: (_, r) => <>{option('auth_type', r.type)?.label ?? ''}{!r.fresh && <> <Status tone="warn">Differs from {r.number}</Status></>}</> },
          { title: 'File', key: 'f', render: (_, r) => <><Link to={`/exchange/files/${r.proposal.file_id}`}>{r.proposal.file}</Link>, row {r.proposal.row}</> },
          ...(q.data?.may_edit ? [{ title: <span className="ss-sr-only">Actions</span>, key: 'x', render: (_: unknown, r: Proposed) => <Button size="small" onClick={() => { form.resetFields(); setWrong(r); }}>Dismiss</Button> }] : []),
        ]} />
      <Modal open={confirming} title={`Confirm ${picked.length} ${picked.length === 1 ? 'authorization' : 'authorizations'}`} okText="Confirm" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setConfirming(false)} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void confirm(v as { decision_on?: string })}>
          {noDate ? <Form.Item name="decision_on" label="Date of the plan’s decision" extra="The file does not give it. Assessment and care plan deadlines count from this date."><DateInput /></Form.Item> : <p>Confirming saves the plan file’s details to the agency’s record.</p>}
        </Form>
      </Modal>
      <Modal open={Boolean(wrong)} title="Dismiss the file entry" okText="Dismiss" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setWrong(null)} destroyOnHidden>
        {wrong && <p>{wrong.member}, {wrong.payer}. {wrong.fresh ? 'The authorization is canceled.' : `${wrong.number} stays as it is.`}</p>}
        <Form form={form} layout="vertical" onFinish={(v) => void dismiss(v as { reason: string })}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>
    </>
  );
}
