// Who may prescribe controlled substances: identity proofing by one person, access granted by another, and the DEA
// registration and state license on file for each location.
import { RxFrame } from './Frame';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { MoreActions, Nothing, Status } from '../../ui/Page';
import { ReasonDialog } from './parts';
import { act, problem } from './types';
import '../../styles/rx.css';

interface Credential { id: string; type: string; number: string | null; location: string; expires_on: string | null; expired: boolean; verified: boolean }
interface Prescriber { id: string; name: string; two_step: boolean; access: { id: string; status: string; proofed_on: string; requested_by: string; requested_by_name: string | null; granted_by_name: string | null } | null; credentials: Credential[] }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

export function AccessView() {
  const { can } = useMeta(); const { message } = App.useApp(); const [proofing, setProofing] = useState<Prescriber | null>(null); const [revoking, setRevoking] = useState<Prescriber | null>(null);
  const q = useQuery({ queryKey: ['rx', 'prescribers'], queryFn: () => act<{ prescribers: Prescriber[]; can_manage: boolean; me: string }>('list_controlled_prescribers') });
  if (q.error && !q.data) return <RxFrame><Nothing title="This list could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></RxFrame>;
  const d = q.data;
  const grant = async (p: Prescriber) => { try { await act('grant_controlled_access', { access_id: p.access!.id }); void message.success('Access granted'); await q.refetch(); } catch (e) { void message.error(problem(e)); } };
  const creds = (p: Prescriber, type: string) => p.credentials.filter((c) => c.type === type);
  const lines = (list: Credential[]) => (list.length ? <ul className="rx-plain l-list">{list.map((c) => <li key={c.id} className={c.expired ? 'rx-late' : undefined}>{[c.number, c.location, c.expires_on ? `${c.expired ? 'expired' : 'expires'} ${formatDate(c.expires_on)}` : 'no expiration date', c.verified ? null : 'not verified'].filter(Boolean).join(' · ')}</li>)}</ul> : 'None on file');
  return (
    <RxFrame>
      {!d ? <Skeleton active /> : <><DataTable<Prescriber> className="pg-rows rx-access" rowKey="id" dataSource={d.prescribers} opens={null} pagination={false} cards={['Access']} locale={{ emptyText: 'No prescribers' }} columns={[
        { title: 'Prescriber', render: (_, p) => <strong>{p.name}</strong> },
        { title: 'Access', render: (_, p) => (!p.access || p.access.status === 'revoked' ? <Status tone="none">{p.access ? 'Revoked' : 'Not set up'}</Status> : p.access.status === 'pending' ? <Status tone="warn">Pending approval</Status> : <Status tone="good">Active</Status>) },
        { title: 'Identity proofing', render: (_, p) => (p.access && p.access.status !== 'revoked' ? [formatDate(p.access.proofed_on), p.access.requested_by_name].filter(Boolean).join(' · ') : 'Not recorded') },
        { title: 'Two-step verification', render: (_, p) => (p.two_step ? 'On' : 'Off') },
        { title: 'DEA registration', render: (_, p) => lines(creds(p, 'dea')) },
        { title: 'State license', render: (_, p) => lines(creds(p, 'professional_license')) },
        { title: <span className="ss-sr-only">Actions</span>, key: 'act', align: 'right' as const, render: (_, p) => {
          if (!d.can_manage || p.id === d.me) return null; const a = p.access;
          if (!a || a.status === 'revoked') return <span className="pg-line-do"><Button data-saves onClick={() => setProofing(p)}>Record identity proofing</Button></span>;
          return <span className="pg-line-do">{a.status === 'pending' && a.requested_by !== d.me && <Button onClick={() => void grant(p)}>Grant access</Button>}<MoreActions items={[{ key: 'revoke', label: 'Revoke access', danger: true, onClick: () => setRevoking(p) }]} /></span>;
        } },
      ]} /><p className="l-quiet l-small ss-gap-top">{can('workforce.manage') && <>DEA registrations and state licenses are kept under <Link to="/workforce/credentials">Credentials</Link>. </>}Electronic prescribing of controlled substances has not been audited or certified by a third party (21&nbsp;CFR&nbsp;1311).</p></>}
      {proofing && <Proofing person={proofing} onClose={() => setProofing(null)} />}
      {revoking && <ReasonDialog title={`Revoke access for ${revoking.name}`} ok="Revoke access" danger onClose={() => setRevoking(null)} run={async (v) => { await act('revoke_controlled_access', { access_id: revoking.access!.id, reason: v.reason }); await q.refetch(); }} />}
    </RxFrame>
  );
}

function Proofing({ person, onClose }: { person: Prescriber; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await act('set_up_controlled_access', { ...v, user_id: person.id }); onClose(); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={`Record identity proofing for ${person.name}`} okText="Record identity proofing" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ proofed_on: agencyToday() }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Form.Item name="proofed_on" label="Identity proofed on" rules={need('Identity proofed on')}><DateInput what="Identity proofed on" max="today" /></Form.Item>
        <Form.Item name="proofed_by" label="Identity proofed by" rules={need('Identity proofed by')}><Input maxLength={200} /></Form.Item>
        <Form.Item name="proofing_reference" label="Proofing reference" validateStatus={failed ? 'error' : undefined} help={failed ?? undefined}><Input maxLength={200} /></Form.Item>
      </Form>
    </Modal>
  );
}
