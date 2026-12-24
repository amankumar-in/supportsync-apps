// What a referrer sees from the link in the email: the reference, when it arrived and where it stands.
import { useQuery } from '@tanstack/react-query';
import { Skeleton, Typography } from 'antd';
import { useParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatPhone } from '../../../lib/format';
import { Facts } from '../../../ui/Page';
import { PublicFrame } from '../../calendar/public/PublicFrame';

interface View { agency: { name: string; phone: string | null; branding: Record<string, unknown> }; reference: string; received_at: string | null; status: string }

export function ReferralStatusPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['referral-status', token], retry: false, queryFn: () => api<View>(`/api/public/referral-status/${token}`) });
  if (q.isLoading) return <PublicFrame agency={{ name: '' }}><Skeleton active /></PublicFrame>;
  if (!q.data) return <PublicFrame agency={{ name: '' }}><Typography.Title level={3}>This link no longer works</Typography.Title><Typography.Paragraph>Ask the agency for a new one.</Typography.Paragraph></PublicFrame>;
  const d = q.data;
  return (
    <PublicFrame agency={d.agency}>
      <Typography.Title level={3}>{d.status}</Typography.Title>
      <Facts items={[['Referral number', d.reference], ['Date received', d.received_at ? formatDate(d.received_at) : 'Not recorded']]} />
      {d.agency.phone && <Typography.Paragraph type="secondary">Questions? Call {formatPhone(d.agency.phone)}.</Typography.Paragraph>}
    </PublicFrame>
  );
}
