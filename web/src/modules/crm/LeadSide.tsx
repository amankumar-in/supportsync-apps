// Beside a lead: whether the plan covers the person. The score is not on the screen for now; what counts toward it is kept.
import { LoadError } from '../clinical/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Modal } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { LookupInput } from '../../platform/FieldInput';
import { Facts, Side, Status } from '../../ui/Page';

export function LeadScore({ lead }: { lead: RecordRow }) {
  const q = useQuery({ queryKey: ['lead-score', lead.id, lead.updated_at], queryFn: () => act<{ on: boolean; total: number | null; lines: Array<{ label: string; points: number }> }>('get_lead_score', { lead_id: lead.id }) });
  if (q.error && !(q.error instanceof ApiError && q.error.status === 403)) return <Side title="Score"><LoadError error={q.error} onRetry={() => void q.refetch()} /></Side>;
  if (!q.data?.on || !q.data.lines.length) return null;
  return <Side title={`Score ${q.data.total}`}><Facts items={q.data.lines.map((l) => [l.label, l.points > 0 ? `+${l.points}` : l.points])} /></Side>;
}

function CheckDialog({ lead, payerId, onClose }: { lead: RecordRow; payerId?: string; onClose: () => void }) {
  const [form] = Form.useForm<{ payer_id: string }>(); const [busy, setBusy] = useState(false); const { message } = App.useApp(); const client = useQueryClient(); const invalidate = useInvalidateRecords();
  const run = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await act('check_lead_eligibility', { lead_id: lead.id, payer_id: v.payer_id }); message.success('Eligibility checked'); void client.invalidateQueries({ queryKey: ['lead-eligibility', lead.id] }); invalidate(); onClose(); }
    catch (e) { form.setFields([{ name: 'payer_id', errors: [(e instanceof ApiError && e.fields[0]?.message) || (e instanceof Error ? e.message : 'The check could not run.')] }]); } finally { setBusy(false); }
  };
  return (
    <Modal open width={480} title="Check eligibility" onCancel={onClose} okText="Check eligibility" okButtonProps={{ loading: busy }} onOk={() => void run()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ payer_id: payerId }}><Form.Item name="payer_id" label="Health plan" rules={[{ required: true, message: 'Health plan is required.' }]}><LookupInput object="payer" /></Form.Item></Form>
    </Modal>
  );
}

/** The newest answer of a plan about this lead. */
export const useLeadCheck = (leadId: string, enabled: boolean) => useQuery({ queryKey: ['lead-eligibility', leadId], enabled, queryFn: async () => (await listRecords('eligibility_check', { filters: [{ field: 'lead_id', op: 'eq', value: leadId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 1 })).records[0] ?? null });

export function LeadEligibility({ lead }: { lead: RecordRow }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const mine = lead.type === 'member' && can('eligibility_check.view');
  const q = useLeadCheck(lead.id, mine);
  const may = can('eligibility.run') && !['won', 'lost'].includes(String(lead.result)); if (!mine || (!q.data && !may)) return null; const check = q.data;
  return (
    <Side title="Eligibility" extra={check && may && <Button type="link" size="small" onClick={() => setOpen(true)}>Check again</Button>}>
      {check ? (
        <Facts items={[
          ['Result', check.active === true ? <Status key="s" tone="good">Active</Status> : check.active === false ? <Status key="s" tone="bad">Not active</Status> : <Status key="s" tone="warn">{String(check.headline ?? 'No answer')}</Status>],
          Boolean(check.plan_name) && ['Plan', String(check.plan_name)], Boolean(check.coverage_start) && ['Coverage start', formatDate(String(check.coverage_start))], Boolean(check.coverage_end) && ['Coverage end', formatDate(String(check.coverage_end))],
          ['Checked', <Link key="c" to={`/o/eligibility_check/${check.id}`}>{formatDate(String(check.run_at ?? check.created_at))}</Link>],
        ]} />
      ) : <Button onClick={() => setOpen(true)}>Check eligibility</Button>}
      {open && <CheckDialog lead={lead} payerId={check?.payer_id ? String(check.payer_id) : undefined} onClose={() => setOpen(false)} />}
    </Side>
  );
}
