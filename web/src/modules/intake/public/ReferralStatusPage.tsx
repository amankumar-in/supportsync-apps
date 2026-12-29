// What a referrer sees from the link in the email: the reference, when it arrived and where it stands.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { useParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatPhone } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { LinkStopped } from '../../../ui/heading';
import { PublicFrame } from '../../calendar/public/PublicFrame';

interface View { agency: { name: string; phone: string | null; branding: Record<string, unknown> }; reference: string; received_at: string | null; status: string }

export function ReferralStatusPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['referral-status', token], retry: false, queryFn: () => api<View>(`/api/public/referral-status/${token}`) });
  if (q.isLoading) return <PublicFrame agency={{ name: '' }} sheet="narrow"><Skeleton active /></PublicFrame>;
  if (!q.data) return <PublicFrame agency={{ name: '' }} sheet="narrow"><LinkStopped title="This link no longer works" why="Ask the agency for a new one." /></PublicFrame>;
  const d = q.data;
  return (
    <PublicFrame agency={d.agency} sheet="narrow">
      <div className="calb-intro"><h1>Your referral</h1></div>
      <ul className="calp-facts l-list">
        <li><Icon name="ok" size={20} /><span><strong>{d.status}</strong><small>Status</small></span></li>
        <li><Icon name="documents" size={20} /><span><strong>{d.reference}</strong><small>Referral number</small></span></li>
        <li><Icon name="calendar" size={20} /><span><strong>{d.received_at ? formatDate(d.received_at) : 'Not recorded'}</strong><small>Date received</small></span></li>
      </ul>
      {d.agency.phone && <p className="ss-gap-top l-quiet">Questions? Call {formatPhone(d.agency.phone)}.</p>}
    </PublicFrame>
  );
}
