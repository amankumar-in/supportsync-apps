// The clock in the header, on every page. Follows BambooHR's My time: one button to clock in, the running time while working, a
// meal period, and clock out, with an optional location and comment. The server's clock decides the time.
import { ClockCircleOutlined, CoffeeOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Popover } from 'antd';
import { TimePicker } from '../../platform/pickers';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatClock, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput } from '../../platform/FieldInput';
import { errorText } from '../workforce/people/helpers';
import { addDay, at, hm, type ClockState } from './types';
import { SIGNED_IN } from '../../lib/activity';
import '../../styles/time.css';

type Running = Extract<ClockState, { on: true }>;
export function ClockButton({ mobile }: { mobile: boolean }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false); const [tick, setTick] = useState(() => Date.now()); const [busy, setBusy] = useState(false); const [place, setPlace] = useState<string | null | undefined>(undefined); const [comment, setComment] = useState('');
  const q = useQuery({ queryKey: ['time', 'clock'], queryFn: () => api<ClockState>('/api/time/clock'), refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });
  const [ask, setAsk] = useState(() => sessionStorage.getItem(SIGNED_IN) === 'yes');
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 15_000); return () => clearInterval(t); }, []);
  if (!q.data?.on) return null;
  const c: Running = q.data; const minutes = Math.max(0, (c.worked_ms + (c.state === 'work' && c.since ? Math.max(tick, q.dataUpdatedAt) - Date.parse(c.since) : 0)) / 60_000);
  const seen = () => { sessionStorage.removeItem(SIGNED_IN); setAsk(false); };
  const punch = async (action: 'in' | 'meal_start' | 'meal_end' | 'out', done: string) => {
    setBusy(true);
    try { await api('/api/time/clock', { json: { action, place: place === undefined ? c.place : place, comment: comment.trim() || undefined } }); setComment(''); setPlace(undefined); setOpen(false); seen(); void message.success(done); } catch (e) { void message.error(errorText(e)); void q.refetch(); } finally { setBusy(false); }
  };
  const label = c.state === 'out' ? 'Clock in' : c.state === 'meal' ? 'Meal period' : hm(minutes);
  const late = c.meal_due && Date.parse(c.meal_due.by) - tick < 30 * 60_000;
  const panel = (
    <div className="tm-clock">
      <div className="tm-clock-now"><strong>{hm(minutes)}</strong><span>{c.state === 'out' ? 'Worked today' : c.state === 'meal' ? `Meal period since ${formatClock(c.since)}` : `Working since ${formatClock(c.since)}`}</span></div>
      {c.state === 'work' && c.meal_due && <Alert type={late ? 'warning' : 'info'} showIcon icon={<CoffeeOutlined />} title={`Start ${c.meal_due.meal === 2 ? 'a second' : 'your'} meal period by ${formatClock(c.meal_due.by)}`} />}
      <label className="tm-field"><span>Work location</span><PicklistInput picklist="time_place" value={(place === undefined ? c.place : place) ?? undefined} onChange={(v) => setPlace((v as string | undefined) ?? null)} /></label>
      <label className="tm-field"><span>Comment (optional)</span><Input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} /></label>
      <div className="tm-clock-actions">
        {c.state === 'out' && <Button type="primary" block loading={busy} onClick={() => void punch('in', 'Clocked in')}>Clock in</Button>}
        {c.state === 'work' && <><Button block disabled={busy} onClick={() => void punch('meal_start', 'Meal period started')}>Start meal period</Button><Button type="primary" block loading={busy} onClick={() => void punch('out', 'Clocked out')}>Clock out</Button></>}
        {c.state === 'meal' && <><Button block disabled={busy} onClick={() => void punch('out', 'Clocked out')}>Clock out</Button><Button type="primary" block loading={busy} onClick={() => void punch('meal_end', 'Meal period ended')}>End meal period</Button></>}
      </div>
      <Link to="/workforce/time" onClick={() => setOpen(false)}>My time card</Link>
    </div>
  );
  return (
    <>
      <Popover trigger="click" placement="bottomRight" open={open && !c.stale} onOpenChange={setOpen} content={panel}>
        <Button type="text" className={c.state === 'out' ? undefined : 'tm-running'} icon={c.state === 'meal' ? <CoffeeOutlined /> : <ClockCircleOutlined />} aria-label={c.state === 'out' ? 'Clock in' : `Time clock: ${label}`}>{!mobile && <span className={c.state === 'out' ? 'fr-tool-word' : undefined}>{label}</span>}</Button>
      </Popover>
      {c.stale ? <MissingClockOut clock={c} /> : c.prompt && c.state === 'out' && c.worked_ms === 0 && ask && (
        <Modal open title="Clock in?" okText="Clock in" cancelText="Not now" confirmLoading={busy} onCancel={seen} onOk={() => void punch('in', 'Clocked in')}>
          <label className="tm-field"><span>Work location</span><PicklistInput picklist="time_place" value={(place === undefined ? c.place : place) ?? undefined} onChange={(v) => setPlace((v as string | undefined) ?? null)} /></label>
        </Modal>
      )}
    </>
  );
}

/** A shift nobody ended. The person says when it did; it is marked as entered by hand on their time card. */
function MissingClockOut({ clock }: { clock: Running }) {
  const { meta } = useMeta(); const { message } = App.useApp(); const [later, setLater] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const tz = meta.agency.timezone;
  const save = async (v: { end: { format: (f: string) => string }; reason: string }) => {
    setBusy(true); setProblem(null); let end = at(clock.day, v.end.format('HH:mm'), tz); if (end <= clock.since!) end = at(addDay(clock.day), v.end.format('HH:mm'), tz);
    try { await api('/api/time/clock/finish', { json: { end_at: end, reason: v.reason } }); void message.success('Clock-out saved'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={!later} title="Your clock-out is missing" okText="Save" cancelText="Later" confirmLoading={busy} onCancel={() => setLater(true)} onOk={() => form.submit()} destroyOnHidden>
      <p>You clocked in on {formatDate(clock.day)} at {formatClock(clock.since)}. Enter when your shift ended.</p>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as never)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="end" label="End time" rules={[{ required: true, message: 'End time is required.' }]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
