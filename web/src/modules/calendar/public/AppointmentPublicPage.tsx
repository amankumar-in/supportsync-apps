// A member's own appointment link (from a reminder text or email): see the time, confirm, cancel, or
// move it when the agency allows. No sign-in, and no details beyond what the member needs.
import { CalendarOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ConfigProvider, Input, Modal, Result, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../../../config';
import { api, ApiError } from '../../../lib/api';
import { useDark } from '../../../lib/appearance';
import { buildTheme } from '../../../theme';
import { browserZone, dayOf, longDate, zoneName } from '../time';
import { slotWords } from '../../../platform/slot-words';
import { SlotPicker, type Slot } from '../../../platform/SlotPicker';
import { PublicFrame } from './PublicFrame';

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
  const tz = browserZone(); const dark = useDark();
  const a = data ?? q.data;
  const [to, setTo] = useState<Slot | null>(null);
  if (q.isPending) return <div className="calb"><Skeleton active /></div>;
  if (q.error || !a) return <div className="calb"><Result status="warning" title="This link is not available" subTitle="It may have expired. Please call the agency." /></div>;
  const act = async (path: string, body?: unknown) => { setBusy(true); setProblem(null); try { setData(await api<Appt>(`${base}/${path}`, { json: body ?? {} })); return true; } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.'); return false; } finally { setBusy(false); } };
  const cancelled = a.status.startsWith('cancelled');
  const { time } = slotWords(a, tz, 'en', '12h'); const day = longDate(dayOf(a.start, tz));
  const how = a.location_type === 'telehealth' ? 'Video visit' : a.location_type === 'phone' ? 'Phone call' : null;
  return (
    <ConfigProvider theme={buildTheme(a.agency.branding?.primaryColor ?? undefined, dark, false)}>
      <PublicFrame agency={a.agency} tools={<span className="calb-zone-text">{zoneName(tz)}</span>}>
        {moving ? (
          <>
            {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
            <SlotPicker queryKey={['public-appt-slots', token]} tz={tz} picked={to} onPick={setTo} disabled={busy} load={async (from, until) => (await api<{ slots: Slot[] }>(`${base}/slots?from=${from}&to=${until}`)).slots}
              header={<div className="calb-intro"><h1>Change your appointment</h1><p className="calb-when"><span>Current time</span><strong>{time}</strong><span>{day}</span></p></div>}
              action={<><Button size="large" disabled={busy} onClick={() => { setMoving(false); setProblem(null); }}>Keep current time</Button><Button type="primary" size="large" disabled={!to} loading={busy} onClick={() => void act('reschedule', { start: to!.start }).then((ok) => { if (ok) setMoving(false); else setTo(null); })}>Change time</Button></>} />
          </>
        ) : (
        <div className="calb-intro">
          <h1>Your appointment</h1>
          <p className="calb-when"><strong>{time}</strong><span>{day}</span>{how && <span>{how}</span>}</p>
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
        </div>
        )}
        <Modal open={cancelOpen} title="Cancel this appointment?" okText="Cancel appointment" okButtonProps={{ danger: true, loading: busy }} cancelText="Keep appointment" onCancel={() => setCancelOpen(false)} onOk={() => { void act('cancel', { reason: reason || undefined }).then(() => setCancelOpen(false)); }}>
          <Typography.Paragraph type="secondary">Cancelling less than {a.late_cancel_hours} hours before may count as a late cancellation.</Typography.Paragraph>
          <Input.TextArea placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoSize={{ minRows: 2, maxRows: 4 }} aria-label="Reason" />
        </Modal>
      </PublicFrame>
    </ConfigProvider>
  );
}
