// Outgoing referrals on the member's record: the open ones first, then what is closed.
import { inCase, ListCase, useListCase } from '../../members/ListCase';
import { Button } from 'antd';
import { Link } from 'react-router';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { formatDate } from '../../../lib/format';
import { useRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { Section } from '../../../ui/Page';
import { LoadError, usePickLabel } from '../shared';
import { fromRecord, fromWork, useMemberReferrals, useWorklist } from './data';
import { NewReferralDrawer } from './NewReferral';
import { ReferralTable } from './ReferralViews';

export function MemberReferralsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta(); const chosen = useListCase(member?.id); const all = useMemberReferrals(member?.id); const work = useWorklist({ memberId: member?.id }); const [creating, setCreating] = useState(false); const label = usePickLabel(); const shared = useRecords('resource_share', { filters: [{ field: 'member_id', op: 'eq', value: member?.id }], sort: [{ field: 'shared_at', dir: 'desc' }], pageSize: 50 }, Boolean(member) && can('resource_share.view'));
  const rows = useMemo(() => { const by = new Map((work.data?.referrals ?? []).map((r) => [r.id, fromWork(r)])); return (all.data ?? []).filter((r) => inCase(chosen, r as { episode_id?: unknown })).map((r) => fromRecord(r, by.get(r.id))); }, [all.data, work.data, chosen]); if (!member) return null;
  const open = rows.filter((r) => !r.closed_on); const closed = rows.filter((r) => r.closed_on);
  return (
    <>
      <ListCase memberId={member.id} />
      <Section title="Outgoing referrals" count={open.length} extra={<span className="bl-row">{can('resource.view') && <Link to={`/directory?member=${member.id}`}>Find resources</Link>}{can('referral_out.create') && <Button onClick={() => setCreating(true)}>New referral</Button>}</span>}>
        {all.error ? <LoadError error={all.error} onRetry={() => void all.refetch()} /> : <ReferralTable rows={open} loading={all.isLoading} showMember={false} empty="No open referrals" />}
      </Section>
      {closed.length > 0 && <Section title="Closed" count={closed.length}><ReferralTable rows={closed} showMember={false} view="closed" empty="No closed referrals" /></Section>}
      {(shared.data?.total ?? 0) > 0 && <Section title="Shared resources" count={shared.data!.total}><DataTable<RecordRow> rowKey="id" dataSource={shared.data!.records} pagination={false} cards={['method', 'on']} opens={{ to: (s) => `/directory/shared/${s.id}` }} columns={[
        { title: 'Programs', key: 'names', render: (_, s) => <b>{String(s.summary ?? '')}</b> }, { title: 'Method', key: 'method', render: (_, s) => label('resource_share_method', s.method) }, { title: 'Date', key: 'on', render: (_, s) => formatDate(s.shared_at) }, { title: 'Shared by', key: 'by', render: (_, s) => s._labels?.shared_by ?? '' },
      ]} /></Section>}
      {creating && <NewReferralDrawer open onClose={() => setCreating(false)} member={{ id: member.id, name: String(member._name ?? '') }} />}
    </>
  );
}
