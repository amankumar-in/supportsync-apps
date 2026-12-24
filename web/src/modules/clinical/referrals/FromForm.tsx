// A result leads to a referral: a new one that starts with the result, or the result added to one that already exists.
import { App, Button, Form, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { listRecords } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import { searchBox } from '../../../ui/Choose';
import { FormDialog, required } from '../../billing/shared';
import { act } from '../../cards/data';
import { cPost } from '../api';
import { NewReferralDrawer } from './NewReferral';

export function ReferralFromForm({ responseId, episodeId, member, onAttached }: { responseId: string; episodeId: string | null; member: { id: string; name: string }; onAttached?: () => void }) {
  const { can, option } = useMeta(); const { message } = App.useApp(); const [open, setOpen] = useState<'new' | 'attach' | null>(null); const close = () => setOpen(null);
  const rows = useQuery({ queryKey: ['records', 'referral_out', 'member', member.id], queryFn: () => listRecords('referral_out', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'closed_on', op: 'is_empty' }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 100 }), enabled: open === 'attach' });
  const needs = useQuery({ queryKey: ['directory', 'needs-of', responseId], enabled: can('resource.view'), queryFn: () => act<{ needs: Array<{ id: string; name: string }> }>('needs_of_response', { response_id: responseId }) }).data?.needs ?? [];
  if (!can('referral_out.create') && !can('referral_out.edit')) return null; const list = rows.data?.records ?? [];
  return (
    <span className="bl-row">
      {can('referral_out.create') && <Button onClick={() => setOpen('new')}>New referral</Button>}{can('referral_out.edit') && <Button onClick={() => setOpen('attach')}>Add to referral</Button>}
      {needs.length > 0 && <Link to={`/directory?member=${member.id}&needs=${needs.map((n) => n.id).join(',')}`}>Find resources: {needs.map((n) => n.name).join(', ')}</Link>}
      {open === 'new' && <NewReferralDrawer open member={member} from={{ screeningId: responseId, episodeId }} onClose={close} />}
      {open === 'attach' && <FormDialog<{ referral: string }> title="Add to referral" ok="Add to referral" onClose={close} onSave={async (v) => { await cPost(`/responses/${responseId}/attach-referral`, { referralId: v.referral }); message.success('Added to the referral'); onAttached?.(); }}>
        <Form.Item name="referral" label="Outgoing referral" rules={[required('Outgoing referral')]}><Select placeholder="Select" loading={rows.isLoading} notFoundContent="No open outgoing referrals" showSearch={searchBox(list.length)}
          options={list.map((x) => ({ value: String(x.id), label: [x.number, option('referral_out_service', String(x.service ?? ''))?.label, x.organization_name ?? x._labels?.organization_id].filter(Boolean).join(' · ') }))} /></Form.Item>
      </FormDialog>}
    </span>
  );
}
