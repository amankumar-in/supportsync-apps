// A field worker's safety check-in on a visit: start with the minutes expected, check out when done.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, InputNumber, Modal, Select, Space } from 'antd';
import { act } from '../../lib/act';
import { formatClock } from '../../lib/format';
import { useMeta } from '../../lib/meta';

interface View { started_at: string | null; expected_end: string | null; ended_at: string | null; alerted_at: string | null; mine: boolean; supervisor_id: string | null }

/** Whether a check-in is running is read here too, so that the panel offers to start one only when none is. */
export const useSafetyCheckIn = (eventId: string | null) => useQuery({ queryKey: ['safety-checkin', eventId], enabled: Boolean(eventId), queryFn: () => act<View>('get_safety_checkin', { event_id: eventId }) });

export function SafetyCheckIn({ eventId, open, onClose }: { eventId: string; open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const { meta, personName } = useMeta(); const client = useQueryClient();
  const key = ['safety-checkin', eventId];
  const q = useSafetyCheckIn(eventId);
  const [form] = Form.useForm<{ minutes: number; backup_id?: string }>();
  const d = q.data; if (!d) return null;
  const running = Boolean(d.started_at && !d.ended_at);
  const run = async (name: string, input: Record<string, unknown>, done: string) => {
    try { await act(name, { event_id: eventId, ...input }); void message.success(done); onClose(); await client.invalidateQueries({ queryKey: key }); }
    catch (e) { void message.error((e as Error).message); }
  };
  return (
    <div className={running ? 'cal-details-safety' : undefined}>
      {running && (
        <Space wrap>
          <span>Safety check-in until {formatClock(d.expected_end!)}{d.alerted_at ? ', alert sent' : ''}</span>
          {d.mine && <Button onClick={() => void run('end_safety_checkin', {}, 'Checked out')}>Check out safely</Button>}
        </Space>
      )}
      <Modal open={open} title="Start safety check-in" okText="Start check-in" destroyOnHidden onCancel={onClose}
        onOk={() => void form.validateFields().then((v) => run('start_safety_checkin', { minutes: v.minutes, backup_id: v.backup_id ?? null }, 'Check-in started'))}>
        <Form form={form} layout="vertical" initialValues={{ minutes: 60 }} preserve={false}>
          <Form.Item name="minutes" label="Expected duration (minutes)" rules={[{ required: true, message: 'Minutes are required.' }]}><InputNumber min={5} max={720} precision={0} className="ss-full" /></Form.Item>
          <Form.Item name="backup_id" label="Also alert" extra={d.supervisor_id ? `${personName(d.supervisor_id)}, your supervisor, is alerted if you do not check out.` : 'You have no supervisor on your staff profile, so name someone.'}
            rules={d.supervisor_id ? [] : [{ required: true, message: 'Person to alert is required.' }]}>
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
