// The payment page a pay link opens while the TEST processor is on. A real processor shows its own page instead.
// It shows the agency and the amount, never a name or a service, and asks for no card: it only records a test result.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Result, Skeleton, Space, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../../../lib/api';
import '../../../styles/calendar-public.css';

interface Pay { agency: string; amount: number; status: string; test: boolean }
const dollars = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function PayPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['public-pay', token], queryFn: () => api<Pay>(`/api/public/pay/${token}`), retry: false });
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (q.isPending) return <div className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></div>;
  if (q.error || !q.data) return <div className="calp-shell"><Result status="warning" title="This payment link is not valid" subTitle="Please call the office and we will help you." /></div>;
  const p = q.data; const now = status ?? p.status;
  const answer = async (outcome: 'approved' | 'declined') => { setBusy(outcome); setProblem(null); try { setStatus((await api<{ status: string }>(`/api/public/pay/${token}/test`, { json: { outcome } })).status); } catch (e) { setProblem(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(null); } };
  return (
    <div className="calp-shell">
      <Card className="calp-card calp-narrow">
        <Typography.Title level={3}>{p.agency}</Typography.Title>
        {p.test && <Alert type="warning" showIcon title="Test payment page" description="No money is taken and no card is asked for. This page stands in for the card processor’s own page." />}
        {now === 'pending' && (
          <>
            <Typography.Paragraph className="calp-lead">Payment of <strong>{dollars(p.amount)}</strong></Typography.Paragraph>
            {problem && <Alert type="error" showIcon title={problem} />}
            {p.test ? (
              <Space wrap>
                <Button type="primary" size="large" loading={busy === 'approved'} onClick={() => void answer('approved')}>Test: the payment is approved</Button>
                <Button size="large" loading={busy === 'declined'} onClick={() => void answer('declined')}>Test: the card is declined</Button>
              </Space>
            ) : <Alert type="info" showIcon title="Online payment is not set up yet" description="Please call the office to pay." />}
          </>
        )}
        {now === 'succeeded' && <Result status="success" title={`Thank you. We received ${dollars(p.amount)}.`} subTitle="You can close this page." />}
        {now === 'failed' && <Result status="error" title="The payment did not go through" subTitle="Nothing was taken. Please call the office, or ask for a new link." />}
        {now === 'expired' && <Result status="warning" title="This link has expired" subTitle="Please call the office and we will send a new one." />}
        {['refunded', 'partly_refunded'].includes(now) && <Result status="info" title="This payment was already made" subTitle="You can close this page." />}
      </Card>
    </div>
  );
}
