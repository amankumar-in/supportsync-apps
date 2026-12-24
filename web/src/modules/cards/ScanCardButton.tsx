import { IdcardOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useMemberCards } from './data';
import { ScanCard, type CardResult } from './ScanCard';

/** Scan card on a member (insurance or ID), or on the member list, where the card finds or starts the member. */
export function ScanCardButton({ kind, memberId, coverageId, size, onSaved }: { kind: 'insurance' | 'id'; memberId?: string; coverageId?: string; size?: 'small'; onSaved?: (r: CardResult) => void }) {
  const { can } = useMeta();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const mine = useMemberCards(memberId, open);
  const allowed = kind === 'insurance' ? can('coverage.create') || can('coverage.edit') : memberId ? can('member.edit') : can('member.create') || can('member.edit');
  if (!allowed) return null;
  return (
    <>
      <Button size={size} icon={<IdcardOutlined />} onClick={() => setOpen(true)}>{kind === 'insurance' ? 'Scan insurance card' : memberId && kind === 'id' ? 'Scan ID card' : 'Scan insurance or ID card'}</Button>
      {open && (!memberId || !mine.isLoading) && <ScanCard kind={kind} memberId={memberId} coverageId={coverageId} first={mine.data?.capture ?? null} onClose={() => setOpen(false)} onSaved={(r) => { setOpen(false); if (onSaved) onSaved(r); else if (!memberId) navigate(`/o/member/${r.memberId}${r.coverageId ? '?tab=eligibility' : ''}`); }} />}
    </>
  );
}
