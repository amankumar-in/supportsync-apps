// Outgoing referrals on the member's record: the open ones first, then what is closed.
import { Button } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { Section } from '../../../ui/Page';
import { LoadError } from '../shared';
import { fromRecord, fromWork, useMemberReferrals, useWorklist } from './data';
import { NewReferralDrawer } from './NewReferral';
import { ReferralTable } from './ReferralViews';

export function MemberReferralsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta(); const all = useMemberReferrals(member?.id); const work = useWorklist({ memberId: member?.id }); const [creating, setCreating] = useState(false);
  const rows = useMemo(() => { const by = new Map((work.data?.referrals ?? []).map((r) => [r.id, fromWork(r)])); return (all.data ?? []).map((r) => fromRecord(r, by.get(r.id))); }, [all.data, work.data]); if (!member) return null;
  const open = rows.filter((r) => !r.closed_on); const closed = rows.filter((r) => r.closed_on);
  return (
    <>
      <Section title="Outgoing referrals" count={open.length} extra={can('referral_out.create') && <Button onClick={() => setCreating(true)}>New referral</Button>}>
        {all.error ? <LoadError error={all.error} onRetry={() => void all.refetch()} /> : <ReferralTable rows={open} loading={all.isLoading} showMember={false} empty="No open referrals" />}
      </Section>
      {closed.length > 0 && <Section title="Closed" count={closed.length}><ReferralTable rows={closed} showMember={false} view="closed" empty="No closed referrals" /></Section>}
      {creating && <NewReferralDrawer open onClose={() => setCreating(false)} member={{ id: member.id, name: String(member._name ?? '') }} />}
    </>
  );
}
