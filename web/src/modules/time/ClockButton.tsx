// The clock in the header, for the people the agency chose and nobody else: one button that clocks in, or out. The server's clock decides the time.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Checkbox, Button, Form, Input, Modal } from 'antd';
import { TimePicker } from '../../platform/pickers';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatClock, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { errorText } from '../workforce/people/helpers';
import { addDay, at, hm, type ClockState } from './types';
import '../../styles/time.css';

type Running = Extract<ClockState, { on: true }>;
export function ClockButton({ narrow }: { narrow?: boolean }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [tick, setTick] = useState(() => Date.now()); const [busy, setBusy] = useState(false); const [ending, setEnding] = useState(false);
  const q = useQuery({ queryKey: ['time', 'clock'], queryFn: () => api<ClockState>('/api/time/clock'), refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 15_000); return () => clearInterval(t); }, []);
  if (!q.data?.on) return null;
  const c: Running = q.data; const working = c.state !== 'out'; const minutes = Math.max(0, (c.worked_ms + (working && c.since ? Math.max(tick, q.dataUpdatedAt) - Date.parse(c.since) : 0)) / 60_000);
  const punch = async () => {
    if (c.stale) { setEnding(true); return; }
    // Ending the shift goes to the time card and to pay: it is asked once. Clocking in again continues the same day.
    if (working && !(await new Promise<boolean>((yes) => { modal.confirm({ title: 'Clock out?', content: `${hm(minutes)} worked today${c.since ? `, working since ${formatClock(c.since)}` : ''}.`, okText: 'Clock out', cancelText: 'Keep working', onOk: () => yes(true), onCancel: () => yes(false) }); }))) return;
    setBusy(true);
    try { await api('/api/time/clock', { json: { action: working ? 'out' : 'in' } }); void message.success(working ? `Clocked out, ${hm(minutes)} today` : 'Clocked in'); await client.invalidateQueries({ queryKey: ['time'] }); } catch (e) { void message.error(errorText(e)); void q.refetch(); } finally { setBusy(false); }
  };
  return (
    <>
      <Button className={working ? 'tm-running' : undefined} loading={busy} icon={<Icon name="clock" />} aria-label={narrow ? (working ? 'Clock out' : 'Clock in') : undefined} onClick={() => void punch()} title={working && c.since ? `Working since ${formatClock(c.since)}` : undefined}>{narrow ? (working && !c.stale && `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`) : working ? 'Clock out' : 'Clock in'}{working && !c.stale && !narrow && minutes >= 1 && <span className="tm-worked">{hm(minutes)}</span>}</Button>
      {ending && <MissingClockOut clock={c} onClose={() => setEnding(false)} />}
    </>
  );
}

/** A shift nobody ended. Pressing Clock out asks when it did; that is marked as entered by hand on the time card. */
function MissingClockOut({ clock, onClose }: { clock: Running; onClose: () => void }) {
  const { meta } = useMeta(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const tz = meta.agency.timezone;
  const picked = Form.useWatch('end', form) as { format: (f: string) => string } | undefined; const night = Form.useWatch('night', form) as boolean | undefined;
  const before = Boolean(picked && at(clock.day, picked.format('HH:mm'), tz) <= clock.since!);
  const ended = picked && (!before || night) ? at(before ? addDay(clock.day) : clock.day, picked.format('HH:mm'), tz) : null;
  const save = async (v: { end: { format: (f: string) => string }; reason: string }) => {
    // An end before the clock-in is a mistake until the person says it was the next day.
    if (!ended) { form.setFields([{ name: 'end', errors: ['That is before you clocked in.'] }]); return; }
    const end = ended;
    const send = async (longOk: boolean): Promise<void> => {
      setBusy(true); setProblem(null);
      try { await api('/api/time/clock/finish', { json: { end_at: end, reason: v.reason, ...(longOk ? { long_ok: true } : {}) } }); void message.success('Clock-out saved'); onClose(); }
      catch (e) {
        // Longer than the agency's longest shift: the same question as on the time card.
        if (e instanceof ApiError && e.code === 'long_shift') modal.confirm({ title: `${hm((Date.parse(end) - Date.parse(clock.since!)) / 60_000)} in one shift?`, content: e.message.replace('Check the start and the end.', 'Check the end time.'), okText: 'The hours are right', cancelText: 'Change the end time', onOk: () => void send(true) });
        else setProblem(errorText(e));
      } finally { setBusy(false); }
    };
    await send(false);
  };
  return (
    <Modal open title="Clock out" okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <p>You clocked in on {formatDate(clock.day)} at {formatClock(clock.since)}. Enter when your shift ended.</p>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as never)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="end" label="End time" extra={ended ? `${hm((Date.parse(ended) - Date.parse(clock.since!)) / 60_000)} since you clocked in` : undefined} rules={[{ required: true, message: 'End time is required.' }]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
        {before && <Form.Item name="night" valuePropName="checked"><Checkbox>Ended the next day, {formatDate(addDay(clock.day))}</Checkbox></Form.Item>}
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
