// Referrals out on the member chart: open ones first with what is overdue, then finished ones.
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { LoadError } from '../shared';
import { fromRecord, fromWork, useMemberReferrals, useWorklist } from './data';
import { NewReferralDrawer } from './NewReferral';
import { ReferralDrawer } from './ReferralDetail';
import { ReferralTable } from './ReferralViews';

export function MemberReferralsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta();
  const all = useMemberReferrals(member?.id);
  const worklist = useWorklist({ memberId: member?.id });
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const rows = useMemo(() => {
    const work = new Map((worklist.data?.referrals ?? []).map((r) => [r.id, fromWork(r)]));
    return (all.data ?? []).map((r) => fromRecord(r, work.get(r.id))).sort((a, b) => Number(b.open) - Number(a.open));
  }, [all.data, worklist.data]);
  if (!member) return null;
  const overdue = rows.filter((r) => r.follow_up_overdue).length;
  const open = rows.filter((r) => r.open).length;
  return (
    <div className="cl-stack">
      <div className="cl-row-between">
        <Typography.Text type="secondary">{rows.length ? `${open} open, ${rows.length - open} finished.` : 'Referrals this agency made to other services for this member.'}</Typography.Text>
        {can('referral_out.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New referral out</Button>}
      </div>
      {overdue > 0 && <Alert type="warning" showIcon title={overdue === 1 ? 'One follow-up is overdue' : `${overdue} follow-ups are overdue`} description="Open the referral to log what you found out, or record the outcome." />}
      {all.error ? <LoadError error={all.error} onRetry={() => void all.refetch()} /> : (
        <ReferralTable rows={rows} loading={all.isLoading} onOpen={setOpenId} showMember={false} staleDays={worklist.data?.staleDays} empty="No referrals out for this member yet." />
      )}
      <ReferralDrawer id={openId} onClose={() => setOpenId(null)} onOpenOther={setOpenId} />
      <NewReferralDrawer open={creating} onClose={() => setCreating(false)} member={{ id: member.id, name: String(member._name ?? '') }} onCreated={(r) => setOpenId(r.id)} />
    </div>
  );
}
