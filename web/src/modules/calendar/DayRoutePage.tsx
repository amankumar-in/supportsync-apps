// Day route: one person's in-person visits for a day, in order, with the drive between them. Precedent: the stop list in
// field service apps such as Salesforce Field Service. Maps outside the product open only when the agency allows it.
import { CarOutlined, EnvironmentOutlined, LeftOutlined, PrinterOutlined, RightOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Select, Skeleton, Space, Tag, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { ShowAddress } from '../members/ConfidentialAddress';
import { errorText, fetchEvent, useCalContext } from './api';
import { CalHost, useCalHost } from './host';
import { usePrintRecord } from './print';
import { CalPage, DayPicker, StatusTag } from './shared';
import { addDays, durationText, isDay, longDate, timeOf, timeRange, today as todayIn } from './time';

interface Stop {
  member_id: string | null;
  instance_id: string; start_at: string; end_at: string; title: string; status: string; own_status: string | null; agency_status: string | null; member_name: string | null; location_type: string; address: string | null; address_note: 'none' | 'confidential' | null; location_notes: string | null;
  gap_minutes: number | null; drive_minutes: number | null; drive_miles: number | null; drive_source: 'map' | 'entered' | null; short_by: number | null;
}
interface Route { map_connected: boolean; map_links: boolean; problem: string | null; stops: Stop[]; unplaced: Array<{ instance_id: string; start_at: string; title: string; member_name: string | null }> }

export function DayRoutePage() { return <CalHost><DayRoute /></CalHost>; }

function DayRoute() {
  const { tz, format, boot } = useCalContext();
  const { option, can } = useMeta(); const [show, setShow] = useState<string | null>(null);
  const { message } = App.useApp();
  const host = useCalHost();
  const [params, setParams] = useSearchParams();
  const today = todayIn(tz);
  const asked = params.get('date'); const date = isDay(asked) ? asked! : today;
  const me = boot?.me.id ?? ''; const staff = params.get('staff') ?? me;
  usePrintRecord('day_sheet', date);
  const set = (patch: Record<string, string>) => setParams({ date, ...(staff !== me ? { staff } : {}), ...patch }, { replace: true });
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'day-route', date, staff], queryFn: () => act<Route>('show_day_route', { date, staff_id: staff }), enabled: Boolean(staff) });
  const open = async (s: { instance_id: string }) => { try { host.showEvent((await fetchEvent(s.instance_id)).event); } catch (e) { void message.error(errorText(e)); } };
  const stops = data?.stops ?? []; const places = stops.map((s) => s.address).filter((a): a is string => Boolean(a));
  const drive = stops.reduce((n, s) => n + (s.drive_minutes ?? 0), 0); const miles = stops.reduce((n, s) => n + (s.drive_miles ?? 0), 0);
  // Google Maps takes an address list in the link, so it is offered only when the agency turned map links on.
  const directions = (to: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}&travelmode=driving`;
  const whole = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(places.at(-1) ?? '')}&waypoints=${encodeURIComponent(places.slice(0, -1).join('|'))}&travelmode=driving`;
  return (
    <CalPage title="Day route" subtitle={longDate(date)} view="route" date={date} extra={<>
      <Space.Compact>
        <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => set({ date: addDays(date, -1) })} />
        <Button onClick={() => set({ date: today })} disabled={date === today}>Today</Button>
        <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => set({ date: addDays(date, 1) })} />
      </Space.Compact>
      <DayPicker ariaLabel="Day" value={date} onChange={(d) => d && set({ date: d })} />
      {can('calendar_event.view') && <Select aria-label="Staff" className="calf-staff-select" showSearch={{ optionFilterProp: 'label' }} value={staff} onChange={(v) => setParams({ date, ...(v !== me ? { staff: v } : {}) }, { replace: true })} options={(boot?.staff ?? []).map((s) => ({ value: s.id, label: s.id === me ? `${s.name} (me)` : s.name }))} />}
      {can('feature.print') && <Button icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>}
      {data?.map_links && places.length > 1 && places.length <= 10 && <Button icon={<EnvironmentOutlined />} href={whole} target="_blank" rel="noopener noreferrer">Directions</Button>}
    </>}>
      {(data?.unplaced.length ?? 0) > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(data!.unplaced.length, 'appointment')} without a location`} description={data!.unplaced.map((u) => <div key={u.instance_id}>{timeOf(u.start_at, tz, format)} · <Button type="link" size="small" onClick={() => void open(u)}>{u.member_name ?? u.title}</Button></div>)} />}
      {error ? <Alert type="error" showIcon title="Could not load the route" description={errorText(error)} action={<Button onClick={() => void refetch()}>Retry</Button>} /> : isPending ? <Skeleton active paragraph={{ rows: 8 }} /> : !stops.length ? <Empty description={`No in-person visits on ${longDate(date)}`} /> : (
        <>
          {data!.problem && <Alert type="warning" showIcon className="ss-gap-bottom" title={data!.problem} />}
          <Typography.Paragraph type="secondary">{[`${stops.length} ${stops.length === 1 ? 'visit' : 'visits'}`, drive > 0 && `${durationText(drive)} driving`, miles > 0 && `${Math.round(miles * 10) / 10} miles`, !data!.map_connected && 'Map service: Not connected'].filter(Boolean).join(' · ')}</Typography.Paragraph>
          <Timeline className="cal-route" items={stops.map((s, i) => ({
            key: s.instance_id, color: s.short_by ? 'orange' : 'blue',
            content: (
              <>
                {i > 0 && <div className="cal-route-leg"><CarOutlined aria-hidden /> {s.drive_minutes !== null ? `${durationText(s.drive_minutes)} drive${s.drive_miles !== null ? `, ${s.drive_miles} miles` : ' (entered)'}` : 'Drive time not known'} · {(s.gap_minutes ?? 0) >= 0 ? `${durationText(s.gap_minutes ?? 0)} between visits` : 'Visits overlap'}{s.short_by ? <Tag color="orange" icon={<WarningOutlined />} className="cal-inline-tag">{s.short_by} min short</Tag> : null}</div>}
                <div className="cal-route-stop">
                  <div>
                    <Typography.Text strong>{timeRange(s.start_at, s.end_at, tz, format)}</Typography.Text> ·{' '}
                    <button type="button" className="calf-linklike" onClick={() => void open(s)}><strong>{s.member_name ?? s.title}</strong></button> <StatusTag status={s.status} own={s.agency_status} />
                    <div>{s.address ?? <Typography.Text type="secondary">{s.address_note === 'confidential' ? 'Address is confidential' : 'No address'}</Typography.Text>}{s.address_note === 'confidential' && s.member_id && can('address.reveal') && <> <button type="button" className="calf-linklike" onClick={() => setShow(s.member_id)}>Show address</button></>}</div>
                    <Typography.Text type="secondary">{[option('event_location_type', s.location_type)?.label, s.title !== s.member_name ? s.title : null, s.location_notes].filter(Boolean).join(' · ')}</Typography.Text>
                  </div>
                  {data!.map_links && s.address && <Button size="small" icon={<EnvironmentOutlined />} href={directions(s.address)} target="_blank" rel="noopener noreferrer">Directions</Button>}
                </div>
              </>
            ),
          }))} />
        </>
      )}
      {show && <ShowAddress memberId={show} onClose={() => setShow(null)} />}
    </CalPage>
  );
}
