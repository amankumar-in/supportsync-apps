// The services one request asks for. The plan decides and follows each on its own, so each has a referral of its own; here they stand side by side.
// Precedent: one Unite Us case per service type under the same client request.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Form, Select } from 'antd';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Section } from '../../ui/Page';
import { DataTable } from '../../platform/DataTable';
import { FormDialog } from '../billing/shared';
import { act } from '../cards/data';

export interface ProgramName { id: string; name: string; type: string; services: Array<{ key: string; label: string }> }
export const useProgramNames = () => useQuery({ queryKey: ['program-names'], queryFn: () => act<{ programs: ProgramName[] }>('list_program_names', {}), staleTime: 300_000 });
interface Other { id: string; number: string; service: string; status: string; loop_status: string | null }
const useOthers = (id: string, on = true) => useQuery({ queryKey: ['intake', 'request-services', id], enabled: on, queryFn: () => act<{ referrals: Other[] }>('list_request_services', { referral_id: id }) });

export function RequestServices({ referralId }: { referralId: string }) {
  const { option } = useMeta(); const q = useOthers(referralId); if (!q.data?.referrals.length) return null;
  return <Section title="Other services of this request">
    <DataTable<Other> rowKey="id" size="middle" pagination={false} dataSource={q.data.referrals} opens={{ to: (r) => `/referrals/${r.id}` }} cards={['Status']} columns={[
      { title: 'Service', render: (_, r) => <><Link to={`/referrals/${r.id}`}>{r.service}</Link><div><small>{r.number}</small></div></> },
      { title: 'Status', render: (_, r) => option('referral_status', r.status)?.label ?? r.status }, { title: 'Told to the plan', render: (_, r) => (r.loop_status ? option('referral_loop_status', r.loop_status)?.label ?? r.loop_status : null) },
    ]} />
  </Section>;
}
export function AddServices({ referralId, service, services, onClose }: { referralId: string; service: string; services: ProgramName['services']; onClose: () => void }) {
  const { message } = App.useApp(); const qc = useQueryClient(); const q = useOthers(referralId); const have = new Set((q.data?.referrals ?? []).map((r) => r.service));
  return <FormDialog<{ services: string[] }> title="Add other services" ok="Add referrals" about="Each service gets a referral of its own, with the person and the referrer copied." onClose={onClose}
    onSave={async (v) => { const r = await act<{ message: string }>('add_service_referrals', { referral_id: referralId, services: v.services }); message.success(r.message); await qc.invalidateQueries({ queryKey: ['intake'] }); }}>
    <Form.Item name="services" label="Services" rules={[{ required: true, message: 'Services is required.' }]}><Select mode="multiple" optionFilterProp="label" options={services.filter((s) => s.key !== service && !have.has(s.label)).map((s) => ({ value: s.key, label: s.label }))} /></Form.Item>
  </FormDialog>;
}
