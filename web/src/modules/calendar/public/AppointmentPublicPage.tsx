// A member's own appointment link (from a reminder text or email): see the time, confirm, cancel, or
// move it when the agency allows. No sign-in, and no details beyond what the member needs.
import { CalendarOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, ConfigProvider, Input, Modal, Result, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { api, ApiError } from '../../../lib/api';
import { buildTheme } from '../../../theme';
import { browserZone, clock, dayOf, longDate, minuteOf, shortDate, zoneCity } from '../time';
import { SlotPicker, type Slot } from '../../../platform/SlotPicker';
import '../../../styles/calendar-public.css';

interface Appt { agency: { name: string; phone: string | null; branding?: { primaryColor?: string | null; logoUrl?: string | null } | null }; status: string; start: string; end: string; time_zone: string; location_type: string | null; confirmed: boolean; can_confirm: boolean; can_cancel: boolean; can_reschedule: boolean; late_cancel_hours: number }

export function AppointmentPublicPage() {
  const { token } = useParams();
  const base = `/api/public/appointment/${token}`;
  const q = useQuery({ queryKey: ['public-appt', token], queryFn: () => api<Appt>(base), retry: false });
  const [data, setData] = useState<Appt | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const tz = browserZone();
  const a = data ?? q.data;
  const [to, setTo] = useState<Slot | null>(null);
  if (q.isPending) return <div className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></div>;
  if (q.error || !a) return <div className="calp-shell"><Result status="warning" title="This link is not available" subTitle="It may have expired. Please call the agency." /></div>;
  const act = async (path: string, body?: unknown) => { setBusy(true); setProblem(null); try { setData(await api<Appt>(`${base}/${path}`, { json: body ?? {} })); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); } };
  const cancelled = a.status.startsWith('cancelled');
  const when = `${longDate(dayOf(a.start, tz))}, ${clock(minuteOf(a.start, tz), '12h')} – ${clock(minuteOf(a.end, tz), '12h')}`;
  return (
    <ConfigProvider theme={buildTheme(a.agency.branding?.primaryColor ?? undefined, false, false)}>
      <div className="calp-shell">
        <Card className={moving ? 'calp-card calp-wide' : 'calp-card calp-narrow'}>
          {a.agency.branding?.logoUrl && <img src={a.agency.branding.logoUrl} alt="" className="calp-logo" />}
          <Typography.Text type="secondary">{a.agency.name}</Typography.Text>
          <Typography.Title level={3} className="calp-title">Your appointment</Typography.Title>
          <Typography.Paragraph className="calp-when"><CalendarOutlined /> {when}</Typography.Paragraph>
          <Typography.Text type="secondary">{zoneCity(tz)} time{a.location_type === 'telehealth' ? ' · Video visit' : a.location_type === 'phone' ? ' · Phone call' : ''}</Typography.Text>
          <div className="ss-gap-top">{cancelled ? <Tag color="red">Cancelled</Tag> : a.confirmed ? <Tag color="green" icon={<CheckCircleOutlined />}>Confirmed</Tag> : <Tag>Not confirmed</Tag>}</div>
          {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" />}
          {!cancelled && (
            <Space wrap className="calp-actions">
              {a.can_confirm && !a.confirmed && <Button type="primary" size="large" loading={busy} onClick={() => void act('confirm')}>I'll be there</Button>}
              {a.can_reschedule && <Button size="large" onClick={() => { setMoving(true); setTo(null); }}>Change time</Button>}
              {a.can_cancel && <Button size="large" danger onClick={() => setCancelOpen(true)}>Cancel appointment</Button>}
              <Button size="large" href={`${API_URL}${base}/ics`} icon={<CalendarOutlined />}>Add to my calendar</Button>
            </Space>
          )}
          {!a.can_cancel && !cancelled && <Typography.Paragraph type="secondary" className="calp-note">To change this appointment, please call {a.agency.phone ? <a href={`tel:${a.agency.phone}`}>{a.agency.phone}</a> : 'the agency'}.</Typography.Paragraph>}
          {moving && (
            <div className="calp-move">
              <Typography.Text strong>Select a new time</Typography.Text>
              <SlotPicker queryKey={['public-appt-slots', token]} tz={tz} picked={to?.start ?? null} onPick={setTo} disabled={busy} load={async (from, until) => (await api<{ slots: Slot[] }>(`${base}/slots?from=${from}&to=${until}`)).slots} />
              <Space wrap>
                <Button type="primary" size="large" disabled={!to} loading={busy} onClick={() => { void act('reschedule', { start: to!.start }).then(() => setMoving(false)); }}>{to ? `Change to ${shortDate(dayOf(to.start, tz))}, ${clock(minuteOf(to.start, tz), '12h')}` : 'Change time'}</Button>
                <Button size="large" disabled={busy} onClick={() => setMoving(false)}>Keep current time</Button>
              </Space>
            </div>
          )}
        </Card>
        <Modal open={cancelOpen} title="Cancel this appointment?" okText="Cancel appointment" okButtonProps={{ danger: true, loading: busy }} cancelText="Keep appointment" onCancel={() => setCancelOpen(false)} onOk={() => { void act('cancel', { reason: reason || undefined }).then(() => setCancelOpen(false)); }}>
          <Typography.Paragraph type="secondary">Cancelling less than {a.late_cancel_hours} hours before may count as a late cancellation.</Typography.Paragraph>
          <Input.TextArea placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} aria-label="Reason" />
        </Modal>
      </div>
    </ConfigProvider>
  );
}
