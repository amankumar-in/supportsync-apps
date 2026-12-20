// A waitlist offer: an earlier time was found for a member. The first person to accept gets it.
import { CalendarOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, ConfigProvider, Result, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { browserZone, clock, dayOf, longDate, minuteOf, zoneCity } from '../time';
import '../../../styles/calendar-public.css';

interface Offer { agency: { name: string; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; start: string; end: string; time_zone: string; status: 'offered' | 'accepted' | 'filled' | 'expired' }

export function OfferPublicPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['public-offer', token], queryFn: () => api<Offer>(`/api/public/offer/${token}`), retry: false });
  const [data, setData] = useState<Offer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tz = browserZone();
  const o = data ?? q.data;
  if (q.isPending) return <div className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></div>;
  if (q.error || !o) return <div className="calp-shell"><Result status="warning" title="This offer is not available" subTitle="It may have expired. Please call the agency." /></div>;
  const when = `${longDate(dayOf(o.start, tz))}, ${clock(minuteOf(o.start, tz), '12h')} – ${clock(minuteOf(o.end, tz), '12h')}`;
  const accept = async () => { setBusy(true); setProblem(null); try { setData(await api<Offer>(`/api/public/offer/${token}/accept`, { json: {} })); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); } };
  return (
    <ConfigProvider theme={buildTheme(o.agency.branding?.primaryColor ?? undefined, false, false)}>
      <div className="calp-shell">
        <Card className="calp-card calp-narrow">
          {o.status === 'accepted' ? <Result status="success" title="It's yours" subTitle={`${when} (${zoneCity(tz)} time). A confirmation is on its way.`} />
            : o.status === 'filled' ? <Result status="info" title="Someone else took this time" subTitle="You are still on the waiting list, and we will let you know about the next opening." />
            : o.status === 'expired' ? <Result status="warning" title="This offer has expired" subTitle="You are still on the waiting list." />
            : (
              <>
                <Typography.Text type="secondary">{o.agency.name}</Typography.Text>
                <Typography.Title level={3} className="calp-title">An earlier time is open</Typography.Title>
                <Typography.Paragraph className="calp-when"><CalendarOutlined /> {when}</Typography.Paragraph>
                <Typography.Text type="secondary">{zoneCity(tz)} time. The first person to accept gets it.</Typography.Text>
                {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
                <Button type="primary" size="large" block className="ss-gap-top" loading={busy} onClick={() => void accept()}>Take this time</Button>
              </>
            )}
        </Card>
      </div>
    </ConfigProvider>
  );
}
